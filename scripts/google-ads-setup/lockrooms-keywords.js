#!/usr/bin/env node
/**
 * Google Ads Keyword Planner harvest for lockrooms.com
 * Content vault + paywall for creators (multi-niche, non-adult).
 * Runs seed clusters through generateKeywordIdeas, dedupes, scores by
 * opportunity, and writes a single JSON file the parent agent consumes.
 */
const { GoogleAdsApi, enums } = require('google-ads-api');
const fs = require('fs');

// Prefer the dedicated adwords-scoped OAuth token; fall back to gcloud ADC.
const ADS_TOKEN_PATH = process.env.HOME + '/.config/gcloud/aiw-oauth-tokens.json';
const ADC_PATH = process.env.HOME + '/.config/gcloud/application_default_credentials.json';
const adc = JSON.parse(fs.readFileSync(
  fs.existsSync(ADS_TOKEN_PATH) ? ADS_TOKEN_PATH : ADC_PATH, 'utf8'
));

const DEVELOPER_TOKEN = process.env.GOOGLE_ADS_DEVELOPER_TOKEN || 'kRCDpeAatWU0jkitEB5Ycg';
const CUSTOMER_ID = process.env.GOOGLE_ADS_CUSTOMER_ID || '1754727937';

// Seed clusters. Keyword Planner caps keyword_seed at ~20 per request, so we
// batch. We tag each returned idea with the cluster of the seed batch that
// surfaced it (first-seen wins).
const SEED_BATCHES = [
  // 1. Category / head terms
  ['content monetization', 'membership site', 'paywall software', 'sell digital content',
   'sell digital downloads', 'creator membership platform', 'gated content',
   'subscription content platform', 'content vault', 'monetize content',
   'sell content online', 'digital content platform', 'creator monetization',
   'membership website', 'paid membership site', 'content paywall',
   'sell exclusive content', 'subscription website', 'premium content platform',
   'fan subscription platform'],
  // 2. Competitor / alternative terms
  ['Patreon alternative', 'Gumroad alternative', 'Podia alternative', 'Kajabi alternative',
   'Memberful alternative', 'Teachable alternative', 'Thinkific alternative',
   'sites like Patreon', 'apps like Patreon', 'Patreon competitors',
   'Google Drive paywall', 'sell files from Google Drive', 'Google Drive alternative for creators',
   'Dropbox alternative', 'sell files from Dropbox', 'password protect Dropbox',
   'Patreon vs Substack', 'Patreon vs Gumroad', 'best Patreon alternative',
   'OnlyFans alternative for creators'],
  // 3. "Best X" / listicle terms
  ['best Patreon alternatives', 'best membership platforms', 'best way to sell digital products',
   'best content paywall', 'best platform to sell digital products',
   'best platform for coaches', 'best platform for course creators',
   'best membership site platform', 'best way to monetize content',
   'best platform to sell videos', 'best platform to sell pdfs',
   'best subscription platform for creators', 'best digital download platform',
   'best platform for consultants', 'best platform for educators',
   'best tool to sell digital products', 'best creator platform',
   'best way to charge for content', 'best gated content platform',
   'best way to sell online courses'],
  // 4. How-to / problem terms
  ['how to sell digital files', 'how to put content behind a paywall',
   'how to monetize a google drive', 'how to charge for access to files',
   'how to start a membership site', 'how to sell videos online',
   'how to sell digital products', 'how to sell pdfs online',
   'how to monetize youtube content', 'how to create a paywall',
   'how to sell online courses', 'how to make money selling digital products',
   'how to protect digital downloads', 'how to sell digital downloads on your own website',
   'how to charge for video content', 'how to gate content',
   'how to sell coaching online', 'how to set up a paywall',
   'how to sell ebooks online', 'how to monetize a community'],
  // 5. Audience-specific long-tail
  ['sell coaching videos online', 'paywall for course content',
   'membership site for consultants', 'sell pdfs online', 'charge for video access',
   'sell coaching content', 'sell training videos online', 'sell workout videos online',
   'membership site for coaches', 'sell digital art online', 'sell music online directly to fans',
   'sell printables online', 'sell templates online', 'sell lesson plans online',
   'platform for online courses', 'sell webinars online', 'sell audio files online',
   'membership site for educators', 'sell video lessons online', 'monetize a newsletter'],
  // 6. LSI / semantic seed expansion for head terms (extra coverage)
  ['recurring revenue for creators', 'subscription billing for creators',
   'sell access to files', 'lock content behind payment', 'private content for subscribers',
   'creator economy platform', 'sell downloads from your website',
   'protect premium content', 'monetize digital files', 'sell membership access',
   'paid content platform', 'fan funding platform', 'sell exclusive videos',
   'content library for sale', 'digital product storefront', 'sell files online',
   'subscription content for coaches', 'paywall plugin', 'members only content',
   'sell video courses'],
];

