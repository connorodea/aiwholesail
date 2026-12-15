/**
 * outreach_campaigns — Multi-Channel Seller & Agent Outreach Kit, Drip
 * Sequences & Direct Email Tool.
 *
 * Capabilities:
 *   1. `generate_outreach_kit`: Tailored Cold Call Script (with rapport, discovery,
 *      anchor offer, and 3 objection handlers), 3-touch SMS drip, Listing Agent
 *      Offer Email, and Direct Mail Postcard copy.
 *   2. `list_templates` / `create_template`: Manage multi-step SMS & Email sequences.
 *   3. `enroll_lead`: Enroll a Pipeline lead into an automated drip sequence.
 *   4. `send_email`: Send an email via Resend ONLY when `confirm_send: true` is
 *      explicitly confirmed by the user.
 */

const { Resend } = require('resend');
const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { query } = require('../../../config/database');
const { checkDatabaseRateLimit } = require('../../../middleware/rateLimit');
const { requireAgentUser, emitAgentArtifact } = require('../context');
const { evaluateActionGate } = require('../actionGate');

function buildSellerOutreachKit(input, investorName = 'Investor') {
  const seller = input.seller_name || 'there';
  const addr = input.property_address || 'your property';
  const anchorOffer = input.anchor_offer
    ? `$${Number(input.anchor_offer).toLocaleString()}`
    : (input.mao ? `$${Number(Math.round(input.mao * 0.9)).toLocaleString()}` : 'a fair all-cash price');
  const maoStr = input.mao ? `$${Number(input.mao).toLocaleString()}` : anchorOffer;
  const signalNote = input.distress_context
    ? `Context noted: ${input.distress_context}`
    : 'Standard off-market / as-is cash positioning';

  const coldCallScript = [
    `1) OPENER (Warm & Low-Pressure):`,
    `"Hey ${seller}, this is ${investorName} — I'm a local buyer looking at properties near ${addr}. Did I catch you at an awful time, or do you have 45 seconds?"`,
    ``,
    `2) MOTIVATION & CONDITION DISCOVERY:`,
    `"I noticed ${addr} and wanted to ask — have you given any thought to considering a straightforward cash offer on it in the next few months, even just to see where numbers land?"`,
    `• Follow-up: "How have the roof, AC, and kitchen held up over the years? Anything major you'd want a buyer to handle as-is?"`,
    `• Timeline: "If the price made sense and you didn't have to pay commissions, closing costs, or touch a paintbrush, what timeline would be ideal for you?"`,
    ``,
    `3) SOFT ANCHOR & OFFER FRAME:`,
    `"Based on nearby sales and taking the property completely AS-IS with zero agent fees or repairs, most buyers in our position are landing around ${anchorOffer} (up to ${maoStr} if walkthrough looks clean), closing on whatever date you pick. How close does that get us to something that works for you?"`,
    ``,
    `4) OBJECTION HANDLERS:`,
    `• "That's too low": "Totally hear you — if we can't make cash work, we also buy properties closer to your number using flexible seller terms where you get monthly income without tenant headaches. What price did you have in mind?"`,
    `• "Just send me something in writing": "Happy to — what's your best email? I'll send a simple 1-page Letter of Intent today so you have real numbers on paper."`,
    `• "Not selling right now": "No rush at all. Mind if I text you my contact card so you have a direct cash buyer in your pocket whenever plans change?"`,
  ].join('\n');

  const smsSequence = [
    `Day 0 (Initial): Hi ${seller}, this is ${investorName}. I'm buying a property near ${addr} this month — would you be open to a no-obligation cash offer as-is (no fees or repairs)?`,
    `Day 3 (Follow-up): Hey ${seller}, quick follow-up on ${addr}. Even if it needs updates or has tenants, we buy as-is and cover closing costs. Worth a quick 3-min chat?`,
    `Day 7 (Value/Soft Close): Hi ${seller}, last note from me for now on ${addr}. I can put together a written cash or seller-terms offer around ${anchorOffer}–${maoStr} whenever timing is right for you. - ${investorName}`,
  ];

  const agentOfferEmail = {
    subject: `Cash Offer Inquiry / LOI — ${addr}`,
    body: [
      `Hi Listing Agent,`,
      ``,
      `Hope your week is going well! We've underwritten ${addr} and would like to submit a clean, as-is cash offer with quick close:`,
      ``,
      `• Proposed Purchase Price: ${maoStr}`,
      `• Financing: Cash / Private Capital (No financing or appraisal contingency)`,
      `• Inspection Period: 7–10 business days (for major structural/mechanical verification only)`,
      `• Closing: 14–21 days (or flexible to Seller's preferred timeline)`,
      `• Condition: 100% AS-IS — Seller makes zero repairs or cleanout`,
      ``,
      `Let me know how the seller reacts to these terms and I can send over the signed Purchase Agreement + Proof of Funds today.`,
      ``,
      `Best,`,
      investorName,
    ].join('\n'),
  };

  const directMailPostcard =
    `Hi ${seller} — My name is ${investorName}, and I'd love to buy ${addr} directly from you for CASH. ` +
    `No realtors, 0% commissions, no open houses, and you don't even need to sweep the floor. ` +
    `Call or text me anytime for a fair 5-minute offer!`;

  return {
    property_address: addr,
    seller_name: seller,
    context: signalNote,
    cold_call_script: coldCallScript,
    sms_sequence: smsSequence,
    agent_offer_email: agentOfferEmail,
    direct_mail_copy: directMailPostcard,
  };
}

