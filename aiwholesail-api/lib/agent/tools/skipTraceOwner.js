/**
 * skip_trace_owner — Property Owner Skip Tracing & Contact Dossier Tool.
 *
 * Respects AIWholesail's subscription quotas (Pro = 25/mo, Elite = 200/mo),
 * 24-hour per-user query deduplication (`skip_trace_lookups`), TruePeopleSearch
 * primary scraper + RapidAPI fallback, and optional automatic attachment of
 * discovered phones/emails to a Pipeline `lead_id` (`lead_contacts`).
 */

const crypto = require('crypto');
const axios = require('axios');
const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { query } = require('../../../config/database');
const tps = require('../../scrapers/truePeopleSearch');
const { callV2Fallback, SUPPORTED_FALLBACKS } = require('../../skip-trace-v2');
const { getAgentContext, requireAgentUser, emitAgentArtifact } = require('../context');

const MONTHLY_QUOTA = {
  elite: 200,
  pro: 25,
  trial: 0,
  none: 0,
};

function hashQuery(searchType, params) {
  const canonical = JSON.stringify({
    t: searchType,
    ...Object.keys(params)
      .sort()
      .reduce((acc, k) => {
        acc[k] = String(params[k] || '').trim().toLowerCase();
        return acc;
      }, {}),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

async function getQuotaState(userId, tier) {
  const normalizedTier = String(tier || 'pro').toLowerCase();
  const limit = MONTHLY_QUOTA[normalizedTier] ?? 25;
  let used = 0;
  try {
    const res = await query(
      `SELECT COUNT(*)::int AS cnt
         FROM skip_trace_lookups
        WHERE user_id = $1
          AND served_from_cache = false
          AND created_at >= date_trunc('month', NOW())`,
      [userId]
    );
    used = res.rows[0]?.cnt || 0;
  } catch {
    used = 0;
  }
  return { used, limit, remaining: Math.max(0, limit - used), tier: normalizedTier };
}

function normalizePeopleRecords(raw) {
  const list = raw?.PeopleDetails || raw?.people || raw?.results || (Array.isArray(raw) ? raw : []);
  return list.slice(0, 5).map((p) => {
    const phones = (p.PhoneNumbers || p.phones || p.phoneNumbers || [])
      .map((ph) => (typeof ph === 'string' ? ph : ph?.phone || ph?.number || ph?.Phone))
      .filter(Boolean);
    if (p.Telephone && !phones.includes(p.Telephone)) phones.unshift(p.Telephone);

    const emails = (p.EmailAddresses || p.emails || p.emailAddresses || [])
      .map((em) => (typeof em === 'string' ? em : em?.email || em?.Email))
      .filter(Boolean);

    return {
      person_id: p['Person ID'] || p.peo_id || p.id || null,
      name: p.Name || p.name || [p.FirstName, p.LastName].filter(Boolean).join(' ') || 'Unknown',
      age: p.Age || p.age || null,
      lives_in: p['Lives in'] || p.currentAddress || p.address || null,
      mailing_address: p.mailingAddress || p['Lives in'] || p.address || null,
      phones: phones.slice(0, 5),
      emails: emails.slice(0, 5),
      relatives: (p['Related to'] || p.relatives || []).slice(0, 4),
    };
  });
}

const inputSchema = z.object({
  action: z.enum([
    'lookup_by_address',
    'lookup_by_name',
    'lookup_by_phone',
    'check_quota',
    'recent_history',
  ]).default('lookup_by_address'),
  street: z.string().optional().describe('Street address, e.g. "1234 Elm St" (required for lookup_by_address).'),
  citystatezip: z.string().optional().describe('City, State and/or ZIP, e.g. "Phoenix, AZ 85032".'),
  name: z.string().optional().describe('Owner full name (required for lookup_by_name; optional boost for lookup_by_address).'),
  phone: z.string().optional().describe('Phone number for reverse lookup (lookup_by_phone).'),
  lead_id: z.string().optional().describe('Optional Pipeline lead UUID — when supplied, discovered phones & emails are automatically saved to lead_contacts.'),
});

const skipTraceOwner = betaZodTool({
  name: 'skip_trace_owner',
  description:
    'Skip-trace a property owner by property address, owner name, or phone number to uncover owner names, phone numbers, email addresses, age, and mailing address. Respects user monthly tier quota, checks 24h cache first, and optionally attaches contacts directly to a Pipeline lead.',
  inputSchema,
  run: async (input) => {
    const user = requireAgentUser();
    const ctx = getAgentContext();
    const quota = await getQuotaState(user.id, ctx.tier);

    if (input.action === 'check_quota') {
      return [{ type: 'text', text: JSON.stringify(quota, null, 2) }];
    }

    if (input.action === 'recent_history') {
      const hist = await query(
        `SELECT id, search_type, query_params, result_count, served_from_cache, created_at
           FROM skip_trace_lookups
          WHERE user_id = $1
          ORDER BY created_at DESC
          LIMIT 10`,
        [user.id]
      );
      return [{ type: 'text', text: JSON.stringify({ quota, history: hist.rows }, null, 2) }];
    }

    // Build searchType + params
    let searchType = 'byaddress';
    const params = {};
    if (input.action === 'lookup_by_address') {
      if (!input.street || !input.citystatezip) {
        return [{ type: 'text', text: 'Error: street and citystatezip are both required for lookup_by_address (e.g. street="123 Main St", citystatezip="Austin, TX 78701").' }];
      }
      if (input.name) {
        searchType = 'bynameaddress';
        params.name = input.name;
        params.citystatezip = input.citystatezip;
      } else {
        searchType = 'byaddress';
        params.street = input.street;
        params.citystatezip = input.citystatezip;
      }
    } else if (input.action === 'lookup_by_name') {
      if (!input.name) {
        return [{ type: 'text', text: 'Error: name is required for lookup_by_name.' }];
      }
      if (input.citystatezip) {
        searchType = 'bynameaddress';
        params.name = input.name;
        params.citystatezip = input.citystatezip;
      } else {
        searchType = 'byname';
        params.name = input.name;
      }
    } else if (input.action === 'lookup_by_phone') {
      if (!input.phone) {
        return [{ type: 'text', text: 'Error: phone is required for lookup_by_phone.' }];
      }
      searchType = 'byphone';
      params.phoneno = input.phone;
    }

    const qHash = hashQuery(searchType, params);

    // 1. Check 24h per-user dedup cache first (free — does not burn quota!)
    try {
      const cached = await query(
        `SELECT result
           FROM skip_trace_lookups
          WHERE user_id = $1
            AND query_hash = $2
            AND created_at >= NOW() - INTERVAL '24 hours'
            AND result_count > 0
          ORDER BY created_at DESC
          LIMIT 1`,
        [user.id, qHash]
      );
      if (cached.rows.length > 0 && cached.rows[0].result) {
        const people = normalizePeopleRecords(cached.rows[0].result);
        emitAgentArtifact({
          kind: 'skip_trace_result',
          title: `Skip Trace Dossier — ${input.street || input.name || input.phone}`,
          subtitle: `${people.length} match(es) · served from 24h cache (0 credits used)`,
          data: { query: params, cached: true, people, quota },
        });
        return [{
          type: 'text',
          text: JSON.stringify({ cached: true, people, quota }, null, 2),
        }];
      }
    } catch {
      // Ignore cache lookup error
    }

    // 2. Enforce quota for non-cached live lookup
    if (quota.limit <= 0) {
      return [{
        type: 'text',
        text: `Skip tracing requires an active Pro (25/mo) or Elite (200/mo) plan. Current tier: ${quota.tier}.`,
      }];
    }
    if (quota.remaining <= 0) {
      return [{
        type: 'text',
        text: `Monthly skip-trace quota reached (${quota.used}/${quota.limit} used on ${quota.tier} tier).`,
      }];
    }

    // 3. Execute TruePeopleSearch primary -> RapidAPI V1 -> RapidAPI V2 fallback
    let upstreamPayload = null;
    if (searchType === 'byaddress') {
      try {
        upstreamPayload = await tps.byaddress({ street: params.street, citystatezip: params.citystatezip });
      } catch { /* fall through */ }
    } else if (searchType === 'bynameaddress') {
      try {
        upstreamPayload = await tps.bynameaddress({ name: params.name, citystatezip: params.citystatezip });
      } catch { /* fall through */ }
    }

    if (!upstreamPayload && process.env.RAPIDAPI_KEY) {
      const pathMap = {
        byname: '/search/byname',
        byaddress: '/search/byaddress',
        bynameaddress: '/search/bynameaddress',
        byphone: '/search/byphone',
      };
      try {
        const resp = await axios.get(`https://skip-tracing-working-api.p.rapidapi.com${pathMap[searchType]}`, {
          params,
          headers: {
            'x-rapidapi-key': process.env.RAPIDAPI_KEY,
            'x-rapidapi-host': 'skip-tracing-working-api.p.rapidapi.com',
          },
          timeout: 15000,
        });
        upstreamPayload = resp.data;
      } catch {
        if (SUPPORTED_FALLBACKS && SUPPORTED_FALLBACKS.has(searchType)) {
          try {
            const v2 = await callV2Fallback(searchType, params, process.env.RAPIDAPI_KEY);
            if (v2?.ok) upstreamPayload = v2.data;
          } catch { /* ignore */ }
        }
      }
    }

    const people = normalizePeopleRecords(upstreamPayload || {});

    // 4. Persist lookup audit row
    try {
      await query(
        `INSERT INTO skip_trace_lookups
           (user_id, search_type, query_hash, query_params, result_count, result, served_from_cache, upstream_status)
         VALUES ($1, $2, $3, $4, $5, $6, false, $7)`,
        [
          user.id,
          searchType,
          qHash,
          JSON.stringify(params),
          people.length,
          JSON.stringify(upstreamPayload || { people }),
          upstreamPayload ? 200 : 502,
        ]
      );
    } catch {
      // Non-fatal
    }

    // 5. Optionally attach contacts to lead_contacts
    let attachedContacts = 0;
    if (input.lead_id && people.length > 0) {
      try {
        const leadCheck = await query('SELECT id FROM leads WHERE id = $1 AND user_id = $2', [input.lead_id, user.id]);
        if (leadCheck.rows.length > 0) {
          const primary = people[0];
          for (const ph of primary.phones.slice(0, 3)) {
            await query(
              `INSERT INTO lead_contacts (lead_id, contact_type, contact_value, skip_traced, skip_trace_date, skip_trace_confidence)
               VALUES ($1, 'phone', $2, true, NOW(), 85)`,
              [input.lead_id, ph]
            );
            attachedContacts++;
          }
          for (const em of primary.emails.slice(0, 2)) {
            await query(
              `INSERT INTO lead_contacts (lead_id, contact_type, contact_value, skip_traced, skip_trace_date, skip_trace_confidence)
               VALUES ($1, 'email', $2, true, NOW(), 80)`,
              [input.lead_id, em]
            );
            attachedContacts++;
          }
        }
      } catch {
        // Non-fatal
      }
    }

    const updatedQuota = {
      ...quota,
      used: people.length > 0 ? quota.used + 1 : quota.used,
      remaining: people.length > 0 ? Math.max(0, quota.remaining - 1) : quota.remaining,
    };

    emitAgentArtifact({
      kind: 'skip_trace_result',
      title: `Skip Trace Dossier — ${input.street || input.name || input.phone}`,
      subtitle: `${people.length} owner record(s) found${attachedContacts ? ` · ${attachedContacts} contacts attached to lead` : ''}`,
      data: {
        query: params,
        cached: false,
        people,
        attached_contacts: attachedContacts,
        quota: updatedQuota,
      },
    });

    return [{
      type: 'text',
      text: JSON.stringify({
        cached: false,
        found: people.length,
        people,
        attached_to_lead: attachedContacts,
        quota: updatedQuota,
      }, null, 2),
    }];
  },
});

module.exports = { skipTraceOwner, normalizePeopleRecords };
