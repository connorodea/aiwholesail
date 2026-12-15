/**
 * batch_lead_enrichment — Bounded-Concurrency Batch Property & LLC Veil Enrichment Tool.
 *
 * Adapts the Perplexity Cookbook `batch-api-company-enrichment` architecture to
 * AIWholesail acquisitions & off-market due diligence:
 *   1. Deterministic <=64-byte UTF-8 `custom_id` generation (`row-001-...`) and
 *      Perplexity Batch API `/v1/responses` JSONL envelope builder (`buildBatchJsonlLines`).
 *   2. Accepts either an explicit `items` list (up to 20 property addresses and/or
 *      LLC/Corp/Trust owner names) OR `source: 'pipeline'` to enrich the authenticated
 *      investor's active PostgreSQL `leads` rows automatically.
 *   3. Runs bounded-concurrency (`concurrency = 4`) grounded entity/distress lookups
 *      via `queryPerplexityGrounded` (with strict `-` domain denylists, never mixed)
 *      plus deterministic Secretary-of-State & equity/distress fallback, joining all
 *      results back by `custom_id` so no input row is ever lost.
 *   4. Emits `{ kind: 'batch_enrichment_table', title, subtitle, data: { count, rows, csv_text } }`
 *      with ready-to-download RFC4180 `csv_text`.
 */

const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { query } = require('../../../config/database');
const { getAgentContext, requireAgentUser, emitAgentArtifact } = require('../context');
const { queryPerplexityGrounded } = require('../modelRouter');
const { wrapUserData, INJECTION_GUARDRAIL } = require('../../llm-prompt-safety');

const BATCH_MODEL = 'openai/gpt-5.6-sol';
const BATCH_URL = '/v1/responses';
const CUSTOM_ID_MAX_BYTES = 64;
const DEFAULT_CONCURRENCY = 4;
const MAX_BATCH_ITEMS = 20;

// Strict denylist only — never mix allowlist and `-` denylist per Perplexity Cookbook rules.
const ENRICHMENT_DOMAIN_FILTER = ['-pinterest.com', '-reddit.com', '-tiktok.com'];

const STATE_SOS_PORTALS = {
  AL: 'https://arc-sos.state.al.us/CGI/CORPNAME.MBR/INPUT',
  AZ: 'https://ecorp.azcc.gov/EntitySearch/Index',
  CA: 'https://bizfileonline.sos.ca.gov/search/business',
  CO: 'https://www.sos.state.co.us/biz/BusinessEntityCriteriaExt.do',
  FL: 'https://search.sunbiz.org/Inquiry/CorporationSearch/ByName',
  GA: 'https://ecorp.sos.ga.gov/BusinessSearch',
  IL: 'https://apps.ilsos.gov/businessentitysearch/',
  IN: 'https://bsd.sos.in.gov/publicbusinesssearch',
  MI: 'https://cofs.lara.state.mi.us/SearchApi/Search/Search',
  MO: 'https://bsd.sos.mo.gov/BusinessEntity/BESearch.aspx',
  NC: 'https://www.sosnc.gov/online_services/search/by_title/_Business_Registration',
  NV: 'https://esos.nv.gov/EntitySearch/OnlineEntitySearch',
  NY: 'https://apps.dos.ny.gov/publicInquiry/',
  OH: 'https://businesssearch.ohiosos.gov/',
  PA: 'https://file.dos.pa.gov/search/business',
  SC: 'https://businessfilings.sc.gov/BusinessFiling/Entity/Search',
  TN: 'https://tnbear.tn.gov/Ecommerce/FilingSearch.aspx',
  TX: 'https://mycpa.cpa.state.tx.us/coa/',
  UT: 'https://businessregistration.utah.gov/EntitySearch/OnlineEntitySearch',
  VA: 'https://cis.scc.virginia.gov/EntitySearch/Index',
  WA: 'https://ccfs.sos.wa.gov/#/BusinessSearch',
};

const CSV_COLUMNS = [
  'custom_id',
  'input',
  'property_address',
  'entity_or_owner',
  'likely_principal',
  'state_sos_portal',
  'distress_tags',
  'suggested_strategy',
  'confidence',
];

