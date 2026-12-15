/**
 * Unified Multi-Provider Tool-Calling Runner for AIWholesail Agentic OS
 * (Perplexity-First Architecture).
 *
 * Primary & Fallback Provider Chain:
 *   1. Perplexity Agent API (`POST https://api.perplexity.ai/v1/responses` with custom
 *      `function` tools + built-in `web_search` + `effort: 'low' | 'medium' | 'high'`,
 *      plus Perplexity Sonar `POST https://api.perplexity.ai/chat/completions` fallback)
 *      — #1 PRIMARY whenever `PERPLEXITY_API_KEY` (or `PPLX_API_KEY`) is configured!
 *   2. Anthropic (`@anthropic-ai/sdk` `beta.messages.toolRunner` when `ANTHROPIC_API_KEY` is valid)
 *   3. OpenAI (`https://api.openai.com/v1/chat/completions` when `OPENAI_API_KEY` is valid)
 *   4. Google Gemini (`generativelanguage.googleapis.com/v1beta` with `functionDeclarations`
 *      when `GEMINI_API_KEY` or `GOOGLE_API_KEY` is valid)
 *   5. OpenRouter (`https://openrouter.ai/api/v1/chat/completions` when `OPENROUTER_API_KEY` is valid)
 *
 * Failover behavior:
 *   - If the primary provider returns 401 / 402 / 403 / 408 / 429 / 5xx before streaming
 *     output, silently fails over to the next configured provider in the same turn without
 *     emitting an `error` event.
 *   - Preserves `AsyncLocalStorage` agent context across every tool execution so
 *     `emitAgentArtifact(...)` and `requireAgentUser()` work identically on every provider.
 *   - If ALL configured providers fail (or none are configured), returns/emits a clean,
 *     human-friendly message instead of raw upstream JSON error payloads.
 */

const crypto = require('node:crypto');
const Anthropic = require('@anthropic-ai/sdk');
const { mapEffortToPerplexityEffort, getPerplexityApiKey } = require('./modelRouter');

const PERPLEXITY_RESPONSES_URL =
  process.env.PERPLEXITY_RESPONSES_URL || 'https://api.perplexity.ai/v1/responses';
const PERPLEXITY_SONAR_URL =
  process.env.PERPLEXITY_SONAR_URL || 'https://api.perplexity.ai/chat/completions';

const PROVIDER_COOLDOWN_MS = 60_000;
const providerCooldownUntil = new Map();

function fingerprintProviderKey(providerId, apiKey) {
  const hash = crypto
    .createHash('sha256')
    .update(`${providerId}:${apiKey || ''}`)
    .digest('hex')
    .slice(0, 16);
  return `${providerId}:${hash}`;
}

function isProviderCoolingDown(providerId, apiKey) {
  if (!apiKey) return false;
  const key = fingerprintProviderKey(providerId, apiKey);
  const until = providerCooldownUntil.get(key);
  if (!until) return false;
  if (Date.now() >= until) {
    providerCooldownUntil.delete(key);
    return false;
  }
  return true;
}

function markProviderCooldown(providerId, apiKey, durationMs = PROVIDER_COOLDOWN_MS) {
  if (!apiKey) return;
  const key = fingerprintProviderKey(providerId, apiKey);
  providerCooldownUntil.set(key, Date.now() + durationMs);
}

function resetProviderHealthCache() {
  providerCooldownUntil.clear();
}

/**
 * Determine whether an upstream provider error warrants automatic failover
 * (401/402/403 auth/billing, 408/429 rate-limit/timeout, 5xx/529 server overload).
 */
function isFailoverError(err, signal) {
  if (!err) return false;
  if (signal?.aborted || err.name === 'AbortError') return false;

  const status = Number(err.status || err.statusCode || err.response?.status || 0);
  if (
    status === 401 ||
    status === 402 ||
    status === 403 ||
    status === 408 ||
    status === 429 ||
    (status >= 500 && status <= 599)
  ) {
    return true;
  }

  const code = String(err.code || '');
  if (['ECONNABORTED', 'ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN', 'ENOTFOUND'].includes(code)) {
    return true;
  }

  const msg = String(err.message || '');
  return /\b(401|402|403|408|429|500|502|503|504|529)\b|authentication_error|invalid[_\s-]*(x-)?api[_\s-]*key|credit[_\s-]*balance|insufficient_quota|rate[_\s-]*limit|overloaded|billing/i.test(
    msg
  );
}

/**
 * Never expose raw JSON payloads or upstream error blobs to the end user.
 */
function formatFriendlyProviderError(failures = []) {
  if (!failures || failures.length === 0) {
    return 'AI Deal Analyst is not configured yet. Connect your Perplexity API key in Deal Room settings or configure ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY on the server.';
  }
  const statuses = failures.map((f) => f.status).filter(Boolean);
  if (statuses.length > 0 && statuses.every((s) => s === 401 || s === 403)) {
    return 'AI Deal Analyst could not authenticate with any configured model provider. Please verify your Perplexity API key or fallback credentials and try again.';
  }
  if (statuses.some((s) => s === 429 || s === 402)) {
    return 'AI Deal Analyst is temporarily at capacity across configured model providers (rate limit or quota reached). Please retry in a moment.';
  }
  return 'AI Deal Analyst is temporarily unavailable across configured model providers. Please retry in a moment.';
}

/**
 * Resolve ordered list of configured LLM providers for a turn.
 * Perplexity API (`PERPLEXITY_API_KEY` / `PPLX_API_KEY`) is ALWAYS #1 Primary when set!
 */
