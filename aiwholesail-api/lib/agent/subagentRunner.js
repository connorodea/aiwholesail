/**
 * Shared subagent execution helper — Perplexity-First Multi-Provider Runner.
 *
 * Routes to Perplexity Agent API (`POST https://api.perplexity.ai/v1/responses`,
 * `effort: "low"` + built-in `web_search` + custom tools) whenever
 * `PERPLEXITY_API_KEY` is configured, with automatic failover to Anthropic,
 * OpenAI, Google Gemini, or OpenRouter on 401/403/429/5xx.
 *
 * Returns uniform content blocks (`search_result` blocks when inner tools return
 * citations, or a plain `text` block otherwise) ready for the parent `tool_result`.
 */

const { runMultiProviderSubagent } = require('./multiProviderRunner');

/**
 * Run a subagent and return content blocks ready to hand back to the parent
 * tool_result. Includes accumulated search_result blocks for citation
 * pass-through.
 *
 * @param {object}   opts
 * @param {string}   opts.model              e.g. 'claude-haiku-4-5'
 * @param {string}   [opts.effort='fast']    e.g. 'fast' -> Perplexity 'low'
 * @param {string}   opts.system             system prompt for the subagent
 * @param {Array}    opts.tools              betaZodTool / betaTool instances
 * @param {string}   opts.userContent        user-role text for the subagent
 * @param {number}   [opts.max_iterations=6] cap on agentic loop iterations
 * @param {number}   [opts.max_tokens=1500]
 * @returns {Promise<Array>} content blocks for the parent tool_result
 */
async function runSubagent({
  model,
  effort = 'fast',
  system,
  tools,
  userContent,
  max_iterations = 6,
  max_tokens = 1500,
}) {
  return runMultiProviderSubagent({
    model,
    effort,
    system,
    tools,
    userContent,
    max_iterations,
    max_tokens,
  });
}

module.exports = { runSubagent };
