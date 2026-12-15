/**
 * deal_memo_generator — Institutional 3-Option Seller Anchor & Cash-Buyer Dispo Packet Generator.
 *
 * Adapts the Perplexity Cookbook `structured-outputs` pattern (`response_format` with
 * strict `json_schema` on `https://api.perplexity.ai/chat/completions`, `model: 'sonar'`,
 * 8s timeout) to AIWholesail's deterministic acquisitions & dispositions underwriting:
 *   1. Computes exact 3-option seller anchor pricing (`cash_close`, `novation_partner`,
 *      `creative_seller_finance`) + cash-buyer disposition numbers (`buyer_ask_price`,
 *      `projected_flip_profit`, `projected_buyer_roi_pct`, `gross_rent_yield_pct`).
 *   2. Enriches executive narrative, 3-option seller presentation script, cash-buyer
 *      blast headline, and submarket risks via Perplexity Sonar `json_schema` structured
 *      outputs + live web citations when `PERPLEXITY_API_KEY` is configured, falling back
 *      cleanly to deterministic institutional copy when offline or mocked so the tool
 *      NEVER throws.
 *   3. Emits `{ kind: 'deal_memo_card', title, subtitle, data }` down the live SSE stream.
 */

const axios = require('axios');
const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { emitAgentArtifact } = require('../context');
const { getPerplexityApiKey } = require('../modelRouter');
const { wrapUserData, INJECTION_GUARDRAIL } = require('../../llm-prompt-safety');

const PERPLEXITY_CHAT_URL =
  process.env.PERPLEXITY_SONAR_URL || 'https://api.perplexity.ai/chat/completions';
const PERPLEXITY_STRUCTURED_MODEL = 'sonar';
const PERPLEXITY_TIMEOUT_MS = 8000;

