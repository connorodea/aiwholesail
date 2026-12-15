/**
 * pipeline_crm — Deal Pipeline Kanban, Lead Scoring & Favorites CRM Tool.
 *
 * Lets the AI agent read, save, score, update stages (`new`, `contacted`,
 * `negotiating`, `under_contract`, `closed`, `dead`), and manage Favorites
 * directly in PostgreSQL for the authenticated investor.
 */

const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { query } = require('../../../config/database');
const { requireAgentUser, emitAgentArtifact } = require('../context');

const VALID_STAGES = ['new', 'contacted', 'negotiating', 'under_contract', 'closed', 'dead'];

function computeLeadScores(propertyData = {}) {
  const price = Number(propertyData.price || propertyData.listPrice || 0);
  const arv = Number(propertyData.arv || propertyData.zestimate || 0);
  const dom = Number(propertyData.daysOnMarket || propertyData.days_on_zillow || 0);
  const spread = arv > 0 && price > 0 ? arv - price : 0;
  const spreadPct = price > 0 ? spread / price : 0;

  const profitability =
    spread >= 60000 || spreadPct >= 0.25 ? 92 :
    spread >= 40000 || spreadPct >= 0.18 ? 82 :
    spread >= 25000 || spreadPct >= 0.12 ? 70 :
    spread > 0 ? 55 : 35;

  const motivation = Math.min(
    98,
    40 +
      (dom >= 120 ? 30 : dom >= 60 ? 20 : dom >= 30 ? 10 : 0) +
      (propertyData.isFsbo ? 20 : 0) +
      (propertyData.distressSignals?.length ? propertyData.distressSignals.length * 10 : 0)
  );

  const urgency = Math.min(95, 45 + (dom >= 90 ? 25 : 10) + (spread >= 40000 ? 20 : 0));
  const contactability = propertyData.ownerPhone || propertyData.ownerEmail ? 90 : 60;
  const overall = Math.round(
    profitability * 0.40 + motivation * 0.30 + urgency * 0.15 + contactability * 0.15
  );

  return {
    overall_score: overall,
    motivation_score: motivation,
    profitability_score: profitability,
    urgency_score: urgency,
    contactability_score: contactability,
    confidence_score: arv > 0 && price > 0 ? 85 : 60,
  };
}

const inputSchema = z.object({
  action: z.enum([
    'pipeline_summary',
    'list_leads',
    'get_lead',
    'save_lead',
    'update_lead',
    'save_favorite',
    'list_favorites',
  ]).describe('CRM action to execute.'),
  lead_id: z.string().optional().describe('UUID of an existing lead (for get_lead or update_lead).'),
  status: z.enum(['new', 'contacted', 'negotiating', 'under_contract', 'closed', 'dead']).optional()
    .describe('Pipeline Kanban stage filter (list_leads) or target stage (save_lead / update_lead).'),
  property_id: z.string().optional().describe('Property identifier or zpid (for save_lead / save_favorite).'),
  address: z.string().optional(),
  price: z.number().optional(),
  arv: z.number().optional(),
  repair_estimate: z.number().optional(),
  mao: z.number().optional(),
  bedrooms: z.number().optional(),
  bathrooms: z.number().optional(),
  sqft: z.number().optional(),
  days_on_market: z.number().optional(),
  zillow_url: z.string().optional(),
  notes: z.string().optional().describe('Deal notes, call summary, or offer terms to store on the lead.'),
  offer_amount: z.number().optional(),
  limit: z.number().int().min(1).max(50).default(15),
});

