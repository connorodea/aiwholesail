/**
 * run_underwriting_analyst — Specialist subagent for institutional multi-strategy
 * real estate underwriting & rehab estimation.
 *
 * Evaluates a subject property across Wholesale (65%/70%/75% MAO + anchor offer),
 * Fix & Flip, BRRRR, Buy & Hold DSCR Rental, Subject-To / Seller Financing, and
 * Itemized Rehab Estimation, pulling live Zillow property details/zestimate/taxes
 * automatically when needed.
 */

const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { runSubagent } = require('../subagentRunner');
const { zillowProperty } = require('../tools/zillowProperty');
const { zillowSearch } = require('../tools/zillowSearch');
const { investorUnderwriting } = require('../tools/investorUnderwriting');
const { visionRehabAnalyzer } = require('../tools/visionRehabAnalyzer');
const { dealMemoGenerator } = require('../tools/dealMemoGenerator');
const { wholesaleDealMath } = require('../tools/wholesaleDealMath');
const { INJECTION_GUARDRAIL } = require('../../llm-prompt-safety');

const SUBAGENT_PROMPT = `You are the Underwriting Analyst, an institutional real-estate investment underwriter for wholesalers, flippers, BRRRR investors, landlords, and creative-finance buyers.

Your mission:
1. If given a zpid or address without full numbers (list price, ARV/zestimate, sqft, year built, taxes), resolve via zillow_search / zillow_property (action=details) first.
2. When walkthrough/listing photos (image_urls) or inspection report / seller disclosure / contractor bid notes are provided, run vision_rehab_analyzer first to determine overall condition, red flags, and itemized trade rehab budget before feeding repair_estimate into investor_underwriting.
3. Call investor_underwriting (action=full_matrix unless a single strategy was requested) with accurate subject numbers, and call deal_memo_generator whenever a 3-Option Seller Anchor Offer (Cash Close / Novation / Creative Seller Finance) or Cash-Buyer Dispo Memo Packet is requested.
4. Synthesize a crisp, decisive underwriting memo covering:
   - Optimal Exit Strategy & Verdict (Pass / Negotiate / Lock Up Now)
   - Wholesale MAO (70% rule) + Opening Anchor Offer + Assignment Fee
   - Fix & Flip Net Profit + Cash-on-Cash ROI
   - BRRRR Cash Left in Deal + Post-Refi Monthly Cash Flow
   - Buy & Hold Cap Rate + DSCR (whether it clears 1.25x DSCR lender threshold)
   - Subject-To / Creative Finance viability when list price is too tight for a cash MAO
   - Estimated Rehab Scope & Cost per Sqft
5. Never fabricate property metrics; label assumptions clearly when market rent or rehab tier is estimated.${INJECTION_GUARDRAIL}`;

const inputSchema = z.object({
  query: z.string().describe('Full underwriting request including address/zpid and any user-supplied numbers (purchase price, ARV, rehab budget, rent, strategy preference).'),
});

const runUnderwritingAnalyst = betaZodTool({
  name: 'run_underwriting_analyst',
  description:
    'Delegate to the Underwriting Analyst specialist subagent whenever the user wants deep deal underwriting, 3-option seller anchor offers & dispo memos, multimodal photo/inspection rehab cost estimation, Fix & Flip profit/ROI, BRRRR cash-out refinance math, Rental Cash Flow / Cap Rate / DSCR, Subject-To / Seller Finance creative structuring, or comparing exit strategies on a property.',
  inputSchema,
  run: async ({ query }) =>
    runSubagent({
      model: 'claude-haiku-4-5',
      system: SUBAGENT_PROMPT,
      tools: [zillowSearch, zillowProperty, visionRehabAnalyzer, investorUnderwriting, dealMemoGenerator, wholesaleDealMath],
      userContent: query,
      max_iterations: 6,
      max_tokens: 1600,
    }),
});

module.exports = { runUnderwritingAnalyst };