const CLUSTER_NAMES = [
  'category_head',
  'competitor_alternative',
  'best_listicle',
  'howto_problem',
  'audience_longtail',
  'lsi_semantic',
];

function classifyIntent(kw) {
  const k = kw.toLowerCase();
  if (/\b(buy|price|pricing|cheap|deal|deals|near me|cost|how much|free)\b/.test(k)) return 'transactional';
  if (/\b(best|review|reviews|vs|versus|comparison|compare|top|alternative|alternatives|competitors|like)\b/.test(k)) return 'commercial';
  if (/\b(how|what|why|guide|tutorial|tips|ways?)\b/.test(k)) return 'informational';
  if (/\b(login|log in|sign in|contact|about|patreon|gumroad|podia|kajabi|memberful|teachable|thinkific|substack|onlyfans|dropbox|google drive)\b/.test(k)) return 'navigational';
  // sell / monetize / membership intents lean commercial (mid-funnel)
  if (/\b(sell|monetize|paywall|membership|subscription|charge|platform|software|tool|gate|gated)\b/.test(k)) return 'commercial';
  return 'informational';
}

async function harvest(customer, seeds) {
  const ideas = await customer.keywordPlanIdeas.generateKeywordIdeas({
    customer_id: CUSTOMER_ID,
    language: 'languageConstants/1000',
    geo_target_constants: ['geoTargetConstants/2840'],
    keyword_plan_network: enums.KeywordPlanNetwork.GOOGLE_SEARCH,
    keyword_seed: { keywords: seeds },
  });
  return ideas || [];
}

async function main() {
  const client = new GoogleAdsApi({
    client_id: adc.client_id,
    client_secret: adc.client_secret,
    developer_token: DEVELOPER_TOKEN,
  });
  const customer = client.Customer({
    customer_id: CUSTOMER_ID,
    login_customer_id: process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || CUSTOMER_ID,
    refresh_token: adc.refresh_token,
  });

  const byKeyword = new Map();

  for (let i = 0; i < SEED_BATCHES.length; i++) {
    const cluster = CLUSTER_NAMES[i];
    process.stderr.write(`Batch ${i + 1}/${SEED_BATCHES.length} (${cluster})...\n`);
    let ideas = [];
    try {
      ideas = await harvest(customer, SEED_BATCHES[i]);
    } catch (err) {
      process.stderr.write(`  ERROR: ${(err.message || '').substring(0, 300)}\n`);
      continue;
    }
    process.stderr.write(`  -> ${ideas.length} ideas\n`);
    for (const idea of ideas) {
      const text = (idea.text || '').trim();
      if (!text) continue;
      const m = idea.keyword_idea_metrics || {};
      const vol = Number(m.avg_monthly_searches || 0);
      const competition = m.competition || 'UNSPECIFIED';
      const competitionIdx = Number(m.competition_index || 0);
      const lowBid = Number(m.low_top_of_page_bid_micros || 0) / 1_000_000;
      const highBid = Number(m.high_top_of_page_bid_micros || 0) / 1_000_000;
      const cpc = (lowBid + highBid) / 2;
      // Proxy keyword difficulty (0-100) from competition_index, nudged by
      // CPC (higher commercial value tends to mean more SEO competition).
      const kd = Math.min(100, Math.round(competitionIdx * 0.85 + Math.min(cpc, 20) * 0.75));
      const opportunity = vol / (kd + 10);
      const rec = {
        keyword: text,
        cluster,
        search_volume: vol,
        competition,
        competition_index: competitionIdx,
        cpc: Number(cpc.toFixed(2)),
        low_bid: Number(lowBid.toFixed(2)),
        high_bid: Number(highBid.toFixed(2)),
        difficulty: kd,
        intent: classifyIntent(text),
        opportunity: Number(opportunity.toFixed(1)),
      };
      if (!byKeyword.has(text.toLowerCase())) {
        byKeyword.set(text.toLowerCase(), rec);
      }
    }
  }

  const all = [...byKeyword.values()].filter(k => k.search_volume > 0);
  all.sort((a, b) => b.opportunity - a.opportunity);

  const out = {
    domain: 'lockrooms.com',
    generated_at: new Date().toISOString(),
    source: 'Google Ads Keyword Planner (generateKeywordIdeas)',
    location: 'United States',
    language: 'en',
    total_keywords: all.length,
    keywords: all,
  };
  const outPath = '/Users/connorodea/developer/lockrooms/docs/lockrooms-kw-raw.json';
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
  process.stderr.write(`\nWrote ${all.length} keywords to ${outPath}\n`);
}

main().catch(e => { console.error('FATAL', e.message); process.exit(1); });
