/**
 * vision_rehab_analyzer — Multimodal Property Condition, Inspection Q&A & Trade-Line Rehab Estimator.
 *
 * Unifies two Perplexity Cookbook patterns with AIWholesail's deterministic rehab math:
 *   1. `image-analysis` (`POST /v1/responses` with `input_image` parts + `web_search`
 *      context enrichment for listing/walkthrough photos — strictly HTTPS SSRF-validated,
 *      up to 6 photos).
 *   2. `file-attachment-qa` (`input_file` base64 UTF-8 inspection/disclosure document Q&A
 *      for pasted inspection reports, seller disclosures, or contractor bids).
 *   3. Deterministic keyword hazard detector + `computeRehabBreakdown` trade-line
 *      estimator fallback so condition grades, red flags, $/sqft, and 7-bucket trade
 *      breakdowns work identically offline and in live multimodal sessions.
 */

const axios = require('axios');
const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { emitAgentArtifact } = require('../context');
const { getPerplexityApiKey } = require('../modelRouter');
const { computeRehabBreakdown } = require('./investorUnderwriting');
const { validateWebhookUrl, isPrivateIp } = require('../../url-safety');
const { wrapUserData, INJECTION_GUARDRAIL } = require('../../llm-prompt-safety');

const PERPLEXITY_RESPONSES_URL =
  process.env.PERPLEXITY_RESPONSES_URL || 'https://api.perplexity.ai/v1/responses';
const PERPLEXITY_SONAR_URL =
  process.env.PERPLEXITY_SONAR_URL || 'https://api.perplexity.ai/chat/completions';
const DEFAULT_VISION_MODEL = process.env.PERPLEXITY_VISION_MODEL || 'openai/gpt-5.6-terra';
const MAX_VISION_IMAGES = 6;

const CONDITION_TO_META = {
  turnkey: { grade: 'A', tier: 'cosmetic', label: 'Turnkey / Move-In Ready' },
  light_cosmetic: { grade: 'B', tier: 'cosmetic', label: 'Light Cosmetic Refresh' },
  dated_livable: { grade: 'C', tier: 'light_moderate', label: 'Dated Livable (Value-Add)' },
  distressed_heavy: { grade: 'D', tier: 'heavy_gut', label: 'Distressed / Full Systems Rehab' },
  severe_structural: { grade: 'F', tier: 'structural', label: 'Severe Structural / Major Gut' },
};

const TIER_TO_DEFAULT_CONDITION = {
  cosmetic: 'light_cosmetic',
  light_moderate: 'dated_livable',
  heavy_gut: 'distressed_heavy',
  structural: 'severe_structural',
};

const VALID_CONDITIONS = new Set(Object.keys(CONDITION_TO_META));
const VALID_REHAB_TIERS = new Set(['cosmetic', 'light_moderate', 'heavy_gut', 'structural']);
const VALID_TRADE_CONDITIONS = new Set(['good', 'fair', 'poor', 'critical']);

let testRuntimeOverrides = null;

function setVisionRehabTestOverrides(overrides = null) {
  testRuntimeOverrides = overrides;
}

function round0(n) {
  return Math.round(Number(n) || 0);
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Validate a single image URL against SSRF rules:
 * - Must be `https:` (never `http:`, `file:`, `data:`, `ftp:`)
 * - Blocks `localhost`, `.local`, `.internal`, loopback, RFC1918, CGNAT, and cloud IMDS (`169.254.169.254`)
 */
async function validateVisionImageUrl(urlStr, { urlValidatorFn = null } = {}) {
  if (!urlStr || typeof urlStr !== 'string') {
    return { ok: false, reason: 'invalid url' };
  }

  let parsed;
  try {
    parsed = new URL(urlStr.trim());
  } catch {
    return { ok: false, reason: 'invalid url' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'image_urls must use https://' };
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return { ok: false, reason: 'url resolves to a local or internal host' };
  }

  // Fast-reject literal private / loopback / IMDS IPs without waiting on DNS
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    if (isPrivateIp(host)) {
      return { ok: false, reason: 'url resolves to a private network' };
    }
  }

  const validator = urlValidatorFn || ((u) => validateWebhookUrl(u, { allowHttp: false }));
  const errReason = await validator(parsed.toString());
  if (errReason) {
    return { ok: false, reason: errReason };
  }

  return { ok: true, reason: null, url: parsed.toString() };
}

