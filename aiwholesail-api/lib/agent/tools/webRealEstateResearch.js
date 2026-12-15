/**
 * web_real_estate_research — Grounded Real Estate Web, Municipal Zoning, Tax/Foreclosure
 * Law & LLC Corporate-Veil Research Tool.
 *
 * Built from Perplexity Cookbook patterns:
 *   - `search-domain-filtering` (strict allowlists OR `-` denylists, never mixed)
 *   - `customer-enrichment-agent-api` (piercing LLC/entity ownership to find principals)
 *   - `equity-research-brief` / `structured-output-extraction` (grounded due-diligence briefs)
 *
 * Uses live Perplexity Sonar/Agent grounded search when `PERPLEXITY_API_KEY` is
 * configured, and provides structured statutory/portal intelligence + curated
 * Secretary-of-State & municipal verification links when running offline.
 */

const { z } = require('zod/v4');
const { betaZodTool } = require('@anthropic-ai/sdk/helpers/beta/zod');
const { queryPerplexityGrounded } = require('../modelRouter');
const { emitAgentArtifact } = require('../context');

const DOMAIN_FILTERS_BY_TOPIC = {
  // Never mix allowlist and `-` denylist per Perplexity Cookbook warning!
  llc_entity_veil_pierce: ['-pinterest.com', '-reddit.com', '-tiktok.com'],
  municipal_zoning_and_str: ['-pinterest.com', '-reddit.com', '-quora.com'],
  foreclosure_and_tax_sale_rules: ['-pinterest.com', '-reddit.com', '-tiktok.com'],
  neighborhood_catalysts_and_risks: ['-pinterest.com', '-tiktok.com'],
};

const STATE_SOS_PORTALS = {
  AZ: 'https://ecorp.azcc.gov/EntitySearch/Index',
  TX: 'https://mycpa.cpa.state.tx.us/coa/',
  FL: 'https://search.sunbiz.org/Inquiry/CorporationSearch/ByName',
  GA: 'https://ecorp.sos.ga.gov/BusinessSearch',
  NC: 'https://www.sosnc.gov/online_services/search/by_title/_Business_Registration',
  OH: 'https://businesssearch.ohiosos.gov/',
  MI: 'https://cofs.lara.state.mi.us/SearchApi/Search/Search',
  CA: 'https://bizfileonline.sos.ca.gov/search/business',
  PA: 'https://file.dos.pa.gov/search/business',
  TN: 'https://tnbear.tn.gov/Ecommerce/FilingSearch.aspx',
  IN: 'https://bsd.sos.in.gov/publicbusinesssearch',
  MO: 'https://bsd.sos.mo.gov/BusinessEntity/BESearch.aspx',
};

function buildOfflineStructuredResearch(input) {
  const state = String(input.state || '').toUpperCase().slice(0, 2);
  const sosUrl = STATE_SOS_PORTALS[state] || 'https://opencorporates.com/';

  if (input.research_type === 'llc_entity_veil_pierce') {
    const entity = input.entity_name || input.query;
    return {
      mode: 'structured_playbook',
      topic: 'LLC / Corporate Owner Veil-Piercing Protocol',
      subject: entity,
      state: state || 'US',
      verification_portals: [
        { label: `${state || 'State'} Secretary of State Registry`, url: sosUrl },
        { label: 'OpenCorporates Entity Search', url: `https://opencorporates.com/companies?q=${encodeURIComponent(entity)}` },
      ],
      key_findings: [
        `Target Entity: "${entity}" — pull Articles of Organization & Annual Report on ${sosUrl} to extract the Managing Member / Manager name and Registered Agent address.`,
        'Cross-reference the Managing Member\'s residential address (not the Registered Agent\'s commercial suite) in skip_trace_owner (action=lookup_by_name) to get direct cell numbers.',
        'Check County Recorder deed transfer history on the subject parcel — look at the "Mail Tax Statements To" address and the signatory name on any recorded Deed of Trust / Mortgage.',
      ],
    };
  }

  if (input.research_type === 'municipal_zoning_and_str') {
    return {
      mode: 'structured_playbook',
      topic: `Zoning, ADU & Short-Term Rental Due Diligence — ${input.location || input.query}`,
      verification_portals: [
        { label: 'Municode Municipal Ordinances', url: 'https://library.municode.com/' },
        { label: 'FEMA Flood Map Service Center', url: 'https://msc.fema.gov/portal/home' },
      ],
      key_findings: [
        `Verify municipal STR permit caps, owner-occupancy requirements, and HOA CC&R rental minimums in ${input.location || 'target municipality'} before underwriting Airbnb/MTR revenue.`,
        'Confirm lot zoning classification (R-1 single-family vs R-2/R-3 duplex/ADU infill) for value-add density upside.',
        'Check FEMA Flood Zone designation (Zone X vs Special Flood Hazard Area AE/VE) — AE zones add $1,800–$4,500/yr insurance drag to DSCR.',
      ],
    };
  }

  if (input.research_type === 'foreclosure_and_tax_sale_rules') {
    const nonJudicialStates = new Set(['AZ', 'CA', 'GA', 'MI', 'MO', 'NC', 'NV', 'TN', 'TX', 'VA', 'WA']);
    const processType = state
      ? (nonJudicialStates.has(state) ? 'Primarily Non-Judicial (Deed of Trust / Power of Sale — faster trustee timeline)' : 'Judicial / Mixed Foreclosure State — court docket & lis pendens timeline')
      : 'Verify Judicial vs Non-Judicial foreclosure statute for subject state';
    return {
      mode: 'structured_playbook',
      topic: `Foreclosure & Tax-Delinquency Acquisition Rules (${state || 'Statewide'})`,
      key_findings: [
        `Foreclosure Regime: ${processType}.`,
        'Pre-Foreclosure / Notice of Default (NOD) / Lis Pendens: Wholesalers can purchase directly from the homeowner prior to auction payoff cutoff; verify exact reinstatement & payoff figures with the foreclosing trustee/lender.',
        'Check statutory right-of-redemption rules and state home-equity/distressed-homeowner solicitation disclosures before executing a wholesale assignment.',
      ],
    };
  }

  return {
    mode: 'structured_playbook',
    topic: `Market Catalysts & Risk Intelligence — ${input.location || input.query}`,
    key_findings: [
      'Evaluate population & job-growth inflows, major hospital/university/industrial employers, and Days-on-Market trend velocity via zillow_market.',
      'Cross-check landlord-tenant eviction timelines, property-tax reassessment triggers upon sale (critical for Buy & Hold / BRRRR DSCR!), and insurance rate trends.',
    ],
  };
}