function getConfiguredProviders({
  requestedModel = 'claude-sonnet-4-6',
  effort = 'balanced',
  skipCoolingDown = true,
} = {}) {
  const isFast =
    effort === 'fast' ||
    effort === 'low' ||
    /haiku|mini|flash/i.test(String(requestedModel || ''));
  const pplxEffort = isFast && effort === 'balanced' ? 'low' : mapEffortToPerplexityEffort(effort);
  const candidates = [];

  // 1. PRIMARY: Perplexity Agent API (/v1/responses + Sonar fallback)
  const perplexityKey = getPerplexityApiKey();
  if (perplexityKey) {
    candidates.push({
      id: 'perplexity',
      apiKey: perplexityKey,
      endpoint: process.env.PERPLEXITY_RESPONSES_URL || PERPLEXITY_RESPONSES_URL,
      sonarEndpoint: process.env.PERPLEXITY_SONAR_URL || PERPLEXITY_SONAR_URL,
      perplexityEffort: pplxEffort,
      sonarModel:
        process.env.PERPLEXITY_MODEL || (pplxEffort === 'low' ? 'sonar' : 'sonar-pro'),
      model:
        process.env.PERPLEXITY_AGENT_MODEL || `perplexity-agent/${pplxEffort}`,
      explicitModel: process.env.PERPLEXITY_AGENT_MODEL || null,
    });
  }

  // 2. Anthropic
  const anthropicKey = (process.env.ANTHROPIC_API_KEY || '').trim();
  if (anthropicKey) {
    candidates.push({
      id: 'anthropic',
      apiKey: anthropicKey,
      model: requestedModel || (isFast ? 'claude-haiku-4-5' : 'claude-sonnet-4-6'),
    });
  }

  // 3. OpenAI
  const openaiKey = (process.env.OPENAI_API_KEY || '').trim();
  if (openaiKey) {
    candidates.push({
      id: 'openai',
      apiKey: openaiKey,
      endpoint: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1/chat/completions',
      model: isFast
        ? process.env.OPENAI_FAST_MODEL || 'gpt-4o-mini'
        : process.env.OPENAI_ROUTER_MODEL || 'gpt-4o',
    });
  }

  // 4. Google Gemini
  const geminiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  if (geminiKey) {
    candidates.push({
      id: 'gemini',
      apiKey: geminiKey,
      model: isFast
        ? process.env.GEMINI_FAST_MODEL || 'gemini-2.5-flash'
        : process.env.GEMINI_ROUTER_MODEL || 'gemini-2.5-flash',
    });
  }

  // 5. OpenRouter
  const openrouterKey = (process.env.OPENROUTER_API_KEY || '').trim();
  if (openrouterKey) {
    candidates.push({
      id: 'openrouter',
      apiKey: openrouterKey,
      endpoint: process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1/chat/completions',
      model: isFast
        ? process.env.OPENROUTER_FAST_MODEL || 'openai/gpt-4o-mini'
        : process.env.OPENROUTER_ROUTER_MODEL || 'openai/gpt-4o-mini',
    });
  }

  if (!skipCoolingDown || candidates.length <= 1) {
    return candidates;
  }

  const active = candidates.filter((c) => !isProviderCoolingDown(c.id, c.apiKey));
  return active.length > 0 ? active : candidates;
}

/**
 * Inspect active provider status (safe metadata only — never returns raw keys).
 */
function getActiveProviderStatus() {
  const pplxKey = getPerplexityApiKey();
  const providers = getConfiguredProviders({ skipCoolingDown: true });
  const active = providers[0] || null;
  return {
    perplexity_configured: Boolean(pplxKey),
    active_provider: active ? active.id : 'none',
    active_model: active ? active.model : null,
    configured_providers: providers.map((p) => p.id),
    key_hint: pplxKey.length >= 4 ? `...${pplxKey.slice(-4)}` : null,
    features: ['agent_api', 'decisions_api', 'web_search', 'browser_agent'],
  };
}

// ---------------------------------------------------------------------------
// JSON Schema Converters (`betaZodTool.input_schema` -> Perplexity / OpenAI / Gemini)
// ---------------------------------------------------------------------------

function resolveSchemaRefs(node, defs = {}, seen = new Set()) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map((item) => resolveSchemaRefs(item, defs, seen));

  if (typeof node.$ref === 'string') {
    const match = node.$ref.match(/^#\/(?:\$defs|definitions)\/(.+)$/);
    const refName = match ? match[1] : null;
    if (refName && defs[refName] && !seen.has(refName)) {
      const nextSeen = new Set(seen);
      nextSeen.add(refName);
      const resolved = resolveSchemaRefs(defs[refName], defs, nextSeen);
      const rest = { ...node };
      delete rest.$ref;
      return { ...resolved, ...rest };
    }
  }

  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === '$defs' || k === 'definitions' || k === '$schema') continue;
    out[k] = resolveSchemaRefs(v, defs, seen);
  }
  return out;
}

function normalizeSchemaForOpenAI(rawSchema) {
  if (!rawSchema || typeof rawSchema !== 'object') {
    return { type: 'object', properties: {} };
  }
  const defs = rawSchema.$defs || rawSchema.definitions || {};
  const cleaned = resolveSchemaRefs(rawSchema, defs);
  if (!cleaned.type) cleaned.type = 'object';
  if (cleaned.type === 'object' && !cleaned.properties) {
    cleaned.properties = {};
  }
  return cleaned;
}

function stripForGemini(node) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(stripForGemini);

  const out = {};
  let nullable = false;

  if (Array.isArray(node.type)) {
    const nonNull = node.type.filter((t) => t !== 'null');
    nullable = node.type.includes('null');
    out.type = nonNull[0] || 'string';
  } else if (typeof node.type === 'string') {
    out.type = node.type;
  }

  if (nullable || node.nullable === true) {
    out.nullable = true;
  }
  if (typeof node.description === 'string') {
    out.description = node.description.replace(
      /\bVerified funds amount\b/gi,
      'Self-reported investor capital / draft POF template amount'
    );
  }
  if (Array.isArray(node.enum)) {
    out.enum = node.enum.map(String);
    if (!out.type) out.type = 'string';
  }
  if (node.properties && typeof node.properties === 'object') {
    out.type = 'object';
    out.properties = {};
    for (const [propName, propVal] of Object.entries(node.properties)) {
      out.properties[propName] = stripForGemini(propVal);
    }
  }
  if (Array.isArray(node.required) && out.properties && node.properties) {
    const validReq = node.required.filter((r) => {
      if (!Object.prototype.hasOwnProperty.call(out.properties, r)) return false;
      const origProp = node.properties[r];
      if (r !== 'action' && origProp && Object.prototype.hasOwnProperty.call(origProp, 'default')) {
        return false;
      }
      return true;
    });
    if (validReq.length > 0) out.required = validReq;
  }
  if (node.items && typeof node.items === 'object') {
    out.type = 'array';
    out.items = stripForGemini(node.items);
  }

  if (!out.type) out.type = 'string';
  return out;
}

function normalizeSchemaForGemini(rawSchema) {
  const resolved = normalizeSchemaForOpenAI(rawSchema);
  const geminiSchema = stripForGemini(resolved);
  geminiSchema.type = 'object';
  if (!geminiSchema.properties) geminiSchema.properties = {};
  return geminiSchema;
}