/**
 * Enforce max 6 image URLs and SSRF-check every single URL prior to outbound inspection.
 */
async function assertSafeImageUrls(imageUrls = [], options = {}) {
  if (!Array.isArray(imageUrls) || imageUrls.length === 0) return [];
  if (imageUrls.length > MAX_VISION_IMAGES) {
    const err = new Error(`Too many image_urls (${imageUrls.length}); maximum is ${MAX_VISION_IMAGES}.`);
    err.code = 'TOO_MANY_IMAGES';
    throw err;
  }

  const validated = [];
  for (const rawUrl of imageUrls) {
    const check = await validateVisionImageUrl(rawUrl, options);
    if (!check.ok) {
      const err = new Error(`SSRF check blocked image URL (${rawUrl}): ${check.reason}`);
      err.code = 'SSRF_BLOCKED';
      throw err;
    }
    validated.push(check.url || rawUrl.trim());
  }
  return validated;
}

const HAZARD_RULES = [
  {
    pattern: /\b(foundation\s+(?:crack|settl|issue|shift|fail|heav)|pier(?:ing|s)?|structural\s+(?:crack|damage|failure)|bowing\s+wall|sinking\s+slab|joist\s+rot|load[- ]bearing)\b/i,
    flag: 'Structural / foundation movement or framing deficiency requiring engineer review',
    severity: 'structural',
    bucket: 'windows_doors_misc',
    extraCost: 14000,
  },
  {
    pattern: /\b(fire\s+damage|charred|smoke\s+damage|condemned|red[- ]tagged|uninhabitable)\b/i,
    flag: 'Fire / condemnation damage requiring full gut & municipal permit sign-off',
    severity: 'structural',
    bucket: 'roof_and_exterior',
    extraCost: 18000,
  },
  {
    pattern: /\b(black\s+mold|heavy\s+mold|mold\s+remediation|standing\s+water|flood\s+damage)\b/i,
    flag: 'Active moisture intrusion / microbial mold remediation required',
    severity: 'heavy_gut',
    bucket: 'flooring_and_paint',
    extraCost: 6500,
  },
  {
    pattern: /\b(roof\s+leak|active\s+leak|tarped\s+roof|missing\s+shingles|sagging\s+roof|rotted\s+decking|end\s+of\s+life\s+roof|25\+?\s*year\s*old\s*roof)\b/i,
    flag: 'Roof membrane / decking failure or active leak',
    severity: 'heavy_gut',
    bucket: 'roof_and_exterior',
    extraCost: 8500,
  },
  {
    pattern: /\b(federal\s+pacific|fpe\s+panel|zinsco|knob[- ]and[- ]tube|cloth\s+wiring|aluminum\s+wiring|ungrounded|double[- ]tapped|100[- ]amp\s+fuse)\b/i,
    flag: 'Hazardous legacy electrical panel / wiring (insurance & lender red flag)',
    severity: 'heavy_gut',
    bucket: 'hvac_plumbing_electrical',
    extraCost: 5500,
  },
  {
    pattern: /\b(cast\s+iron\s+(?:sewer|pipe|drain)|sewer\s+(?:collapse|belly|root\s+intrusion)|polybutylene|galvanized\s+plumbing|slab\s+leak)\b/i,
    flag: 'Failing supply/drain plumbing (cast-iron, polybutylene, galvanized, or slab leak)',
    severity: 'heavy_gut',
    bucket: 'hvac_plumbing_electrical',
    extraCost: 7000,
  },
  {
    pattern: /\b(hvac\s+(?:dead|failed|inoperable|missing|20\+?\s*yr)|failed\s+compressor|cracked\s+heat\s+exchanger|no\s+central\s+air|window\s+units\s+only)\b/i,
    flag: 'Inoperable or end-of-life HVAC mechanical system',
    severity: 'light_moderate',
    bucket: 'hvac_plumbing_electrical',
    extraCost: 6000,
  },
  {
    pattern: /\b(termite|wood[- ]destroying|carpenter\s+ant|dry\s+rot|siding\s+rot|stucco\s+delamination)\b/i,
    flag: 'Wood-destroying organism (WDO / termite) or exterior envelope rot',
    severity: 'light_moderate',
    bucket: 'roof_and_exterior',
    extraCost: 3500,
  },
  {
    pattern: /\b(unpermitted|open\s+permit|code\s+violation|stop\s+work|garage\s+conversion)\b/i,
    flag: 'Unpermitted work or municipal code violation requiring retroactive permitting',
    severity: 'light_moderate',
    bucket: 'windows_doors_misc',
    extraCost: 4000,
  },
  {
    pattern: /\b(hoarder|heavy\s+trash[- ]?out|abandoned\s+debris|pet\s+damage|subfloor\s+urine)\b/i,
    flag: 'Full interior trash-out, subfloor sealing & odor remediation needed',
    severity: 'light_moderate',
    bucket: 'flooring_and_paint',
    extraCost: 3000,
  },
];