const pipelineCrm = betaZodTool({
  name: 'pipeline_crm',
  description:
    'Manage the investor\'s Deal Pipeline CRM and Favorites. Use pipeline_summary for an overview of stages & hot deals, list_leads / get_lead to inspect pipeline deals, save_lead to add a property to the Pipeline with automatic AI deal scoring, update_lead to move a deal across Kanban stages (new -> contacted -> negotiating -> under_contract -> closed / dead) or log notes/offers, and save_favorite / list_favorites for bookmarked properties.',
  inputSchema,
  run: async (input) => {
    const user = requireAgentUser();

    if (input.action === 'pipeline_summary') {
      const stageRes = await query(
        `SELECT status, COUNT(*)::int AS count
           FROM leads
          WHERE user_id = $1
          GROUP BY status`,
        [user.id]
      );
      const topRes = await query(
        `SELECT l.id, l.property_id, l.status, l.notes, l.property_data, l.updated_at,
                ls.overall_score, ls.motivation_score, ls.profitability_score
           FROM leads l
           LEFT JOIN lead_scoring ls ON l.id = ls.lead_id
          WHERE l.user_id = $1
          ORDER BY COALESCE(ls.overall_score, 0) DESC, l.updated_at DESC
          LIMIT 8`,
        [user.id]
      );

      const byStage = VALID_STAGES.reduce((acc, st) => ({ ...acc, [st]: 0 }), {});
      let totalLeads = 0;
      for (const row of stageRes.rows) {
        byStage[row.status] = row.count;
        totalLeads += row.count;
      }

      const summary = {
        total_leads: totalLeads,
        stages: byStage,
        top_leads: topRes.rows.map((r) => ({
          lead_id: r.id,
          property_id: r.property_id,
          address: r.property_data?.address || r.property_id,
          price: r.property_data?.price ?? null,
          arv: r.property_data?.arv ?? r.property_data?.zestimate ?? null,
          status: r.status,
          overall_score: r.overall_score ? Number(r.overall_score) : null,
          notes: r.notes || null,
          updated_at: r.updated_at,
        })),
      };

      emitAgentArtifact({
        kind: 'pipeline_summary',
        title: 'Deal Pipeline Overview',
        subtitle: `${totalLeads} active deal(s) across pipeline stages`,
        data: summary,
      });

      return [{ type: 'text', text: JSON.stringify(summary, null, 2) }];
    }

    if (input.action === 'list_leads') {
      const params = [user.id];
      let sql = `
        SELECT l.id, l.property_id, l.status, l.notes, l.property_data, l.created_at, l.updated_at,
               ls.overall_score, ls.motivation_score, ls.profitability_score
          FROM leads l
          LEFT JOIN lead_scoring ls ON l.id = ls.lead_id
         WHERE l.user_id = $1
      `;
      if (input.status) {
        params.push(input.status);
        sql += ` AND l.status = $${params.length}`;
      }
      params.push(input.limit || 15);
      sql += ` ORDER BY l.updated_at DESC LIMIT $${params.length}`;

      const res = await query(sql, params);
      const leads = res.rows.map((r) => ({
        lead_id: r.id,
        property_id: r.property_id,
        address: r.property_data?.address || r.property_id,
        price: r.property_data?.price ?? null,
        arv: r.property_data?.arv ?? r.property_data?.zestimate ?? null,
        mao: r.property_data?.mao ?? null,
        status: r.status,
        overall_score: r.overall_score ? Number(r.overall_score) : null,
        notes: r.notes,
        updated_at: r.updated_at,
      }));
      return [{ type: 'text', text: JSON.stringify({ count: leads.length, leads }, null, 2) }];
    }

    if (input.action === 'get_lead') {
      if (!input.lead_id) {
        return [{ type: 'text', text: 'Error: lead_id is required for get_lead.' }];
      }
      const res = await query(
        `SELECT l.*, ls.overall_score, ls.motivation_score, ls.profitability_score, ls.urgency_score
           FROM leads l
           LEFT JOIN lead_scoring ls ON l.id = ls.lead_id
          WHERE l.id = $1 AND l.user_id = $2`,
        [input.lead_id, user.id]
      );
      if (res.rows.length === 0) {
        return [{ type: 'text', text: `Lead ${input.lead_id} not found.` }];
      }
      const contacts = await query('SELECT * FROM lead_contacts WHERE lead_id = $1', [input.lead_id]);
      return [{
        type: 'text',
        text: JSON.stringify({ lead: res.rows[0], contacts: contacts.rows }, null, 2),
      }];
    }

    if (input.action === 'save_lead') {
      const propId = input.property_id || (input.address ? input.address.toLowerCase().replace(/[^a-z0-9]+/g, '-') : `deal-${Date.now()}`);
      const propertyData = {
        zpid: input.property_id || null,
        address: input.address || propId,
        price: input.price ?? null,
        zestimate: input.arv ?? null,
        arv: input.arv ?? null,
        repairEstimate: input.repair_estimate ?? null,
        mao: input.mao ?? (input.arv ? Math.round(input.arv * 0.7 - (input.repair_estimate || 0) - 12000) : null),
        bedrooms: input.bedrooms ?? null,
        bathrooms: input.bathrooms ?? null,
        sqft: input.sqft ?? null,
        daysOnMarket: input.days_on_market ?? null,
        offerAmount: input.offer_amount ?? null,
        detailUrl: input.zillow_url || (input.property_id && /^\d+$/.test(input.property_id) ? `https://www.zillow.com/homedetails/${input.property_id}_zpid/` : null),
      };

      const existing = await query(
        'SELECT id, property_data, notes, status FROM leads WHERE user_id = $1 AND property_id = $2 LIMIT 1',
        [user.id, propId]
      );

      let leadRow;
      if (existing.rows.length > 0) {
        const merged = { ...(existing.rows[0].property_data || {}), ...Object.fromEntries(Object.entries(propertyData).filter(([, v]) => v != null)) };
        const nextNotes = input.notes
          ? [existing.rows[0].notes, input.notes].filter(Boolean).join('\n')
          : existing.rows[0].notes;
        const upd = await query(
          `UPDATE leads
              SET property_data = $1, notes = $2, status = $3, updated_at = NOW()
            WHERE id = $4 AND user_id = $5
            RETURNING *`,
          [JSON.stringify(merged), nextNotes, input.status || existing.rows[0].status, existing.rows[0].id, user.id]
        );
        leadRow = upd.rows[0];
      } else {
        const ins = await query(
          `INSERT INTO leads (user_id, property_id, property_data, notes, status)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING *`,
          [user.id, propId, JSON.stringify(propertyData), input.notes || null, input.status || 'new']
        );
        leadRow = ins.rows[0];
      }

      const scores = computeLeadScores(leadRow.property_data);
      try {
        await query('DELETE FROM lead_scoring WHERE lead_id = $1', [leadRow.id]);
        await query(
          `INSERT INTO lead_scoring
             (lead_id, overall_score, motivation_score, urgency_score, profitability_score, contactability_score, confidence_score, scoring_factors)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            leadRow.id,
            scores.overall_score,
            scores.motivation_score,
            scores.urgency_score,
            scores.profitability_score,
            scores.contactability_score,
            scores.confidence_score,
            JSON.stringify({ source: 'ai_agent' }),
          ]
        );
      } catch {
        // Non-fatal
      }

      const payload = {
        lead_id: leadRow.id,
        property_id: leadRow.property_id,
        address: leadRow.property_data?.address,
        status: leadRow.status,
        price: leadRow.property_data?.price,
        arv: leadRow.property_data?.arv,
        mao: leadRow.property_data?.mao,
        notes: leadRow.notes,
        scores,
      };

      emitAgentArtifact({
        kind: 'pipeline_lead',
        title: `Saved to Pipeline — ${payload.address}`,
        subtitle: `Stage: ${payload.status.toUpperCase()} · AI Score: ${scores.overall_score}/100`,
        data: payload,
      });

      return [{ type: 'text', text: JSON.stringify(payload, null, 2) }];
    }

    if (input.action === 'update_lead') {
      if (!input.lead_id) {
        return [{ type: 'text', text: 'Error: lead_id is required for update_lead.' }];
      }
      const cur = await query('SELECT * FROM leads WHERE id = $1 AND user_id = $2', [input.lead_id, user.id]);
      if (cur.rows.length === 0) {
        return [{ type: 'text', text: `Lead ${input.lead_id} not found.` }];
      }
      const row = cur.rows[0];
      const nextStatus = input.status || row.status;
      const nextNotes = input.notes
        ? [row.notes, `[${new Date().toISOString().slice(0, 10)}] ${input.notes}`].filter(Boolean).join('\n')
        : row.notes;
      const nextData = {
        ...(row.property_data || {}),
        ...(input.offer_amount != null ? { offerAmount: input.offer_amount } : {}),
        ...(input.arv != null ? { arv: input.arv } : {}),
        ...(input.mao != null ? { mao: input.mao } : {}),
      };

      const upd = await query(
        `UPDATE leads
            SET status = $1, notes = $2, property_data = $3, updated_at = NOW()
          WHERE id = $4 AND user_id = $5
          RETURNING *`,
        [nextStatus, nextNotes, JSON.stringify(nextData), input.lead_id, user.id]
      );

      emitAgentArtifact({
        kind: 'pipeline_lead',
        title: `Pipeline Updated — ${nextData.address || row.property_id}`,
        subtitle: `Moved to ${nextStatus.toUpperCase()}`,
        data: {
          lead_id: upd.rows[0].id,
          address: nextData.address || row.property_id,
          status: upd.rows[0].status,
          offer_amount: nextData.offerAmount ?? null,
          notes: upd.rows[0].notes,
        },
      });

      return [{ type: 'text', text: JSON.stringify({ updated: true, lead: upd.rows[0] }, null, 2) }];
    }

    if (input.action === 'save_favorite') {
      const propId = input.property_id || input.address || `fav-${Date.now()}`;
      const propData = {
        zpid: input.property_id || null,
        address: input.address || propId,
        price: input.price ?? null,
        zestimate: input.arv ?? null,
        bedrooms: input.bedrooms ?? null,
        bathrooms: input.bathrooms ?? null,
        sqft: input.sqft ?? null,
      };
      const fav = await query(
        `INSERT INTO favorites (user_id, property_id, property_data)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id, property_id) DO UPDATE SET property_data = EXCLUDED.property_data, updated_at = NOW()
         RETURNING *`,
        [user.id, propId, JSON.stringify(propData)]
      );
      return [{ type: 'text', text: JSON.stringify({ favorited: true, favorite: fav.rows[0] }, null, 2) }];
    }

    if (input.action === 'list_favorites') {
      const favs = await query(
        'SELECT id, property_id, property_data, created_at FROM favorites WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2',
        [user.id, input.limit || 15]
      );
      return [{ type: 'text', text: JSON.stringify({ count: favs.rows.length, favorites: favs.rows }, null, 2) }];
    }

    return [{ type: 'text', text: 'Unsupported pipeline_crm action.' }];
  },
});

module.exports = { pipelineCrm, computeLeadScores };
