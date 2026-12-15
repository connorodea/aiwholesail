/**
 * cash_buyers_crm — Cash Buyers Database, Buy-Box Deal Matcher & Disposition
 * Blast Generator.
 *
 * Lets the AI agent search/add cash buyers, score & match every buyer in the
 * investor's database against a wholesale deal, and draft investor-ready SMS +
 * Email disposition packets.
 */

const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { query } = require('../../../config/database');
const { requireAgentUser, emitAgentArtifact } = require('../context');

function scoreBuyerMatch(buyer, deal) {
  const criteria = buyer.criteria || {};
  let score = 0;
  const reasons = [];

  const price = Number(deal.asking_price || deal.price || 0);
  const minPrice = Number(criteria.minPrice || 0);
  const maxPrice = Number(criteria.maxPrice || Infinity);
  if (price > 0 && (criteria.minPrice != null || criteria.maxPrice != null)) {
    if (price >= minPrice && price <= maxPrice) {
      score += 35;
      reasons.push(`Fits budget ($${minPrice.toLocaleString()}–${Number.isFinite(maxPrice) ? `$${maxPrice.toLocaleString()}` : 'Any'})`);
    }
  } else if (price > 0) {
    score += 15; // Open budget buyer
  }

  const locations = (criteria.locations || []).map((l) => String(l).toLowerCase().trim()).filter(Boolean);
  const targetAddr = [deal.address, deal.city, deal.state, deal.zipcode].filter(Boolean).join(' ').toLowerCase();
  if (locations.length > 0 && targetAddr) {
    const matchedLoc = locations.find((loc) => targetAddr.includes(loc));
    if (matchedLoc) {
      score += 35;
      reasons.push(`Target market (${matchedLoc.toUpperCase()})`);
    }
  } else if (locations.length === 0) {
    score += 10;
  }

  const types = (criteria.propertyTypes || []).map((t) => String(t).toLowerCase());
  const dealType = String(deal.property_type || 'house').toLowerCase();
  if (types.length > 0 && types.some((t) => dealType.includes(t) || t.includes(dealType))) {
    score += 15;
    reasons.push(`Buys ${dealType}`);
  }

  if (criteria.minBedrooms && (deal.bedrooms || 0) >= Number(criteria.minBedrooms)) {
    score += 10;
    reasons.push(`${deal.bedrooms}+ beds`);
  }

  if (criteria.minSqft && (deal.sqft || 0) >= Number(criteria.minSqft)) {
    score += 5;
    reasons.push(`${deal.sqft}+ sqft`);
  }

  return {
    buyer_id: buyer.id,
    name: `${buyer.first_name} ${buyer.last_name}`.trim(),
    company: buyer.company || null,
    email: buyer.email || null,
    phone: buyer.phone || null,
    tags: buyer.tags || [],
    deal_count: buyer.deal_count || 0,
    unsubscribed: Boolean(buyer.unsubscribed_at),
    match_score: Math.min(100, score),
    match_reasons: reasons,
  };
}

