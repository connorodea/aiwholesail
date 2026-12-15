import { apiFetch } from '@/lib/api-client';

export type InvestmentAgent = 'flip' | 'wholesale' | 'market';
export type ResearchOrigin = 'starter' | 'follow_up' | 'custom' | 'handoff';
export type ResearchState = 'completed' | 'insufficient_evidence';

export type Recommendation = { label: string; question: string; agent: InvestmentAgent; basis?: string; candidate_address?: string | null };
export type Source = { source_id: string; url: string; title: string; date: string | null; retrieved_at: string; source_kind: string };
export type Opportunity = {
  candidate_id?: string; address: string; price: number | null; price_kind: string; listing_status: string;
  verification: string; source_url: string; source_ids: string[]; observation_date: string; reasoning: string;
};
export type ResearchRun = {
  run_id: string; workspace_id: string; agent: InvestmentAgent; location: string; question: string; origin: ResearchOrigin;
  state: ResearchState | 'failed' | 'cancelled' | 'rejected'; answer: string; researched_at: string;
  opportunities: Opportunity[]; recommendations: Recommendation[]; sources: Source[];
  unknowns: string[]; assumptions: string[]; warnings: string[];
  provider: string | null; model: string | null; cached?: boolean; remaining_today?: number | null;
};
export type Workspace = { id: string; location: string; criteria: string; property: string; created_at: string; updated_at: string; run_count?: number; lead_count?: number };
export type SavedLead = { id: string; workspace_id: string; candidate_id: string | null; address: string; price: number | null; source_url: string | null; observation_date: string | null; notes: string; created_at: string };
export type ResearchRequest = { agent: InvestmentAgent; location: string; question: string; criteria: string; property: string; workspace_id: string; idempotency_key: string; origin: ResearchOrigin };
export type AgentConfig = { enabled: boolean; tier: string; research_allowed: boolean; is_trial?: boolean; daily_limit?: number; remaining_today?: number };

export class ResearchRequestError extends Error {
  constructor(message: string, public code?: string) { super(message); }
}

export const AGENT_DETAILS = {
  flip: { name: 'Fix & Flip', short: 'Flip', description: 'Find acquisitions, validate resale value and model profit.', actions: [
    ['Find undervalued acquisitions', 'Find specific potential fix-and-flip acquisitions and identify the direct sources, asking prices, dates, and verification gaps.'],
    ['Research sold comparables', 'Research recent sold comparables, dates, distances and credible ARV ranges. Distinguish list prices from closed sales.'],
    ['Estimate renovation costs', 'Research current local renovation cost ranges and surface inspection and scope assumptions.'],
    ['Financing & holding costs', 'Research local hard-money terms, property taxes, insurance and selling costs for a conservative flip budget.'],
  ] },
  wholesale: { name: 'Wholesaling', short: 'Wholesale', description: 'Find leads, set a maximum offer and size the assignment spread.', actions: [
    ['Find wholesale opportunities', 'Find source-linked public property leads suitable for wholesale investigation, with asking prices, dates, and verification gaps.'],
    ['What will cash buyers pay?', 'Research recent cash and investor purchase prices and typical rehab levels so I can set an end-buyer price and maximum allowable offer.'],
    ['Research buyer demand', 'Research aggregate investor demand and public investor groups or businesses, without collecting private contact details.'],
    ['Assignment due diligence', 'Identify public record sources, assignment contract considerations, title checks and local rules that need professional review.'],
  ] },
  market: { name: 'Market Intelligence', short: 'Market', description: 'Know the market before you commit capital.', actions: [
    ['Compare local ZIP codes', 'Compare ZIP codes or nearby markets using property prices, inventory, days on market and dated sources.'],
    ['Analyze price trends', 'Research recent median sale prices, year-over-year changes and transaction volume from reliable dated sources.'],
    ['Inventory & days on market', 'Research listed inventory, days on market and supply trends; provide dates, definitions and missing data.'],
    ['Where to research next', 'Recommend promising next areas of research based only on objective property market data and my investor criteria.'],
  ] },
} as const;