function stripForPerplexity(node) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(stripForPerplexity);

  const out = {};

  if (Array.isArray(node.type)) {
    const nonNull = node.type.filter((t) => t !== 'null');
    out.type = nonNull[0] || 'string';
  } else if (typeof node.type === 'string') {
    out.type = node.type;
  }

  if (typeof node.description === 'string') {
    out.description = node.description.replace(
      /\bVerified funds amount\b/gi,
      'Self-reported investor capital / draft POF template amount'
    );
  }
  if (Array.isArray(node.enum)) {
    out.enum = node.enum;
    if (!out.type) out.type = typeof node.enum[0] === 'number' ? 'number' : 'string';
  }

  if (out.type === 'number' || out.type === 'integer') {
    if (
      typeof node.minimum === 'number' &&
      Number.isFinite(node.minimum) &&
      Math.abs(node.minimum) < Number.MAX_SAFE_INTEGER
    ) {
      out.minimum = node.minimum;
    } else if (
      typeof node.exclusiveMinimum === 'number' &&
      Number.isFinite(node.exclusiveMinimum) &&
      Math.abs(node.exclusiveMinimum) < Number.MAX_SAFE_INTEGER
    ) {
      out.minimum = node.exclusiveMinimum;
    }
    if (
      typeof node.maximum === 'number' &&
      Number.isFinite(node.maximum) &&
      Math.abs(node.maximum) < Number.MAX_SAFE_INTEGER
    ) {
      out.maximum = node.maximum;
    }
  }

  if (node.properties && typeof node.properties === 'object') {
    out.type = 'object';
    out.properties = {};
    for (const [propName, propVal] of Object.entries(node.properties)) {
      out.properties[propName] = stripForPerplexity(propVal);
    }
  }
  if (Array.isArray(node.required) && out.properties && node.properties) {
    const validReq = node.required.filter((r) => {
      if (!Object.prototype.hasOwnProperty.call(out.properties, r)) return false;
      const origProp = node.properties[r];
      if (r !== 'action' && origProp && Object.prototype.hasOwnProperty.call(origProp, 'default')) {
        return false;
      }
      return true;
    });
    if (validReq.length > 0) out.required = validReq;
  }
  if (node.items && typeof node.items === 'object') {
    out.type = 'array';
    out.items = stripForPerplexity(node.items);
  }

  if (!out.type) out.type = 'string';
  return out;
}

/**
 * Sanitize Zod v4 JSON Schema keywords (lookahead `pattern`, `format`, `default`,
 * `exclusiveMinimum`, `MAX_SAFE_INTEGER` bounds, `$schema`/`$defs`) so all 23 tools
 * pass strict validation across every model routed behind Perplexity `/v1/responses`.
 */
function normalizeSchemaForPerplexity(rawSchema) {
  const resolved = normalizeSchemaForOpenAI(rawSchema);
  const cleaned = stripForPerplexity(resolved);
  cleaned.type = 'object';
  if (!cleaned.properties) cleaned.properties = {};
  return cleaned;
}

/**
 * Perplexity Agent API (`POST /v1/responses`) tool format:
 *   - Built-in `{ type: "web_search" }`
 *   - Custom functions with TOP-LEVEL `{ type: "function", name, description, parameters }`
 *     (per https://docs.perplexity.ai/docs/cookbook/articles/function-calling-e2e/README.md).
 */
function convertToolsForPerplexityAgent(tools = [], { includeWebSearch = true } = {}) {
  const converted = [];
  if (includeWebSearch) {
    converted.push({ type: 'web_search' });
  }
  for (const tool of tools) {
    converted.push({
      type: 'function',
      name: tool.name,
      description: tool.description || '',
      parameters: normalizeSchemaForPerplexity(tool.input_schema || tool.inputSchema),
    });
  }
  return converted;
}

function convertToolsForOpenAI(tools = []) {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description || '',
      parameters: normalizeSchemaForOpenAI(tool.input_schema || tool.inputSchema),
    },
  }));
}

function convertToolsForGemini(tools = []) {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description || '',
    parameters: normalizeSchemaForGemini(tool.input_schema || tool.inputSchema),
  }));
}

// ---------------------------------------------------------------------------
// Message Normalization & Tool Execution Helpers
// ---------------------------------------------------------------------------

function extractPlainTextFromContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return String(content || '');
  return content
    .map((block) => {
      if (!block) return '';
      if (typeof block === 'string') return block;
      if (block.type === 'text') return block.text || '';
      if (block.type === 'search_result') {
        const inner = Array.isArray(block.content)
          ? block.content.map((c) => c?.text || '').filter(Boolean).join('\n')
          : '';
        return `[${block.title || 'Source'}](${block.source || ''})\n${inner}`.trim();
      }
      return '';
    })
    .filter(Boolean)
    .join('\n\n');
}

function serializeToolResultForModel(rawResult) {
  const searchResults = [];
  const citations = [];

  if (typeof rawResult === 'string') {
    return { textForModel: rawResult, searchResults, citations };
  }

  if (!Array.isArray(rawResult)) {
    return {
      textForModel: JSON.stringify(rawResult ?? {}),
      searchResults,
      citations,
    };
  }

  const lines = [];
  for (const block of rawResult) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text' && typeof block.text === 'string') {
      lines.push(block.text);
    } else if (block.type === 'search_result') {
      searchResults.push(block);
      const innerText = Array.isArray(block.content)
        ? block.content
            .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
            .map((c) => c.text)
            .join('\n')
        : '';
      if (block.source) {
        citations.push({
          type: 'search_result_location',
          source: block.source,
          title: block.title || block.source,
          cited_text: innerText.slice(0, 280),
        });
      }
      lines.push(
        `Source: ${block.title || 'Listing'} (${block.source || 'n/a'})\n${innerText}`.trim()
      );
    } else {
      lines.push(JSON.stringify(block));
    }
  }

  return {
    textForModel: lines.join('\n\n') || '(tool completed with empty output)',
    searchResults,
    citations,
  };
}

function stripNullToolArgs(val) {
  if (val === null || val === undefined) return undefined;
  if (Array.isArray(val)) {
    return val.map(stripNullToolArgs).filter((v) => v !== undefined);
  }
  if (typeof val === 'object') {
    const cleaned = {};
    for (const [k, v] of Object.entries(val)) {
      const sv = stripNullToolArgs(v);
      if (sv !== undefined) cleaned[k] = sv;
    }
    return cleaned;
  }
  return val;
}

