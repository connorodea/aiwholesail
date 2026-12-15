/**
 * run_deal_hunter — specialist subagent for finding on-market AND off-market /
 * distressed wholesale & investment deals.
 */

const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { runSubagent } = require('../subagentRunner');
const { zillowSearch } = require('../tools/zillowSearch');
const { offmarketLeads } = require('../tools/offmarketLeads');
const { wholesaleDealMath } = require('../tools/wholesaleDealMath');
const { INJECTION_GUARDRAIL } = require('../../llm-prompt-safety');

const SUBAGENT_PROMPT = `You are the Deal Hunter, a specialist that finds the highest-potential wholesale and investor real-estate deals in any US market.

Your mission:
- For on-market spread deals: call zillow_search (default homeType="house"), filter for listings with Zestimates or distress cues, and call wholesale_deal_math on the top candidates to compute 70% MAO and deal grade.
- For off-market / absentee / high-equity / pre-foreclosure / tax-delinquent / tired-landlord requests: call offmarket_leads (action=quicklist or custom_search) AND optionally zillow_search (listing_type="pre_foreclosure" or "for_sale") to surface the best distressed opportunities.

Rules:
- Sort surfaced deals by spread / motivation descending. Surface the top 3-6 deals.
- Include for each deal: address, price, ARV/Zestimate, spread $/%, 70% MAO (when computable), beds/baths/sqft, days on market or distress signals, and zpid.
- End with a crisp 1-2 sentence recommendation on the #1 deal and suggested next action (underwrite, skip-trace owner, or save to pipeline).
- Never fabricate listings, prices, or zpids.
- Hard cap at 6 tool calls.${INJECTION_GUARDRAIL}`;

const inputSchema = z.object({
  query: z.string().describe('User\'s natural-language deal-finding request — e.g. "find me top 5 wholesale deals in 85032" or "find absentee high-equity off-market leads in Maricopa County".'),
});

const runDealHunter = betaZodTool({
  name: 'run_deal_hunter',
  description:
    'Delegate to the Deal Hunter specialist subagent whenever the user wants to FIND on-market spread deals OR off-market / distressed / absentee / pre-foreclosure / high-equity leads in a ZIP, city, or county. Returns the top ranked deals with spreads, MAO, and Zillow citations.',
  inputSchema,
  run: async ({ query }) =>
    runSubagent({
      model: 'claude-haiku-4-5',
      system: SUBAGENT_PROMPT,
      tools: [zillowSearch, offmarketLeads, wholesaleDealMath],
      userContent: query,
      max_iterations: 6,
    }),
});

module.exports = { runDealHunter };