const DEAL_MEMO_NARRATIVE_SCHEMA = {
  type: 'object',
  properties: {
    executive_summary: { type: 'string' },
    seller_pitch_script: { type: 'string' },
    buyer_blast_headline: { type: 'string' },
    key_risks: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: [
    'executive_summary',
    'seller_pitch_script',
    'buyer_blast_headline',
    'key_risks',
  ],
  additionalProperties: false,
};

let testRuntimeOverrides = null;

function setDealMemoTestOverrides(overrides = null) {
  testRuntimeOverrides = overrides;
}

function round0(n) {
  return Math.round(Number(n) || 0);
}

function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

function formatUsd(n) {
  const num = round0(n);
  return num < 0 ? `-$${Math.abs(num).toLocaleString('en-US')}` : `$${num.toLocaleString('en-US')}`;
}

/**
 * Strip non-institutional pictographs/emojis if an upstream model includes any.
 */
function stripEmojis(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function sanitizeUntrustedString(val) {
  if (val == null) return '';
  return String(val).replace(/<\/\s*user_data\s*>/gi, '[redacted]').trim();
}

/**
 * Compute deterministic 3-Option Seller Anchor Math + Cash-Buyer Dispo Numbers.
 */
function computeDealMemoNumbers(input = {}) {
  const property_address =
    sanitizeUntrustedString(input.property_address) || 'Subject Property';
  const arv = Math.max(0, round0(input.arv));

  const rehab =
    input.estimated_rehab !== undefined &&
    input.estimated_rehab !== null &&
    !Number.isNaN(Number(input.estimated_rehab))
      ? Math.max(0, round0(input.estimated_rehab))
      : 35000;

  const assignmentFee =
    input.target_assignment_fee !== undefined &&
    input.target_assignment_fee !== null &&
    !Number.isNaN(Number(input.target_assignment_fee))
      ? Math.max(0, round0(input.target_assignment_fee))
      : 15000;

  const askingPrice =
    input.asking_price !== undefined &&
    input.asking_price !== null &&
    Number(input.asking_price) > 0
      ? round0(input.asking_price)
      : null;

  const estimatedRent =
    input.estimated_rent !== undefined &&
    input.estimated_rent !== null &&
    Number(input.estimated_rent) > 0
      ? round0(input.estimated_rent)
      : null;

  const existingLoanBalance =
    input.existing_loan_balance !== undefined &&
    input.existing_loan_balance !== null &&
    Number(input.existing_loan_balance) > 0
      ? round0(input.existing_loan_balance)
      : null;

  // Option 1: Fast As-Is Cash MAO
  const cash_mao = Math.max(0, Math.round(arv * 0.70 - rehab - assignmentFee));

  // Option 2: Net Novation / Retail Partner Price
  const novation_price = Math.max(
    0,
    Math.round(arv * 0.84 - rehab - Math.round(assignmentFee * 0.75))
  );

  // Option 3: Creative / Seller-Carry / Sub-To Price
  const creative_price = Math.round(askingPrice || arv * 0.88);
  const creative_down_payment = Math.round(creative_price * 0.10);
  const creative_financed_balance = Math.max(0, creative_price - creative_down_payment);
  const creative_monthly_io = Math.round((creative_financed_balance * 0.045) / 12);

  // Cash Buyer Dispo Pricing
  const buyer_ask_price = cash_mao + assignmentFee;
  const projected_flip_profit = Math.round(arv - buyer_ask_price - rehab - arv * 0.09);
  const total_buyer_basis = buyer_ask_price + rehab;
  const projected_buyer_roi_pct =
    total_buyer_basis > 0 ? round1((projected_flip_profit / total_buyer_basis) * 100) : 0;

  const gross_rent_yield_pct =
    estimatedRent && total_buyer_basis > 0
      ? round1(((estimatedRent * 12) / total_buyer_basis) * 100)
      : null;

  const novationUpside = Math.max(0, novation_price - cash_mao);

  const creativeTermsSummary =
    existingLoanBalance && existingLoanBalance < creative_price
      ? `10% down (${formatUsd(creative_down_payment)}), Subject-To / wrap of existing ${formatUsd(existingLoanBalance)} debt + seller-carry note at 4.5% interest-only (${formatUsd(creative_monthly_io)}/mo blended), 7-year balloon.`
      : `10% down (${formatUsd(creative_down_payment)}), ${formatUsd(creative_financed_balance)} seller-carry note at 4.5% interest-only (${formatUsd(creative_monthly_io)}/mo passive income), 7-year balloon.`;

  const seller_options = [
    {
      id: 'cash_close',
      label: 'Cash Close',
      offer_price: cash_mao,
      timeline: '7–14 days',
      terms_summary:
        'All-cash as-is purchase; zero seller repairs, zero real-estate commissions, and buyer covers standard closing costs.',
      best_for:
        'Immediate speed and certainty — walk away clean in 7–14 days with zero showings or repair liability.',
    },
    {
      id: 'novation_partner',
      label: 'Novation Partner',
      offer_price: novation_price,
      timeline: '30–45 days',
      terms_summary:
        'Net novation partnership tapping retail buyer financing (FHA/VA/Conventional) with zero out-of-pocket seller renovations or agent listing fees.',
      best_for:
        novationUpside > 0
          ? `Capturing +${formatUsd(novationUpside)} more net proceeds than an immediate cash close when a 30–45 day window works.`
          : 'Tapping retail buyer financing for higher net proceeds on a 30–45 day timeline.',
    },
    {
      id: 'creative_seller_finance',
      label: 'Creative Seller Finance',
      offer_price: creative_price,
      timeline: '14–21 days (7-year balloon)',
      terms_summary: creativeTermsSummary,
      best_for:
        'Achieving full headline price, steady monthly interest income, and installment-sale capital gains deferral.',
    },
  ];

  return {
    property_address,
    asking_price: askingPrice,
    arv,
    estimated_rehab: rehab,
    estimated_rent: estimatedRent,
    target_assignment_fee: assignmentFee,
    existing_loan_balance: existingLoanBalance,
    cash_mao,
    novation_price,
    creative_price,
    creative_down_payment,
    creative_financed_balance,
    creative_monthly_io,
    buyer_ask_price,
    projected_flip_profit,
    projected_buyer_roi_pct,
    gross_rent_yield_pct,
    seller_options,
  };
}

function buildBuyerBlastCopy({ numbers, headline, property_highlights }) {
  const highlightsLine = property_highlights
    ? `Highlights: ${property_highlights}`
    : 'Highlights: Value-add single-family / residential investment with clear value-creation spread';

  const lines = [
    `[OFF-MARKET DISPOSITION] ${headline}`,
    `Property: ${numbers.property_address}`,
    highlightsLine,
    `Assignment Ask Price: ${formatUsd(numbers.buyer_ask_price)} (Cash or Hard Money Only)`,
    `Estimated ARV: ${formatUsd(numbers.arv)} | Est. Rehab: ${formatUsd(numbers.estimated_rehab)}`,
    `Projected Net Flip Profit: ${formatUsd(numbers.projected_flip_profit)} (${numbers.projected_buyer_roi_pct}% Buyer ROI after 9% resale/holding friction)`,
  ];

  if (numbers.estimated_rent && numbers.gross_rent_yield_pct !== null) {
    lines.push(
      `Projected Market Rent: ${formatUsd(numbers.estimated_rent)}/mo (${numbers.gross_rent_yield_pct}% Gross Yield on all-in basis)`
    );
  }

  lines.push(
    'Terms: Sold strictly As-Is via wholesale assignment. $5,000 non-refundable EMD at clear title, buyer pays closing costs, 7–14 day close. Reply with Proof of Funds for walkthrough access.'
  );

  return lines.join('\n');
}

function buildMarkdownMemo({
  numbers,
  executive_summary,
  seller_pitch_script,
  buyer_blast_copy,
  key_risks,
  citations,
  mode,
  seller_pain_point,
  property_highlights,
}) {
  const sections = [
    `# Institutional Deal Memo & 3-Option Offer Packet — ${numbers.property_address}`,
    `**Underwriting Mode:** \`${mode}\` · **Target Assignment Fee:** ${formatUsd(numbers.target_assignment_fee)}`,
    '## Executive Summary',
    executive_summary,
  ];

  if (seller_pain_point || property_highlights) {
    const contextBullets = [];
    if (property_highlights) contextBullets.push(`- **Property Profile:** ${property_highlights}`);
    if (seller_pain_point) contextBullets.push(`- **Seller Motivation / Situation:** ${seller_pain_point}`);
    sections.push('## Subject Context\n\n' + contextBullets.join('\n'));
  }

  const econRows = [
    '| Metric | Value | Notes |',
    '|---|---|---|',
    `| Estimated ARV | ${formatUsd(numbers.arv)} | Post-renovation retail exit benchmark |`,
    `| Estimated Rehab Budget | ${formatUsd(numbers.estimated_rehab)} | Turnkey renovation scope |`,
    `| Option 1 Cash MAO (Seller Lock-Up) | ${formatUsd(numbers.cash_mao)} | 70% ARV less rehab & ${formatUsd(numbers.target_assignment_fee)} assignment fee |`,
    `| Cash-Buyer Dispo Ask | ${formatUsd(numbers.buyer_ask_price)} | 70% ARV less rehab (leaves full spread for flipper) |`,
    `| Projected Buyer Net Flip Profit | ${formatUsd(numbers.projected_flip_profit)} | Net of 9% resale commissions, closing & holding costs |`,
    `| Projected Buyer ROI | ${numbers.projected_buyer_roi_pct}% | Net flip profit / (${formatUsd(numbers.buyer_ask_price)} + ${formatUsd(numbers.estimated_rehab)}) basis |`,
  ];

  if (numbers.gross_rent_yield_pct !== null && numbers.estimated_rent) {
    econRows.push(
      `| Gross Rent Yield | ${numbers.gross_rent_yield_pct}% | ${formatUsd(numbers.estimated_rent)}/mo annualized over all-in basis |`
    );
  }
  if (numbers.asking_price) {
    econRows.push(
      `| Seller Asking Price | ${formatUsd(numbers.asking_price)} | Anchor baseline for creative seller-carry structure |`
    );
  }
  if (numbers.existing_loan_balance) {
    econRows.push(
      `| Existing Debt Balance | ${formatUsd(numbers.existing_loan_balance)} | Candidate for Subject-To / wrap structure |`
    );
  }

  sections.push('## Deal Economics & Dispositions Summary\n\n' + econRows.join('\n'));

  const optionRows = [
    '| Option | Offer Price | Close Timeline | Terms Summary | Best For |',
    '|---|---|---|---|---|',
    ...numbers.seller_options.map(
      (opt) =>
        `| **${opt.label}** | ${formatUsd(opt.offer_price)} | ${opt.timeline} | ${opt.terms_summary.replace(/\|/g, '/')} | ${opt.best_for.replace(/\|/g, '/')} |`
    ),
  ];

  sections.push('## 3-Option Seller Anchor Matrix\n\n' + optionRows.join('\n'));
  sections.push('## Seller 3-Option Presentation Script\n\n' + seller_pitch_script);
  sections.push('## Cash-Buyer Disposition Blast\n\n```text\n' + buyer_blast_copy + '\n```');

  if (Array.isArray(key_risks) && key_risks.length > 0) {
    sections.push(
      '## Key Underwriting Risks & Diligence Checklist\n\n' +
        key_risks.map((r) => `- ${r}`).join('\n')
    );
  }

  if (Array.isArray(citations) && citations.length > 0) {
    sections.push(
      '## Grounded Web Citations\n\n' +
        citations.map((url, idx) => `${idx + 1}. ${url}`).join('\n')
    );
  }

  return sections.join('\n\n') + '\n';
}

/**
 * Build deterministic institutional baseline copy so offline / fallback runs are crisp and complete.
 */
function buildDeterministicNarrative(numbers, { seller_pain_point = '', property_highlights = '' } = {}) {
  const motivationClause = seller_pain_point
    ? ` tailored to seller priority (${seller_pain_point})`
    : '';
  const rentClause =
    numbers.gross_rent_yield_pct !== null && numbers.estimated_rent
      ? ` Buy-and-hold / BRRRR buyers also capture an estimated ${numbers.gross_rent_yield_pct}% gross rent yield at ${formatUsd(numbers.estimated_rent)}/mo.`
      : '';

  const executive_summary =
    `Institutional 3-option acquisition and disposition structure for ${numbers.property_address}${motivationClause} anchored on a ${formatUsd(numbers.arv)} ARV and ${formatUsd(numbers.estimated_rehab)} renovation budget. ` +
    `Locking up at the ${formatUsd(numbers.cash_mao)} Cash MAO supports a ${formatUsd(numbers.target_assignment_fee)} wholesale assignment fee at a ${formatUsd(numbers.buyer_ask_price)} cash-buyer ask, leaving the end rehabber ${formatUsd(numbers.projected_flip_profit)} in projected net profit (${numbers.projected_buyer_roi_pct}% ROI after 9% resale/holding friction), while Novation (${formatUsd(numbers.novation_price)}) and Creative Seller Finance (${formatUsd(numbers.creative_price)}) protect conversion if the seller prioritizes net price over speed.${rentClause}`;

  const painOpener = seller_pain_point
    ? `Because you mentioned ${seller_pain_point}, rather than forcing a single take-it-or-leave-it number, our acquisitions desk prepared three side-by-side ways we can buy ${numbers.property_address} so you can pick whether speed, net walk-away cash, or full price matters most:`
    : `Rather than giving you a single take-it-or-leave-it offer on ${numbers.property_address}, our acquisitions desk underwrote three clear options so you can choose whether speed, net proceeds, or full headline price works best for you:`;

  const seller_pitch_script = [
    painOpener,
    `1. Option 1 — Fast Cash Close at ${formatUsd(numbers.cash_mao)}: We close in 7–14 days completely as-is. You make zero repairs, clean out nothing you want to leave behind, and pay zero agent commissions or closing fees.`,
    `2. Option 2 — Net Novation Partnership at ${formatUsd(numbers.novation_price)}: If you have 30–45 days, we partner with you to bring in a retail buyer's financing with zero out-of-pocket work from you, putting an extra ${formatUsd(Math.max(0, numbers.novation_price - numbers.cash_mao))} net in your pocket.`,
    `3. Option 3 — Creative Seller Finance at ${formatUsd(numbers.creative_price)}: We can pay your full ${formatUsd(numbers.creative_price)} price with ${formatUsd(numbers.creative_down_payment)} (10%) down at closing and ${formatUsd(numbers.creative_monthly_io)}/mo at 4.5% interest-only with a 7-year balloon${numbers.existing_loan_balance ? `, wrapping your existing ${formatUsd(numbers.existing_loan_balance)} balance seamlessly` : ''}. Which of those three paths feels closest to your goal?`,
  ].join('\n\n');

  const buyer_blast_headline = `${numbers.property_address} — Ask ${formatUsd(numbers.buyer_ask_price)} | ${formatUsd(numbers.arv)} ARV | +${formatUsd(numbers.projected_flip_profit)} Est. Net Profit (${numbers.projected_buyer_roi_pct}% ROI)`;

  const key_risks = [
    `Verify ${formatUsd(numbers.arv)} ARV against 3 closed renovated comps within 0.5 miles and 90–180 days (same bed/bath count and vintage).`,
    `Confirm ${formatUsd(numbers.estimated_rehab)} rehab budget during walkthrough — inspect roof age, HVAC compressor, electrical panel brand, and sewer lateral.`,
    numbers.existing_loan_balance
      ? `Order formal mortgage payoff & reinstatement statement on ${formatUsd(numbers.existing_loan_balance)} senior debt and review due-on-sale servicing protocol prior to Sub-To / wrap close.`
      : 'Run preliminary title commitment early to confirm clean marketable title, municipal utility balances, and zero unrecorded code liens.',
    property_highlights
      ? `Validate parcel square footage, permit history, and zoning representations (${property_highlights}) against county assessor records.`
      : 'Confirm HOA rental/flip restrictions (if applicable) and post-sale property tax reassessment impact on end-buyer holding costs.',
  ];

  return {
    executive_summary,
    seller_pitch_script,
    buyer_blast_headline,
    key_risks,
  };
}

function parseStructuredJsonContent(raw) {
  if (!raw) return null;
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw !== 'string') return null;

  let cleaned = raw.trim();
  if (cleaned.startsWith('`')) {
    cleaned = cleaned.replace(/^`+(?:json)?\s*|\s*`+$/gi, '').trim();
  }
  const first = cleaned.indexOf('{');
  const last = cleaned.lastIndexOf('}');
  if (first >= 0 && last > first) {
    cleaned = cleaned.slice(first, last + 1);
  }
  try {
    const parsed = JSON.parse(cleaned);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Call Perplexity `/chat/completions` (`model: 'sonar'`, 8s timeout) with strict
 * `response_format: { type: 'json_schema', json_schema: { name: 'deal_memo_narrative', schema } }`.
 */
async function fetchPerplexityDealNarrative({
  apiKey,
  numbers,
  seller_pain_point,
  property_highlights,
  httpPostFn = axios.post,
}) {
  const userFacts = {
    property_address: numbers.property_address,
    asking_price: numbers.asking_price,
    arv: numbers.arv,
    estimated_rehab: numbers.estimated_rehab,
    target_assignment_fee: numbers.target_assignment_fee,
    cash_mao_offer: numbers.cash_mao,
    novation_partner_offer: numbers.novation_price,
    creative_seller_finance_offer: numbers.creative_price,
    creative_down_payment_10pct: numbers.creative_down_payment,
    creative_monthly_io_4_5pct: numbers.creative_monthly_io,
    existing_loan_balance: numbers.existing_loan_balance,
    buyer_ask_price: numbers.buyer_ask_price,
    projected_flip_profit: numbers.projected_flip_profit,
    projected_buyer_roi_pct: numbers.projected_buyer_roi_pct,
    gross_rent_yield_pct: numbers.gross_rent_yield_pct,
    seller_pain_point: seller_pain_point || null,
    property_highlights: property_highlights || null,
  };

  const prompt = [
    'Generate an institutional real-estate acquisition & disposition narrative strictly matching the JSON schema for this underwritten deal.',
    'Use the exact dollar figures provided below (never alter the deterministic offer prices, ARV, rehab, or buyer ask), incorporate submarket context where available, and use ZERO emojis.',
    wrapUserData('deal_inputs', userFacts),
  ].join('\n\n');

  const body = {
    model: PERPLEXITY_STRUCTURED_MODEL,
    messages: [
      {
        role: 'system',
        content:
          'You are an institutional real-estate acquisitions and dispositions desk. Write crisp, persuasive, zero-emoji investment narratives grounded in the provided deal numbers and local market context. Return strictly valid JSON conforming to deal_memo_narrative.' +
          INJECTION_GUARDRAIL,
      },
      {
        role: 'user',
        content: prompt,
      },
    ],
    temperature: 0.1,
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'deal_memo_narrative',
        schema: DEAL_MEMO_NARRATIVE_SCHEMA,
      },
    },
  };

  const resp = await httpPostFn(PERPLEXITY_CHAT_URL, body, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    timeout: PERPLEXITY_TIMEOUT_MS,
  });

  const rawContent = resp?.data?.choices?.[0]?.message?.content;
  const parsed = parseStructuredJsonContent(rawContent);
  if (!parsed) return null;

  const citations = Array.isArray(resp?.data?.citations)
    ? resp.data.citations.map((c) => String(c).trim()).filter(Boolean)
    : [];

  return { parsed, citations };
}

