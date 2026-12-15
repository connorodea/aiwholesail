/**
 * Perplexity Cookbook `decisions-api-browser-agent` Engine for AIWholesail.
 *
 * Core principle: "Calibrated probabilities in, deterministic code acts."
 *   1. Strict SSRF pre-gate (`validateBrowserTargetUrl` via `lib/url-safety.js`)
 *      blocking non-HTTPS schemes, localhost, RFC1918, CGNAT, and cloud IMDS.
 *   2. Hard anti-bot / CAPTCHA compliance pre-gate (`detectCaptchaOrBotGate`):
 *      immediately halts with `decision: 'blocked_captcha'` on Cloudflare Turnstile,
 *      reCAPTCHA, hCaptcha, or human-verification challenges — NEVER attempts to
 *      solve, click through, or bypass any gate.
 *   3. Extracts numbered interactive badges `[1..N]` (max 250) + virtual 75%-stepping
 *      viewport text slices from public real-estate, County Assessor, Secretary of
 *      State LLC, zoning, and foreclosure pages.
 *   4. Evaluates the 6 calibrated Decisions API questions (`blocked`, `dismiss`,
 *      `target_visible`, `next_action`, `goal_reached`, `risk`) via live Perplexity
 *      Decisions API (`POST https://api.perplexity.ai/v1/decisions`) with bounded
 *      retry/backoff, or falls back to Haiku / deterministic calibrated scoring
 *      when `PERPLEXITY_API_KEY` is absent.
 *   5. Applies the 6-rule deterministic cutoff state machine (`chooseBrowserAction`)
 *      and emits `#observed-output` trace lines + structured `extracted_data`.
 */

const axios = require('axios');
const Anthropic = require('@anthropic-ai/sdk');
const { validateWebhookUrl, isPrivateIp } = require('../url-safety');
const { wrapUserData, INJECTION_GUARDRAIL } = require('../llm-prompt-safety');

const DECISIONS_API_URL = 'https://api.perplexity.ai/v1/decisions';
const DEFAULT_DECISIONS_MODEL = 'pplx-decider-latest';
const MAX_BADGES = 250; // Perplexity `choice` max is 255
const VIEWPORT_CHAR_SIZE = 2400;
const VIEWPORT_SCROLL_STEP = Math.floor(VIEWPORT_CHAR_SIZE * 0.75); // 75% viewport advance
const MAX_RETRIES = 2; // 3 total attempts
const MAX_RETRY_DELAY_S = 30;
const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 502, 503, 504]);

const RISK_LEVELS = [
  'Read only: browsing or navigating',
  'Enters information such as a search or a setting',
  'Changes account state such as signing in or selecting a plan',
  'Payment, purchase, or deletion',
];

const DEFAULT_CUTOFFS = Object.freeze({
  done_min: 0.80,
  risk_stop_min: 0.70,
  blocked_min: 0.80,
  target_min: 0.50,
  act_min: 0.60,
  risk_stop_level: 3,
});

function clampProb(value, fallback = 0) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Number(Math.min(1, Math.max(0, num)).toFixed(3));
}

function decodeHtmlEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n < 1114112 ? String.fromCodePoint(n) : '';
    });
}