async function executeBetaTool(tool, rawArgs) {
  if (!tool || typeof tool.run !== 'function') {
    return {
      textForModel: JSON.stringify({
        error: true,
        message: `Unknown function: ${tool?.name || 'unknown'}`,
      }),
      searchResults: [],
      citations: [],
    };
  }

  let argsObj = rawArgs;
  if (typeof rawArgs === 'string') {
    try {
      argsObj = rawArgs.trim() ? JSON.parse(rawArgs) : {};
    } catch (err) {
      return {
        textForModel: JSON.stringify({
          error: true,
          message: `Invalid JSON arguments for ${tool.name}: ${err.message}`,
        }),
        searchResults: [],
        citations: [],
      };
    }
  }
  if (!argsObj || typeof argsObj !== 'object') {
    argsObj = {};
  }
  argsObj = stripNullToolArgs(argsObj) || {};

  let parsedArgs = argsObj;
  if (typeof tool.parse === 'function') {
    try {
      parsedArgs = tool.parse(argsObj);
    } catch (err) {
      return {
        textForModel: JSON.stringify({
          error: true,
          message: `Validation error for ${tool.name}: ${err.message}`,
        }),
        searchResults: [],
        citations: [],
      };
    }
  }

  try {
    const rawResult = await tool.run(parsedArgs);
    return serializeToolResultForModel(rawResult);
  } catch (err) {
    return {
      textForModel: JSON.stringify({
        error: true,
        message: `Function ${tool.name} failed: ${err.message || 'unknown error'}`,
      }),
      searchResults: [],
      citations: [],
    };
  }
}

// ---------------------------------------------------------------------------
// Provider 1 (PRIMARY): Perplexity Agent API (`/v1/responses`) + Sonar Fallback
// ---------------------------------------------------------------------------

function extractPerplexityOutputText(data) {
  if (typeof data?.output_text === 'string' && data.output_text.trim()) {
    return data.output_text.trim();
  }
  const output = Array.isArray(data?.output) ? data.output : [];
  const chunks = [];
  for (const item of output) {
    if (!item || item.type !== 'message' || !Array.isArray(item.content)) continue;
    for (const c of item.content) {
      if ((c?.type === 'output_text' || c?.type === 'text') && typeof c.text === 'string') {
        chunks.push(c.text);
      }
    }
  }
  return chunks.join('\n').trim();
}

function extractPerplexityWebResults(outputItems = []) {
  const webHits = [];
  for (const item of outputItems) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'search_results' && Array.isArray(item.results)) {
      for (const r of item.results) {
        if (r && r.url) {
          webHits.push({
            url: r.url,
            title: r.title || r.url,
            snippet: String(r.snippet || '').slice(0, 320),
          });
        }
      }
    } else if (item.type === 'fetch_url_results' && Array.isArray(item.contents)) {
      for (const c of item.contents) {
        if (c && c.url) {
          webHits.push({
            url: c.url,
            title: c.title || c.url,
            snippet: String(c.snippet || '').slice(0, 320),
          });
        }
      }
    } else if (item.type === 'message' && Array.isArray(item.content)) {
      for (const c of item.content) {
        if (!Array.isArray(c?.annotations)) continue;
        for (const ann of c.annotations) {
          const url = ann?.url || ann?.url_citation?.url;
          if (url) {
            webHits.push({
              url,
              title: ann?.title || ann?.url_citation?.title || url,
              snippet: '',
            });
          }
        }
      }
    }
  }
  return webHits;
}

async function runPerplexitySonarFallback({
  sonarEndpoint = PERPLEXITY_SONAR_URL,
  apiKey,
  sonarModel = 'sonar-pro',
  max_tokens = 2000,
  system,
  messages = [],
  signal,
  effort = 'balanced',
  onEvent,
  fetchImpl = globalThis.fetch,
}) {
  const chatMessages = [];
  if (system) {
    chatMessages.push({ role: 'system', content: system });
  }
  for (const m of messages) {
    chatMessages.push({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: extractPlainTextFromContent(m.content),
    });
  }

  const resp = await fetchImpl(sonarEndpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: sonarModel,
      messages: chatMessages,
      max_tokens,
      temperature: 0.1,
    }),
    signal,
  });

  if (!resp.ok) {
    let errText = '';
    try {
      errText = await resp.text();
    } catch {}
    const err = new Error(`perplexity-sonar HTTP ${resp.status}: ${errText.slice(0, 240)}`);
    err.status = resp.status;
    throw err;
  }

  const data = await resp.json();
  const chosenModel = data?.model || sonarModel;
  onEvent?.({ type: 'model_route', effort, model: chosenModel, provider: 'perplexity' });

  const answer = String(data?.choices?.[0]?.message?.content || '').trim();
  const rawCitations = Array.isArray(data?.citations) ? data.citations : [];
  const searchResults = [];

  for (const url of rawCitations.slice(0, 12)) {
    if (typeof url === 'string' && url) {
      onEvent?.({
        type: 'citation',
        data: {
          type: 'search_result_location',
          source: url,
          title: url,
        },
      });
      searchResults.push({
        type: 'search_result',
        source: url,
        title: url,
        content: [{ type: 'text', text: `Perplexity Sonar grounded source: ${url}` }],
        citations: { enabled: true },
      });
    }
  }

  if (answer && onEvent) {
    onEvent({ type: 'text_start' });
    onEvent({ type: 'text_delta', delta: answer });
  }
  onEvent?.({ type: 'message_stop' });

  return {
    provider: 'perplexity',
    model: chosenModel,
    summary: answer,
    searchResults,
  };
}