const stepSchema = z.object({
  step_order: z.number().int().min(1),
  day_offset: z.number().int().min(0),
  channel: z.enum(['sms', 'email']).default('sms'),
  subject: z.string().optional(),
  message_template: z.string(),
});

const inputSchema = z.object({
  action: z.enum([
    'generate_outreach_kit',
    'list_templates',
    'create_template',
    'enroll_lead',
    'send_email',
  ]).default('generate_outreach_kit'),
  // generate_outreach_kit
  property_address: z.string().optional(),
  seller_name: z.string().optional(),
  mao: z.number().optional(),
  anchor_offer: z.number().optional(),
  distress_context: z.string().optional(),
  // create_template
  template_name: z.string().optional(),
  template_description: z.string().optional(),
  steps: z.array(stepSchema).optional(),
  // enroll_lead
  lead_id: z.string().optional(),
  template_id: z.string().optional(),
  // send_email
  to_email: z.string().email().optional(),
  subject: z.string().optional(),
  body_text: z.string().optional(),
  confirm_send: z.boolean().default(false).describe('MUST be true ONLY when the user has explicitly asked/confirmed sending the live email now.'),
});

const outreachCampaigns = betaZodTool({
  name: 'outreach_campaigns',
  description:
    'Generate tailored Seller Cold-Call Scripts, 3-touch SMS Sequences, Listing Agent Offer Emails, and Direct Mail copy (`generate_outreach_kit`), manage automated multi-step outreach templates (`list_templates`, `create_template`), enroll Pipeline leads into drip campaigns (`enroll_lead`), or send a confirmed email (`send_email` with confirm_send=true).',
  inputSchema,
  run: async (input) => {
    const user = requireAgentUser();
    const investorName = user.fullName || user.email?.split('@')[0] || 'Your Local Buyer';

    if (input.action === 'generate_outreach_kit') {
      const kit = buildSellerOutreachKit(input, investorName);
      emitAgentArtifact({
        kind: 'outreach_kit',
        title: `Seller & Agent Acquisition Kit — ${kit.property_address}`,
        subtitle: `Cold Call Script · 3-Step SMS · Agent Offer Email · Direct Mail`,
        data: {
          channel_type: 'acquisition',
          ...kit,
        },
      });
      return [{ type: 'text', text: JSON.stringify(kit, null, 2) }];
    }

    if (input.action === 'list_templates') {
      const res = await query(
        `SELECT st.id, st.name, st.description, st.category, st.is_prebuilt,
                (SELECT json_agg(ss ORDER BY ss.step_order)
                   FROM sequence_steps ss WHERE ss.sequence_template_id = st.id) AS steps
           FROM sequence_templates st
          WHERE st.user_id = $1 OR st.is_prebuilt = TRUE
          ORDER BY st.is_prebuilt DESC, st.created_at DESC`,
        [user.id]
      );
      return [{ type: 'text', text: JSON.stringify({ templates: res.rows }, null, 2) }];
    }

    if (input.action === 'create_template') {
      if (!input.template_name || !Array.isArray(input.steps) || input.steps.length === 0) {
        return [{ type: 'text', text: 'Error: template_name and at least 1 step in steps[] are required.' }];
      }
      const tplRes = await query(
        `INSERT INTO sequence_templates (user_id, name, description, category, is_prebuilt)
         VALUES ($1, $2, $3, 'custom', FALSE)
         RETURNING *`,
        [user.id, input.template_name, input.template_description || 'Created by AIWholesail Agent']
      );
      const tpl = tplRes.rows[0];
      for (const s of input.steps) {
        await query(
          `INSERT INTO sequence_steps (sequence_template_id, step_order, day_offset, channel, subject, message_template)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [tpl.id, s.step_order, s.day_offset, s.channel || 'sms', s.subject || null, s.message_template]
        );
      }
      return [{
        type: 'text',
        text: JSON.stringify({ created: true, template_id: tpl.id, name: tpl.name, step_count: input.steps.length }, null, 2),
      }];
    }

    if (input.action === 'enroll_lead') {
      if (!input.lead_id) {
        return [{ type: 'text', text: 'Error: lead_id is required to enroll a lead in a sequence.' }];
      }
      const leadCheck = await query('SELECT * FROM leads WHERE id = $1 AND user_id = $2', [input.lead_id, user.id]);
      if (leadCheck.rows.length === 0) {
        return [{ type: 'text', text: `Lead ${input.lead_id} not found.` }];
      }
      // Default to prebuilt Initial Outreach if template_id omitted
      const templateId = input.template_id || '00000000-0000-0000-0000-000000000001';
      const stepsRes = await query(
        'SELECT * FROM sequence_steps WHERE sequence_template_id = $1 ORDER BY step_order ASC',
        [templateId]
      );
      if (stepsRes.rows.length === 0) {
        return [{ type: 'text', text: `Sequence template ${templateId} has no steps.` }];
      }

      const variables = {
        seller_name: input.seller_name || 'Homeowner',
        property_address: leadCheck.rows[0].property_data?.address || input.property_address || 'your property',
        your_name: investorName,
        offer_amount: input.mao ? `$${Number(input.mao).toLocaleString()}` : '',
      };

      const enr = await query(
        `INSERT INTO lead_sequences (lead_id, sequence_template_id, user_id, status, current_step, variables)
         VALUES ($1, $2, $3, 'active', 1, $4)
         RETURNING *`,
        [input.lead_id, templateId, user.id, JSON.stringify(variables)]
      );

      for (const step of stepsRes.rows) {
        await query(
          `INSERT INTO sequence_executions (lead_sequence_id, step_order, channel, scheduled_date, status)
           VALUES ($1, $2, $3, NOW() + ($4 || ' days')::interval, 'pending')`,
          [enr.rows[0].id, step.step_order, step.channel, String(step.day_offset || 0)]
        );
      }

      return [{
        type: 'text',
        text: JSON.stringify({
          enrolled: true,
          lead_sequence_id: enr.rows[0].id,
          lead_id: input.lead_id,
          template_id: templateId,
          scheduled_steps: stepsRes.rows.length,
        }, null, 2),
      }];
    }

    if (input.action === 'send_email') {
      if (!input.to_email || !input.subject || !input.body_text) {
        return [{ type: 'text', text: 'Error: to_email, subject, and body_text are required for send_email.' }];
      }
      const gate = evaluateActionGate({ toolName: 'outreach_campaigns', action: 'send_email', input });
      if (gate.verdict === 'block') {
        return [{
          type: 'text',
          text: JSON.stringify({
            sent: false,
            requires_confirmation: true,
            action_gate: gate,
            draft: { to: input.to_email, subject: input.subject, body: input.body_text },
            message: gate.reason,
          }, null, 2),
        }];
      }
      if (!process.env.RESEND_API_KEY) {
        return [{ type: 'text', text: 'Email service (RESEND_API_KEY) is not configured in this environment; share the drafted email copy directly.' }];
      }
      const rl = await checkDatabaseRateLimit(user.id, 'send-email', 20, 1);
      if (!rl.allowed) {
        return [{ type: 'text', text: 'Email rate limit exceeded (max 20/min). Try again shortly.' }];
      }
      const resend = new Resend(process.env.RESEND_API_KEY);
      const html = `<div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; line-height: 1.6; color: #111;">${input.body_text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\n/g, '<br/>')}</div>`;
      const { data, error } = await resend.emails.send({
        from: `${investorName} via AIWholesail <noreply@aiwholesail.com>`,
        replyTo: user.email || undefined,
        to: [input.to_email],
        subject: input.subject,
        html,
      });
      if (error) {
        return [{ type: 'text', text: `Failed to send email: ${error.message || JSON.stringify(error)}` }];
      }
      return [{ type: 'text', text: JSON.stringify({ sent: true, to: input.to_email, message_id: data?.id }, null, 2) }];
    }

    return [{ type: 'text', text: 'Unsupported outreach_campaigns action.' }];
  },
});

module.exports = { outreachCampaigns, buildSellerOutreachKit };