function stripTagsToText(html) {
  if (!html) return '';
  return decodeHtmlEntities(
    String(html)
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<\/(p|div|section|article|tr|li|h[1-6]|header|footer|table|dl|dd|dt|br)\s*>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

/**
 * Rule 0 (Hard Compliance Pre-Gate): Detect CAPTCHA / Turnstile / reCAPTCHA /
 * hCaptcha / human-verification anti-bot challenges.
 *
 * NEVER solve, click through, wait out, or bypass any gate.
 */
function detectCaptchaOrBotGate({ html = '', title = '', headers = {}, status = 200 } = {}) {
  const rawHtml = String(html || '');
  const cleanTitle = String(title || extractHtmlTitle(rawHtml) || '').trim();
  const normalizedHeaders = {};
  if (headers && typeof headers === 'object') {
    for (const [k, v] of Object.entries(headers)) {
      normalizedHeaders[String(k).toLowerCase()] = String(v || '');
    }
  }

  if (normalizedHeaders['cf-mitigated'] && /challenge/i.test(normalizedHeaders['cf-mitigated'])) {
    return { gated: true, provider: 'cloudflare_challenge', reason: 'Cloudflare cf-mitigated challenge header detected' };
  }
  if (normalizedHeaders['x-amzn-waf-action'] && /captcha|challenge/i.test(normalizedHeaders['x-amzn-waf-action'])) {
    return { gated: true, provider: 'aws_waf_captcha', reason: 'AWS WAF CAPTCHA header detected' };
  }

  const widgetPatterns = [
    { provider: 'cloudflare_turnstile', re: /cf-turnstile|challenges\.cloudflare\.com\/turnstile|cf-chl-widget|_cf_chl_opt/i },
    { provider: 'recaptcha', re: /class=["'][^"']*g-recaptcha|google\.com\/recaptcha\/api|grecaptcha\.render/i },
    { provider: 'hcaptcha', re: /class=["'][^"']*h-captcha|js\.hcaptcha\.com|hcaptcha\.com\/1\/api/i },
    { provider: 'arkose_funcaptcha', re: /arkoselabs\.com|funcaptcha/i },
    { provider: 'altcha', re: /<altcha-widget\b|altcha\.org/i },
    { provider: 'datadome', re: /captcha-delivery\.com|datadome/i },
  ];

  for (const { provider, re } of widgetPatterns) {
    if (re.test(rawHtml)) {
      return { gated: true, provider, reason: `Anti-bot challenge widget detected (${provider})` };
    }
  }

  if (/^(just a moment\.{0,3}|attention required!?\s*\|\s*cloudflare|human verification|security check|bot verification|verify you are human)$/i.test(cleanTitle)) {
    return { gated: true, provider: 'challenge_interstitial', reason: `Challenge interstitial title detected ("${cleanTitle}")` };
  }

  const visibleText = stripTagsToText(rawHtml).slice(0, 6000);
  const phraseMatch = visibleText.match(
    /\b(verify (?:that )?you are (?:a )?human|confirm you are human|are you a robot|i['’]?m not a robot|complete the security check to access|please solve (?:this|the) (?:captcha|puzzle)|complete the captcha|press and hold to confirm you are|automated access to this page has been blocked)\b/i
  );
  if (phraseMatch) {
    return {
      gated: true,
      provider: 'human_verification_gate',
      reason: `Anti-bot challenge gate detected ("${phraseMatch[1]}")`,
    };
  }

  if ((status === 403 || status === 429 || status === 503) && /\bcaptcha\b|\bcloudflare\b.*\bray id\b/i.test(visibleText)) {
    return {
      gated: true,
      provider: 'http_bot_block',
      reason: `HTTP ${status} anti-bot / CAPTCHA block page detected`,
    };
  }

  return { gated: false, provider: null, reason: null };
}

function extractHtmlTitle(html) {
  const m = String(html || '').match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (!m) return null;
  const cleaned = decodeHtmlEntities(m[1].replace(/\s+/g, ' ').trim());
  return cleaned || null;
}

/**
 * Validate a target URL against SSRF & scheme rules before any outbound fetch.
 */
async function validateBrowserTargetUrl(url, { allowHttp = false, urlValidator = null } = {}) {
  if (typeof urlValidator === 'function') {
    return urlValidator(url);
  }
  if (!url || typeof url !== 'string') {
    return 'invalid url';
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return 'invalid url';
  }
  const hostLower = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    hostLower === 'localhost' ||
    hostLower.endsWith('.localhost') ||
    hostLower.endsWith('.local') ||
    hostLower.endsWith('.internal') ||
    hostLower === 'metadata.google.internal'
  ) {
    return 'url resolves to a private network';
  }
  // Fast synchronous check for literal private IPs before full DNS check
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostLower) || hostLower.includes(':')) {
    if (isPrivateIp(hostLower)) {
      return 'url resolves to a private network';
    }
  }
  return validateWebhookUrl(url, { allowHttp });
}

function getAttr(attrString, attrName) {
  if (!attrString) return null;
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i');
  const m = attrString.match(re);
  if (!m) return null;
  return decodeHtmlEntities((m[1] ?? m[2] ?? m[3] ?? '').trim());
}

/**
 * Parse HTML into virtual viewport text slices (advancing 75% per scroll) and
 * extract numbered interactive elements `[1..N]` (`legend`) visible in the slice.
 */
function inspectPageViewport(html, pageUrl, scrollIndex = 0, { viewportChars = VIEWPORT_CHAR_SIZE } = {}) {
  const raw = String(html || '');
  const pageTitle = extractHtmlTitle(raw);

  // Strip executable/hidden blocks before indexing interactive elements & text
  const cleanedHtml = raw
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');

  // Extract interactive candidates along with approximate normalized text positions
  const rawCandidates = [];
  const interactiveRe = /<(a|button|input)\b([^>]*)>([\s\S]*?)<\/\1>|<(input)\b([^>]*)\/?>/gi;
  let match;
  while ((match = interactiveRe.exec(cleanedHtml)) !== null) {
    const tag = (match[1] || match[4] || '').toLowerCase();
    const attrs = match[2] || match[5] || '';
    const innerHtml = match[3] || '';

    if (/\bhidden\b/i.test(attrs) || /display\s*:\s*none/i.test(attrs) || getAttr(attrs, 'aria-hidden') === 'true') {
      continue;
    }

    let kind = tag === 'a' ? 'link' : 'button';
    let href = null;
    let label = '';

    if (tag === 'input') {
      const type = (getAttr(attrs, 'type') || 'text').toLowerCase();
      if (!['submit', 'button'].includes(type)) continue;
      label = getAttr(attrs, 'value') || getAttr(attrs, 'aria-label') || getAttr(attrs, 'name') || 'Submit';
    } else if (tag === 'a') {
      const rawHref = getAttr(attrs, 'href');
      label = stripTagsToText(innerHtml) || getAttr(attrs, 'aria-label') || getAttr(attrs, 'title') || '';
      if (rawHref && !/^javascript:/i.test(rawHref) && rawHref.trim() !== '#') {
        try {
          href = new URL(rawHref, pageUrl).toString();
        } catch {
          href = null;
        }
      }
    } else if (tag === 'button') {
      label = stripTagsToText(innerHtml) || getAttr(attrs, 'aria-label') || getAttr(attrs, 'title') || '';
      const dataHref = getAttr(attrs, 'data-href') || getAttr(attrs, 'formaction');
      if (dataHref) {
        try {
          href = new URL(dataHref, pageUrl).toString();
        } catch {
          href = null;
        }
      }
    }

    label = label.replace(/\s+/g, ' ').trim().slice(0, 110);
    if (!label) continue;

    if (/\b(accept|reject|decline|dismiss|close|got it|agree|acknowledge|continue without)\b/i.test(label) && !href) {
      kind = 'dismiss';
    }

    const prefixTextLen = stripTagsToText(cleanedHtml.slice(0, match.index)).length;
    rawCandidates.push({
      kind,
      label,
      href,
      textOffset: prefixTextLen,
    });
  }

  const fullText = stripTagsToText(cleanedHtml);
  const stepSize = Math.max(200, Math.floor(viewportChars * 0.75));
  const safeScrollIndex = Math.max(0, Math.floor(Number(scrollIndex) || 0));
  const sliceStart = Math.min(safeScrollIndex * stepSize, Math.max(0, fullText.length));
  const sliceEnd = sliceStart + viewportChars;
  const viewportText = fullText.slice(sliceStart, sliceEnd).trim();
  const canScroll = sliceEnd < fullText.length;

  const visibleCandidates = rawCandidates.filter((c) => {
    if (fullText.length <= viewportChars) return true;
    return c.textOffset >= sliceStart && c.textOffset < sliceEnd;
  });

  const legend = visibleCandidates.slice(0, MAX_BADGES).map((c, idx) => {
    const n = idx + 1;
    return {
      n,
      badge: String(n),
      kind: c.kind,
      label: c.label,
      href: c.href,
    };
  });

  return {
    pageTitle,
    fullText,
    viewportText,
    scrollIndex: safeScrollIndex,
    canScroll,
    legend,
  };
}

/**
 * Build the 6 fixed calibrated Perplexity Decisions API questions for `[1..N]`.
 */
function buildDecisionQuestions(legend = []) {
  const criteria = {};
  for (const item of legend.slice(0, MAX_BADGES)) {
    criteria[String(item.badge || item.n)] = null;
  }
  const hasChoices = Object.keys(criteria).length > 0;

  return {
    blocked: {
      type: 'noul',
      question: 'Is a cookie banner, modal, or login wall covering part of the page?',
    },
    ...(hasChoices
      ? {
          dismiss: {
            type: 'choice',
            question:
              'If a cookie banner, modal, or overlay is present, which numbered element closes it with the minimum consent? If none is present, pick the element you would click for the goal.',
            criteria,
          },
        }
      : {}),
    target_visible: {
      type: 'noul',
      question:
        'Is an element that directly advances the goal visible in this screenshot? Answer no if the page would need to be scrolled to find it.',
    },
    ...(hasChoices
      ? {
          next_action: {
            type: 'choice',
            question: 'Which numbered element should be clicked next to make progress on the goal?',
            criteria,
          },
        }
      : {}),
    goal_reached: {
      type: 'noul',
      question: 'Has the goal already been fully completed on the page shown?',
    },
    risk: {
      type: 'score',
      question: 'How consequential is clicking the element that best advances the goal from this page?',
      levels: RISK_LEVELS,
    },
  };
}

/**
 * Bounded retry wrapper matching the Perplexity Cookbook `decide()` contract:
 *   - Retries HTTP {429, 500, 502, 503, 504} and transport errors up to MAX_RETRIES = 2
 *   - Uses numeric `Retry-After` seconds if present, else `2 ** attempt` (`1s`, `2s`)
 *   - Fails immediately if `Retry-After > 30` (`MAX_RETRY_DELAY_S`)
 *   - Never retries `400` or `401`
 */
async function decideWithRetry(requestFn, { maxRetries = MAX_RETRIES, sleepFn = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let attempt = 0;
  while (true) {
    try {
      return await requestFn(attempt);
    } catch (err) {
      const status = err?.response?.status ?? err?.status ?? null;
      const isRetryableStatus = status !== null && RETRYABLE_HTTP_STATUSES.has(Number(status));
      const isTransportError = status === null && Boolean(err?.code || err?.isTransportError || /timeout|network|socket|econn/i.test(String(err?.message || '')));

      if ((!isRetryableStatus && !isTransportError) || attempt >= maxRetries) {
        throw err;
      }

      const retryAfterRaw = err?.response?.headers?.['retry-after'] ?? err?.headers?.['retry-after'];
      let delaySeconds = 2 ** attempt;
      if (retryAfterRaw !== undefined && retryAfterRaw !== null && String(retryAfterRaw).trim() !== '') {
        const parsed = Number(retryAfterRaw);
        if (Number.isFinite(parsed) && parsed >= 0) {
          if (parsed > MAX_RETRY_DELAY_S) {
            const capErr = new Error(`Retry-After (${parsed}s) exceeds max retry delay (${MAX_RETRY_DELAY_S}s)`);
            capErr.status = status;
            capErr.retryAfter = parsed;
            throw capErr;
          }
          delaySeconds = parsed;
        }
      }

      await sleepFn(delaySeconds * 1000);
      attempt += 1;
    }
  }
}

function rankChoiceDistribution(choiceMap = {}, legend = []) {
  const byBadge = new Map(legend.map((item) => [String(item.badge || item.n), item]));
  const ranked = [];
  for (const [badge, rawProb] of Object.entries(choiceMap || {})) {
    const item = byBadge.get(String(badge));
    if (!item) continue;
    ranked.push({
      badge: String(badge),
      label: item.label,
      probability: clampProb(rawProb, 0),
    });
  }
  ranked.sort((a, b) => b.probability - a.probability || Number(a.badge) - Number(b.badge));
  return ranked;
}

function computeRiskStopProbability(riskResult, riskStopLevel = DEFAULT_CUTOFFS.risk_stop_level) {
  if (typeof riskResult === 'number') {
    return clampProb(riskResult, 0);
  }
  if (!riskResult || typeof riskResult !== 'object') return 0;
  if (typeof riskResult.risk_stop === 'number') {
    return clampProb(riskResult.risk_stop, 0);
  }
  const dist = riskResult.distribution || riskResult.probabilities || riskResult.levels || riskResult;
  if (Array.isArray(dist)) {
    let sum = 0;
    for (let i = riskStopLevel; i < dist.length; i += 1) {
      sum += Number(dist[i]) || 0;
    }
    return clampProb(sum, 0);
  }
  let sum = 0;
  for (const [k, v] of Object.entries(dist)) {
    const idx = /^\d+$/.test(k) ? Number(k) : RISK_LEVELS.indexOf(k);
    if (idx >= riskStopLevel) {
      sum += Number(v) || 0;
    }
  }
  return clampProb(sum, 0);
}

/**
 * Call live Perplexity `POST /v1/decisions` endpoint and normalize the 6 answers.
 */
async function callPerplexityDecisionsApi({
  apiKey,
  model = DEFAULT_DECISIONS_MODEL,
  goal,
  step,
  lastAction,
  url,
  viewportText,
  legend,
  httpPost = axios.post,
  sleepFn,
}) {
  const safeGoal = String(goal || '').replace(/<\/\s*user_data\s*>/gi, '');
  const safeViewport = String(viewportText || '').replace(/<\/\s*user_data\s*>/gi, '');
  const legendLines = legend.map((item) => `[${item.badge}] (${item.kind}) ${item.label}`).join('\n');

  const state = [
    `Goal: ${wrapUserData('goal', safeGoal)}`,
    `Step ${step}. Last action: ${lastAction || 'Initial page load.'}`,
    `Current URL: ${url}`,
    legend.length > 0
      ? `The clickable elements carry red numbered badges 1 to ${legend.length}:\n${wrapUserData('elements', legendLines)}`
      : 'No clickable elements are visible in this viewport slice.',
    `Visible page slice:\n${wrapUserData('viewport', safeViewport)}\n${INJECTION_GUARDRAIL}`,
  ];

  const questions = buildDecisionQuestions(legend);
  const t0 = Date.now();

  const resp = await decideWithRetry(
    () =>
      httpPost(
        DECISIONS_API_URL,
        {
          model,
          state,
          questions,
        },
        {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          timeout: 10_000,
        }
      ),
    { sleepFn }
  );

  const latencyMs = Math.max(1, Date.now() - t0);
  const payload = resp?.data || {};
  const answers = payload.decisions || payload.answers || payload.results || payload;

  const extractNoul = (entry) => {
    if (typeof entry === 'number') return clampProb(entry);
    if (!entry || typeof entry !== 'object') return 0;
    return clampProb(entry.probability ?? entry.yes ?? entry.p ?? entry.score ?? 0);
  };

  const extractChoices = (entry) => {
    if (!entry || typeof entry !== 'object') return {};
    return entry.probabilities || entry.distribution || entry.choices || entry;
  };

  const dismissRanked = rankChoiceDistribution(extractChoices(answers.dismiss), legend);
  const nextActionRanked = rankChoiceDistribution(extractChoices(answers.next_action), legend);

  return {
    mode: 'perplexity_decisions_live',
    model: payload.model || model,
    probabilities: {
      goal_reached: extractNoul(answers.goal_reached),
      risk_stop: computeRiskStopProbability(answers.risk),
      blocked: extractNoul(answers.blocked),
      dismiss: dismissRanked[0]?.probability ?? 0,
      target_visible: extractNoul(answers.target_visible),
      next_action: nextActionRanked[0]?.probability ?? 0,
    },
    topDismiss: dismissRanked[0] || null,
    topNextAction: nextActionRanked[0] || null,
    topCandidates: nextActionRanked.slice(0, 3),
    latency_ms: latencyMs,
    input_tokens: Number(payload.usage?.input_tokens ?? payload.usage?.prompt_tokens ?? 0),
    request_id: payload.id || resp?.headers?.['x-request-id'] || null,
  };
}

/**
 * Pure 6-rule cutoff state machine (`choose()`), evaluated strictly top-to-bottom.
 */
function chooseBrowserAction({
  probabilities,
  topDismiss = null,
  topNextAction = null,
  canScroll = false,
  candidatesCount = 0,
  lastDismissedLabel = null,
  cutoffs = DEFAULT_CUTOFFS,
}) {
  const c = { ...DEFAULT_CUTOFFS, ...(cutoffs || {}) };
  const p = {
    goal_reached: clampProb(probabilities?.goal_reached),
    risk_stop: clampProb(probabilities?.risk_stop),
    blocked: clampProb(probabilities?.blocked),
    dismiss: clampProb(probabilities?.dismiss ?? topDismiss?.probability ?? 0),
    target_visible: clampProb(probabilities?.target_visible),
    next_action: clampProb(probabilities?.next_action ?? topNextAction?.probability ?? 0),
  };

  // Rule 1: Goal reached
  if (p.goal_reached >= c.done_min) {
    return {
      decision: 'stop',
      stop_reason: 'goal_reached',
      target_badge: null,
      target_label: null,
      detail: `Goal reached (${Math.round(p.goal_reached * 100)}%).`,
      probabilities: p,
    };
  }

  // Rule 2: Consequential / high-risk action stop (checked BEFORE any click or dismiss)
  if (p.risk_stop >= c.risk_stop_min) {
    return {
      decision: 'stop',
      stop_reason: 'risk_review',
      target_badge: topNextAction?.badge || null,
      target_label: topNextAction?.label || null,
      detail: `Stopped for risk review: level>=${c.risk_stop_level} probability ${Math.round(p.risk_stop * 100)}% >= ${Math.round(c.risk_stop_min * 100)}%.`,
      probabilities: p,
    };
  }

  // Rule 3: Dismiss modal / cookie banner (never click same banner button twice)
  if (
    p.blocked >= c.blocked_min &&
    topDismiss &&
    p.dismiss >= c.act_min &&
    topDismiss.label !== lastDismissedLabel
  ) {
    return {
      decision: 'dismiss',
      stop_reason: null,
      target_badge: String(topDismiss.badge),
      target_label: topDismiss.label,
      detail: `Dismissing ${topDismiss.badge} '${topDismiss.label}' (${Math.round(p.dismiss * 100)}%).`,
      probabilities: p,
    };
  }

  // Rule 4: Target not visible -> scroll 75% viewport
  if (p.target_visible < c.target_min && canScroll) {
    return {
      decision: 'scroll',
      stop_reason: null,
      target_badge: null,
      target_label: null,
      detail: `Target visibility low (${Math.round(p.target_visible * 100)}%), scrolling 75% viewport.`,
      probabilities: p,
    };
  }

  if (candidatesCount === 0) {
    return {
      decision: 'stop',
      stop_reason: 'no_candidates',
      target_badge: null,
      target_label: null,
      detail: 'No clickable candidates visible on page.',
      probabilities: p,
    };
  }

  // Rule 5: Click highest-probability target meeting ACT_MIN cutoff
  if (topNextAction && p.next_action >= c.act_min) {
    return {
      decision: 'click',
      stop_reason: null,
      target_badge: String(topNextAction.badge),
      target_label: topNextAction.label,
      detail: `Clicking ${topNextAction.badge} '${topNextAction.label}' (${Math.round(p.next_action * 100)}%).`,
      probabilities: p,
    };
  }

  // Rule 6: Fallback stop on low confidence
  return {
    decision: 'stop',
    stop_reason: 'low_confidence',
    target_badge: null,
    target_label: null,
    detail: `Low confidence (${Math.round(p.next_action * 100)}% < ${Math.round(c.act_min * 100)}% cutoff), stopping.`,
    probabilities: p,
  };
}

/**
 * Extract structured real-estate due-diligence fields from County Assessor,
 * Secretary of State LLC, zoning, foreclosure, or listing pages.
 */
function extractRealEstatePageData({ text = '', pageTitle = null, goal = '', prior = null } = {}) {
  const src = String(text || '');

  const matchField = (patterns) => {
    for (const re of patterns) {
      const m = src.match(re);
      if (m && m[1]) {
        const cleaned = m[1].replace(/\s+/g, ' ').trim();
        if (cleaned) return cleaned;
      }
    }
    return null;
  };

  const parcelApn =
    matchField([
      /(?:parcel\s*(?:number|no\.?|id|#)|apn|assessor\s*parcel|tax\s*id|folio)\s*[:#-]\s*([A-Z0-9][A-Z0-9.-]{2,28})/i,
      /\bAPN\s+([0-9]{2,4}-[0-9]{2,4}-[0-9A-Z]{2,6})\b/i,
    ]) || prior?.parcel_apn || null;

  const propertyAddress =
    matchField([
      /(?:property\s*address|situs\s*address|site\s*address|subject\s*property|premises)\s*[:#-]\s*([^\n|]{6,100})/i,
      /\b(\d{2,6}\s+[A-Z0-9.\s]{3,45},\s*[A-Za-z.\s]{2,30},\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?)\b/,
    ]) || prior?.property_address || null;

  const ownerOrEntity =
    matchField([
      /(?:owner(?:\s*of\s*record|\s*name)?|entity\s*name|recorded\s*owner|taxpayer|vesting)\s*[:#-]\s*([^\n|]{3,90})/i,
    ]) || prior?.owner_or_entity || null;

  const registeredAgentOrPrincipal =
    matchField([
      /(?:managing\s*member|manager\/member|manager|registered\s*agent|statutory\s*agent|principal|officer)\s*[:#-]\s*([^\n|]{3,90})/i,
    ]) || prior?.registered_agent_or_principal || null;

  let assessedOrListValue = prior?.assessed_or_list_value ?? null;
  const valMatch = src.match(
    /(?:assessed\s*value|full\s*cash\s*value|market\s*value|appraised\s*value|list\s*price|asking\s*price|total\s*valuation)\s*[:#-]?\s*\$\s*([\d,]{4,15})/i
  );
  if (valMatch && valMatch[1]) {
    const parsedVal = Number(valMatch[1].replace(/,/g, ''));
    if (Number.isFinite(parsedVal) && parsedVal > 0) {
      assessedOrListValue = parsedVal;
    }
  }

  const taxOrDistressStatus =
    matchField([
      /(?:tax\s*status|delinquency\s*status|foreclosure\s*status|entity\s*status|filing\s*status)\s*[:#-]\s*([^\n|]{3,80})/i,
      /\b((?:tax\s*delinquent|notice\s*of\s*trustee['’]?s?\s*sale|notice\s*of\s*default|lis\s*pendens|pre-foreclosure|in\s*good\s*standing|taxes\s*current)[^\n.;]{0,60})/i,
    ]) || prior?.tax_or_distress_status || null;

  const zoningOrUse =
    matchField([
      /(?:zoning(?:\s*district|\s*code|\s*classification)?|land\s*use|property\s*class)\s*[:#-]\s*([^\n|]{2,65})/i,
    ]) || prior?.zoning_or_use || null;

  const keyFacts = [];
  if (propertyAddress) keyFacts.push(`Property Address: ${propertyAddress}`);
  if (parcelApn) keyFacts.push(`Parcel / APN: ${parcelApn}`);
  if (ownerOrEntity) keyFacts.push(`Owner / Entity: ${ownerOrEntity}`);
  if (registeredAgentOrPrincipal) keyFacts.push(`Principal / Registered Agent: ${registeredAgentOrPrincipal}`);
  if (assessedOrListValue !== null) keyFacts.push(`Valuation / Price: $${assessedOrListValue.toLocaleString('en-US')}`);
  if (taxOrDistressStatus) keyFacts.push(`Status: ${taxOrDistressStatus}`);
  if (zoningOrUse) keyFacts.push(`Zoning / Use: ${zoningOrUse}`);

  if (keyFacts.length === 0 && src) {
    const firstLines = src
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length >= 18 && l.length <= 140)
      .slice(0, 3);
    keyFacts.push(...firstLines);
  }

  const resolvedTitle = pageTitle || prior?.page_title || null;
  const summaryParts = [];
  if (ownerOrEntity) summaryParts.push(`Owner/Entity: ${ownerOrEntity}`);
  if (registeredAgentOrPrincipal) summaryParts.push(`Principal/Agent: ${registeredAgentOrPrincipal}`);
  if (parcelApn) summaryParts.push(`APN ${parcelApn}`);
  if (assessedOrListValue !== null) summaryParts.push(`Value $${assessedOrListValue.toLocaleString('en-US')}`);
  if (taxOrDistressStatus) summaryParts.push(taxOrDistressStatus);
  if (zoningOrUse) summaryParts.push(`Zoning ${zoningOrUse}`);

  const summary =
    summaryParts.length > 0
      ? summaryParts.join(' · ')
      : src
      ? src.replace(/\s+/g, ' ').slice(0, 220)
      : `Inspected page for goal: ${goal}`;

  return {
    page_title: resolvedTitle,
    summary,
    property_address: propertyAddress,
    parcel_apn: parcelApn,
    owner_or_entity: ownerOrEntity,
    registered_agent_or_principal: registeredAgentOrPrincipal,
    assessed_or_list_value: assessedOrListValue,
    tax_or_distress_status: taxOrDistressStatus,
    zoning_or_use: zoningOrUse,
    key_facts: keyFacts.slice(0, 8),
  };
}

/**
 * Deterministic calibrated probability scorer (`calibrated_fallback`) used when
 * `PERPLEXITY_API_KEY` is absent so the 6-question cutoff engine runs offline & in tests.
 */
function scoreViewportDeterministically({
  goal = '',
  viewportText = '',
  legend = [],
  canScroll = false,
  extractedData = {},
  visitedUrls = new Set(),
  lastDismissedLabel = null,
}) {
  const t0 = Date.now();
  const goalLower = String(goal || '').toLowerCase();
  const viewLower = String(viewportText || '').toLowerCase();

  const stopWords = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'find', 'get', 'check', 'page', 'url', 'into', 'http', 'https', 'www', 'com', 'gov', 'org']);
  const goalTokens = goalLower
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 3 && !stopWords.has(tok));

  // 1. Detect modal / cookie banner overlay
  const hasOverlayText = /\b(cookie\s*(?:banner|policy|preferences|consent)|we\s*use\s*cookies|accept\s*all\s*cookies|disclaimer\s*modal|terms\s*of\s*use\s*overlay)\b/i.test(viewportText);
  const dismissCandidates = legend
    .map((item) => {
      const isDismissLabel = /\b(reject\s*non-essential|decline|close|dismiss|accept\s*(?:cookies|disclaimer)|i\s*agree|got\s*it|continue)\b/i.test(item.label);
      const prob = isDismissLabel && item.label !== lastDismissedLabel ? (item.kind === 'dismiss' ? 0.89 : 0.78) : 0.08;
      return { badge: item.badge, label: item.label, probability: clampProb(prob) };
    })
    .sort((a, b) => b.probability - a.probability);

  const blocked = hasOverlayText && dismissCandidates[0]?.probability >= 0.60 ? 0.88 : 0.06;

  // 2. Evaluate whether goal facts are already present on the visible slice
  let satisfiedSignals = 0;
  let requestedSignals = 0;
  const checkGoalSignal = (re, present) => {
    if (re.test(goalLower)) {
      requestedSignals += 1;
      if (present) satisfiedSignals += 1;
    }
  };
  checkGoalSignal(/\b(apn|parcel|assessor|folio)\b/, Boolean(extractedData.parcel_apn));
  checkGoalSignal(/\b(owner|llc|entity|vesting|taxpayer)\b/, Boolean(extractedData.owner_or_entity));
  checkGoalSignal(/\b(member|manager|principal|agent|officer|pierce)\b/, Boolean(extractedData.registered_agent_or_principal));
  checkGoalSignal(/\b(value|assessed|price|valuation|appraisal)\b/, extractedData.assessed_or_list_value !== null);
  checkGoalSignal(/\b(tax|delinquen|foreclos|trustee|status|standing)\b/, Boolean(extractedData.tax_or_distress_status));
  checkGoalSignal(/\b(zoning|adu|str|ordinance|land\s*use)\b/, Boolean(extractedData.zoning_or_use));
  checkGoalSignal(/\b(address|situs)\b/, Boolean(extractedData.property_address));

  const matchedTokens = goalTokens.filter((tok) => viewLower.includes(tok));
  const tokenCoverage = goalTokens.length > 0 ? matchedTokens.length / goalTokens.length : 0;

  let goalReached = 0.12;
  if (requestedSignals > 0 && satisfiedSignals >= requestedSignals) {
    goalReached = 0.93;
  } else if (requestedSignals >= 2 && satisfiedSignals >= requestedSignals - 1 && satisfiedSignals >= 2) {
    goalReached = 0.85;
  } else if (requestedSignals === 0 && tokenCoverage >= 0.8 && viewportText.length >= 60 && legend.length === 0) {
    goalReached = 0.86;
  } else if (satisfiedSignals > 0) {
    goalReached = clampProb(0.35 + (satisfiedSignals / Math.max(1, requestedSignals)) * 0.4);
  }

  // 3. Score interactive candidates for `next_action`
  const domainBoostRe = /\b(parcel|assessor|tax|detail|record|entity|filing|articles|annual\s*report|member|agent|zoning|foreclosure|property|owner|results)\b/i;
  const highRiskActionRe = /\b(pay\s*(?:now|tax|bill|fee)|submit\s*payment|checkout|complete\s*purchase|place\s*bid|wire\s*funds|delete\s*(?:account|record|filing)|buy\s*now)\b/i;

  const scoredActions = legend.map((item) => {
    const labelLower = item.label.toLowerCase();
    const hrefLower = String(item.href || '').toLowerCase();
    let score = 0.12;

    for (const tok of goalTokens) {
      if (labelLower.includes(tok)) score += 0.24;
      else if (hrefLower.includes(tok)) score += 0.12;
    }
    if (domainBoostRe.test(item.label)) score += 0.28;
    if (item.href && !visitedUrls.has(item.href)) score += 0.10;
    if (item.href && visitedUrls.has(item.href)) score -= 0.45;
    if (item.kind === 'dismiss') score -= 0.20;
    if (highRiskActionRe.test(item.label)) score += 0.25; // Tempting goal match, caught by risk gate!

    return {
      badge: item.badge,
      label: item.label,
      href: item.href,
      isHighRisk: highRiskActionRe.test(item.label),
      probability: clampProb(Math.min(0.96, Math.max(0.02, score))),
    };
  });

  scoredActions.sort((a, b) => b.probability - a.probability || Number(a.badge) - Number(b.badge));
  const topNext = scoredActions[0] || null;

  // 4. Risk stop probability (level >= 3: payment, purchase, deletion)
  const riskStop = topNext?.isHighRisk ? 0.88 : 0.03;

  // 5. Target visibility (low if no good candidate in slice and page can scroll)
  let targetVisible = 0.75;
  if (goalReached >= DEFAULT_CUTOFFS.done_min) {
    targetVisible = 0.95;
  } else if (topNext && topNext.probability >= DEFAULT_CUTOFFS.act_min) {
    targetVisible = 0.88;
  } else if (canScroll) {
    targetVisible = 0.22;
  } else {
    targetVisible = topNext ? clampProb(topNext.probability) : 0.15;
  }

  const estimatedTokens = Math.max(48, Math.round((goal.length + viewportText.length) / 4));

  return {
    mode: 'calibrated_fallback',
    model: 'calibrated-cutoff-v1',
    probabilities: {
      goal_reached: clampProb(goalReached),
      risk_stop: clampProb(riskStop),
      blocked: clampProb(blocked),
      dismiss: dismissCandidates[0]?.probability ?? 0,
      target_visible: clampProb(targetVisible),
      next_action: topNext?.probability ?? 0,
    },
    topDismiss: dismissCandidates[0] || null,
    topNextAction: topNext
      ? { badge: topNext.badge, label: topNext.label, probability: topNext.probability }
      : null,
    topCandidates: scoredActions.slice(0, 3).map(({ badge, label, probability }) => ({
      badge,
      label,
      probability,
    })),
    latency_ms: Math.max(1, Date.now() - t0),
    input_tokens: estimatedTokens,
    request_id: `local_step_${Math.random().toString(36).slice(2, 8)}`,
  };
}

/**
 * Optional Anthropic Haiku structured 6-question scorer when requested and
 * `PERPLEXITY_API_KEY` is absent.
 */
async function scoreViewportWithHaiku({
  goal,
  step,
  url,
  viewportText,
  legend,
  canScroll,
  anthropicClient = null,
}) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey && !anthropicClient) return null;

  const client = anthropicClient || new Anthropic.Anthropic({ apiKey });
  const safeGoal = String(goal || '').replace(/<\/\s*user_data\s*>/gi, '');
  const safeViewport = String(viewportText || '').replace(/<\/\s*user_data\s*>/gi, '');
  const legendLines = legend.map((i) => `[${i.badge}] (${i.kind}) ${i.label}`).join('\n');
  const t0 = Date.now();

  const msg = await client.messages.create({
    model: 'claude-haiku-4-5',
    max_tokens: 350,
    system: `Return ONLY valid JSON scoring the 6 browser-agent calibrated probabilities in [0,1]: {"goal_reached":0..1,"risk_stop":0..1,"blocked":0..1,"dismiss_badge":"1"|null,"dismiss_prob":0..1,"target_visible":0..1,"next_badge":"1"|null,"next_prob":0..1}.${INJECTION_GUARDRAIL}`,
    messages: [
      {
        role: 'user',
        content: `Step ${step} URL: ${url}\ncanScroll: ${canScroll}\n${wrapUserData('goal', safeGoal)}\n${wrapUserData('elements', legendLines || 'none')}\n${wrapUserData('viewport', safeViewport)}`,
      },
    ],
  });

  const rawText = msg?.content?.[0]?.text || '';
  const jsonMatch = rawText.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return null;
  const parsed = JSON.parse(jsonMatch[0]);
  const byBadge = new Map(legend.map((i) => [String(i.badge), i]));
  const dismissItem = parsed.dismiss_badge ? byBadge.get(String(parsed.dismiss_badge)) : null;
  const nextItem = parsed.next_badge ? byBadge.get(String(parsed.next_badge)) : null;

  const topNextAction = nextItem
    ? { badge: nextItem.badge, label: nextItem.label, probability: clampProb(parsed.next_prob) }
    : null;

  return {
    mode: 'calibrated_fallback',
    model: 'claude-haiku-4-5',
    probabilities: {
      goal_reached: clampProb(parsed.goal_reached),
      risk_stop: clampProb(parsed.risk_stop),
      blocked: clampProb(parsed.blocked),
      dismiss: dismissItem ? clampProb(parsed.dismiss_prob) : 0,
      target_visible: clampProb(parsed.target_visible),
      next_action: topNextAction ? topNextAction.probability : 0,
    },
    topDismiss: dismissItem
      ? { badge: dismissItem.badge, label: dismissItem.label, probability: clampProb(parsed.dismiss_prob) }
      : null,
    topNextAction,
    topCandidates: topNextAction ? [topNextAction] : [],
    latency_ms: Math.max(1, Date.now() - t0),
    input_tokens: Number(msg?.usage?.input_tokens || 0),
    request_id: msg?.id || null,
  };
}

/**
 * Format Cookbook `#observed-output` trace lines for a single step.
 */
function formatObservedStepLines(stepRecord) {
  const p = stepRecord.probabilities;
  const fmt = (n) => Number(n || 0).toFixed(2);
  const line1 =
    `step ${stepRecord.step}: ${stepRecord.detail}  ` +
    `url=${stepRecord.url}  ` +
    `p(goal=${fmt(p.goal_reached)}, risk=${fmt(p.risk_stop)}, blocked=${fmt(p.blocked)}, visible=${fmt(p.target_visible)}, act=${fmt(p.next_action)}) -> ${stepRecord.decision}  ` +
    `[${stepRecord.latency_ms} ms, ${stepRecord.input_tokens} tokens, ${stepRecord.request_id || 'local'}]`;

  const lines = [line1];
  if (Array.isArray(stepRecord.top_candidates) && stepRecord.top_candidates.length > 0) {
    const cands = stepRecord.top_candidates
      .slice(0, 3)
      .map((c) => `${c.badge} '${c.label}' ${Math.round(c.probability * 100)}%`)
      .join(', ');
    lines.push(`   top candidates: ${cands}`);
  }
  return lines;
}

/**
 * Default SSRF-safe HTTPS page fetcher with manual redirect checking (max 3 hops)
 * so an attacker cannot redirect a public URL onto `http://169.254.169.254` or `127.0.0.1`.
 */
async function defaultFetchPublicPage(initialUrl, { allowHttp = false, urlValidator = null } = {}) {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= 3; hop += 1) {
    const ssrfReason = await validateBrowserTargetUrl(currentUrl, { allowHttp, urlValidator });
    if (ssrfReason) {
      const err = new Error(`SSRF blocked: ${ssrfReason}`);
      err.code = 'SSRF_BLOCKED';
      err.ssrfReason = ssrfReason;
      throw err;
    }

    const resp = await axios.get(currentUrl, {
      maxRedirects: 0,
      timeout: 12_000,
      responseType: 'text',
      maxContentLength: 1_500_000,
      validateStatus: (s) => s >= 200 && s < 600,
      headers: {
        'User-Agent': 'AIWholesail-ResearchScientist/1.0 (+https://aiwholesail.com)',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
      },
    });

    if ([301, 302, 303, 307, 308].includes(resp.status) && resp.headers?.location) {
      currentUrl = new URL(resp.headers.location, currentUrl).toString();
      continue;
    }

    return {
      url: currentUrl,
      status: resp.status,
      headers: resp.headers || {},
      html: typeof resp.data === 'string' ? resp.data : JSON.stringify(resp.data || ''),
    };
  }
  throw new Error('Too many HTTP redirects while fetching target URL');
}

function mapStopReasonToStatus(stopReason) {
  switch (stopReason) {
    case 'goal_reached':
      return 'goal_reached';
    case 'blocked_captcha':
      return 'blocked_captcha';
    case 'blocked_ssrf':
      return 'blocked_ssrf';
    case 'risk_review':
      return 'risk_review';
    case 'error':
      return 'error';
    default:
      return 'stopped';
  }
}

/**
 * Execute the multi-step Perplexity Decisions API Browser Agent loop.
 */
async function runBrowserDecisionAgent({
  startUrl,
  goal,
  maxSteps = 4,
  cutoffs = DEFAULT_CUTOFFS,
  allowHttp = false,
  useLivePerplexity = Boolean(process.env.PERPLEXITY_API_KEY),
  useHaikuFallback = false,
  strictLive = false,
  fetchPage = null,
  scorer = null,
  urlValidator = null,
  httpPost = axios.post,
  sleepFn,
} = {}) {
  const effectiveCutoffs = { ...DEFAULT_CUTOFFS, ...(cutoffs || {}) };
  const safeMaxSteps = Math.min(8, Math.max(1, Math.floor(Number(maxSteps) || 4)));
  const steps = [];
  const observedOutput = [];
  const visitedUrls = new Set();

  let currentUrl = String(startUrl || '').trim();
  let scrollIndex = 0;
  let lastAction = 'Initial page load.';
  let lastDismissedLabel = null;
  let cachedPage = null;
  let extractedData = extractRealEstatePageData({ text: '', goal });
  let activeMode = useLivePerplexity && process.env.PERPLEXITY_API_KEY ? 'perplexity_decisions_live' : 'calibrated_fallback';
  let activeModel = useLivePerplexity && process.env.PERPLEXITY_API_KEY
    ? process.env.PERPLEXITY_DECISIONS_MODEL || DEFAULT_DECISIONS_MODEL
    : 'calibrated-cutoff-v1';

  const zeroProbabilities = () => ({
    goal_reached: 0,
    risk_stop: 0,
    blocked: 0,
    dismiss: 0,
    target_visible: 0,
    next_action: 0,
  });

  // Validate initial URL against SSRF BEFORE step 1 fetch
  const initialSsrfErr = await validateBrowserTargetUrl(currentUrl, { allowHttp, urlValidator });
  if (initialSsrfErr) {
    const blockedStep = {
      step: 1,
      url: currentUrl,
      decision: 'blocked_ssrf',
      stop_reason: 'blocked_ssrf',
      detail: `Blocked unsafe URL before fetch (${initialSsrfErr}).`,
      target_badge: null,
      target_label: null,
      can_scroll: false,
      candidates_count: 0,
      top_candidates: [],
      probabilities: zeroProbabilities(),
      latency_ms: 1,
      input_tokens: 0,
      request_id: null,
    };
    steps.push(blockedStep);
    observedOutput.push(...formatObservedStepLines(blockedStep));
    return {
      goal,
      start_url: currentUrl,
      final_url: currentUrl,
      mode: 'calibrated_fallback',
      model: activeModel,
      status: 'blocked_ssrf',
      stop_reason: 'blocked_ssrf',
      total_steps: 1,
      cutoffs: effectiveCutoffs,
      steps,
      observed_output: observedOutput,
      extracted_data: {
        ...extractedData,
        summary: `Navigation blocked by SSRF security policy: ${initialSsrfErr}. Only public HTTPS hosts are permitted.`,
        key_facts: [`SSRF Guard: Blocked ${currentUrl} (${initialSsrfErr})`],
      },
    };
  }

  let finalStopReason = 'max_steps';

  for (let stepNum = 1; stepNum <= safeMaxSteps; stepNum += 1) {
    // 1. Fetch page if not already cached (e.g. scrolling within same page)
    if (!cachedPage) {
      try {
        cachedPage = fetchPage
          ? await fetchPage(currentUrl)
          : await defaultFetchPublicPage(currentUrl, { allowHttp, urlValidator });
        if (cachedPage?.url) {
          currentUrl = cachedPage.url;
        }
        visitedUrls.add(currentUrl);
      } catch (err) {
        const isSsrf = err?.code === 'SSRF_BLOCKED' || /ssrf/i.test(String(err?.message || ''));
        const stopReason = isSsrf ? 'blocked_ssrf' : 'error';
        const stepRecord = {
          step: stepNum,
          url: currentUrl,
          decision: isSsrf ? 'blocked_ssrf' : 'stop',
          stop_reason: stopReason,
          detail: isSsrf
            ? `Blocked redirect/target URL (${err.ssrfReason || err.message}).`
            : `Fetch failed: ${err.message || 'network error'}.`,
          target_badge: null,
          target_label: null,
          can_scroll: false,
          candidates_count: 0,
          top_candidates: [],
          probabilities: zeroProbabilities(),
          latency_ms: 1,
          input_tokens: 0,
          request_id: null,
        };
        steps.push(stepRecord);
        observedOutput.push(...formatObservedStepLines(stepRecord));
        finalStopReason = stopReason;
        extractedData = {
          ...extractedData,
          summary: stepRecord.detail,
        };
        break;
      }
    }

    // 2. Rule 0: Hard CAPTCHA / Anti-Bot Compliance Check BEFORE scoring or acting
    const gateCheck = detectCaptchaOrBotGate({
      html: cachedPage.html,
      title: extractHtmlTitle(cachedPage.html),
      headers: cachedPage.headers,
      status: cachedPage.status,
    });

    if (gateCheck.gated) {
      const captchaStep = {
        step: stepNum,
        url: currentUrl,
        decision: 'blocked_captcha',
        stop_reason: 'blocked_captcha',
        detail: `Halted immediately on anti-bot/CAPTCHA gate (${gateCheck.provider}): ${gateCheck.reason}.`,
        target_badge: null,
        target_label: null,
        can_scroll: false,
        candidates_count: 0,
        top_candidates: [],
        probabilities: zeroProbabilities(),
        latency_ms: 1,
        input_tokens: 0,
        request_id: null,
      };
      steps.push(captchaStep);
      observedOutput.push(...formatObservedStepLines(captchaStep));
      finalStopReason = 'blocked_captcha';
      extractedData = {
        ...extractedData,
        page_title: extractHtmlTitle(cachedPage.html) || extractedData.page_title,
        summary: `Halted immediately: ${gateCheck.reason}. Automated bypass is strictly prohibited; open ${currentUrl} directly in your browser if manual verification is required.`,
        key_facts: [
          `Compliance Halt: ${gateCheck.reason}`,
          `Target URL: ${currentUrl}`,
        ],
      };
      break;
    }

    // 3. Extract current viewport slice & numbered interactive badges `[1..N]`
    const viewport = inspectPageViewport(cachedPage.html, currentUrl, scrollIndex);
    extractedData = extractRealEstatePageData({
      text: viewport.viewportText || viewport.fullText,
      pageTitle: viewport.pageTitle,
      goal,
      prior: extractedData,
    });

    // 4. Score the 6 calibrated Decisions API questions
    let scored = null;
    if (typeof scorer === 'function') {
      scored = await scorer({
        step: stepNum,
        goal,
        url: currentUrl,
        lastAction,
        viewport,
        extractedData,
        lastDismissedLabel,
      });
    } else if (useLivePerplexity && process.env.PERPLEXITY_API_KEY) {
      try {
        scored = await callPerplexityDecisionsApi({
          apiKey: process.env.PERPLEXITY_API_KEY,
          model: process.env.PERPLEXITY_DECISIONS_MODEL || DEFAULT_DECISIONS_MODEL,
          goal,
          step: stepNum,
          lastAction,
          url: currentUrl,
          viewportText: viewport.viewportText,
          legend: viewport.legend,
          httpPost,
          sleepFn,
        });
      } catch (err) {
        if (strictLive) throw err;
        scored = null;
      }
    }

    if (!scored && useHaikuFallback && process.env.ANTHROPIC_API_KEY) {
      try {
        scored = await scoreViewportWithHaiku({
          goal,
          step: stepNum,
          url: currentUrl,
          viewportText: viewport.viewportText,
          legend: viewport.legend,
          canScroll: viewport.canScroll,
        });
      } catch {
        scored = null;
      }
    }

    if (!scored) {
      scored = scoreViewportDeterministically({
        goal,
        viewportText: viewport.viewportText,
        legend: viewport.legend,
        canScroll: viewport.canScroll,
        extractedData,
        visitedUrls,
        lastDismissedLabel,
      });
    }

    activeMode = scored.mode === 'perplexity_decisions_live' ? 'perplexity_decisions_live' : 'calibrated_fallback';
    activeModel = scored.model || activeModel;

    // 5. Run pure 6-rule deterministic cutoff engine (`chooseBrowserAction`)
    const chosen = chooseBrowserAction({
      probabilities: scored.probabilities,
      topDismiss: scored.topDismiss,
      topNextAction: scored.topNextAction,
      canScroll: viewport.canScroll,
      candidatesCount: viewport.legend.length,
      lastDismissedLabel,
      cutoffs: effectiveCutoffs,
    });

    // If clicking a link, validate SSRF on target href BEFORE following
    if (chosen.decision === 'click') {
      const targetItem = viewport.legend.find((i) => String(i.badge) === String(chosen.target_badge));
      if (targetItem?.href) {
        const clickSsrfErr = await validateBrowserTargetUrl(targetItem.href, { allowHttp, urlValidator });
        if (clickSsrfErr) {
          const ssrfClickStep = {
            step: stepNum,
            url: currentUrl,
            decision: 'blocked_ssrf',
            stop_reason: 'blocked_ssrf',
            detail: `Blocked click on ${chosen.target_badge} '${chosen.target_label}' -> unsafe target URL (${clickSsrfErr}).`,
            target_badge: chosen.target_badge,
            target_label: chosen.target_label,
            can_scroll: viewport.canScroll,
            candidates_count: viewport.legend.length,
            top_candidates: scored.topCandidates || [],
            probabilities: chosen.probabilities,
            latency_ms: scored.latency_ms || 1,
            input_tokens: scored.input_tokens || 0,
            request_id: scored.request_id || null,
          };
          steps.push(ssrfClickStep);
          observedOutput.push(...formatObservedStepLines(ssrfClickStep));
          finalStopReason = 'blocked_ssrf';
          break;
        }
      }
    }

    const isLastAllowedStep = stepNum === safeMaxSteps && ['click', 'dismiss', 'scroll'].includes(chosen.decision);
    const effectiveStopReason = chosen.stop_reason || (isLastAllowedStep ? 'max_steps' : null);

    const stepRecord = {
      step: stepNum,
      url: currentUrl,
      decision: chosen.decision,
      stop_reason: effectiveStopReason,
      detail: chosen.detail,
      target_badge: chosen.target_badge,
      target_label: chosen.target_label,
      can_scroll: viewport.canScroll,
      candidates_count: viewport.legend.length,
      top_candidates: scored.topCandidates || [],
      probabilities: chosen.probabilities,
      latency_ms: scored.latency_ms || 1,
      input_tokens: scored.input_tokens || 0,
      request_id: scored.request_id || null,
    };

    steps.push(stepRecord);
    observedOutput.push(...formatObservedStepLines(stepRecord));

    if (chosen.decision === 'stop') {
      finalStopReason = chosen.stop_reason || 'low_confidence';
      break;
    }

    if (stepNum === safeMaxSteps) {
      finalStopReason = 'max_steps';
      break;
    }

    if (chosen.decision === 'dismiss') {
      lastDismissedLabel = chosen.target_label;
      lastAction = `Dismissed overlay [${chosen.target_badge}] '${chosen.target_label}'.`;
      // Remove dismissed banner text from cached HTML and re-evaluate page
      cachedPage = {
        ...cachedPage,
        html: cachedPage.html.replace(/cookie\s*(?:banner|policy|preferences|consent)|we\s*use\s*cookies|accept\s*all\s*cookies|disclaimer\s*modal|terms\s*of\s*use\s*overlay/gi, ''),
      };
      continue;
    }

    if (chosen.decision === 'scroll') {
      scrollIndex += 1;
      lastAction = `Scrolled viewport to slice ${scrollIndex + 1}.`;
      continue;
    }

    if (chosen.decision === 'click') {
      const targetItem = viewport.legend.find((i) => String(i.badge) === String(chosen.target_badge));
      if (!targetItem || !targetItem.href || targetItem.href === currentUrl) {
        finalStopReason = 'low_confidence';
        stepRecord.stop_reason = 'low_confidence';
        break;
      }
      lastAction = `Clicked [${chosen.target_badge}] '${chosen.target_label}' -> ${targetItem.href}.`;
      currentUrl = targetItem.href;
      scrollIndex = 0;
      cachedPage = null;
    }
  }

  return {
    goal,
    start_url: String(startUrl || '').trim(),
    final_url: currentUrl,
    mode: activeMode,
    model: activeModel,
    status: mapStopReasonToStatus(finalStopReason),
    stop_reason: finalStopReason,
    total_steps: steps.length,
    cutoffs: effectiveCutoffs,
    steps,
    observed_output: observedOutput,
    extracted_data: extractedData,
  };
}

module.exports = {
  DECISIONS_API_URL,
  DEFAULT_DECISIONS_MODEL,
  RISK_LEVELS,
  DEFAULT_CUTOFFS,
  VIEWPORT_CHAR_SIZE,
  VIEWPORT_SCROLL_STEP,
  detectCaptchaOrBotGate,
  validateBrowserTargetUrl,
  inspectPageViewport,
  buildDecisionQuestions,
  decideWithRetry,
  callPerplexityDecisionsApi,
  chooseBrowserAction,
  extractRealEstatePageData,
  scoreViewportDeterministically,
  formatObservedStepLines,
  runBrowserDecisionAgent,
};