const BATCH_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    property_address: { type: 'string' },
    entity_or_owner: { type: 'string' },
    likely_principal: { type: 'string' },
    distress_tags: { type: 'array', items: { type: 'string' } },
    suggested_strategy: { type: 'string' },
    confidence: { type: 'string', enum: ['high', 'medium', 'baseline'] },
  },
  required: [
    'property_address',
    'entity_or_owner',
    'likely_principal',
    'distress_tags',
    'suggested_strategy',
    'confidence',
  ],
  additionalProperties: false,
};

let testRuntimeOverrides = null;

function setBatchEnrichmentTestOverrides(overrides = null) {
  testRuntimeOverrides = overrides;
}

/**
 * Truncate a UTF-8 string to at most `maxBytes` without splitting a multi-byte
 * codepoint on a byte boundary (mirrors Cookbook `encode('utf-8')[:budget].decode('utf-8', 'ignore')`).
 */
function truncateUtf8Bytes(str, maxBytes) {
  if (!str || maxBytes <= 0) return '';
  const buf = Buffer.from(String(str), 'utf8');
  if (buf.length <= maxBytes) return str;

  let end = maxBytes;
  // Walk back across UTF-8 continuation bytes (10xxxxxx = 0x80..0xBF)
  while (end > 0 && (buf[end] & 0xc0) === 0x80) {
    end -= 1;
  }
  return buf.subarray(0, end).toString('utf8');
}

/**
 * Build a unique, readable `custom_id` of at most 64 UTF-8 bytes: `row-001-desert-sun-llc`.
 */