const SEVERITY_RANK = {
  cosmetic: 1,
  light_moderate: 2,
  heavy_gut: 3,
  structural: 4,
};

/**
 * Deterministic inspection & age-based rehab estimator using `computeRehabBreakdown`.
 */
function buildDeterministicVisionRehabReport({
  property_address = 'Subject Property',
  sqft = 1500,
  year_built = 1985,
  inspection_notes = '',
  image_count = 0,
}) {
  const safeSqft = Math.max(250, Number(sqft) || 1500);
  const safeYear = Math.max(1800, Math.min(2030, Math.round(Number(year_built) || 1985)));
  const notes = String(inspection_notes || '').trim();

  const redFlags = [];
  const bucketAdders = {
    kitchen_and_appliances: 0,
    bathrooms: 0,
    flooring_and_paint: 0,
    roof_and_exterior: 0,
    hvac_plumbing_electrical: 0,
    windows_doors_misc: 0,
  };
  const affectedBuckets = new Set();

  let maxTierRank =
    safeYear < 1960 ? SEVERITY_RANK.light_moderate :
    safeYear > 2012 && !notes ? SEVERITY_RANK.cosmetic :
    SEVERITY_RANK.light_moderate;

  // Check turnkey signals when no severe notes are present
  const isTurnkeySignal =
    /\b(turnkey|newly\s+renovated|fully\s+remodeled|brand\s+new\s+roof\s+and\s+hvac|move[- ]in\s+ready)\b/i.test(
      notes
    );

  for (const rule of HAZARD_RULES) {
    if (rule.pattern.test(notes)) {
      redFlags.push(rule.flag);
      bucketAdders[rule.bucket] = (bucketAdders[rule.bucket] || 0) + rule.extraCost;
      affectedBuckets.add(rule.bucket);
      if (SEVERITY_RANK[rule.severity] > maxTierRank) {
        maxTierRank = SEVERITY_RANK[rule.severity];
      }
    }
  }

  // Statutory / vintage property disclosures
  if (safeYear < 1978) {
    redFlags.push(`Pre-1978 build (${safeYear}) — Lead-Based Paint disclosure & EPA RRP safe-work rules apply`);
  }
  if (safeYear < 1965 && !affectedBuckets.has('hvac_plumbing_electrical')) {
    redFlags.push(`Vintage mechanicals (${safeYear}) — Scope sewer camera lateral & main electrical service panel`);
  }

  if (/dated\s+kitchen|original\s+cabinets|formica|missing\s+appliances/i.test(notes)) {
    affectedBuckets.add('kitchen_and_appliances');
    maxTierRank = Math.max(maxTierRank, SEVERITY_RANK.light_moderate);
  }
  if (/dated\s+bath|cracked\s+tub|tile\s+surround|vanity\s+rot/i.test(notes)) {
    affectedBuckets.add('bathrooms');
    maxTierRank = Math.max(maxTierRank, SEVERITY_RANK.light_moderate);
  }

  let recommendedTier =
    maxTierRank >= 4 ? 'structural' :
    maxTierRank === 3 ? 'heavy_gut' :
    maxTierRank === 2 ? 'light_moderate' :
    'cosmetic';

  let overallCondition = TIER_TO_DEFAULT_CONDITION[recommendedTier];
  if (isTurnkeySignal && maxTierRank <= 2 && affectedBuckets.size === 0) {
    recommendedTier = 'cosmetic';
    overallCondition = 'turnkey';
  }

  const baseBreakdown = computeRehabBreakdown({
    sqft: safeSqft,
    year_built: safeYear,
    rehab_tier: recommendedTier,
  });

  const li = baseBreakdown.line_items;
  const rawTrades = [
    {
      key: 'kitchen_and_appliances',
      trade: 'Kitchen & Appliances',
      estimated_cost: round0(li.kitchen_and_appliances + (overallCondition === 'turnkey' ? -li.kitchen_and_appliances * 0.35 : 0)),
      condition:
        recommendedTier === 'structural' || recommendedTier === 'heavy_gut' ? 'poor' :
        affectedBuckets.has('kitchen_and_appliances') ? 'fair' :
        overallCondition === 'turnkey' ? 'good' : 'fair',
      notes:
        recommendedTier === 'heavy_gut' || recommendedTier === 'structural'
          ? 'Full shaker cabinetry, quartz countertops, sink/disposal, and stainless appliance package'
          : 'Cabinet hardware/refinish, counters, faucet, and appliance refresh',
    },
    {
      key: 'bathrooms',
      trade: 'Bathrooms',
      estimated_cost: round0(li.bathrooms + (overallCondition === 'turnkey' ? -li.bathrooms * 0.35 : 0)),
      condition:
        recommendedTier === 'structural' || recommendedTier === 'heavy_gut' ? 'poor' :
        affectedBuckets.has('bathrooms') ? 'fair' :
        overallCondition === 'turnkey' ? 'good' : 'fair',
      notes:
        recommendedTier === 'heavy_gut' || recommendedTier === 'structural'
          ? 'Tub/shower tile surround, vanities, toilets, GFCI & plumbing trim-out'
          : 'Vanity tops, mirrors, lighting, regrout/caulk, and fixture update',
    },
    {
      key: 'flooring_and_paint',
      trade: 'Flooring & Interior Paint',
      estimated_cost: round0(li.flooring_and_paint + bucketAdders.flooring_and_paint * 0.5),
      condition:
        bucketAdders.flooring_and_paint > 0 ? 'poor' :
        overallCondition === 'turnkey' ? 'good' : 'fair',
      notes: 'Waterproof LVP throughout main living areas, bedrooms, baseboards, and full interior paint',
    },
    {
      key: 'roof_and_exterior',
      trade: 'Roof & Exterior Envelope',
      estimated_cost: round0(li.roof_and_exterior + bucketAdders.roof_and_exterior * 0.6),
      condition:
        bucketAdders.roof_and_exterior >= 8000 ? 'critical' :
        bucketAdders.roof_and_exterior > 0 || recommendedTier === 'heavy_gut' ? 'poor' :
        overallCondition === 'turnkey' ? 'good' : 'fair',
      notes:
        bucketAdders.roof_and_exterior > 0
          ? 'Architectural shingle / underlayment replacement, fascia/soffit repair, and exterior seal'
          : 'Roof tune-up, flashing boot check, pressure wash, and curb-appeal landscaping',
    },
    {
      key: 'hvac_plumbing_electrical',
      trade: 'HVAC, Plumbing & Electrical',
      estimated_cost: round0(li.hvac_plumbing_electrical + bucketAdders.hvac_plumbing_electrical * 0.6),
      condition:
        bucketAdders.hvac_plumbing_electrical >= 6500 ? 'critical' :
        bucketAdders.hvac_plumbing_electrical > 0 || recommendedTier === 'heavy_gut' ? 'poor' :
        overallCondition === 'turnkey' ? 'good' : 'fair',
      notes:
        bucketAdders.hvac_plumbing_electrical > 0
          ? '200A panel / wiring remediation, supply/drain plumbing repairs, and HVAC condenser/handler'
          : 'HVAC service & duct clean, GFCI/AFCI safety updates, angle stops, and water heater check',
    },
    {
      key: 'windows_doors_misc',
      trade: 'Windows, Doors & Structural',
      estimated_cost: round0(li.windows_doors_misc + bucketAdders.windows_doors_misc * 0.75),
      condition:
        bucketAdders.windows_doors_misc >= 10000 ? 'critical' :
        bucketAdders.windows_doors_misc > 0 ? 'poor' :
        overallCondition === 'turnkey' ? 'good' : 'fair',
      notes:
        bucketAdders.windows_doors_misc >= 10000
          ? 'Engineered foundation piering / structural framing repairs, permits, and window/door package'
          : 'Entry hardware, damaged window panes, drywall patching, permits, and dumpsters',
    },
  ];

  const netSubtotal = rawTrades.reduce((sum, t) => sum + Math.max(0, t.estimated_cost), 0);
  const contingencyCost = round0(netSubtotal * 0.10);
  const totalEstimatedRehab = netSubtotal + contingencyCost;

  const tradeBreakdown = [
    ...rawTrades.map(({ trade, condition, estimated_cost, notes: tradeNotes }) => ({
      trade,
      condition,
      estimated_cost: Math.max(0, estimated_cost),
      notes: tradeNotes,
    })),
    {
      trade: 'Contingency Reserve (10%)',
      condition: maxTierRank >= 3 ? 'poor' : 'fair',
      estimated_cost: contingencyCost,
      notes: '10% institutional reserve for hidden behind-wall / municipal inspection items',
    },
  ];

  const meta = CONDITION_TO_META[overallCondition] || CONDITION_TO_META.dated_livable;

  return {
    property_address,
    sqft: safeSqft,
    year_built: safeYear,
    overall_condition: overallCondition,
    condition_grade: meta.grade,
    recommended_rehab_tier: recommendedTier,
    total_estimated_rehab: totalEstimatedRehab,
    cost_per_sqft: round2(totalEstimatedRehab / safeSqft),
    red_flags: redFlags,
    trade_breakdown: tradeBreakdown,
    image_count,
    citations: [],
    mode: 'deterministic_estimator',
  };
}