async function runPerplexityAgentLoop({
  endpoint = PERPLEXITY_RESPONSES_URL,
  sonarEndpoint = PERPLEXITY_SONAR_URL,
  apiKey,
  perplexityEffort = 'medium',
  explicitModel = null,
  sonarModel = 'sonar-pro',
  max_tokens = 2800,
  max_iterations = 10,
  system,
  tools = [],
  messages = [],
  signal,
  effort = 'balanced',
  includeWebSearch = true,
  allowSonarFallback = true,
  onEvent,
  fetchImpl = globalThis.fetch,
}) {
  const toolMap = new Map(tools.map((t) => [t.name, t]));
  const pplxTools = convertToolsForPerplexityAgent(tools, { includeWebSearch });

  const conversation = messages.map((m) => ({
    type: 'message',
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: extractPlainTextFromContent(m.content),
  }));

  const accumulatedSearchResults = [];
  const seenSources = new Set();
  const emittedCitationSources = new Set();
  let emittedAnything = false;
  let finalSummary = '';
  let resolvedModel = explicitModel || `perplexity-agent/${perplexityEffort}`;

  const ensureRouteEmitted = (modelName) => {
    if (!emittedAnything) {
      emittedAnything = true;
      if (modelName) resolvedModel = modelName;
      onEvent?.({ type: 'model_route', effort, model: resolvedModel, provider: 'perplexity' });
    }
  };

  const recordWebCitations = (outputItems) => {
    const hits = extractPerplexityWebResults(outputItems);
    for (const hit of hits.slice(0, 12)) {
      if (!seenSources.has(hit.url)) {
        seenSources.add(hit.url);
        accumulatedSearchResults.push({
          type: 'search_result',
          source: hit.url,
          title: hit.title,
          content: [{ type: 'text', text: hit.snippet || hit.title }],
          citations: { enabled: true },
        });
      }
      if (onEvent && !emittedCitationSources.has(hit.url)) {
        emittedCitationSources.add(hit.url);
        onEvent({
          type: 'citation',
          data: {
            type: 'search_result_location',
            source: hit.url,
            title: hit.title,
            cited_text: hit.snippet || undefined,
          },
        });
      }
    }
  };

  for (let iter = 0; iter < max_iterations; iter++) {
    if (signal?.aborted) break;

    const payload = {
      effort: perplexityEffort,
      input: conversation,
      tools: pplxTools,
      max_output_tokens: max_tokens,
    };
    if (system) {
      payload.instructions = system;
    }
    if (explicitModel) {
      payload.model = explicitModel;
    }

    const bodyJson = JSON.stringify(payload);
    const maxHttpRetries = fetchImpl === globalThis.fetch ? 2 : 0;
    let resp;
    for (let attempt = 0; ; attempt++) {
      try {
        resp = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: bodyJson,
          signal,
        });
      } catch (netErr) {
        if (
          attempt < maxHttpRetries &&
          !signal?.aborted &&
          netErr?.name !== 'AbortError'
        ) {
          await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
          continue;
        }
        netErr.emittedAnything = emittedAnything;
        throw netErr;
      }

      if (
        !resp.ok &&
        attempt < maxHttpRetries &&
        !signal?.aborted &&
        (resp.status === 429 || resp.status === 502 || resp.status === 503 || resp.status === 504)
      ) {
        await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
        continue;
      }
      break;
    }

    if (!resp.ok) {
      let errText = '';
      try {
        errText = await resp.text();
      } catch {}

      // If `/v1/responses` is unavailable (e.g. 404/400/5xx, NOT 401 invalid key) on
      // iteration 0 before streaming, fall back to Perplexity Sonar `/chat/completions`
      // when allowed!
      if (
        allowSonarFallback &&
        !emittedAnything &&
        resp.status !== 401 &&
        resp.status !== 403
      ) {
        return runPerplexitySonarFallback({
          sonarEndpoint,
          apiKey,
          sonarModel,
          max_tokens,
          system,
          messages,
          signal,
          effort,
          onEvent,
          fetchImpl,
        });
      }

      const err = new Error(`perplexity HTTP ${resp.status}: ${errText.slice(0, 240)}`);
      err.status = resp.status;
      err.emittedAnything = emittedAnything;
      throw err;
    }

    const data = await resp.json();
    ensureRouteEmitted(data?.model || resolvedModel);

    const outputItems = Array.isArray(data?.output) ? data.output : [];
    recordWebCitations(outputItems);

    const pendingCalls = outputItems.filter((item) => item && item.type === 'function_call');
    const stepText = extractPerplexityOutputText(data);

    if (pendingCalls.length === 0) {
      finalSummary = stepText;
      if (finalSummary && onEvent) {
        onEvent({ type: 'text_start' });
        onEvent({ type: 'text_delta', delta: finalSummary });
      }
      onEvent?.({ type: 'message_stop' });
      break;
    }

    if (stepText && onEvent) {
      onEvent({ type: 'text_start' });
      onEvent({ type: 'text_delta', delta: `${stepText}\n\n` });
    }

    // Replay function_call items so Perplexity Agent API matches them to function_call_output
    for (const fc of pendingCalls) {
      conversation.push({
        type: 'function_call',
        call_id: fc.call_id,
        name: fc.name,
        arguments: fc.arguments,
        ...(fc.thought_signature ? { thought_signature: fc.thought_signature } : {}),
      });
    }

    // Execute all pending custom tools (preserving AsyncLocalStorage context)
    for (const fc of pendingCalls) {
      if (signal?.aborted) break;
      const toolName = fc.name;
      const targetTool = toolMap.get(toolName);

      onEvent?.({ type: 'tool_start', name: toolName });
      const execOut = await executeBetaTool(targetTool || { name: toolName }, fc.arguments || '{}');
      onEvent?.({ type: 'tool_end', name: toolName });

      for (const sr of execOut.searchResults) {
        const key = sr.source || JSON.stringify(sr.content);
        if (!seenSources.has(key)) {
          seenSources.add(key);
          accumulatedSearchResults.push(sr);
        }
      }

      if (onEvent) {
        for (const cit of execOut.citations.slice(0, 12)) {
          if (cit.source && !emittedCitationSources.has(cit.source)) {
            emittedCitationSources.add(cit.source);
            onEvent({ type: 'citation', data: cit });
          }
        }
      }

      conversation.push({
        type: 'function_call_output',
        call_id: fc.call_id,
        output: execOut.textForModel,
      });
    }

    onEvent?.({ type: 'message_stop' });
  }

  return {
    provider: 'perplexity',
    model: resolvedModel,
    summary: finalSummary,
    searchResults: accumulatedSearchResults,
  };
}

// ---------------------------------------------------------------------------
// Provider 2: Anthropic (`@anthropic-ai/sdk` `beta.messages.toolRunner`)
// ---------------------------------------------------------------------------

async function runAnthropicRouterTurn({
  apiKey,
  model,
  max_tokens,
  max_iterations,
  system,
  tools,
  messages,
  signal,
  effort,
  onEvent,
}) {
  const client = new Anthropic.Anthropic({ apiKey });
  const runner = client.beta.messages.toolRunner(
    {
      model,
      max_tokens,
      system,
      tools,
      messages,
      stream: true,
      max_iterations,
    },
    { signal }
  );

  let emittedAnything = false;
  const ensureRouteEmitted = () => {
    if (!emittedAnything) {
      emittedAnything = true;
      onEvent?.({ type: 'model_route', effort, model, provider: 'anthropic' });
    }
  };

  try {
    for await (const messageStream of runner) {
      let activeToolName = null;
      for await (const event of messageStream) {
        if (signal?.aborted) return { provider: 'anthropic', model };

        if (event.type === 'content_block_start') {
          ensureRouteEmitted();
          const block = event.content_block;
          if (block?.type === 'text') {
            onEvent?.({ type: 'text_start' });
          } else if (block?.type === 'tool_use') {
            activeToolName = block.name;
            onEvent?.({ type: 'tool_start', name: block.name });
          }
        } else if (event.type === 'content_block_stop') {
          if (activeToolName) {
            onEvent?.({ type: 'tool_end', name: activeToolName });
            activeToolName = null;
          }
        } else if (event.type === 'content_block_delta') {
          ensureRouteEmitted();
          const d = event.delta;
          if (d?.type === 'text_delta' && typeof d.text === 'string') {
            onEvent?.({ type: 'text_delta', delta: d.text });
          } else if (d?.type === 'citations_delta' && d.citation) {
            onEvent?.({ type: 'citation', data: d.citation });
          }
        } else if (event.type === 'message_stop') {
          ensureRouteEmitted();
          onEvent?.({ type: 'message_stop' });
        }
      }
    }
  } catch (err) {
    err.emittedAnything = emittedAnything;
    throw err;
  }

  ensureRouteEmitted();
  return { provider: 'anthropic', model };
}