async function executeDealMemoGenerator(input = {}, overrides = null) {
  const opts = { ...(testRuntimeOverrides || {}), ...(overrides || {}) };
  const seller_pain_point = sanitizeUntrustedString(input.seller_pain_point);
  const property_highlights = sanitizeUntrustedString(input.property_highlights);

  const numbers = computeDealMemoNumbers(input);
  const fallbackNarrative = buildDeterministicNarrative(numbers, {
    seller_pain_point,
    property_highlights,
  });

  let executive_summary = fallbackNarrative.executive_summary;
  let seller_pitch_script = fallbackNarrative.seller_pitch_script;
  let buyer_blast_headline = fallbackNarrative.buyer_blast_headline;
  let key_risks = fallbackNarrative.key_risks;
  let citations = [];
  let mode = 'deterministic_institutional';

  const apiKey = opts.apiKey !== undefined ? opts.apiKey : getPerplexityApiKey();
  if (apiKey && !opts.disableLivePerplexity) {
    try {
      const live = await fetchPerplexityDealNarrative({
        apiKey,
        numbers,
        seller_pain_point,
        property_highlights,
        httpPostFn: opts.httpPostFn || axios.post,
      });

      if (live && live.parsed) {
        const execClean = stripEmojis(live.parsed.executive_summary);
        const pitchClean = stripEmojis(live.parsed.seller_pitch_script);
        const headlineClean = stripEmojis(live.parsed.buyer_blast_headline);
        const risksClean = Array.isArray(live.parsed.key_risks)
          ? live.parsed.key_risks.map((r) => stripEmojis(String(r))).filter(Boolean).slice(0, 6)
          : [];

        if (execClean && pitchClean && headlineClean) {
          executive_summary = execClean;
          seller_pitch_script = pitchClean;
          buyer_blast_headline = headlineClean;
          if (risksClean.length > 0) key_risks = risksClean;
          citations = live.citations;
          mode = 'perplexity_structured_json';
        }
      }
    } catch {
      // Never throw — cleanly retain deterministic institutional copy when offline, timed out, or mocked
      mode = 'deterministic_institutional';
    }
  }

  const buyer_blast_copy = buildBuyerBlastCopy({
    numbers,
    headline: buyer_blast_headline,
    property_highlights,
  });

  const markdown_memo = buildMarkdownMemo({
    numbers,
    executive_summary,
    seller_pitch_script,
    buyer_blast_copy,
    key_risks,
    citations,
    mode,
    seller_pain_point,
    property_highlights,
  });

  const data = {
    property_address: numbers.property_address,
    arv: numbers.arv,
    estimated_rehab: numbers.estimated_rehab,
    target_assignment_fee: numbers.target_assignment_fee,
    buyer_ask_price: numbers.buyer_ask_price,
    projected_flip_profit: numbers.projected_flip_profit,
    projected_buyer_roi_pct: numbers.projected_buyer_roi_pct,
    gross_rent_yield_pct: numbers.gross_rent_yield_pct,
    executive_summary,
    seller_options: numbers.seller_options,
    seller_pitch_script,
    buyer_blast_copy,
    markdown_memo,
    key_risks,
    citations,
    mode,
  };

  emitAgentArtifact({
    kind: 'deal_memo_card',
    title: `3-Option Offer & Dispo Packet — ${numbers.property_address}`,
    subtitle: `Cash MAO ${formatUsd(numbers.cash_mao)} · Dispo Ask ${formatUsd(numbers.buyer_ask_price)} · Flip Profit ${formatUsd(numbers.projected_flip_profit)} (${numbers.projected_buyer_roi_pct}% ROI)`,
    data,
  });

  return data;
}