function extractResponseTextFromPerplexity(respData) {
  if (!respData || typeof respData !== 'object') return '';
  if (typeof respData.output_text === 'string' && respData.output_text.trim()) {
    return respData.output_text.trim();
  }
  if (Array.isArray(respData.output)) {
    const parts = [];
    for (const item of respData.output) {
      if (item?.type === 'message' && Array.isArray(item.content)) {
        for (const c of item.content) {
          if ((c?.type === 'output_text' || c?.type === 'text') && typeof c.text === 'string') {
            parts.push(c.text);
          }
        }
      }
    }
    if (parts.length > 0) return parts.join('\n').trim();
  }
  const chatContent = respData.choices?.[0]?.message?.content;
  if (typeof chatContent === 'string') return chatContent.trim();
  return '';
}

function parseJsonObjectLoose(text) {
  if (!text || typeof text !== 'string') return null;
  let cleaned = text.trim();
  if (cleaned.startsWith('`')) {
    cleaned = cleaned.replace(/^`+(?:json)?\s*|\s*`+$/gi, '').trim();
  }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) {
    cleaned = cleaned.slice(start, end + 1);
  }
  try {
    const obj = JSON.parse(cleaned);
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
  } catch {
    return null;
  }
}

/**
 * Merge LLM multimodal / document Q&A JSON into the deterministic baseline so
 * every field type, sum invariant, and enum value is 100% guaranteed.
 */