export const AGENT_IDS = Object.keys(AGENT_DETAILS) as InvestmentAgent[];
export const AGENT_HOME_ENABLED = import.meta.env.VITE_INVESTMENT_AGENT_HOME === 'true';

// apiFetch wraps 2xx bodies as { data }, but its token-refresh retry returns the raw body.
async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const result = await apiFetch<T>(`/api/ai/investment${path}`, init);
  const raw = result as unknown as { error?: string; code?: string };
  if (result.error) throw new ResearchRequestError(result.error, result.code);
  const data = (result.data ?? (result as unknown as T));
  if (!data || (typeof raw.error === 'string')) throw new ResearchRequestError(raw.error || 'Request failed', raw.code);
  return data;
}
const json = (method: string, body: unknown, signal?: AbortSignal): RequestInit => ({ method, body: JSON.stringify(body), signal });

export const investmentApi = {
  config: () => call<AgentConfig>('/config'),
  listWorkspaces: () => call<{ workspaces: Workspace[] }>('/workspaces').then(r => r.workspaces),
  openWorkspace: (location: string, criteria = '') => call<{ workspace: Workspace }>('/workspaces', json('POST', { location, criteria })).then(r => r.workspace),
  getWorkspace: (id: string) => call<{ workspace: Workspace; runs: ResearchRun[]; leads: SavedLead[] }>(`/workspaces/${id}`),
  updateWorkspace: (id: string, patch: { criteria?: string; property?: string }) => call<{ workspace: Workspace }>(`/workspaces/${id}`, json('PATCH', patch)).then(r => r.workspace),
  deleteWorkspace: (id: string) => call<{ deleted: boolean }>(`/workspaces/${id}`, { method: 'DELETE' }),
  saveLead: (workspaceId: string, body: { candidate_id?: string; address?: string; notes?: string }) => call<{ lead: SavedLead }>(`/workspaces/${workspaceId}/leads`, json('POST', body)).then(r => r.lead),
  deleteLead: (workspaceId: string, leadId: string) => call<{ deleted: boolean }>(`/workspaces/${workspaceId}/leads/${leadId}`, { method: 'DELETE' }),
  getUnderwriting: (workspaceId: string, subject: string) => call<{ underwriting: { inputs: Record<string, number | null>; formula_version: string; updated_at: string } | null }>(`/workspaces/${workspaceId}/underwriting?subject=${encodeURIComponent(subject)}`).then(r => r.underwriting),
  saveUnderwriting: (workspaceId: string, body: { subject: string; inputs: Record<string, number | null>; outputs: unknown; formula_version: string; mode: 'flip' | 'wholesale' }) => call<{ underwriting: unknown }>(`/workspaces/${workspaceId}/underwriting`, json('PUT', body)),
  research: async (request: ResearchRequest, signal: AbortSignal) => {
    const data = await call<ResearchRun>('/research', json('POST', request, signal));
    if (typeof data.answer !== 'string' || !Array.isArray(data.sources) || !Array.isArray(data.opportunities) || !Array.isArray(data.recommendations)) {
      throw new ResearchRequestError('Research returned an incomplete response. Please try again.');
    }
    return data;
  },
};

export function newIdempotencyKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `k_${Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')}`;
}

// Group workspaces for the sidebar like a chat history: Today / Yesterday / Previous 7 days / Older.
export function groupByRecency<T extends { updated_at: string }>(items: T[], now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = 86_400_000;
  const groups: { label: string; items: T[] }[] = [
    { label: 'Today', items: [] }, { label: 'Yesterday', items: [] }, { label: 'Previous 7 days', items: [] }, { label: 'Older', items: [] },
  ];
  for (const item of items) {
    const t = new Date(item.updated_at).getTime();
    const index = t >= start ? 0 : t >= start - day ? 1 : t >= start - 7 * day ? 2 : 3;
    groups[index].items.push(item);
  }
  return groups.filter(g => g.items.length);
}