function makeCustomId(index, rawLabel) {
  const slug =
    String(rawLabel || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'row';
  const prefix = `row-${String(index).padStart(3, '0')}-`;
  const budget = Math.max(1, CUSTOM_ID_MAX_BYTES - Buffer.byteLength(prefix, 'utf8'));
  return (prefix + truncateUtf8Bytes(slug, budget)).replace(/-+$/, '') || `row-${String(index).padStart(3, '0')}`;
}

const ENTITY_RE =
  /\b(llc|l\.l\.c\.|inc\.?|corp\.?|corporation|holdings|properties|investments|capital|ventures|partners|lp|l\.p\.|trust|trustee|estate|realty|group|enterprises|fund)\b/i;

const STREET_ADDRESS_RE =
  /\b\d{1,6}\s+[a-z0-9.'#-\s]{2,45}\b(st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|way|pl|place|cir|circle|pkwy|parkway|ter|terrace|trl|trail|hwy|highway)\b/i;

const US_STATE_CODES = new Set([
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA',
  'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD',
  'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ',
  'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC',
  'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY', 'DC',
]);

function detectStateCode(text, fallbackState = '') {
  const fb = String(fallbackState || '').trim().toUpperCase();
  if (US_STATE_CODES.has(fb)) return fb;

  const str = String(text || '');
  // Match ", AZ 85032" or " AZ 85032" or trailing ", TX"
  const zipMatch = str.match(/(?:,\s*|\s+)([A-Z]{2})\s+\d{5}(?:-\d{4})?\b/);
  if (zipMatch && US_STATE_CODES.has(zipMatch[1])) return zipMatch[1];

  const endMatch = str.toUpperCase().match(/(?:,\s*|\b)([A-Z]{2})(?:\s*$|\s*[—\-|])/);
  if (endMatch && US_STATE_CODES.has(endMatch[1])) return endMatch[1];

  return '';
}

function parseInputDescriptor(rawItem, index, defaultState = '') {
  if (rawItem && typeof rawItem === 'object') {
    const address = String(rawItem.address || rawItem.property_address || '').trim();
    const owner = String(rawItem.owner_name || rawItem.entity_or_owner || rawItem.owner || '').trim();
    const display =
      rawItem.input ||
      (address && owner ? `${address} — ${owner}` : address || owner || `Lead #${index}`);
    const state = detectStateCode(`${address} ${owner}`, rawItem.state || defaultState);
    return {
      custom_id: makeCustomId(index, display),
      input: String(display).trim(),
      address_hint: address,
      entity_hint: owner,
      state,
      price: rawItem.price != null ? Number(rawItem.price) : null,
      arv: rawItem.arv != null ? Number(rawItem.arv) : null,
      days_on_market: rawItem.days_on_market != null ? Number(rawItem.days_on_market) : null,
      notes: rawItem.notes ? String(rawItem.notes) : '',
      pipeline_status: rawItem.status ? String(rawItem.status) : null,
    };
  }

  const raw = String(rawItem || '').trim();
  const state = detectStateCode(raw, defaultState);

  // Split composite strings like "4512 E Cactus Rd, Phoenix, AZ 85032 — Desert Sun Holdings LLC"
  const parts = raw.split(/\s*(?:—|--|\||;)\s*/).filter(Boolean);
  let addressHint = '';
  let entityHint = '';

  if (parts.length >= 2) {
    for (const p of parts) {
      if (!addressHint && (STREET_ADDRESS_RE.test(p) || /^\d+\s+\S+/.test(p))) {
        addressHint = p;
      } else if (!entityHint && ENTITY_RE.test(p)) {
        entityHint = p;
      }
    }
    if (!addressHint) addressHint = parts[0];
    if (!entityHint) entityHint = parts.slice(1).join(' ');
  } else if (ENTITY_RE.test(raw) && !STREET_ADDRESS_RE.test(raw)) {
    entityHint = raw;
  } else if (STREET_ADDRESS_RE.test(raw) || /^\d+\s+[A-Za-z]/.test(raw)) {
    addressHint = raw;
  } else {
    entityHint = raw;
  }

  return {
    custom_id: makeCustomId(index, raw),
    input: raw,
    address_hint: addressHint,
    entity_hint: entityHint,
    state,
    price: null,
    arv: null,
    days_on_market: null,
    notes: '',
    pipeline_status: null,
  };
}

/**
 * Build Perplexity Batch API `/v1/responses` JSONL request objects (`custom_id`, `method`, `url`, `body`).
 */
function buildBatchJsonlLines(descriptors) {
  return descriptors.map((desc) => ({
    custom_id: desc.custom_id,
    method: 'POST',
    url: BATCH_URL,
    body: {
      model: BATCH_MODEL,
      instructions:
        'You are an institutional real-estate corporate-records and property-distress analyst. Confirm ownership, managing member / principal names, Secretary of State registration, and distress indicators via web search. Return ONLY a valid JSON object matching the schema.' +
        INJECTION_GUARDRAIL,
      input: wrapUserData('lead_item', {
        input: desc.input,
        address_hint: desc.address_hint || undefined,
        entity_hint: desc.entity_hint || undefined,
        state: desc.state || undefined,
      }),
      tools: [{ type: 'web_search' }],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'real_estate_lead_enrichment',
          schema: BATCH_RESPONSE_SCHEMA,
        },
      },
    },
  }));
}

/**
 * Parse JSON object from model prose/fences safely.
 */