const inputSchema = z.object({
  research_type: z.enum([
    'llc_entity_veil_pierce',
    'municipal_zoning_and_str',
    'foreclosure_and_tax_sale_rules',
    'neighborhood_catalysts_and_risks',
  ]).describe('Specialized real-estate research vertical.'),
  query: z.string().describe('Specific research question (e.g. "Find managing member of Desert Sun Holdings LLC in AZ" or "Short term rental regulations in Scottsdale AZ 85251").'),
  location: z.string().optional().describe('City, county, or ZIP code.'),
  state: z.string().optional().describe('2-letter US state code, e.g. "AZ", "TX", "FL".'),
  entity_name: z.string().optional().describe('LLC, Corp, or Trust name when piercing corporate ownership.'),
});

const webRealEstateResearch = betaZodTool({
  name: 'web_real_estate_research',
  description:
    'Run grounded external real-estate due-diligence research across 4 verticals: (1) llc_entity_veil_pierce to uncover human principals behind LLC/Trust owners, (2) municipal_zoning_and_str for zoning/ADU/Airbnb ordinances & flood risk, (3) foreclosure_and_tax_sale_rules for state foreclosure/redemption laws, and (4) neighborhood_catalysts_and_risks for employer growth, tax reassessment, and insurance risks. Uses Perplexity domain-filtered web grounding when PERPLEXITY_API_KEY is set.',
  inputSchema,
  run: async (input) => {
    const domainFilter = DOMAIN_FILTERS_BY_TOPIC[input.research_type];
    try {
      const live = await queryPerplexityGrounded({
        prompt: `${input.query}${input.location ? ` (Location: ${input.location})` : ''}${input.state ? ` (State: ${input.state})` : ''}`,
        domainFilter,
      });

      if (live.configured && live.answer) {
        const payload = {
          mode: 'perplexity_live_grounded',
          model: live.model,
          research_type: input.research_type,
          query: input.query,
          answer: live.answer,
          citations: live.citations,
        };
        emitAgentArtifact({
          kind: 'outreach_kit',
          title: `Research Scientist Brief — ${input.location || input.entity_name || input.research_type.replace(/_/g, ' ')}`,
          subtitle: `Grounded via ${live.model} · ${live.citations.length} web citation(s)`,
          data: {
            channel_type: 'disposition',
            sms_script: `Research Type: ${input.research_type}`,
            email_subject: input.query,
            email_body: `${live.answer}\n\nSources:\n${(live.citations || []).map((u, i) => `[${i + 1}] ${u}`).join('\n')}`,
          },
        });
        return [{ type: 'text', text: JSON.stringify(payload, null, 2) }];
      }
    } catch {
      // Fall through to structured offline playbook
    }

    const structured = buildOfflineStructuredResearch(input);
    return [{ type: 'text', text: JSON.stringify(structured, null, 2) }];
  },
});

module.exports = { webRealEstateResearch, buildOfflineStructuredResearch };