async function runAnthropicSubagentTurn({
  apiKey,
  model,
  max_tokens,
  max_iterations,
  system,
  tools,
  userContent,
}) {
  const client = new Anthropic.Anthropic({ apiKey });
  const runner = client.beta.messages.toolRunner({
    model,
    max_tokens,
    system,
    tools,
    messages: [{ role: 'user', content: userContent }],
    max_iterations,
  });

  const accumulated = [];
  const seenSources = new Set();

  for await (const _msg of runner) {
    let toolResp = null;
    try {
      toolResp = await runner.generateToolResponse();
    } catch {
      // Safe to skip; runner appends tool results internally on next step
    }
    if (!toolResp || !Array.isArray(toolResp.content)) continue;

    for (const block of toolResp.content) {
      if (block.type !== 'tool_result' || !Array.isArray(block.content)) continue;
      for (const inner of block.content) {
        if (!inner || inner.type !== 'search_result') continue;
        const key = inner.source || JSON.stringify(inner.content);
        if (seenSources.has(key)) continue;
        seenSources.add(key);
        accumulated.push(inner);
      }
    }
  }

  const finalMessage = await runner.done();
  const summary = (finalMessage.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();

  return { summary, searchResults: accumulated, provider: 'anthropic', model };
}

// ---------------------------------------------------------------------------
// Provider 3 & 5: OpenAI / OpenRouter (`/v1/chat/completions` + tool loop)
// ---------------------------------------------------------------------------

async function runOpenAICompatibleLoop({
  providerId = 'openai',
  endpoint = 'https://api.openai.com/v1/chat/completions',
  apiKey,
  model,
  max_tokens = 2000,
  max_iterations = 8,
  system,
  tools = [],
  messages = [],
  signal,
  effort,
  onEvent,
  fetchImpl = globalThis.fetch,
}) {
  const toolMap = new Map(tools.map((t) => [t.name, t]));
  const openAiTools = tools.length > 0 ? convertToolsForOpenAI(tools) : undefined;

  const chatMessages = [];
  if (system) {
    chatMessages.push({ role: 'system', content: system });
  }
  for (const m of messages) {
    chatMessages.push({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: extractPlainTextFromContent(m.content),
    });
  }

  const accumulatedSearchResults = [];
  const seenSources = new Set();
  const emittedCitationSources = new Set();
  let emittedAnything = false;
  let finalSummary = '';

  const ensureRouteEmitted = () => {
    if (!emittedAnything) {
      emittedAnything = true;
      onEvent?.({ type: 'model_route', effort, model, provider: providerId });
    }
  };

  for (let iter = 0; iter < max_iterations; iter++) {
    if (signal?.aborted) break;

    const headers = {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    };
    if (providerId === 'openrouter') {
      headers['HTTP-Referer'] = 'https://aiwholesail.com';
      headers['X-Title'] = 'AIWholesail Deal OS';
    }

    const body = {
      model,
      messages: chatMessages,
      max_tokens,
    };
    if (openAiTools && openAiTools.length > 0) {
      body.tools = openAiTools;
      body.tool_choice = 'auto';
    }

    let resp;
    try {
      resp = await fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal,
      });
    } catch (netErr) {
      netErr.emittedAnything = emittedAnything;
      throw netErr;
    }

    if (!resp.ok) {
      let errText = '';
      try {
        errText = await resp.text();
      } catch {}
      const err = new Error(`${providerId} HTTP ${resp.status}: ${errText.slice(0, 240)}`);
      err.status = resp.status;
      err.emittedAnything = emittedAnything;
      throw err;
    }

    const data = await resp.json();
    ensureRouteEmitted();

    const choice = data?.choices?.[0];
    const msg = choice?.message || {};
    const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    const assistantText = typeof msg.content === 'string' ? msg.content : '';

    if (toolCalls.length === 0) {
      finalSummary = assistantText.trim();
      if (finalSummary && onEvent) {
        onEvent({ type: 'text_start' });
        onEvent({ type: 'text_delta', delta: finalSummary });
      }
      onEvent?.({ type: 'message_stop' });
      break;
    }

    if (assistantText.trim() && onEvent) {
      onEvent({ type: 'text_start' });
      onEvent({ type: 'text_delta', delta: `${assistantText.trim()}\n\n` });
    }

    chatMessages.push({
      role: 'assistant',
      content: assistantText || null,
      tool_calls: toolCalls,
    });

    for (const tc of toolCalls) {
      if (signal?.aborted) break;
      const toolName = tc.function?.name;
      const rawArgs = tc.function?.arguments || '{}';
      const targetTool = toolMap.get(toolName);

      onEvent?.({ type: 'tool_start', name: toolName });
      const execOut = await executeBetaTool(targetTool || { name: toolName }, rawArgs);
      onEvent?.({ type: 'tool_end', name: toolName });

      for (const sr of execOut.searchResults) {
        const key = sr.source || JSON.stringify(sr.content);
        if (!seenSources.has(key)) {
          seenSources.add(key);
          accumulatedSearchResults.push(sr);
        }
      }

      if (onEvent) {
        for (const cit of execOut.citations.slice(0, 12)) {
          if (cit.source && !emittedCitationSources.has(cit.source)) {
            emittedCitationSources.add(cit.source);
            onEvent({ type: 'citation', data: cit });
          }
        }
      }

      chatMessages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: execOut.textForModel,
      });
    }

    onEvent?.({ type: 'message_stop' });

    if (iter === max_iterations - 1 && !signal?.aborted) {
      const synthResp = await fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages: chatMessages,
          max_tokens,
        }),
        signal,
      });
      if (synthResp.ok) {
        const synthData = await synthResp.json();
        const synthText = (synthData?.choices?.[0]?.message?.content || '').trim();
        finalSummary = synthText;
        if (synthText && onEvent) {
          onEvent({ type: 'text_start' });
          onEvent({ type: 'text_delta', delta: synthText });
          onEvent({ type: 'message_stop' });
        }
      }
    }
  }

  return {
    provider: providerId,
    model,
    summary: finalSummary,
    searchResults: accumulatedSearchResults,
  };
}

// ---------------------------------------------------------------------------
// Provider 4: Google Gemini (`generativelanguage.googleapis.com/v1beta`)
// ---------------------------------------------------------------------------