function parseGroundedEnrichmentJson(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;
  let cleaned = rawText.trim();
  if (cleaned.startsWith('`')) {
    cleaned = cleaned.replace(/^`+(?:json)?\s*|\s*`+$/gi, '').trim();
  }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  try {
    const parsed = JSON.parse(cleaned);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Deterministic SOS + equity/distress enrichment fallback when offline or partial fields returned.
 */
function buildFallbackLeadEnrichment(desc) {
  const sosUrl =
    (desc.state && STATE_SOS_PORTALS[desc.state]) ||
    (desc.entity_hint
      ? `https://opencorporates.com/companies?q=${encodeURIComponent(desc.entity_hint)}`
      : 'https://opencorporates.com/');

  const isEntity = ENTITY_RE.test(desc.entity_hint || desc.input);
  const isTrustOrEstate = /\b(trust|trustee|estate|heirs|probate)\b/i.test(
    `${desc.entity_hint} ${desc.notes} ${desc.input}`
  );

  const distressTags = [];
  if (isEntity) distressTags.push('Corporate / LLC Absentee');
  if (isTrustOrEstate) distressTags.push('Probate / Trust Ownership');
  if (!isEntity && !isTrustOrEstate && desc.address_hint) {
    distressTags.push('Assessor Deed & Tax Check');
  }

  const notesLower = String(desc.notes || '').toLowerCase();
  if (/vacant|boarded|code violation|utility/i.test(notesLower)) {
    distressTags.push('Vacant / Physical Distress');
  }
  if (/tax|delinquen|lien|foreclos|nod|lis pendens|arrears/i.test(notesLower)) {
    distressTags.push('Tax / Pre-Foreclosure Signal');
  }
  if (desc.days_on_market != null && desc.days_on_market >= 60) {
    distressTags.push(`Stale Listing (${desc.days_on_market} DOM)`);
  }

  let spread = 0;
  if (desc.arv && desc.price && desc.arv > desc.price) {
    spread = desc.arv - desc.price;
    if (spread >= 45000) {
      distressTags.push(`High Equity Spread ($${Math.round(spread).toLocaleString()})`);
    }
  }

  if (distressTags.length === 0) {
    distressTags.push('Off-Market Equity Verification');
  }

  let suggestedStrategy = '70% MAO Cash Offer + Skip-Trace Direct Outreach';
  if (isTrustOrEstate) {
    suggestedStrategy = 'As-Is Cash Close (No Repairs / Fast Probate Timeline)';
  } else if (isEntity) {
    suggestedStrategy = 'Pierce Managing Member -> Portfolio Cash Offer or Seller Carry';
  } else if (desc.arv && desc.price && desc.price > desc.arv * 0.78) {
    suggestedStrategy = 'Subject-To / Seller Finance Structure or 15% Anchor Discount';
  }

  const entityOrOwner =
    desc.entity_hint ||
    (isEntity ? desc.input : 'County Assessor Recorded Owner (Verify Parcel Deed)');

  const likelyPrincipal = isEntity
    ? `Managing Member / Registered Agent (Verify on ${desc.state || 'State'} SOS)`
    : isTrustOrEstate
      ? 'Successor Trustee / Estate Personal Representative'
      : 'Owner of Record (Run skip_trace_owner by address)';

  return {
    custom_id: desc.custom_id,
    input: desc.input,
    property_address: desc.address_hint || '—',
    entity_or_owner: entityOrOwner,
    likely_principal: likelyPrincipal,
    state_sos_portal: sosUrl,
    distress_tags: distressTags.slice(0, 4),
    suggested_strategy: suggestedStrategy,
    confidence: 'baseline',
    citations: [sosUrl],
    status: 'completed',
  };
}

async function enrichSingleDescriptor(desc, { groundedLookupFn }) {
  const baseFallback = buildFallbackLeadEnrichment(desc);

  if (typeof groundedLookupFn !== 'function') {
    return baseFallback;
  }

  const prompt = [
    'Enrich this real-estate acquisition target (property address and/or LLC/Trust entity) using public Secretary of State corporate records, county property/tax records, and recent distress/news filings.',
    wrapUserData('target', {
      input: desc.input,
      property_address: desc.address_hint || null,
      entity_or_owner: desc.entity_hint || null,
      state: desc.state || null,
      notes: desc.notes || null,
    }),
    'Return ONLY a strict JSON object (no markdown fences, no extra prose) with exact keys:',
    JSON.stringify({
      property_address: 'street address or "—" if entity-only',
      entity_or_owner: 'recorded owner name or LLC/Trust entity',
      likely_principal: 'human managing member, officer, trustee, or decision-maker name',
      distress_tags: ['1 to 4 concise acquisition/distress tags'],
      suggested_strategy: 'recommended acquisition & exit strategy (e.g. 70% MAO Cash, BRRRR, Seller Carry)',
      confidence: 'high | medium | baseline',
    }),
  ].join('\n\n');

  try {
    const live = await groundedLookupFn({
      prompt,
      systemPrompt:
        'You are an institutional real-estate corporate veil-piercing and property intelligence analyst. Return valid JSON only.' +
        INJECTION_GUARDRAIL,
      domainFilter: ENRICHMENT_DOMAIN_FILTER,
    });

    if (live && live.configured && live.answer) {
      const parsed = parseGroundedEnrichmentJson(live.answer);
      const citations = Array.isArray(live.citations) && live.citations.length > 0
        ? live.citations
        : baseFallback.citations;

      if (parsed) {
        const confidenceRaw = String(parsed.confidence || '').toLowerCase();
        const confidence = ['high', 'medium', 'baseline'].includes(confidenceRaw)
          ? confidenceRaw
          : citations.length > 0
            ? 'high'
            : 'medium';

        const tags = Array.isArray(parsed.distress_tags)
          ? parsed.distress_tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 5)
          : [];

        return {
          custom_id: desc.custom_id,
          input: desc.input,
          property_address: String(parsed.property_address || baseFallback.property_address).trim() || '—',
          entity_or_owner: String(parsed.entity_or_owner || baseFallback.entity_or_owner).trim(),
          likely_principal: String(parsed.likely_principal || baseFallback.likely_principal).trim(),
          state_sos_portal: baseFallback.state_sos_portal,
          distress_tags: tags.length > 0 ? tags : baseFallback.distress_tags,
          suggested_strategy: String(parsed.suggested_strategy || baseFallback.suggested_strategy).trim(),
          confidence,
          citations,
          status: 'completed',
        };
      }
    }
  } catch {
    // Gracefully fall back per row so a single lookup failure never aborts the batch
  }

  return baseFallback;
}

/**
 * Bounded-concurrency worker pool (`concurrency = 4`).
 */
async function runBoundedConcurrency(items, concurrency, workerFn) {
  const limit = Math.max(1, Math.min(Number(concurrency) || DEFAULT_CONCURRENCY, items.length || 1));
  const rawOutputs = [];
  let cursor = 0;

  async function worker() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      const item = items[idx];
      try {
        const res = await workerFn(item, idx);
        rawOutputs.push(res);
      } catch (err) {
        rawOutputs.push({
          custom_id: item.custom_id,
          error: err?.message || 'worker_error',
        });
      }
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return rawOutputs;
}

/**
 * Join worker outputs back to input descriptors by `custom_id` (Perplexity Batch Cookbook pattern)
 * so output row order matches input order and no row can ever disappear.
 */
function collectResultsByCustomId(descriptors, workerOutputs) {
  const byId = new Map();
  for (const out of workerOutputs || []) {
    if (out && out.custom_id) {
      byId.set(out.custom_id, out);
    }
  }

  return descriptors.map((desc) => {
    const matched = byId.get(desc.custom_id);
    if (!matched || matched.error) {
      return buildFallbackLeadEnrichment(desc);
    }
    return matched;
  });
}

function escapeRfc4180Cell(value) {
  if (value == null) return '';
  const str = Array.isArray(value) ? value.join('; ') : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Serialize enriched rows to strict RFC 4180 CSV (`\r\n` line endings, `""` escaping).
 */
function toRfc4180Csv(rows) {
  const headerLine = CSV_COLUMNS.join(',');
  const dataLines = (rows || []).map((row) =>
    CSV_COLUMNS.map((col) => escapeRfc4180Cell(row[col])).join(',')
  );
  return [headerLine, ...dataLines].join('\r\n');
}

async function loadPipelineDescriptors({ dbQueryFn, userId, limit = 10, defaultState = '' }) {
  const cap = Math.max(1, Math.min(MAX_BATCH_ITEMS, Number(limit) || 10));
  const res = await dbQueryFn(
    `SELECT id, property_id, status, notes, property_data
       FROM leads
      WHERE user_id = $1
      ORDER BY updated_at DESC
      LIMIT $2`,
    [userId, cap]
  );

  return (res.rows || []).map((row, i) => {
    const pd = row.property_data || {};
    return parseInputDescriptor(
      {
        address: pd.address || row.property_id || '',
        owner_name: pd.ownerName || pd.owner_name || pd.sellerName || '',
        price: pd.price ?? pd.listPrice ?? null,
        arv: pd.arv ?? pd.zestimate ?? null,
        days_on_market: pd.daysOnMarket ?? pd.days_on_zillow ?? null,
        notes: row.notes || '',
        status: row.status || 'new',
      },
      i + 1,
      defaultState
    );
  });
}

async function executeBatchLeadEnrichment(input = {}, overrides = null) {
  const opts = { ...(testRuntimeOverrides || {}), ...(overrides || {}) };
  const groundedLookupFn = opts.groundedLookupFn || queryPerplexityGrounded;
  const dbQueryFn = opts.dbQueryFn || query;
  const concurrency = Math.max(1, Math.min(8, Number(opts.concurrency) || DEFAULT_CONCURRENCY));

  const hasExplicitItems = Array.isArray(input.items) && input.items.length > 0;
  const effectiveSource =
    input.source === 'pipeline' || (!hasExplicitItems && getAgentContext()?.user?.id)
      ? 'pipeline'
      : 'items';

  let descriptors = [];
  if (effectiveSource === 'pipeline') {
    const user = opts.user || requireAgentUser();
    descriptors = await loadPipelineDescriptors({
      dbQueryFn,
      userId: user.id,
      limit: input.limit || 10,
      defaultState: input.default_state || '',
    });
  } else {
    const sliced = (input.items || []).slice(0, MAX_BATCH_ITEMS);
    descriptors = sliced
      .filter((item) => item != null && String(typeof item === 'object' ? JSON.stringify(item) : item).trim().length > 0)
      .map((item, idx) => parseInputDescriptor(item, idx + 1, input.default_state || ''));
  }

  const workerOutputs =
    descriptors.length > 0
      ? await runBoundedConcurrency(descriptors, concurrency, (desc) =>
          enrichSingleDescriptor(desc, { groundedLookupFn })
        )
      : [];

  const rows = collectResultsByCustomId(descriptors, workerOutputs);
  const csv_text = toRfc4180Csv(rows);

  const payload = {
    count: rows.length,
    source: effectiveSource,
    concurrency: DEFAULT_CONCURRENCY,
    rows,
    csv_text,
  };

  emitAgentArtifact({
    kind: 'batch_enrichment_table',
    title:
      effectiveSource === 'pipeline'
        ? `Pipeline Batch Lead & LLC Enrichment (${rows.length} Deal${rows.length === 1 ? '' : 's'})`
        : `Batch Property & LLC Veil Enrichment (${rows.length} Row${rows.length === 1 ? '' : 's'})`,
    subtitle: `${rows.length} enriched · Bounded concurrency (${DEFAULT_CONCURRENCY}) · RFC4180 CSV ready`,
    data: payload,
  });

  return payload;
}

const inputSchema = z.object({
  source: z
    .enum(['items', 'pipeline'])
    .default('items')
    .describe(
      'Set to "items" when enriching an explicit list of addresses / LLC names, or "pipeline" to automatically enrich the investor\'s saved PostgreSQL Pipeline CRM leads.'
    ),
  items: z
    .array(z.string())
    .max(20)
    .optional()
    .describe(
      'Up to 20 property street addresses and/or LLC, Corp, or Trust owner names to enrich in parallel (e.g. ["4512 E Cactus Rd, Phoenix, AZ 85032", "Desert Sun Holdings LLC"]).'
    ),
  default_state: z
    .string()
    .optional()
    .describe('Optional 2-letter US state code (e.g. "AZ", "TX", "FL") for Secretary-of-State registry resolution when state is omitted on an LLC name.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(20)
    .default(10)
    .describe('Max number of Pipeline CRM leads to enrich when source="pipeline" (default 10, max 20).'),
});

const batchLeadEnrichment = betaZodTool({
  name: 'batch_lead_enrichment',
  description:
    'Batch-enrich up to 20 property addresses, LLC/Trust entities, or the user\'s saved PostgreSQL Pipeline CRM leads (`source="pipeline"`) with bounded concurrency (`concurrency=4`) and `custom_id` row joining. Uncovers likely human principals / managing members, State Secretary-of-State verification URLs, distress signals, and suggested acquisition strategies, and renders an interactive table with a 1-click RFC4180 CSV download.',
  inputSchema,
  run: async (input) => {
    const result = await executeBatchLeadEnrichment(input);
    return [{ type: 'text', text: JSON.stringify(result, null, 2) }];
  },
});

module.exports = {
  batchLeadEnrichment,
  executeBatchLeadEnrichment,
  setBatchEnrichmentTestOverrides,
  makeCustomId,
  truncateUtf8Bytes,
  buildBatchJsonlLines,
  runBoundedConcurrency,
  collectResultsByCustomId,
  toRfc4180Csv,
};