function normalizeVisionReport(llmObj, baseline, { citations = [], mode = 'perplexity_multimodal' } = {}) {
  if (!llmObj || typeof llmObj !== 'object') return baseline;

  const condRaw = String(llmObj.overall_condition || '').toLowerCase().trim();
  const overall_condition = VALID_CONDITIONS.has(condRaw) ? condRaw : baseline.overall_condition;
  const meta = CONDITION_TO_META[overall_condition] || CONDITION_TO_META.dated_livable;

  const tierRaw = String(llmObj.recommended_rehab_tier || '').toLowerCase().trim();
  const recommended_rehab_tier = VALID_REHAB_TIERS.has(tierRaw) ? tierRaw : meta.tier;

  const llmFlags = Array.isArray(llmObj.red_flags)
    ? llmObj.red_flags.map((f) => String(f).trim()).filter(Boolean)
    : [];
  const mergedFlags = Array.from(new Set([...llmFlags, ...baseline.red_flags])).slice(0, 8);

  let trade_breakdown = baseline.trade_breakdown;
  if (Array.isArray(llmObj.trade_breakdown) && llmObj.trade_breakdown.length >= 3) {
    const sanitized = llmObj.trade_breakdown
      .map((item) => {
        const cond = String(item?.condition || 'fair').toLowerCase().trim();
        return {
          trade: String(item?.trade || 'General Rehab Scope').trim(),
          condition: VALID_TRADE_CONDITIONS.has(cond) ? cond : 'fair',
          estimated_cost: Math.max(0, round0(item?.estimated_cost)),
          notes: String(item?.notes || '').trim() || 'Inspector / contractor line-item estimate',
        };
      })
      .filter((t) => t.trade.length > 0);

    const sumTrades = sanitized.reduce((s, t) => s + t.estimated_cost, 0);
    if (sumTrades > 0) {
      trade_breakdown = sanitized;
    }
  }

  const total_estimated_rehab = trade_breakdown.reduce((sum, t) => sum + t.estimated_cost, 0);
  const cost_per_sqft = round2(total_estimated_rehab / baseline.sqft);

  return {
    property_address: baseline.property_address,
    sqft: baseline.sqft,
    year_built: baseline.year_built,
    overall_condition,
    condition_grade: meta.grade,
    recommended_rehab_tier,
    total_estimated_rehab,
    cost_per_sqft,
    red_flags: mergedFlags,
    trade_breakdown,
    image_count: baseline.image_count,
    citations: Array.isArray(citations) ? citations : [],
    mode,
  };
}