function buildDispositionBlast(deal) {
  const addr = deal.address || 'Off-Market Investment Opportunity';
  const ask = Number(deal.asking_price || deal.price || 0);
  const arv = Number(deal.arv || 0);
  const rehab = Number(deal.repair_estimate || 0);
  const grossSpread = arv > 0 && ask > 0 ? arv - ask - rehab : 0;
  const estRent = Number(deal.monthly_rent || (arv > 0 ? Math.round(arv * 0.0075) : 0));

  const sms =
    `NEW CASH DEAL: ${addr} | ` +
    `${deal.bedrooms || '?'}bd/${deal.bathrooms || '?'}ba ${deal.sqft ? `${deal.sqft}sf` : ''} | ` +
    `Ask: $${ask.toLocaleString()}${arv ? ` | ARV: $${arv.toLocaleString()}` : ''}` +
    `${rehab ? ` | Est Rehab: ~$${rehab.toLocaleString()}` : ''}` +
    `${grossSpread > 0 ? ` | Net Equity Spread: ~$${grossSpread.toLocaleString()}` : ''}. ` +
    `Cash/Hard Money only, quick close. Reply PICS for photos & access!`;

  const emailSubject = `[Off-Market Deal] ${addr} — Ask $${ask.toLocaleString()}${arv ? ` / ARV $${arv.toLocaleString()}` : ''}`;
  const emailBody = [
    `Hey {{buyer_first_name}},`,
    ``,
    `Just locked up a clean investment opportunity that fits your buy box:`,
    ``,
    `• Property: ${addr}`,
    `• Specs: ${deal.bedrooms || '—'} Bed / ${deal.bathrooms || '—'} Bath · ${deal.sqft ? `${deal.sqft.toLocaleString()} sqft` : '—'}`,
    `• Assignment / Cash Price: $${ask.toLocaleString()}`,
    arv ? `• Comped ARV: $${arv.toLocaleString()}` : null,
    rehab ? `• Estimated Rehab: $${rehab.toLocaleString()}` : null,
    grossSpread > 0 ? `• Projected Gross Spread (ARV - Ask - Rehab): $${grossSpread.toLocaleString()}` : null,
    estRent > 0 ? `• Projected Market Rent: ~$${estRent.toLocaleString()}/mo` : null,
    ``,
    `Terms: Cash or Hard Money · $5,000 non-refundable EMD · Clear title · Inspection access available this week.`,
    ``,
    `Reply to this email or text me directly if you want the comp packet and walkthrough lockbox code before we release it wider.`,
  ].filter((l) => l !== null).join('\n');

  return { sms, email_subject: emailSubject, email_body: emailBody };
}

const inputSchema = z.object({
  action: z.enum([
    'list_buyers',
    'add_buyer',
    'match_deal',
    'draft_disposition_blast',
  ]).describe('Cash Buyer CRM action.'),
  search: z.string().optional().describe('Search name, company, email, or phone (list_buyers).'),
  location: z.string().optional().describe('Target market / ZIP / city filter.'),
  // add_buyer fields
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  company: z.string().optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  locations: z.array(z.string()).optional().describe('Markets / ZIPs / cities this buyer buys in.'),
  min_price: z.number().optional(),
  max_price: z.number().optional(),
  property_types: z.array(z.string()).optional().describe('e.g. ["house", "multi_family", "townhouse"]'),
  min_bedrooms: z.number().optional(),
  min_sqft: z.number().optional(),
  tags: z.array(z.string()).optional().describe('e.g. ["flipper", "brrrr", "vip", "cash-verified"]'),
  notes: z.string().optional(),
  // match_deal / draft_disposition_blast fields
  address: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  zipcode: z.string().optional(),
  asking_price: z.number().optional().describe('Wholesale assignment price (MAO + fee) or asking price.'),
  arv: z.number().optional(),
  repair_estimate: z.number().optional(),
  monthly_rent: z.number().optional(),
  property_type: z.string().optional(),
  bedrooms: z.number().optional(),
  bathrooms: z.number().optional(),
  sqft: z.number().optional(),
});

