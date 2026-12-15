/**
 * browser_decision_agent — Probabilistic Browser Decision Agent Tool.
 *
 * Adapts the Perplexity Cookbook `decisions-api-browser-agent` architecture to
 * AIWholesail real-estate due diligence: inspecting public County Assessor/Tax
 * parcel portals, Secretary-of-State LLC registries, municipal zoning codes,
 * foreclosure notices, and public property pages.
 *
 * Emits a `browser_agent_run` SSE artifact (`emitAgentArtifact`) containing the
 * 6-question calibrated probability trace, cutoff decisions, `#observed-output`
 * terminal log, and structured `extracted_data`.
 */

const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { emitAgentArtifact } = require('../context');
const { runBrowserDecisionAgent } = require('../browserAgentEngine');

let testRuntimeOverrides = null;

function setBrowserAgentTestOverrides(overrides = null) {
  testRuntimeOverrides = overrides;
}

const STATUS_BADGE_LABELS = {
  goal_reached: 'Goal Reached',
  stopped: 'Stopped',
  blocked_captcha: 'Blocked · CAPTCHA Gate',
  blocked_ssrf: 'Blocked · SSRF Guard',
  risk_review: 'Stopped · Risk Review',
  error: 'Fetch Error',
};

function formatArtifactHostLabel(urlStr) {
  try {
    return new URL(urlStr).hostname.replace(/^www\./i, '');
  } catch {
    return String(urlStr || 'Public Portal').slice(0, 40);
  }
}

async function executeBrowserDecisionAgent(input, overrides = null) {
  const merged = { ...(testRuntimeOverrides || {}), ...(overrides || {}) };
  const result = await runBrowserDecisionAgent({
    startUrl: input.url,
    goal: input.goal,
    maxSteps: input.max_steps ?? 4,
    ...merged,
  });

  const hostLabel = formatArtifactHostLabel(result.final_url || result.start_url);
  const statusLabel = STATUS_BADGE_LABELS[result.status] || 'Completed';
  const titleSubject = result.extracted_data?.page_title || hostLabel;

  emitAgentArtifact({
    kind: 'browser_agent_run',
    title: `Browser Agent — ${titleSubject}`,
    subtitle: `${statusLabel} · ${result.total_steps} step${result.total_steps === 1 ? '' : 's'} · ${result.model}`,
    data: result,
  });

  return result;
}

const inputSchema = z.object({
  url: z
    .string()
    .describe(
      'Public https:// URL to inspect (e.g. County Assessor parcel page, Secretary of State LLC entity record, municipal zoning/Municode page, or public property listing).'
    ),
  goal: z
    .string()
    .describe(
      'Concrete real-estate due-diligence objective (e.g. "Extract parcel APN, owner LLC, assessed value, and tax delinquency status" or "Find Managing Member and Registered Agent").'
    ),
  max_steps: z
    .number()
    .int()
    .min(1)
    .max(8)
    .optional()
    .describe('Maximum probabilistic navigation/scroll steps (default 4, max 8).'),
});

const browserDecisionAgent = betaZodTool({
  name: 'browser_decision_agent',
  description:
    'Inspect and navigate a specific public https:// real-estate, County Assessor/Tax, Secretary-of-State LLC, zoning, or foreclosure URL using the calibrated 6-question Decisions API cutoff engine. Extracts numbered page targets, evaluates calibrated probabilities (click, scroll, dismiss, risk_review, stop), halts immediately on any CAPTCHA/anti-bot gate or private IP, and returns structured property/entity facts plus an auditable #observed-output trace.',
  inputSchema,
  run: async (input) => {
    const result = await executeBrowserDecisionAgent(input);
    return [{ type: 'text', text: JSON.stringify(result, null, 2) }];
  },
});

module.exports = {
  browserDecisionAgent,
  executeBrowserDecisionAgent,
  setBrowserAgentTestOverrides,
};