/**
 * Call Perplexity Multimodal `/v1/responses` (with `/chat/completions` fallback)
 * using Cookbook `input_image` + `input_file` parts when `PERPLEXITY_API_KEY` is configured.
 */
async function analyzeViaPerplexityMultimodal({
  apiKey,
  property_address,
  sqft,
  year_built,
  safeImageUrls,
  inspection_notes,
  httpPostFn = axios.post,
}) {
  const promptText = [
    `Inspect this residential investment property (${property_address}, ${sqft} sqft, built ${year_built}) and produce an itemized rehab & hazard scope.`,
    inspection_notes
      ? wrapUserData('inspection_notes', inspection_notes)
      : 'Analyze all provided walkthrough/listing images carefully for roof, exterior, kitchen, bath, flooring, mechanical, and structural condition.',
    'Return ONLY a valid JSON object matching this exact structure (no markdown fences):',
    JSON.stringify({
      overall_condition: 'turnkey | light_cosmetic | dated_livable | distressed_heavy | severe_structural',
      recommended_rehab_tier: 'cosmetic | light_moderate | heavy_gut | structural',
      red_flags: ['specific visible or documented property defects / hazards'],
      trade_breakdown: [
        {
          trade: 'Roof & Exterior Envelope',
          condition: 'good | fair | poor | critical',
          estimated_cost: 12000,
          notes: 'concise scope note',
        },
      ],
    }),
  ].join('\n\n');

  const contentParts = [{ type: 'input_text', text: promptText }];
  for (const imageUrl of safeImageUrls) {
    contentParts.push({ type: 'input_image', image_url: imageUrl });
  }
  if (inspection_notes && inspection_notes.trim()) {
    contentParts.push({
      type: 'input_file',
      filename: 'inspection_notes.txt',
      file_data: Buffer.from(inspection_notes, 'utf8').toString('base64'),
    });
  }

  const headers = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };

  // 1. Primary: Perplexity Agent API `/v1/responses` (Cookbook `image-analysis` + `file-attachment-qa`)
  try {
    const resp = await httpPostFn(
      PERPLEXITY_RESPONSES_URL,
      {
        model: DEFAULT_VISION_MODEL,
        instructions:
          'You are an institutional real-estate construction estimator and home-inspection analyst. Return strictly valid JSON.' +
          INJECTION_GUARDRAIL,
        input: [
          {
            type: 'message',
            role: 'user',
            content: contentParts,
          },
        ],
        max_output_tokens: 1400,
      },
      { headers, timeout: 25000 }
    );
    const rawText = extractResponseTextFromPerplexity(resp?.data);
    const parsed = parseJsonObjectLoose(rawText);
    if (parsed) {
      return {
        parsed,
        citations: resp?.data?.citations || [],
        mode: safeImageUrls.length > 0 ? 'perplexity_multimodal' : 'perplexity_document_qa',
      };
    }
  } catch {
    // Fall through to Sonar multimodal / chat completions fallback
  }

  // 2. Secondary: Perplexity `/chat/completions` (`sonar-pro`)
  const userMessageContent =
    safeImageUrls.length > 0
      ? [
          { type: 'text', text: promptText },
          ...safeImageUrls.map((url) => ({ type: 'image_url', image_url: { url } })),
        ]
      : promptText;

  const sonarResp = await httpPostFn(
    PERPLEXITY_SONAR_URL,
    {
      model: process.env.PERPLEXITY_MODEL || 'sonar-pro',
      messages: [
        {
          role: 'system',
          content:
            'You are an institutional real-estate construction estimator and home-inspection analyst. Return strictly valid JSON.' +
            INJECTION_GUARDRAIL,
        },
        { role: 'user', content: userMessageContent },
      ],
      temperature: 0.1,
    },
    { headers, timeout: 25000 }
  );

  const rawText = extractResponseTextFromPerplexity(sonarResp?.data);
  const parsed = parseJsonObjectLoose(rawText);
  return {
    parsed,
    citations: sonarResp?.data?.citations || [],
    mode: safeImageUrls.length > 0 ? 'perplexity_multimodal' : 'perplexity_document_qa',
  };
}

