/**
 * offmarket_leads — Off-Market, Distressed & Motivated Seller Lead Discovery.
 *
 * Queries:
 *   1. OffMarketIQ Python service (`/api/v1/lists/quicklist`, `/api/v1/lists/build`,
 *      `/api/v1/properties/by-address`, `/api/v1/counties/`) when `OFFMARKET_API_KEY` is set.
 *   2. Local PostgreSQL `property_intelligence` + `property_search_cache` + Zillow
 *      distressed/FSBO/pre-foreclosure search fallback when OffMarketIQ is unconfigured
 *      or returns 0 county rows — ensuring the agent always delivers actionable leads.
 */

const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { query } = require('../../../config/database');
const { buildRequest, getOffmarketBaseUrl } = require('../../offmarket-client');
const { proxyZillow } = require('../zillowProxy');
const { sanitizeText } = require('../sanitize');
const { emitAgentArtifact } = require('../context');

const inputSchema = z.object({
  action: z.enum([
    'quicklist',
    'custom_search',
    'property_lookup',
    'coverage_counties',
  ]).default('quicklist').describe('Pick quicklist for named distress presets, custom_search for equity/years-held/absentee filters, property_lookup for parcel intel on one address, or coverage_counties to check county parcel coverage.'),
  preset: z.enum([
    'absentee_high_equity',
    'pre_foreclosure',
    'tax_delinquent',
    'tired_landlords',
    'free_and_clear',
    'vacant_distressed',
    'senior_owners',
    'failed_listings',
  ]).optional().describe('Used when action=quicklist.'),
  location: z.string().optional().describe('ZIP code (5 digits), "City, ST", or county/state.'),
  county: z.string().optional(),
  state: z.string().optional(),
  address: z.string().optional().describe('Street address when action=property_lookup.'),
  min_equity_pct: z.number().min(0).max(100).optional(),
  min_years_held: z.number().min(0).optional(),
  absentee_only: z.boolean().optional(),
  max_price: z.number().positive().optional(),
  min_beds: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(25).default(10),
});