// Perplexity-safe Zod schema: NO regex lookaheads, NO .email()/.url() format validators,
// NO .positive() exclusiveMinimum, and NO .int() MAX_SAFE_INTEGER bounds.
const inputSchema = z.object({
  property_address: z.string().describe('Full property street address, city, state, ZIP'),
  asking_price: z.number().optional().describe('Seller asking or list price in USD'),
  arv: z.number().describe('Estimated After-Repair Value (ARV) in USD'),
  estimated_rehab: z.number().optional().describe('Estimated rehab budget in USD (default 35000)'),
  estimated_rent: z.number().optional().describe('Projected monthly market rent in USD'),
  target_assignment_fee: z.number().optional().describe('Target wholesale assignment fee in USD (default 15000)'),
  existing_loan_balance: z.number().optional().describe('Optional existing mortgage balance for Subject-To / Seller Carry'),
  seller_pain_point: z.string().optional().describe('Seller motivation e.g. inherited probate, tired landlord, speed/certainty'),
  property_highlights: z.string().optional().describe('Beds/baths/sqft, lot size, zoning or value-add highlights'),
});

const dealMemoGenerator = betaZodTool({
  name: 'deal_memo_generator',
  description:
    'Generate an institutional 3-Option Seller Anchor Offer & Cash-Buyer Disposition Packet (`deal_memo_card`) for a property. Deterministically calculates Option 1 Fast Cash MAO (70% rule), Option 2 Net Novation Partner Price, Option 3 Creative Seller-Finance / Sub-To Offer (10% down, 4.5% IO, 7-yr balloon), plus Cash-Buyer Dispo Ask, Projected Flip Profit, Buyer ROI %, Gross Rent Yield %, Seller Presentation Script, Cash-Buyer Blast Copy, and downloadable Markdown Investment Memo.',
  inputSchema,
  run: async (input) => {
    const result = await executeDealMemoGenerator(input);
    return [{ type: 'text', text: JSON.stringify(result, null, 2) }];
  },
});

module.exports = {
  dealMemoGenerator,
  executeDealMemoGenerator,
  computeDealMemoNumbers,
  buildDeterministicNarrative,
  setDealMemoTestOverrides,
  DEAL_MEMO_NARRATIVE_SCHEMA,
};
