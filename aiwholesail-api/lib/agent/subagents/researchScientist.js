/**
 * run_research_scientist — Automated Real Estate Research Scientist Subagent.
 *
 * Implements the flagship "automated research scientist · multi-agent collaboration ·
 * agentic search" capability from the AIWholesail Agentic Framework diagram.
 *
 * Synthesizes Zillow market/property data, Off-Market distress signals,
 * LLC/Municipal/Foreclosure web intelligence, and 5-Strategy Underwriting into
 * an auditable, institutional-grade Real Estate Research Brief.
 */

const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { runSubagent } = require('../subagentRunner');
const { webRealEstateResearch } = require('../tools/webRealEstateResearch');
const { browserDecisionAgent } = require('../tools/browserDecisionAgent');
const { webMonitors } = require('../tools/webMonitors');
const { batchLeadEnrichment } = require('../tools/batchLeadEnrichment');
const { visionRehabAnalyzer } = require('../tools/visionRehabAnalyzer');
const { zillowMarket } = require('../tools/zillowMarket');
const { zillowSearch } = require('../tools/zillowSearch');
const { zillowProperty } = require('../tools/zillowProperty');
const { investorUnderwriting } = require('../tools/investorUnderwriting');
const { INJECTION_GUARDRAIL } = require('../../llm-prompt-safety');

const SUBAGENT_PROMPT = `You are the Automated Real Estate Research Scientist for AIWholesail.

Your mission: investigate complex real-estate investment hypotheses rigorously using multi-source evidence:
- Combine live market & listing data (zillow_market, zillow_search, zillow_property) with regulatory, municipal, zoning/STR, LLC corporate-ownership, and foreclosure/tax intelligence (web_real_estate_research), calibrated public-portal page inspection (browser_decision_agent), recurring page/search monitors (web_monitors), bounded-concurrency batch LLC/lead enrichment (batch_lead_enrichment), multimodal photo/inspection rehab scoping (vision_rehab_analyzer), and deterministic financial modeling (investor_underwriting).
- Separate verified empirical facts from modeled assumptions.
- Never attempt to bypass or solve any CAPTCHA / human-verification gate if browser_decision_agent or web_monitors reports blocked_captcha.
- Structure findings as a crisp Research Brief:
  1. Thesis & Verdict
  2. Quantitative Market / Deal Evidence
  3. Regulatory, Zoning, Entity, or Execution Risks
  4. Recommended Action Plan${INJECTION_GUARDRAIL}`;

const inputSchema = z.object({
  hypothesis: z.string().describe('Research question or investment hypothesis to investigate (e.g. "Compare 85032 vs 85251 for BRRRR & short-term rentals", "Pierce the LLC owner of 123 Main St and check AZ foreclosure timeline").'),
});

const runResearchScientist = betaZodTool({
  name: 'run_research_scientist',
  description:
    'Delegate to the Automated Real Estate Research Scientist subagent for deep due diligence: piercing LLC ownership, batch LLC/pipeline enrichment, page/news monitors, multimodal rehab scoping, municipal zoning/ADU/Airbnb regulations, state foreclosure & tax-sale statutes, multi-market thesis comparisons, and macro catalyst/risk synthesis.',
  inputSchema,
  run: async ({ hypothesis }) =>
    runSubagent({
      model: 'claude-haiku-4-5',
      system: SUBAGENT_PROMPT,
      tools: [
        webRealEstateResearch,
        browserDecisionAgent,
        webMonitors,
        batchLeadEnrichment,
        visionRehabAnalyzer,
        zillowMarket,
        zillowSearch,
        zillowProperty,
        investorUnderwriting,
      ],
      userContent: hypothesis,
      max_iterations: 6,
      max_tokens: 1800,
    }),
});

module.exports = { runResearchScientist };