async function executeVisionRehabAnalyzer(input = {}, overrides = null) {
  const opts = { ...(testRuntimeOverrides || {}), ...(overrides || {}) };
  const property_address = String(input.property_address || 'Subject Property').trim();
  const sqft = Math.max(250, Number(input.sqft) || 1500);
  const year_built = Math.max(1800, Math.min(2030, Math.round(Number(input.year_built) || 1985)));
  const inspection_notes = input.inspection_notes ? String(input.inspection_notes) : '';

  // Strictly validate all supplied image URLs via SSRF guard BEFORE any network call
  const safeImageUrls = await assertSafeImageUrls(input.image_urls || [], {
    urlValidatorFn: opts.urlValidatorFn,
  });

  const baseline = buildDeterministicVisionRehabReport({
    property_address,
    sqft,
    year_built,
    inspection_notes,
    image_count: safeImageUrls.length,
  });

  const apiKey = opts.apiKey !== undefined ? opts.apiKey : getPerplexityApiKey();
  let report = baseline;

  if (apiKey && (safeImageUrls.length > 0 || inspection_notes.trim().length > 0)) {
    try {
      const live = await analyzeViaPerplexityMultimodal({
        apiKey,
        property_address,
        sqft,
        year_built,
        safeImageUrls,
        inspection_notes,
        httpPostFn: opts.httpPostFn || axios.post,
      });
      if (live && live.parsed) {
        report = normalizeVisionReport(live.parsed, baseline, {
          citations: live.citations,
          mode: live.mode,
        });
      }
    } catch {
      // Fall back cleanly to deterministic estimator if upstream API fails
      report = baseline;
    }
  }

  const tierLabelMap = {
    cosmetic: 'Cosmetic',
    light_moderate: 'Light-Moderate',
    heavy_gut: 'Heavy Gut',
    structural: 'Structural Gut',
  };
  const tierLabel = tierLabelMap[report.recommended_rehab_tier] || report.recommended_rehab_tier;

  emitAgentArtifact({
    kind: 'vision_rehab_report',
    title: `Vision & Inspection Rehab Scope — ${report.property_address}`,
    subtitle: `Grade ${report.condition_grade} (${tierLabel}) · Est. $${report.total_estimated_rehab.toLocaleString()} ($${report.cost_per_sqft}/sqft) · ${report.red_flags.length} Red Flag${report.red_flags.length === 1 ? '' : 's'}`,
    data: report,
  });

  return report;
}