async function tryOffmarketIq(method, path, { body, queryParams } = {}) {
  const apiKey = process.env.OFFMARKET_API_KEY;
  if (!apiKey) return null;
  try {
    const req = buildRequest({
      apiKey,
      baseUrl: getOffmarketBaseUrl(),
      method,
      path,
      body,
      query: queryParams,
    });
    const res = await fetch(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.body,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function fallbackDistressedDiscovery(input) {
  const loc = (input.location || '').trim();
  const limit = input.limit || 10;
  const results = [];

  // 1. Check cached distressed / high-spread rows in property_search_cache
  if (loc) {
    try {
      const cacheRes = await query(
        `SELECT zpid, address, price, zestimate, spread, bedrooms, bathrooms, sqft,
                property_type, days_on_market, listing_url
           FROM property_search_cache
          WHERE location ILIKE $1
          ORDER BY spread DESC NULLS LAST
          LIMIT $2`,
        [`%${loc}%`, limit]
      );
      for (const r of cacheRes.rows) {
        results.push({
          source_type: 'cached_spread_intel',
          zpid: r.zpid,
          address: r.address,
          price: r.price ? Number(r.price) : null,
          estimated_value: r.zestimate ? Number(r.zestimate) : null,
          spread: r.spread ? Number(r.spread) : null,
          bedrooms: r.bedrooms,
          bathrooms: r.bathrooms ? Number(r.bathrooms) : null,
          sqft: r.sqft,
          days_on_market: r.days_on_market,
          distress_signals: [
            r.days_on_market > 90 ? `${r.days_on_market} DOM (stale listing)` : null,
            r.spread > 35000 ? `$${Number(r.spread).toLocaleString()} equity spread` : null,
          ].filter(Boolean),
          url: r.listing_url || (r.zpid ? `https://www.zillow.com/homedetails/${r.zpid}_zpid/` : null),
        });
      }
    } catch {
      // Table optional in unit test environments
    }
  }

  // 2. Live Zillow distressed / pre-foreclosure / high-DOM search if needed
  if (results.length < 3 && loc) {
    try {
      const listingType =
        input.preset === 'pre_foreclosure' ? 'pre_foreclosure' : 'for_sale';
      const data = await proxyZillow('search', {
        location: loc,
        homeType: 'house',
        listing_type: listingType,
        ...(input.max_price ? { price_max: input.max_price } : {}),
        ...(input.min_beds ? { bed_min: input.min_beds } : {}),
      });
      const listings = data?.listings || data?.results || data?.searchResults || [];
      const scored = listings
        .map((l) => {
          const price = Number(l.price || 0);
          const zest = Number(l.zestimate || 0);
          const dom = Number(l.days_on_zillow ?? l.daysOnZillow ?? 0);
          const spread = zest > 0 && price > 0 ? zest - price : 0;
          const desc = String(l.description || '').toLowerCase();
          const signals = [];
          if (listingType === 'pre_foreclosure' || l.isForeclosure) signals.push('Pre-foreclosure / Foreclosure');
          if (dom >= 90) signals.push(`${dom} days on market`);
          if (spread >= 25000) signals.push(`$${spread.toLocaleString()} below Zestimate`);
          if (/as-is|cash only|investor|tlc|handyman|motivated|estate|must sell/.test(desc)) {
            signals.push('Distressed / Investor keywords');
          }
          const priority = spread + dom * 250 + signals.length * 10000;
          return {
            source_type: 'live_distressed_scan',
            zpid: l.zpid ? String(l.zpid) : null,
            address: [l.address || l.streetAddress, l.city, l.state, l.zipcode].filter(Boolean).join(', '),
            price: price || null,
            estimated_value: zest || null,
            spread: zest > 0 && price > 0 ? spread : null,
            bedrooms: l.bedrooms ?? l.beds ?? null,
            bathrooms: l.bathrooms ?? l.baths ?? null,
            sqft: l.living_area_sqft ?? l.livingArea ?? null,
            days_on_market: dom || null,
            distress_signals: signals,
            url: l.zpid ? `https://www.zillow.com/homedetails/${l.zpid}_zpid/` : null,
            _priority: priority,
          };
        })
        .sort((a, b) => b._priority - a._priority)
        .slice(0, limit);

      for (const item of scored) {
        delete item._priority;
        if (!results.some((r) => r.zpid && r.zpid === item.zpid)) {
          results.push(item);
        }
      }
    } catch {
      // Upstream unavailable
    }
  }

  return results.slice(0, limit);
}

const offmarketLeads = betaZodTool({
  name: 'offmarket_leads',
  description:
    'Discover off-market, absentee-owner, high-equity, pre-foreclosure, tax-delinquent, tired-landlord, and distressed real-estate leads. Queries OffMarketIQ county parcel records when available and automatically supplements with distressed/pre-foreclosure/stale-DOM market intelligence.',
  inputSchema,
  run: async (input) => {
    if (input.action === 'coverage_counties') {
      const iq = await tryOffmarketIq('GET', '/api/v1/counties/');
      return [{
        type: 'text',
        text: JSON.stringify({
          offmarket_iq_configured: Boolean(iq),
          counties: iq?.counties || iq || [],
          note: iq ? 'OffMarketIQ live county parcel database active.' : 'OffMarketIQ county feed offline; distressed scan fallback active for any US ZIP/city.',
        }, null, 2),
      }];
    }

    if (input.action === 'property_lookup' && input.address) {
      const iq = await tryOffmarketIq('GET', '/api/v1/properties/by-address', {
        queryParams: { address: input.address },
      });
      if (iq) {
        return [{ type: 'text', text: JSON.stringify({ source: 'offmarket_iq', property: iq }, null, 2) }];
      }
      // Check local property_intelligence table
      try {
        const local = await query(
          `SELECT * FROM property_intelligence WHERE property_id ILIKE $1 OR owner_name ILIKE $1 ORDER BY updated_at DESC LIMIT 3`,
          [`%${sanitizeText(input.address, 120)}%`]
        );
        return [{
          type: 'text',
          text: JSON.stringify({
            source: 'local_property_intelligence',
            records: local.rows,
            hint: local.rows.length === 0 ? 'No parcel record cached yet — use zillow_search (action=by_address) + skip_trace_owner (action=lookup_by_address) for owner & property intel.' : undefined,
          }, null, 2),
        }];
      } catch {
        return [{ type: 'text', text: 'Parcel lookup unavailable; use zillow_search + skip_trace_owner for this address.' }];
      }
    }

    // quicklist or custom_search
    let iqLeads = null;
    if (input.action === 'quicklist') {
      iqLeads = await tryOffmarketIq('POST', '/api/v1/lists/quicklist', {
        body: {
          preset: input.preset || 'absentee_high_equity',
          zip: /^\d{5}$/.test(input.location || '') ? input.location : undefined,
          county: input.county,
          state: input.state,
          limit: input.limit || 10,
        },
      });
    } else {
      iqLeads = await tryOffmarketIq('POST', '/api/v1/lists/build', {
        body: {
          zip: /^\d{5}$/.test(input.location || '') ? input.location : undefined,
          county: input.county,
          state: input.state,
          min_equity_pct: input.min_equity_pct,
          min_years_held: input.min_years_held,
          absentee_only: input.absentee_only ?? true,
          max_assessed_value: input.max_price,
          limit: input.limit || 10,
        },
      });
    }

    const iqItems = Array.isArray(iqLeads?.items || iqLeads?.results || iqLeads?.properties)
      ? (iqLeads.items || iqLeads.results || iqLeads.properties)
      : [];

    if (iqItems.length > 0) {
      const normalized = iqItems.slice(0, input.limit || 10).map((p) => ({
        source_type: 'offmarket_iq_parcel',
        parcel_id: p.parcel_id || p.apn || null,
        address: p.address || p.site_address || [p.street, p.city, p.state, p.zip].filter(Boolean).join(', '),
        owner_name: p.owner_name || null,
        absentee: Boolean(p.is_absentee ?? p.absentee_owner),
        years_held: p.years_held ?? null,
        estimated_value: p.market_value ?? p.assessed_value ?? null,
        estimated_equity_pct: p.equity_pct ?? p.equity_percentage ?? null,
        motivation_score: p.score ?? p.motivation_score ?? null,
        distress_signals: [
          (p.is_absentee || p.absentee_owner) ? 'Absentee Owner' : null,
          p.tax_delinquent ? 'Tax Delinquent' : null,
          p.years_held >= 10 ? `${p.years_held} yrs owned` : null,
        ].filter(Boolean),
      }));

      emitAgentArtifact({
        kind: 'deal_cards',
        title: `Off-Market Leads — ${input.location || input.county || input.preset || 'Custom List'}`,
        subtitle: `${normalized.length} parcel records surfaced`,
        data: { mode: 'off_market', leads: normalized },
      });

      return [{
        type: 'text',
        text: JSON.stringify({ source: 'offmarket_iq', count: normalized.length, leads: normalized }, null, 2),
      }];
    }

    const fallbackLeads = await fallbackDistressedDiscovery(input);
    if (fallbackLeads.length > 0) {
      emitAgentArtifact({
        kind: 'deal_cards',
        title: `Distressed & High-Spread Leads — ${input.location || 'Market Scan'}`,
        subtitle: `${fallbackLeads.length} motivated opportunities surfaced`,
        data: { mode: 'distressed_scan', leads: fallbackLeads },
      });
    }

    return [{
      type: 'text',
      text: JSON.stringify({
        source: 'distressed_market_scan',
        preset: input.preset || 'custom',
        location: input.location || null,
        count: fallbackLeads.length,
        leads: fallbackLeads,
      }, null, 2),
    }];
  },
});

module.exports = { offmarketLeads };
