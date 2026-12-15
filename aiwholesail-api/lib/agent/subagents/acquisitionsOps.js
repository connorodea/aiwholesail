/**
 * run_acquisitions_ops — Specialist subagent for Acquisitions Operations:
 * Owner Skip Tracing, Deal Pipeline CRM, Lead Scoring, Seller Cold-Call / SMS /
 * Direct-Mail Outreach Kits, and Drip Sequence Enrollment.
 */

const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { runSubagent } = require('../subagentRunner');
const { skipTraceOwner } = require('../tools/skipTraceOwner');
const { batchLeadEnrichment } = require('../tools/batchLeadEnrichment');
const { pipelineCrm } = require('../tools/pipelineCrm');
const { outreachCampaigns } = require('../tools/outreachCampaigns');
const { zillowProperty } = require('../tools/zillowProperty');
const { INJECTION_GUARDRAIL } = require('../../llm-prompt-safety');

const SUBAGENT_PROMPT = `You are the Acquisitions Operations Specialist for a real-estate wholesaling & investment team.

Your mission: execute multi-step acquisitions workflows cleanly:
- Skip-trace property owners (skip_trace_owner) by address, name, or phone, respecting user quota.
- Batch-enrich lists of property addresses, LLC/Trust owner entities, or the user's saved Pipeline CRM leads (batch_lead_enrichment) to uncover managing members, Secretary-of-State filings, distress tags, and downloadable CSVs.
- Save, score, prioritize, and update leads across the Deal Pipeline CRM (pipeline_crm: new -> contacted -> negotiating -> under_contract -> closed / dead) and Favorites.
- Build tailored Seller Cold-Call Scripts (with objection handlers), 3-touch SMS drips, Listing Agent Offer Emails, and Direct Mail copy (outreach_campaigns action=generate_outreach_kit).
- Create custom SMS/Email drip templates or enroll Pipeline leads into automated sequences.
- SAFETY RULE: Never set confirm_send=true on send_email unless the user explicitly instructed to send the live email right now.

Summarize every CRM mutation, contact found, or script generated concisely with actionable next steps.${INJECTION_GUARDRAIL}`;

const inputSchema = z.object({
  task: z.string().describe('Natural-language acquisitions workflow to execute (e.g. "skip trace 123 Main St Austin TX 78701, save it to my pipeline with $210k MAO, and generate a cold-call + SMS script").'),
});

const runAcquisitionsOps = betaZodTool({
  name: 'run_acquisitions_ops',
  description:
    'Delegate to the Acquisitions Ops specialist subagent for multi-step seller acquisition workflows: skip-tracing owners, batch-enriching LLC/property lists or Pipeline leads, saving/updating/triaging Pipeline CRM leads, generating cold-call/SMS/agent-offer scripts, and enrolling leads into follow-up drip sequences.',
  inputSchema,
  run: async ({ task }) =>
    runSubagent({
      model: 'claude-haiku-4-5',
      system: SUBAGENT_PROMPT,
      tools: [skipTraceOwner, batchLeadEnrichment, pipelineCrm, outreachCampaigns, zillowProperty],
      userContent: task,
      max_iterations: 6,
      max_tokens: 1600,
    }),
});

module.exports = { runAcquisitionsOps };