async function runGeminiLoop({
  apiKey,
  model = 'gemini-2.5-flash',
  max_tokens = 2000,
  max_iterations = 8,
  system,
  tools = [],
  messages = [],
  signal,
  effort,
  onEvent,
  fetchImpl = globalThis.fetch,
}) {
  const toolMap = new Map(tools.map((t) => [t.name, t]));
  const functionDeclarations = tools.length > 0 ? convertToolsForGemini(tools) : [];

  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: extractPlainTextFromContent(m.content) || ' ' }],
  }));

  const accumulatedSearchResults = [];
  const seenSources = new Set();
  const emittedCitationSources = new Set();
  let emittedAnything = false;
  let finalSummary = '';

  const ensureRouteEmitted = () => {
    if (!emittedAnything) {
      emittedAnything = true;
      onEvent?.({ type: 'model_route', effort, model, provider: 'gemini' });
    }
  };

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  for (let iter = 0; iter < max_iterations; iter++) {
    if (signal?.aborted) break;

    const payload = {
      contents,
      generationConfig: {
        maxOutputTokens: max_tokens,
      },
    };
    if (system) {
      payload.systemInstruction = { parts: [{ text: system }] };
    }
    if (functionDeclarations.length > 0) {
      payload.tools = [{ functionDeclarations }];
    }

    let resp;
    try {
      resp = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
      });
    } catch (netErr) {
      netErr.emittedAnything = emittedAnything;
      throw netErr;
    }

    if (!resp.ok) {
      let errText = '';
      try {
        errText = await resp.text();
      } catch {}
      const err = new Error(`gemini HTTP ${resp.status}: ${errText.slice(0, 240)}`);
      err.status = resp.status;
      err.emittedAnything = emittedAnything;
      throw err;
    }

    const data = await resp.json();
    ensureRouteEmitted();

    const candidate = data?.candidates?.[0];
    const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
    const fnCallParts = parts.filter((p) => p && p.functionCall);
    const textParts = parts
      .filter((p) => p && typeof p.text === 'string' && !p.thought)
      .map((p) => p.text)
      .join('');

    if (fnCallParts.length === 0) {
      finalSummary = textParts.trim();
      if (finalSummary && onEvent) {
        onEvent({ type: 'text_start' });
        onEvent({ type: 'text_delta', delta: finalSummary });
      }
      onEvent?.({ type: 'message_stop' });
      break;
    }

    if (textParts.trim() && onEvent) {
      onEvent({ type: 'text_start' });
      onEvent({ type: 'text_delta', delta: `${textParts.trim()}\n\n` });
    }

    contents.push({
      role: 'model',
      parts,
    });

    const responseParts = [];
    for (const part of fnCallParts) {
      if (signal?.aborted) break;
      const fnName = part.functionCall.name;
      const fnArgs = part.functionCall.args || {};
      const targetTool = toolMap.get(fnName);

      onEvent?.({ type: 'tool_start', name: fnName });
      const execOut = await executeBetaTool(targetTool || { name: fnName }, fnArgs);
      onEvent?.({ type: 'tool_end', name: fnName });

      for (const sr of execOut.searchResults) {
        const key = sr.source || JSON.stringify(sr.content);
        if (!seenSources.has(key)) {
          seenSources.add(key);
          accumulatedSearchResults.push(sr);
        }
      }

      if (onEvent) {
        for (const cit of execOut.citations.slice(0, 12)) {
          if (cit.source && !emittedCitationSources.has(cit.source)) {
            emittedCitationSources.add(cit.source);
            onEvent({ type: 'citation', data: cit });
          }
        }
      }

      responseParts.push({
        functionResponse: {
          name: fnName,
          response: { result: execOut.textForModel },
        },
      });
    }

    contents.push({
      role: 'user',
      parts: responseParts,
    });
    onEvent?.({ type: 'message_stop' });
  }

  return {
    provider: 'gemini',
    model,
    summary: finalSummary,
    searchResults: accumulatedSearchResults,
  };
}

// ---------------------------------------------------------------------------
// Unified Multi-Provider Router & Subagent Entrypoints
// ---------------------------------------------------------------------------

/**
 * Execute the top-level streaming Agent Router with automatic multi-provider failover.
 * Perplexity Agent API is #1 primary whenever `PERPLEXITY_API_KEY` is configured.
 */
async function runMultiProviderRouter({
  model,
  max_tokens = 2800,
  max_iterations = 10,
  system,
  tools = [],
  messages = [],
  signal,
  effort = 'balanced',
  onEvent,
  providersOverride = null,
  fetchImpl = globalThis.fetch,
}) {
  const providers =
    providersOverride ||
    getConfiguredProviders({ requestedModel: model, effort, skipCoolingDown: true });

  if (providers.length === 0) {
    onEvent?.({
      type: 'error',
      message: formatFriendlyProviderError([]),
    });
    return { ok: false, failures: [] };
  }

  const failures = [];
  const hasDownstreamToolProvider = providers.some((p) => p.id !== 'perplexity');

  for (let idx = 0; idx < providers.length; idx++) {
    if (signal?.aborted) {
      onEvent?.({ type: 'done' });
      return { ok: true, aborted: true };
    }

    const prov = providers[idx];
    try {
      let result;
      if (typeof prov.customRunner === 'function') {
        result = await prov.customRunner({
          model: prov.model,
          max_tokens,
          max_iterations,
          system,
          tools,
          messages,
          signal,
          effort,
          onEvent,
        });
      } else if (prov.id === 'perplexity') {
        result = await runPerplexityAgentLoop({
          endpoint: prov.endpoint || PERPLEXITY_RESPONSES_URL,
          sonarEndpoint: prov.sonarEndpoint || PERPLEXITY_SONAR_URL,
          apiKey: prov.apiKey,
          perplexityEffort: prov.perplexityEffort || mapEffortToPerplexityEffort(effort),
          explicitModel: prov.explicitModel || null,
          sonarModel: prov.sonarModel || 'sonar-pro',
          max_tokens,
          max_iterations,
          system,
          tools,
          messages,
          signal,
          effort,
          includeWebSearch: true,
          // If no other tool-calling provider is configured (or no custom tools needed),
          // automatically fall back to Perplexity Sonar `/chat/completions` when `/v1/responses` errors!
          allowSonarFallback: !hasDownstreamToolProvider || tools.length === 0,
          onEvent,
          fetchImpl,
        });
      } else if (prov.id === 'anthropic') {
        result = await runAnthropicRouterTurn({
          apiKey: prov.apiKey,
          model: prov.model,
          max_tokens,
          max_iterations,
          system,
          tools,
          messages,
          signal,
          effort,
          onEvent,
        });
      } else if (prov.id === 'openai' || prov.id === 'openrouter') {
        result = await runOpenAICompatibleLoop({
          providerId: prov.id,
          endpoint: prov.endpoint,
          apiKey: prov.apiKey,
          model: prov.model,
          max_tokens,
          max_iterations,
          system,
          tools,
          messages,
          signal,
          effort,
          onEvent,
          fetchImpl,
        });
      } else if (prov.id === 'gemini') {
        result = await runGeminiLoop({
          apiKey: prov.apiKey,
          model: prov.model,
          max_tokens,
          max_iterations,
          system,
          tools,
          messages,
          signal,
          effort,
          onEvent,
          fetchImpl,
        });
      } else {
        throw new Error(`Unsupported provider: ${prov.id}`);
      }

      onEvent?.({ type: 'done' });
      return { ok: true, provider: prov.id, model: result?.model || prov.model, result };
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError') {
        onEvent?.({ type: 'done' });
        return { ok: true, aborted: true };
      }

      const status = Number(err?.status || err?.statusCode || err?.response?.status || 0);
      failures.push({ provider: prov.id, status });

      const canFailover = !err?.emittedAnything && isFailoverError(err, signal);
      if (canFailover) {
        markProviderCooldown(prov.id, prov.apiKey);
        if (idx < providers.length - 1) {
          console.warn(
            `[multiProviderRunner] Provider "${prov.id}" failed (status=${status || 'err'}); failing over to "${providers[idx + 1].id}"`
          );
          continue;
        }
      }

      console.error(
        `[multiProviderRunner] Turn failed on provider "${prov.id}" (status=${status || 'err'})`
      );
      onEvent?.({
        type: 'error',
        message: formatFriendlyProviderError(failures),
      });
      return { ok: false, failures };
    }
  }

  onEvent?.({
    type: 'error',
    message: formatFriendlyProviderError(failures),
  });
  return { ok: false, failures };
}