const inputSchema = z.object({
  property_address: z.string().describe('Subject property street address, city, state, ZIP.'),
  sqft: z
    .number()
    .positive()
    .default(1500)
    .describe('Living area square footage (default 1500).'),
  year_built: z
    .number()
    .int()
    .min(1800)
    .max(2030)
    .default(1985)
    .describe('Year property was built (default 1985; flags pre-1978 lead paint & vintage mechanicals).'),
  image_urls: z
    .array(z.string())
    .max(6)
    .optional()
    .describe('Optional array of up to 6 public https:// property listing or walkthrough photo URLs.'),
  inspection_notes: z
    .string()
    .optional()
    .describe(
      'Optional text pasted from a home inspection report, seller property disclosure, walkthrough checklist, or contractor bid.'
    ),
});

const visionRehabAnalyzer = betaZodTool({
  name: 'vision_rehab_analyzer',
  description:
    'Analyze property condition, red-flag hazards, and itemized trade-by-trade rehab costs from up to 6 public https:// walkthrough/listing photos (`image_urls`) and/or pasted inspection report / seller disclosure / contractor bid text (`inspection_notes`). Uses Perplexity multimodal vision & document Q&A when PERPLEXITY_API_KEY is configured plus deterministic rehab math, and renders a Vision Rehab Report card with 1-click handoff to 5-Strategy Underwriting.',
  inputSchema,
  run: async (input) => {
    const report = await executeVisionRehabAnalyzer(input);
    return [{ type: 'text', text: JSON.stringify(report, null, 2) }];
  },
});

module.exports = {
  visionRehabAnalyzer,
  executeVisionRehabAnalyzer,
  setVisionRehabTestOverrides,
  validateVisionImageUrl,
  assertSafeImageUrls,
  buildDeterministicVisionRehabReport,
  normalizeVisionReport,
};
