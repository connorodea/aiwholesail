/**
 * Multi-Provider & Effort-Tier Model Router ("The best quality for any cost").
 *
 * Implements:
 *   1. Perplexity-First Effort Tiers (matching Perplexity Agent API `POST /v1/responses`):
 *      - `fast`          -> Perplexity `effort: "low"`    (fallback: Haiku 4.5 / gpt-4o-mini / gemini-2.5-flash)
 *      - `balanced`      -> Perplexity `effort: "medium"` (fallback: Sonnet 4.6 / gpt-4o / gemini-2.5-flash)
 *      - `deep_research` -> Perplexity `effort: "high"`   (fallback: Sonnet 4.6 Research Scientist protocol)
 *   2. Perplexity Grounded Search & Sonar Gateway
 *      (`PERPLEXITY_API_KEY` -> `https://api.perplexity.ai/v1/responses` and
 *      `https://api.perplexity.ai/chat/completions` with `search_domain_filter`
 *      and live web citations).
 */

const axios = require('axios');

const EFFORT_PROFILES = {
  fast: {
    id: 'fast',
    label: 'Fast · Best Cost',
    perplexityEffort: 'low',
    perplexitySonarModel: 'sonar',
    routerModel: 'claude-haiku-4-5',
    subagentModel: 'claude-haiku-4-5',
    maxTokens: 1600,
    maxIterations: 5,
    systemDirective:
      '\n\n# Effort Mode: FAST (Low-Latency / Cost-Optimized)\nPrefer direct tool calls over multi-hop subagents when possible. Keep prose ultra-concise (3-5 bullets max).',
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced · Deal Partner',
    perplexityEffort: 'medium',
    perplexitySonarModel: 'sonar-pro',
    routerModel: 'claude-sonnet-4-6',
    subagentModel: 'claude-haiku-4-5',
    maxTokens: 2800,
    maxIterations: 10,
    systemDirective: '',
  },
  deep_research: {
    id: 'deep_research',
    label: 'Deep Research Scientist',
    perplexityEffort: 'high',
    perplexitySonarModel: 'sonar-pro',
    routerModel: 'claude-sonnet-4-6',
    subagentModel: 'claude-haiku-4-5',
    maxTokens: 4000,
    maxIterations: 14,
    systemDirective:
      '\n\n# Effort Mode: AUTOMATED RESEARCH SCIENTIST (Deep Multi-Wave Analysis)\nAct as an institutional real-estate research scientist:\n1. Gather multi-angle evidence (comps, multi-strategy underwriting, seller motivation, and municipal/regulatory/entity research when relevant).\n2. Cross-check assumptions and include a sensitivity or bull/base/bear risk view.\n3. Deliver an executive investment memo with explicit numbers, citations, and concrete next actions.',
  },
};

function resolveEffortProfile(effort) {
  const key = String(effort || 'balanced').toLowerCase();
  return EFFORT_PROFILES[key] || EFFORT_PROFILES.balanced;
}

/**
 * Map AIWholesail effort tier (`fast` | `balanced` | `deep_research`) to
 * Perplexity Agent API effort (`low` | `medium` | `high`).
 */
function mapEffortToPerplexityEffort(effort) {
  const key = String(effort || 'balanced').toLowerCase();
  if (key === 'low' || key === 'medium' || key === 'high') return key;
  if (key === 'fast') return 'low';
  if (key === 'deep_research') return 'high';
  return 'medium';
}

function getPerplexityApiKey() {
  return (process.env.PERPLEXITY_API_KEY || process.env.PPLX_API_KEY || '').trim();
}

/**
 * Call Perplexity's Grounded Web Search / Sonar API when `PERPLEXITY_API_KEY`
 * is present, supporting `search_domain_filter` (allowlist OR `-` denylist,
 * never mixed per Perplexity Cookbook rules!).
 */
async function queryPerplexityGrounded({
  prompt,
  systemPrompt = 'You are a precise real-estate and corporate-records research analyst. Cite every factual claim.',
  domainFilter = null,
  model = null,
}) {
  const apiKey = getPerplexityApiKey();
  if (!apiKey) {
    return { configured: false, answer: null, citations: [] };
  }

  const chosenModel = model || process.env.PERPLEXITY_MODEL || 'sonar-pro';
  const body = {
    model: chosenModel,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: prompt },
    ],
    temperature: 0.1,
  };

  if (Array.isArray(domainFilter) && domainFilter.length > 0) {
    body.search_domain_filter = domainFilter.slice(0, 10);
  }

  const resp = await axios.post('https://api.perplexity.ai/chat/completions', body, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    timeout: 25000,
  });

  const answer = resp.data?.choices?.[0]?.message?.content || '';
  const citations = resp.data?.citations || [];
  return {
    configured: true,
    model: chosenModel,
    answer,
    citations,
  };
}

module.exports = {
  EFFORT_PROFILES,
  resolveEffortProfile,
  mapEffortToPerplexityEffort,
  getPerplexityApiKey,
  queryPerplexityGrounded,
};