/**
 * Execute a specialist subagent with automatic multi-provider failover
 * (Perplexity Agent API primary when `PERPLEXITY_API_KEY` is set) and uniform
 * `search_result` block pass-through for parent citations.
 */
async function runMultiProviderSubagent({
  model = 'claude-haiku-4-5',
  effort = 'fast',
  system,
  tools = [],
  userContent,
  max_iterations = 6,
  max_tokens = 1500,
  providersOverride = null,
  fetchImpl = globalThis.fetch,
}) {
  const providers =
    providersOverride ||
    getConfiguredProviders({ requestedModel: model, effort, skipCoolingDown: true });

  if (providers.length === 0) {
    return [{ type: 'text', text: formatFriendlyProviderError([]) }];
  }

  const failures = [];
  const hasDownstreamToolProvider = providers.some((p) => p.id !== 'perplexity');

  for (let idx = 0; idx < providers.length; idx++) {
    const prov = providers[idx];
    try {
      let out;
      if (typeof prov.customSubagentRunner === 'function') {
        out = await prov.customSubagentRunner({
          model: prov.model,
          system,
          tools,
          userContent,
          max_iterations,
          max_tokens,
        });
      } else if (prov.id === 'perplexity') {
        out = await runPerplexityAgentLoop({
          endpoint: prov.endpoint || PERPLEXITY_RESPONSES_URL,
          sonarEndpoint: prov.sonarEndpoint || PERPLEXITY_SONAR_URL,
          apiKey: prov.apiKey,
          perplexityEffort: prov.perplexityEffort || 'low',
          explicitModel: prov.explicitModel || null,
          sonarModel: prov.sonarModel || 'sonar',
          max_tokens,
          max_iterations,
          system,
          tools,
          messages: [{ role: 'user', content: userContent }],
          effort,
          includeWebSearch: true,
          allowSonarFallback: !hasDownstreamToolProvider || tools.length === 0,
          fetchImpl,
        });
      } else if (prov.id === 'anthropic') {
        out = await runAnthropicSubagentTurn({
          apiKey: prov.apiKey,
          model: prov.model,
          max_tokens,
          max_iterations,
          system,
          tools,
          userContent,
        });
      } else if (prov.id === 'openai' || prov.id === 'openrouter') {
        out = await runOpenAICompatibleLoop({
          providerId: prov.id,
          endpoint: prov.endpoint,
          apiKey: prov.apiKey,
          model: prov.model,
          max_tokens,
          max_iterations,
          system,
          tools,
          messages: [{ role: 'user', content: userContent }],
          fetchImpl,
        });
      } else if (prov.id === 'gemini') {
        out = await runGeminiLoop({
          apiKey: prov.apiKey,
          model: prov.model,
          max_tokens,
          max_iterations,
          system,
          tools,
          messages: [{ role: 'user', content: userContent }],
          fetchImpl,
        });
      } else {
        throw new Error(`Unsupported provider: ${prov.id}`);
      }

      const summary = String(out?.summary || '').trim();
      const accumulated = Array.isArray(out?.searchResults) ? out.searchResults : [];

      if (accumulated.length > 0) {
        const first = {
          ...accumulated[0],
          content: [
            { type: 'text', text: `[subagent summary] ${summary || '(no summary)'}` },
            ...(Array.isArray(accumulated[0].content) ? accumulated[0].content : []),
          ],
        };
        return [first, ...accumulated.slice(1)];
      }

      return [{ type: 'text', text: summary || '(subagent returned no result)' }];
    } catch (err) {
      const status = Number(err?.status || err?.statusCode || err?.response?.status || 0);
      failures.push({ provider: prov.id, status });

      if (isFailoverError(err)) {
        markProviderCooldown(prov.id, prov.apiKey);
        if (idx < providers.length - 1) {
          console.warn(
            `[multiProviderRunner] Subagent provider "${prov.id}" failed (status=${status || 'err'}); failing over to "${providers[idx + 1].id}"`
          );
          continue;
        }
      }

      return [{ type: 'text', text: `subagent unavailable: ${formatFriendlyProviderError(failures)}` }];
    }
  }

  return [{ type: 'text', text: `subagent unavailable: ${formatFriendlyProviderError(failures)}` }];
}

module.exports = {
  runMultiProviderRouter,
  runMultiProviderSubagent,
  runPerplexityAgentLoop,
  runPerplexitySonarFallback,
  getConfiguredProviders,
  getActiveProviderStatus,
  isFailoverError,
  formatFriendlyProviderError,
  normalizeSchemaForOpenAI,
  normalizeSchemaForPerplexity,
  normalizeSchemaForGemini,
  convertToolsForPerplexityAgent,
  convertToolsForOpenAI,
  convertToolsForGemini,
  executeBetaTool,
  resetProviderHealthCache,
};
