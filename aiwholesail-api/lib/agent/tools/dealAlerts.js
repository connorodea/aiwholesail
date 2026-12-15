/**
 * deal_alerts — 24/7 Automated Wholesale Spread & Market Alert Manager Tool.
 *
 * Creates, lists, toggles, and inspects matched deals from `property_alerts`
 * and `property_alert_matches` (scanned continuously by `spread-alert-worker`).
 */

const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { query } = require('../../../config/database');
const { requireAgentUser, emitAgentArtifact } = require('../context');

const inputSchema = z.object({
  action: z.enum([
    'list_alerts',
    'create_alert',
    'toggle_alert',
    'delete_alert',
    'recent_matches',
  ]).default('list_alerts'),
  alert_id: z.string().optional().describe('Alert UUID (for toggle_alert or delete_alert).'),
  location: z.string().optional().describe('5-digit ZIP code or "City, ST" (required for create_alert).'),
  min_spread: z.number().min(0).default(35000).describe('Minimum Zestimate − List Price spread in USD (default $35,000).'),
  max_price: z.number().positive().optional(),
  min_bedrooms: z.number().int().min(0).optional(),
  min_bathrooms: z.number().min(0).optional(),
  min_sqft: z.number().int().min(0).optional(),
  property_types: z.array(z.string()).optional().describe('e.g. ["house", "multi_family"]'),
  alert_frequency: z.enum(['instant', 'daily', 'weekly']).default('daily'),
  is_active: z.boolean().optional(),
});

const dealAlerts = betaZodTool({
  name: 'deal_alerts',
  description:
    'Manage 24/7 Automated Wholesale Spread Alerts (`property_alerts`): create_alert to monitor a ZIP or city for undervalued listings exceeding a minimum spread threshold, list_alerts, toggle_alert, delete_alert, or recent_matches to inspect deals caught by the background spread scanner.',
  inputSchema,
  run: async (input) => {
    const user = requireAgentUser();

    if (input.action === 'list_alerts') {
      const res = await query(
        `SELECT id, location, min_spread, max_price, min_bedrooms, min_bathrooms,
                property_types, alert_frequency, is_active, last_alert_sent, created_at
           FROM property_alerts
          WHERE user_id = $1
          ORDER BY created_at DESC
          LIMIT 25`,
        [user.id]
      );
      return [{ type: 'text', text: JSON.stringify({ count: res.rows.length, alerts: res.rows }, null, 2) }];
    }

    if (input.action === 'create_alert') {
      if (!input.location) {
        return [{ type: 'text', text: 'Error: location (ZIP or City, ST) is required for create_alert.' }];
      }
      const ins = await query(
        `INSERT INTO property_alerts
           (user_id, location, property_types, min_bedrooms, min_bathrooms, max_price, min_sqft, min_spread, alert_frequency, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE)
         RETURNING *`,
        [
          user.id,
          input.location.trim(),
          input.property_types || ['house'],
          input.min_bedrooms ?? null,
          input.min_bathrooms ?? null,
          input.max_price ?? null,
          input.min_sqft ?? null,
          input.min_spread ?? 35000,
          input.alert_frequency || 'daily',
        ]
      );
      const alert = ins.rows[0];
      emitAgentArtifact({
        kind: 'alert_card',
        title: `24/7 Spread Alert Armed — ${alert.location}`,
        subtitle: `Min Spread $${Number(alert.min_spread || 35000).toLocaleString()} · ${alert.alert_frequency}`,
        data: alert,
      });
      return [{ type: 'text', text: JSON.stringify({ created: true, alert }, null, 2) }];
    }

    if (input.action === 'toggle_alert') {
      if (!input.alert_id) {
        return [{ type: 'text', text: 'Error: alert_id is required for toggle_alert.' }];
      }
      const upd = await query(
        `UPDATE property_alerts
            SET is_active = COALESCE($1, NOT is_active), updated_at = NOW()
          WHERE id = $2 AND user_id = $3
          RETURNING *`,
        [input.is_active ?? null, input.alert_id, user.id]
      );
      if (upd.rows.length === 0) {
        return [{ type: 'text', text: `Alert ${input.alert_id} not found.` }];
      }
      return [{ type: 'text', text: JSON.stringify({ updated: true, alert: upd.rows[0] }, null, 2) }];
    }

    if (input.action === 'delete_alert') {
      if (!input.alert_id) {
        return [{ type: 'text', text: 'Error: alert_id is required for delete_alert.' }];
      }
      const del = await query(
        'DELETE FROM property_alerts WHERE id = $1 AND user_id = $2 RETURNING id, location',
        [input.alert_id, user.id]
      );
      if (del.rows.length === 0) {
        return [{ type: 'text', text: `Alert ${input.alert_id} not found.` }];
      }
      return [{ type: 'text', text: JSON.stringify({ deleted: true, alert: del.rows[0] }, null, 2) }];
    }

    if (input.action === 'recent_matches') {
      const matches = await query(
        `SELECT pam.id, pam.zpid, pam.property_data, pam.matched_at, pa.location, pa.min_spread
           FROM property_alert_matches pam
           JOIN property_alerts pa ON pa.id = pam.alert_id
          WHERE pa.user_id = $1
          ORDER BY pam.matched_at DESC
          LIMIT 15`,
        [user.id]
      );
      return [{ type: 'text', text: JSON.stringify({ count: matches.rows.length, matches: matches.rows }, null, 2) }];
    }

    return [{ type: 'text', text: 'Unsupported deal_alerts action.' }];
  },
});

module.exports = { dealAlerts };
