import { apiFetch } from '@/lib/api-client';

export type InvestmentAgent = 'flip' | 'wholesale' | 'market';
export type Recommendation = { label: string; question: string; agent: InvestmentAgent };
export type Opportunity = { address: string; price: number | null; source_url: string; observation_date: string; reasoning: string };
export type ResearchResult = {
  answer: string; opportunities: Opportunity[]; recommendations: Recommendation[];
  sources: { url: string; title: string; date: string | null }[];
  provider: string; researched_at: string; cached: boolean; remaining_today: number;
  location: string; agent: InvestmentAgent;
};
export type ResearchRequest = { agent: InvestmentAgent; location: string; question: string; criteria: string; property: string; context: string };

export const AGENT_DETAILS = {
  flip: { name: 'Fix & flip', description: 'Find properties, validate resale potential and model the economics.', actions: [
    ['Find undervalued acquisitions', 'Find specific potential fix-and-flip acquisitions and identify the direct sources, asking prices, dates, and verification gaps.'],
    ['Research comparable sales', 'Research recent sold comparables, dates, distances and credible ARV ranges. Distinguish list prices from closed sales.'],
    ['Estimate renovation costs', 'Research current local renovation cost ranges and surface inspection and scope assumptions.'],
    ['Analyze margins & scenarios', 'Research market financing, holding and selling costs for a conservative flip underwriting scenario.'],
  ] },
  wholesale: { name: 'Wholesaling', description: 'Discover acquisition leads and evaluate buyer and assignment economics.', actions: [
    ['Find wholesale opportunities', 'Find source-linked public property leads suitable for wholesale investigation, with asking prices, dates, and verification gaps.'],
    ['Evaluate maximum offers', 'Research investor acquisition assumptions and comparable sales needed to determine maximum allowable offers.'],
    ['Research buyer demand', 'Research aggregate investor demand and public investor groups or businesses, without collecting private contact details.'],
    ['Prepare due diligence', 'Identify public record sources, assignment considerations, verification steps and local professional review requirements.'],
  ] },
  market: { name: 'Market intelligence', description: 'Understand the market before committing capital.', actions: [
    ['Compare local markets', 'Compare ZIP codes or nearby markets using property prices, inventory, days on market and dated sources.'],
    ['Analyze price trends', 'Research recent median sale prices, year-over-year changes and transaction volume from reliable dated sources.'],
    ['Understand inventory', 'Research listed inventory, days on market and supply trends; provide dates and missing data.'],
    ['Identify research priorities', 'Recommend promising next areas of research based only on objective property market data and investor criteria.'],
  ] },
} as const;

export const AGENT_HOME_ENABLED = import.meta.env.VITE_INVESTMENT_AGENT_HOME === 'true';
export async function requestInvestmentResearch(request: ResearchRequest, signal: AbortSignal): Promise<ResearchResult> {
  const result = await apiFetch<ResearchResult>('/api/ai/investment/research', {
    method: 'POST', body: JSON.stringify(request), signal,
  });
  // The shared client normally wraps data; its token-refresh retry may return the raw JSON.
  const data = result.data ?? (result as unknown as ResearchResult);
  if (result.error) throw new Error(result.error);
  if (!data || typeof data.answer !== 'string' || !Array.isArray(data.sources) || !Array.isArray(data.recommendations) || !Array.isArray(data.opportunities)) {
    throw new Error('Research returned an incomplete response. Please try again.');
  }
  return data;
}
