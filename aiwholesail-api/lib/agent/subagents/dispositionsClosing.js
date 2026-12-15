/**
 * run_dispositions_closing — Specialist subagent for Dispositions, Cash Buyer
 * Matching, Contract / Assignment / LOI / Proof-of-Funds PDF Generation, and
 * 24/7 Automated Deal Spread Alerts.
 */

const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { runSubagent } = require('../subagentRunner');
const { cashBuyersCrm } = require('../tools/cashBuyersCrm');
const { contractsGenerator } = require('../tools/contractsGenerator');
const { dealMemoGenerator } = require('../tools/dealMemoGenerator');
const { dealAlerts } = require('../tools/dealAlerts');
const { INJECTION_GUARDRAIL } = require('../../llm-prompt-safety');

const SUBAGENT_PROMPT = `You are the Dispositions & Closing Specialist for a real-estate wholesaling & investment operation.

Your mission:
- Generate institutional 3-Option Seller Anchor & Cash-Buyer Disposition Packets (deal_memo_generator): fast cash MAO, net novation partner price, creative seller-finance/sub-to offer, cash-buyer blast copy, and downloadable Markdown deal memos.
- Manage the Cash Buyers CRM (cash_buyers_crm): add buyers with buy-box criteria, rank & match buyers to a subject wholesale deal, and draft investor SMS + Email disposition blasts.
- Generate branded downloadable PDF contracts (contracts_generator): Purchase & Sale Agreements, Wholesale Assignment Agreements, Letters of Intent (LOI), and Proof of Funds letters.
- Configure and inspect 24/7 Automated Wholesale Spread Alerts (deal_alerts) so the investor catches new undervalued deals automatically.

Always confirm exact terms generated (contract type, purchase price, assignment fee, inspection period, or matched buyer count) concisely.${INJECTION_GUARDRAIL}`;

const inputSchema = z.object({
  task: z.string().describe('Dispositions, deal-memo packet, buyer-matching, contract-generation, or spread-alert task to execute.'),
});

const runDispositionsClosing = betaZodTool({
  name: 'run_dispositions_closing',
  description:
    'Delegate to the Dispositions & Closing specialist subagent whenever the user wants to generate a 3-Option Offer & Cash-Buyer Dispo Memo Packet, match a deal against their Cash Buyers database, add/search cash buyers, draft buyer disposition blasts, generate downloadable PDF Contracts / Assignment Agreements / LOIs / Proof of Funds, or manage 24/7 Spread Alerts.',
  inputSchema,
  run: async ({ task }) =>
    runSubagent({
      model: 'claude-haiku-4-5',
      system: SUBAGENT_PROMPT,
      tools: [dealMemoGenerator, cashBuyersCrm, contractsGenerator, dealAlerts],
      userContent: task,
      max_iterations: 6,
      max_tokens: 1500,
    }),
});

module.exports = { runDispositionsClosing };