const cashBuyersCrm = betaZodTool({
  name: 'cash_buyers_crm',
  description:
    'Manage the investor\'s Cash Buyers CRM and Disposition workflow: list_buyers to search active buyers, add_buyer to save a new cash buyer and their buy-box criteria, match_deal to rank every buyer in the database against a subject property\'s location/price/specs, and draft_disposition_blast to generate ready-to-send SMS & Email deal marketing copy.',
  inputSchema,
  run: async (input) => {
    const user = requireAgentUser();

    if (input.action === 'list_buyers') {
      const params = [user.id];
      let sql = 'SELECT * FROM buyers WHERE user_id = $1';
      if (input.search) {
        params.push(`%${input.search}%`);
        sql += ` AND (first_name ILIKE $2 OR last_name ILIKE $2 OR company ILIKE $2 OR email ILIKE $2)`;
      }
      sql += ' ORDER BY deal_count DESC, created_at DESC LIMIT 30';
      const res = await query(sql, params);
      return [{
        type: 'text',
        text: JSON.stringify({
          total_returned: res.rows.length,
          buyers: res.rows.map((b) => ({
            id: b.id,
            name: `${b.first_name} ${b.last_name}`.trim(),
            company: b.company,
            email: b.email,
            phone: b.phone,
            criteria: b.criteria,
            tags: b.tags,
            deal_count: b.deal_count,
          })),
        }, null, 2),
      }];
    }

    if (input.action === 'add_buyer') {
      if (!input.first_name) {
        return [{ type: 'text', text: 'Error: first_name is required to add a cash buyer.' }];
      }
      const criteria = {
        ...(input.locations?.length ? { locations: input.locations } : {}),
        ...(input.min_price != null ? { minPrice: input.min_price } : {}),
        ...(input.max_price != null ? { maxPrice: input.max_price } : {}),
        ...(input.property_types?.length ? { propertyTypes: input.property_types } : { propertyTypes: ['house'] }),
        ...(input.min_bedrooms != null ? { minBedrooms: input.min_bedrooms } : {}),
        ...(input.min_sqft != null ? { minSqft: input.min_sqft } : {}),
      };
      const ins = await query(
        `INSERT INTO buyers (user_id, first_name, last_name, company, email, phone, criteria, tags, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [
          user.id,
          input.first_name,
          input.last_name || '',
          input.company || null,
          input.email || null,
          input.phone || null,
          JSON.stringify(criteria),
          input.tags || ['cash-buyer'],
          input.notes || null,
        ]
      );
      const b = ins.rows[0];
      emitAgentArtifact({
        kind: 'buyer_matches',
        title: `Cash Buyer Added — ${b.first_name} ${b.last_name}`.trim(),
        subtitle: b.company || (criteria.locations || []).join(', ') || 'Saved to Buyers DB',
        data: {
          mode: 'added',
          matches: [scoreBuyerMatch(b, { asking_price: input.max_price || 250000 })],
        },
      });
      return [{ type: 'text', text: JSON.stringify({ added: true, buyer: b }, null, 2) }];
    }

    if (input.action === 'match_deal') {
      const res = await query('SELECT * FROM buyers WHERE user_id = $1 ORDER BY deal_count DESC, created_at DESC', [user.id]);
      const matches = res.rows
        .filter((b) => !b.unsubscribed_at)
        .map((b) => scoreBuyerMatch(b, input))
        .filter((m) => m.match_score >= 20)
        .sort((a, b) => b.match_score - a.match_score)
        .slice(0, 15);

      const blast = buildDispositionBlast(input);

      emitAgentArtifact({
        kind: 'buyer_matches',
        title: `Cash Buyer Matches — ${input.address || input.zipcode || 'Subject Deal'}`,
        subtitle: `${matches.length} matched buyer(s) out of ${res.rows.length} in your Buyers DB`,
        data: {
          mode: 'matched',
          total_buyers_in_db: res.rows.length,
          deal: {
            address: input.address,
            asking_price: input.asking_price,
            arv: input.arv,
            repair_estimate: input.repair_estimate,
          },
          matches,
          blast,
        },
      });

      return [{
        type: 'text',
        text: JSON.stringify({
          total_buyers_checked: res.rows.length,
          matched_count: matches.length,
          matches,
          disposition_blast: blast,
        }, null, 2),
      }];
    }

    if (input.action === 'draft_disposition_blast') {
      const blast = buildDispositionBlast(input);
      emitAgentArtifact({
        kind: 'outreach_kit',
        title: `Buyer Disposition Packet — ${input.address || 'Wholesale Deal'}`,
        subtitle: 'Investor SMS Blast + Deal Sheet Email ready to copy',
        data: {
          channel_type: 'disposition',
          sms_script: blast.sms,
          email_subject: blast.email_subject,
          email_body: blast.email_body,
        },
      });
      return [{ type: 'text', text: JSON.stringify(blast, null, 2) }];
    }

    return [{ type: 'text', text: 'Unsupported cash_buyers_crm action.' }];
  },
});

module.exports = { cashBuyersCrm, scoreBuyerMatch, buildDispositionBlast };
