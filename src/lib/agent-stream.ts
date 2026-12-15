/**
 * SSE client, session history, portfolio context, and PDF download helpers for
 * the AIWholesail Agentic Real Estate OS.
 */

export type AgentArtifactKind =
  | 'underwriting_report'
  | 'deal_cards'
  | 'skip_trace_result'
  | 'buyer_matches'
  | 'contract_pdf'
  | 'pipeline_lead'
  | 'pipeline_summary'
  | 'outreach_kit'
  | 'alert_card'
  | 'browser_agent_run'
  | 'web_monitor_card'
  | 'batch_enrichment_table'
  | 'vision_rehab_report'
  | 'deal_memo_card';

export type BrowserStepDecision =
  | 'click'
  | 'dismiss'
  | 'scroll'
  | 'extract'
  | 'stop'
  | 'blocked_captcha'
  | 'blocked_ssrf';

export type BrowserRunStatus =
  | 'goal_reached'
  | 'stopped'
  | 'blocked_captcha'
  | 'blocked_ssrf'
  | 'risk_review'
  | 'error';

export type BrowserStopReason =
  | 'goal_reached'
  | 'risk_review'
  | 'low_confidence'
  | 'no_candidates'
  | 'max_steps'
  | 'blocked_captcha'
  | 'blocked_ssrf'
  | 'error';

export interface BrowserStepProbabilities {
  goal_reached: number;
  risk_stop: number;
  blocked: number;
  dismiss: number;
  target_visible: number;
  next_action: number;
}

export interface BrowserAgentStep {
  step: number;
  url: string;
  decision: BrowserStepDecision;
  stop_reason: BrowserStopReason | null;
  detail: string;
  target_badge: string | null;
  target_label: string | null;
  can_scroll: boolean;
  candidates_count: number;
  top_candidates: Array<{
    badge: string;
    label: string;
    probability: number;
  }>;
  probabilities: BrowserStepProbabilities;
  latency_ms: number;
  input_tokens: number;
  request_id: string | null;
}

export interface BrowserExtractedData {
  page_title: string | null;
  summary: string;
  property_address: string | null;
  parcel_apn: string | null;
  owner_or_entity: string | null;
  registered_agent_or_principal: string | null;
  assessed_or_list_value: number | null;
  tax_or_distress_status: string | null;
  zoning_or_use: string | null;
  key_facts: string[];
}

export interface BrowserAgentCutoffs {
  done_min: number;
  risk_stop_min: number;
  blocked_min: number;
  target_min: number;
  act_min: number;
  risk_stop_level: number;
}

export interface BrowserAgentRunArtifactData {
  goal: string;
  start_url: string;
  final_url: string;
  mode: 'perplexity_decisions_live' | 'calibrated_fallback';
  model: string;
  status: BrowserRunStatus;
  stop_reason: BrowserStopReason;
  total_steps: number;
  cutoffs: BrowserAgentCutoffs;
  steps: BrowserAgentStep[];
  observed_output: string[];
  extracted_data: BrowserExtractedData;
}

export type WebMonitorType = 'page_changelog' | 'search_news';
export type WebMonitorSchedule = 'hourly' | 'daily' | 'weekly';
export type WebMonitorAction =
  | 'create_monitor'
  | 'list_monitors'
  | 'run_monitor_now'
  | 'toggle_monitor'
  | 'delete_monitor';

export interface WebMonitorRecord {
  id: string;
  user_id?: string;
  monitor_type: WebMonitorType;
  name: string;
  target_url_or_query: string;
  domain_filter?: string[];
  schedule: WebMonitorSchedule;
  is_active: boolean;
  last_snapshot_hash?: string | null;
  last_summary?: string | null;
  last_run_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface WebMonitorRunRecord {
  id: string;
  monitor_id: string;
  changed: boolean;
  baseline_established?: boolean;
  status?: 'succeeded' | 'blocked_ssrf' | 'blocked_captcha' | 'error';
  findings: string;
  diff_preview?: string | null;
  citations?: string[];
  created_at?: string;
}

export interface WebMonitorCardArtifactData {
  action: WebMonitorAction;
  monitor: WebMonitorRecord | null;
  latest_run: WebMonitorRunRecord | null;
  monitors?: WebMonitorRecord[];
}

export interface BatchEnrichmentRow {
  custom_id: string;
  input: string;
  property_address: string;
  entity_or_owner: string;
  likely_principal: string;
  state_sos_portal?: string;
  distress_tags?: string[];
  suggested_strategy: string;
  confidence?: 'high' | 'medium' | 'baseline' | string;
  citations?: string[];
}

export interface BatchEnrichmentTableArtifactData {
  count: number;
  source?: 'items' | 'pipeline';
  concurrency?: number;
  rows: BatchEnrichmentRow[];
  csv_text: string;
}

export type VisionOverallCondition =
  | 'turnkey'
  | 'light_cosmetic'
  | 'dated_livable'
  | 'distressed_heavy'
  | 'severe_structural';

export type VisionConditionGrade = 'A' | 'B' | 'C' | 'D' | 'F';

export type VisionRehabTier =
  | 'cosmetic'
  | 'light_moderate'
  | 'heavy_gut'
  | 'structural';

export interface VisionTradeBreakdownItem {
  trade: string;
  condition: 'good' | 'fair' | 'poor' | 'critical' | string;
  estimated_cost: number;
  notes: string;
}

export interface VisionRehabReportArtifactData {
  property_address: string;
  sqft?: number;
  year_built?: number;
  overall_condition: VisionOverallCondition | string;
  condition_grade?: VisionConditionGrade | string;
  recommended_rehab_tier: VisionRehabTier | string;
  total_estimated_rehab: number;
  cost_per_sqft: number;
  red_flags: string[];
  trade_breakdown: VisionTradeBreakdownItem[];
  image_count?: number;
  citations?: string[];
  mode?: 'perplexity_multimodal' | 'perplexity_document_qa' | 'deterministic_estimator' | string;
}

export type DealMemoOptionId =
  | 'cash_close'
  | 'novation_partner'
  | 'creative_seller_finance';

export interface DealMemoSellerOption {
  id: DealMemoOptionId | string;
  label: string;
  offer_price: number;
  timeline: string;
  terms_summary: string;
  best_for: string;
}

export interface DealMemoCardArtifactData {
  property_address: string;
  arv: number;
  estimated_rehab: number;
  target_assignment_fee: number;
  buyer_ask_price: number;
  projected_flip_profit: number;
  projected_buyer_roi_pct: number;
  gross_rent_yield_pct: number | null;
  executive_summary: string;
  seller_options: DealMemoSellerOption[];
  seller_pitch_script: string;
  buyer_blast_copy: string;
  markdown_memo: string;
  key_risks: string[];
  citations?: string[];
  mode?: 'perplexity_structured_json' | 'deterministic_institutional' | string;
}

export type ComposerAttachment =
  | {
      id: string;
      kind: 'csv_leads';
      filename: string;
      items: string[];
      totalRows?: number;
    }
  | {
      id: string;
      kind: 'inspection_doc';
      filename: string;
      content: string;
      truncated?: boolean;
    }
  | {
      id: string;
      kind: 'photo_url';
      url: string;
      label?: string;
    };

export interface AgentArtifact {
  id: string;
  kind: AgentArtifactKind;
  title: string;
  subtitle?: string | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: Record<string, any>;
}

export type AgentEffortLevel = 'fast' | 'balanced' | 'deep_research';

export interface RubricResult {
  overall_score: number;
  grade: 'verified_high' | 'verified' | 'review_suggested';
  breakdown: {
    tool_grounding: number;
    math_verifiability: number;
    citation_fidelity: number;
    action_completeness: number;
  };
  tools_count: number;
  citations_count: number;
  artifacts_count: number;
}

export type AgentEvent =
  | { type: 'ready' }
  | { type: 'session'; id: string; title: string | null }
  | { type: 'model_route'; effort: AgentEffortLevel; model: string }
  | { type: 'text_start' }
  | { type: 'text_delta'; delta: string }
  | { type: 'tool_start'; name: string }
  | { type: 'tool_end'; name: string }
  | { type: 'action_gate'; gate: { tool: string; action: string; verdict: string; reason: string } }
  | { type: 'artifact'; artifact: AgentArtifact }
  | { type: 'citation'; data: CitationData }
  | { type: 'rubric'; rubric: RubricResult }
  | { type: 'curiosity_prompts'; prompts: string[] }
  | { type: 'message_stop' }
  | { type: 'done' }
  | { type: 'error'; message: string };

export interface CitationData {
  type: string;
  cited_text?: string;
  source?: string;
  title?: string;
  document_title?: string;
  document_index?: number;
  start_block_index?: number;
  end_block_index?: number;
  start_char_index?: number;
  end_char_index?: number;
  start_page_number?: number;
  end_page_number?: number;
  search_result_index?: number;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface RunAgentOptions {
  apiBaseUrl: string;
  accessToken?: string;
  messages: ChatMessage[];
  sessionId?: string;
  effort?: AgentEffortLevel;
  signal?: AbortSignal;
  onEvent: (ev: AgentEvent) => void;
}

const SSE_DELIMITER = '\n\n';

/**
 * Human-readable labels for specialist subagents & domain tools.
 */
export const TOOL_LABELS: Record<string, { label: string; category: 'subagent' | 'tool' }> = {
  run_deal_hunter: { label: 'Deal Hunter Agent', category: 'subagent' },
  run_comp_analyst: { label: 'Comp Analyst Agent', category: 'subagent' },
  run_market_watcher: { label: 'Market Watcher Agent', category: 'subagent' },
  run_seller_motivator: { label: 'Seller Motivator Agent', category: 'subagent' },
  run_underwriting_analyst: { label: 'Underwriting Analyst Agent', category: 'subagent' },
  run_acquisitions_ops: { label: 'Acquisitions Ops Agent', category: 'subagent' },
  run_dispositions_closing: { label: 'Dispositions & Closing Agent', category: 'subagent' },
  run_research_scientist: { label: 'Research Scientist Agent', category: 'subagent' },
  zillow_search: { label: 'Market Listing Search', category: 'tool' },
  zillow_property: { label: 'Property & Comp Intel', category: 'tool' },
  zillow_market: { label: 'Market Velocity Check', category: 'tool' },
  offmarket_leads: { label: 'Off-Market & Distressed Scan', category: 'tool' },
  wholesale_deal_math: { label: '70% MAO Calculator', category: 'tool' },
  investor_underwriting: { label: '5-Strategy Underwriting Engine', category: 'tool' },
  skip_trace_owner: { label: 'Owner Skip Trace', category: 'tool' },
  pipeline_crm: { label: 'Deal Pipeline CRM', category: 'tool' },
  cash_buyers_crm: { label: 'Cash Buyers Matcher', category: 'tool' },
  contracts_generator: { label: 'PDF Contract Generator', category: 'tool' },
  outreach_campaigns: { label: 'Outreach & Sequences Engine', category: 'tool' },
  deal_alerts: { label: '24/7 Spread Alert Manager', category: 'tool' },
  web_real_estate_research: { label: 'Grounded Web & LLC Research', category: 'tool' },
  browser_decision_agent: { label: 'Probabilistic Browser Agent', category: 'tool' },
  web_monitors: { label: 'Web & Docket Monitor', category: 'tool' },
  batch_lead_enrichment: { label: 'Batch LLC & Lead Enrichment', category: 'tool' },
  vision_rehab_analyzer: { label: 'Vision & Rehab Scope Analyzer', category: 'tool' },
  deal_memo_generator: { label: '3-Option Offer & Dispo Memo', category: 'tool' },
  investor_memory: { label: 'Continual Investor Memory', category: 'tool' },
};

export const DEFAULT_BROWSER_AGENT_CUTOFFS: BrowserAgentCutoffs = {
  done_min: 0.8,
  risk_stop_min: 0.7,
  blocked_min: 0.8,
  target_min: 0.5,
  act_min: 0.6,
  risk_stop_level: 3,
};

export interface BrowserProbabilityPill {
  key: keyof BrowserStepProbabilities;
  label: string;
  value: number;
  formatted: string;
  cutoffLabel: string;
  triggered: boolean;
  tone: 'emerald' | 'cyan' | 'amber' | 'rose' | 'neutral';
}

function clampProb(v: unknown): number {
  const num = Number(v);
  if (!Number.isFinite(num)) return 0;
  return Math.min(1, Math.max(0, num));
}

export function formatBrowserRunStatusBadge(
  status?: string | null,
  stopReason?: string | null
): { label: string; tone: 'emerald' | 'cyan' | 'amber' | 'rose' | 'neutral' } {
  const s = (status || '').toLowerCase();
  const r = (stopReason || '').toLowerCase();
  if (s === 'goal_reached' || r === 'goal_reached') {
    return { label: 'Goal Reached', tone: 'emerald' };
  }
  if (s === 'blocked_captcha' || r === 'blocked_captcha') {
    return { label: 'Blocked / CAPTCHA Gate', tone: 'rose' };
  }
  if (s === 'blocked_ssrf' || r === 'blocked_ssrf') {
    return { label: 'Blocked / SSRF Guard', tone: 'rose' };
  }
  if (s === 'risk_review' || r === 'risk_review') {
    return { label: 'Stopped · Risk Gate', tone: 'amber' };
  }
  if (s === 'error' || r === 'error') {
    return { label: 'Stopped · Error', tone: 'rose' };
  }
  return { label: 'Stopped', tone: 'amber' };
}

export function formatBrowserStepAction(step: Partial<BrowserAgentStep> | null | undefined): string {
  const dec = (step?.decision || 'stop').toLowerCase();
  const badge = step?.target_badge != null && String(step.target_badge).trim() !== ''
    ? String(step.target_badge).trim()
    : null;
  switch (dec) {
    case 'click':
      return badge ? `CLICK [${badge}]` : 'CLICK';
    case 'dismiss':
      return badge ? `DISMISS [${badge}]` : 'DISMISS';
    case 'scroll':
      return 'SCROLL';
    case 'extract':
      return 'EXTRACT';
    case 'blocked_captcha':
      return 'BLOCKED [CAPTCHA]';
    case 'blocked_ssrf':
      return 'BLOCKED [SSRF]';
    case 'stop':
    default:
      return 'STOP';
  }
}

export function evaluateBrowserProbabilityPills(
  probs?: Partial<BrowserStepProbabilities> | null,
  cutoffs?: Partial<BrowserAgentCutoffs> | null
): BrowserProbabilityPill[] {
  const c: BrowserAgentCutoffs = {
    ...DEFAULT_BROWSER_AGENT_CUTOFFS,
    ...(cutoffs || {}),
  };
  const goalReached = clampProb(probs?.goal_reached);
  const riskStop = clampProb(probs?.risk_stop);
  const blocked = clampProb(probs?.blocked);
  const dismiss = clampProb(probs?.dismiss);
  const targetVisible = clampProb(probs?.target_visible);
  const nextAction = clampProb(probs?.next_action);

  return [
    {
      key: 'goal_reached',
      label: 'Goal Reached',
      value: goalReached,
      formatted: goalReached.toFixed(2),
      cutoffLabel: `>= ${c.done_min.toFixed(2)}`,
      triggered: goalReached >= c.done_min,
      tone: goalReached >= c.done_min ? 'emerald' : 'neutral',
    },
    {
      key: 'risk_stop',
      label: `Risk >= L${c.risk_stop_level}`,
      value: riskStop,
      formatted: riskStop.toFixed(2),
      cutoffLabel: `>= ${c.risk_stop_min.toFixed(2)}`,
      triggered: riskStop >= c.risk_stop_min,
      tone: riskStop >= c.risk_stop_min ? 'rose' : 'neutral',
    },
    {
      key: 'blocked',
      label: 'Modal / Wall',
      value: blocked,
      formatted: blocked.toFixed(2),
      cutoffLabel: `>= ${c.blocked_min.toFixed(2)}`,
      triggered: blocked >= c.blocked_min,
      tone: blocked >= c.blocked_min ? 'amber' : 'neutral',
    },
    {
      key: 'dismiss',
      label: 'Dismiss Target',
      value: dismiss,
      formatted: dismiss.toFixed(2),
      cutoffLabel: `>= ${c.act_min.toFixed(2)}`,
      triggered: blocked >= c.blocked_min && dismiss >= c.act_min,
      tone: blocked >= c.blocked_min && dismiss >= c.act_min ? 'amber' : 'neutral',
    },
    {
      key: 'target_visible',
      label: 'Target Visible',
      value: targetVisible,
      formatted: targetVisible.toFixed(2),
      cutoffLabel: `< ${c.target_min.toFixed(2)} scroll`,
      triggered: targetVisible < c.target_min,
      tone: targetVisible >= c.target_min ? 'cyan' : 'amber',
    },
    {
      key: 'next_action',
      label: 'Next Click',
      value: nextAction,
      formatted: nextAction.toFixed(2),
      cutoffLabel: `>= ${c.act_min.toFixed(2)}`,
      triggered: nextAction >= c.act_min,
      tone: nextAction >= c.act_min ? 'cyan' : 'neutral',
    },
  ];
}

export function formatObservedOutputText(
  observedOutput?: unknown,
  steps?: BrowserAgentStep[] | null
): string {
  if (Array.isArray(observedOutput) && observedOutput.length > 0) {
    return observedOutput.map((line) => String(line)).join('\n');
  }
  if (typeof observedOutput === 'string' && observedOutput.trim().length > 0) {
    return observedOutput;
  }
  if (Array.isArray(steps) && steps.length > 0) {
    const lines: string[] = [];
    for (const s of steps) {
      const meta = [
        s.latency_ms != null ? `${s.latency_ms} ms` : null,
        s.input_tokens != null ? `${s.input_tokens} tokens` : null,
        s.request_id || null,
      ]
        .filter(Boolean)
        .join(', ');
      lines.push(
        `step ${s.step}: ${s.detail || formatBrowserStepAction(s)}${meta ? `  [${meta}]` : ''}`
      );
      if (Array.isArray(s.top_candidates) && s.top_candidates.length > 0) {
        const cands = s.top_candidates
          .map((tc) => `${tc.badge} '${tc.label}' ${Math.round(clampProb(tc.probability) * 100)}%`)
          .join(', ');
        lines.push(`   top candidates: ${cands}`);
      }
    }
    return lines.join('\n');
  }
  return '#observed-output (no steps recorded)';
}

export function buildBrowserFollowupPrompts(
  data?: Partial<BrowserAgentRunArtifactData> | null
): {
  underwritePrompt: string;
  pipelinePrompt: string;
  skipTracePrompt: string | null;
} {
  const ex = data?.extracted_data;
  const addr = ex?.property_address || ex?.page_title || data?.final_url || data?.start_url || 'the inspected property';
  const valPart =
    ex?.assessed_or_list_value != null && Number.isFinite(Number(ex.assessed_or_list_value))
      ? ` (assessed/list value $${Math.round(Number(ex.assessed_or_list_value)).toLocaleString()})`
      : '';
  const apnPart = ex?.parcel_apn ? ` [APN ${ex.parcel_apn}]` : '';
  const distressPart = ex?.tax_or_distress_status ? ` — status: ${ex.tax_or_distress_status}` : '';

  const underwritePrompt = `Run full 5-strategy investor underwriting on ${addr}${apnPart}${valPart}${distressPart} using the public-record findings from the Browser Agent.`;

  const ownerPart = ex?.owner_or_entity ? `, owner "${ex.owner_or_entity}"` : '';
  const pipelinePrompt = `Save ${addr}${apnPart}${valPart}${ownerPart}${distressPart} to my Deal Pipeline with notes from the Browser Agent inspection.`;

  const targetOwner = ex?.registered_agent_or_principal || ex?.owner_or_entity;
  const skipTracePrompt =
    targetOwner || ex?.property_address
      ? `Skip-trace ${targetOwner ? `"${targetOwner}"` : 'the owner'} for ${ex?.property_address || addr} and prepare a Seller Cold-Call & 3-step SMS outreach kit.`
      : null;

  return { underwritePrompt, pipelinePrompt, skipTracePrompt };
}

// ============ Wave 2 Artifact Helpers (Web Monitors, Batch LLC, Vision Rehab) ============

export function formatWebMonitorTypeBadge(
  monitorType?: string | null
): { label: 'Page Changelog' | 'Search News'; tone: 'cyan' | 'emerald' } {
  if ((monitorType || '').toLowerCase() === 'search_news') {
    return { label: 'Search News', tone: 'emerald' };
  }
  return { label: 'Page Changelog', tone: 'cyan' };
}

export function formatWebMonitorScheduleBadge(
  schedule?: string | null,
  isActive?: boolean | null
): { label: string; tone: 'cyan' | 'amber' | 'neutral' } {
  const schedRaw = (schedule || 'daily').toLowerCase();
  const schedLabel = schedRaw.charAt(0).toUpperCase() + schedRaw.slice(1);
  if (isActive === false) {
    return { label: `${schedLabel} · Paused`, tone: 'amber' };
  }
  return { label: `${schedLabel} · Active`, tone: 'cyan' };
}

export function buildWebMonitorRunPrompt(
  monitor?: Partial<WebMonitorRecord> | null
): string {
  if (monitor?.id) {
    const namePart = monitor.name ? ` for "${monitor.name}"` : '';
    return `Run monitor check now${namePart} (monitor_id: ${monitor.id}).`;
  }
  return 'Run monitor check now';
}

function escapeCsvCell(val: unknown): string {
  const str = val == null ? '' : String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildBatchEnrichmentCsvText(
  data?: Partial<BatchEnrichmentTableArtifactData> | null
): string {
  if (typeof data?.csv_text === 'string' && data.csv_text.trim().length > 0) {
    return data.csv_text;
  }
  const headers = [
    'custom_id',
    'input',
    'property_address',
    'entity_or_owner',
    'likely_principal',
    'state_sos_portal',
    'distress_tags',
    'suggested_strategy',
    'confidence',
  ];
  const rows = Array.isArray(data?.rows) ? data!.rows : [];
  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push(
      [
        escapeCsvCell(r.custom_id),
        escapeCsvCell(r.input),
        escapeCsvCell(r.property_address),
        escapeCsvCell(r.entity_or_owner),
        escapeCsvCell(r.likely_principal),
        escapeCsvCell(r.state_sos_portal || ''),
        escapeCsvCell(Array.isArray(r.distress_tags) ? r.distress_tags.join('; ') : ''),
        escapeCsvCell(r.suggested_strategy),
        escapeCsvCell(r.confidence || 'baseline'),
      ].join(',')
    );
  }
  return lines.join('\r\n');
}

export function createBatchEnrichmentCsvBlob(
  data?: Partial<BatchEnrichmentTableArtifactData> | null
): Blob {
  const csvText = buildBatchEnrichmentCsvText(data);
  return new Blob([csvText], { type: 'text/csv' });
}

export function downloadBatchEnrichmentCsv(
  data?: Partial<BatchEnrichmentTableArtifactData> | null,
  filename = 'aiwholesail_batch_enrichment.csv'
): Blob {
  const blob = createBatchEnrichmentCsvBlob(data);
  if (typeof URL !== 'undefined' && typeof document !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  return blob;
}

export function buildBatchSkipTracePrompt(
  rows?: BatchEnrichmentRow[] | null
): string {
  const list = Array.isArray(rows) ? rows : [];
  const top =
    list.find(
      (r) =>
        r?.likely_principal &&
        r.likely_principal.trim() !== '' &&
        r.likely_principal.trim() !== '—' &&
        !/^unknown$/i.test(r.likely_principal.trim())
    ) || list[0];

  if (!top) {
    return 'Skip-trace top principal from my enriched leads and prepare a Seller Cold-Call & 3-step SMS outreach kit.';
  }

  const principal =
    top.likely_principal && top.likely_principal.trim() !== '—'
      ? top.likely_principal.trim()
      : top.entity_or_owner || top.input;
  const entityPart =
    top.entity_or_owner && top.entity_or_owner !== principal ? ` (${top.entity_or_owner})` : '';
  const addrPart =
    top.property_address && top.property_address.trim() !== '' && top.property_address.trim() !== '—'
      ? ` at ${top.property_address}`
      : '';

  return `Skip-trace top principal "${principal}"${entityPart}${addrPart} and prepare a Seller Cold-Call & 3-step SMS outreach kit.`;
}

export function formatVisionConditionBadge(
  conditionGrade?: string | null,
  overallCondition?: string | null
): { grade: string; label: string; tone: 'emerald' | 'cyan' | 'amber' | 'rose' } {
  const condRaw = (overallCondition || 'dated_livable').toLowerCase();
  const inferredGrade =
    condRaw === 'turnkey'
      ? 'A'
      : condRaw === 'light_cosmetic'
      ? 'B'
      : condRaw === 'dated_livable'
      ? 'C'
      : condRaw === 'distressed_heavy'
      ? 'D'
      : condRaw === 'severe_structural'
      ? 'F'
      : 'C';

  const grade = (conditionGrade || inferredGrade).toUpperCase().trim() || inferredGrade;
  const prettyCond = condRaw
    .split('_')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

  const tone: 'emerald' | 'cyan' | 'amber' | 'rose' =
    grade === 'A'
      ? 'emerald'
      : grade === 'B'
      ? 'cyan'
      : grade === 'C'
      ? 'amber'
      : 'rose';

  return {
    grade,
    label: `Grade ${grade}${prettyCond ? ` · ${prettyCond}` : ''}`,
    tone,
  };
}

export function buildVisionUnderwritingPrompt(
  data?: Partial<VisionRehabReportArtifactData> | null
): string {
  const addr = data?.property_address || 'the analyzed property';
  const totalRehab =
    data?.total_estimated_rehab != null && Number.isFinite(Number(data.total_estimated_rehab))
      ? `$${Math.round(Number(data.total_estimated_rehab)).toLocaleString()}`
      : null;
  const sqftPart =
    data?.sqft != null && Number.isFinite(Number(data.sqft))
      ? `, ${Math.round(Number(data.sqft)).toLocaleString()} sqft`
      : '';
  const yearPart =
    data?.year_built != null && Number.isFinite(Number(data.year_built))
      ? `, built ${data.year_built}`
      : '';
  const tierPart = data?.recommended_rehab_tier
    ? ` (${String(data.recommended_rehab_tier).replace(/_/g, ' ')} tier)`
    : '';
  const rehabPart = totalRehab ? ` with verified rehab budget ${totalRehab}${tierPart}` : tierPart;
  const flagsPart =
    Array.isArray(data?.red_flags) && data!.red_flags.length > 0
      ? ` — accounting for red flags: ${data!.red_flags.slice(0, 3).join('; ')}`
      : '';

  return `Run full 5-strategy investor underwriting on ${addr}${sqftPart}${yearPart}${rehabPart}${flagsPart}.`;
}

export function formatToolLabel(name: string): { label: string; isSubagent: boolean } {
  const entry = TOOL_LABELS[name];
  if (entry) {
    return { label: entry.label, isSubagent: entry.category === 'subagent' };
  }
  return {
    label: name.replace(/^run_/, '').replace(/_/g, ' '),
    isSubagent: name.startsWith('run_'),
  };
}

// ============ Wave 3 Helpers: Deal Memo, Composer Attachments & Monitors ============

export const MAX_CSV_LEAD_ROWS = 20;
export const MAX_INSPECTION_CHARS = 6000;
export const MAX_VISION_PHOTO_URLS = 6;

function parseDelimitedLine(line: string, delimiter: ',' | '\t'): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

const ADDRESS_COL_RE =
  /\b(property[_\s-]*address|street[_\s-]*address|situs[_\s-]*address|site[_\s-]*address|address|street|property)\b/i;
const CITY_COL_RE = /^(city|property[_\s-]*city|situs[_\s-]*city|municipality)$/i;
const STATE_COL_RE = /^(state|st|property[_\s-]*state|situs[_\s-]*state)$/i;
const ZIP_COL_RE = /^(zip|zip[_\s-]*code|postal|postal[_\s-]*code|property[_\s-]*zip)$/i;
const ENTITY_COL_RE =
  /\b(llc|entity|entity[_\s-]*name|company|company[_\s-]*name|owner|owner[_\s-]*name|mailing[_\s-]*name|seller|grantor|taxpayer)\b/i;
const HEADER_HINT_RE =
  /\b(address|street|city|state|zip|postal|owner|llc|entity|company|seller|apn|parcel|price|arv|lead|name)\b/i;

/**
 * Parse a `.csv` or `.tsv` lead/LLC file client-side (up to 20 rows), smartly
 * combining street/city/state/zip and LLC/entity/owner columns for `batch_lead_enrichment`.
 */
export function parseLeadCsvOrTsv(
  rawText: string,
  filename = 'leads.csv'
): { items: string[]; totalRows: number } {
  const text = String(rawText || '').replace(/^\uFEFF/, '').trim();
  if (!text) return { items: [], totalRows: 0 };

  const rawLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (rawLines.length === 0) return { items: [], totalRows: 0 };

  const isTsv =
    filename.toLowerCase().endsWith('.tsv') ||
    (rawLines[0].includes('\t') && !rawLines[0].includes(','));
  const delimiter: ',' | '\t' = isTsv ? '\t' : ',';

  const parsedRows = rawLines.map((line) => parseDelimitedLine(line, delimiter));
  const firstRow = parsedRows[0];
  const normCol = (s: string) => s.replace(/[_-]+/g, ' ').trim();
  const hasHeader =
    parsedRows.length > 1 &&
    firstRow.some((cell) => HEADER_HINT_RE.test(normCol(cell)) && !/^\d+\s+[A-Za-z]/.test(cell));

  const headers = hasHeader ? firstRow.map((h) => normCol(h)) : [];
  const dataRows = hasHeader ? parsedRows.slice(1) : parsedRows;

  const addrIdx = headers.findIndex((h) => ADDRESS_COL_RE.test(h));
  const cityIdx = headers.findIndex((h) => CITY_COL_RE.test(h));
  const stateIdx = headers.findIndex((h) => STATE_COL_RE.test(h));
  const zipIdx = headers.findIndex((h) => ZIP_COL_RE.test(h));
  const entityIdx = headers.findIndex((h, idx) => idx !== addrIdx && ENTITY_COL_RE.test(h));

  const allItems: string[] = [];
  for (const row of dataRows) {
    if (!row || row.every((c) => !c || c.trim() === '')) continue;

    let fullAddress = '';
    let ownerOrEntity = '';

    if (hasHeader && (addrIdx >= 0 || entityIdx >= 0)) {
      const street = addrIdx >= 0 ? (row[addrIdx] || '').trim() : '';
      const city = cityIdx >= 0 ? (row[cityIdx] || '').trim() : '';
      const state = stateIdx >= 0 ? (row[stateIdx] || '').trim() : '';
      const zip = zipIdx >= 0 ? (row[zipIdx] || '').trim() : '';

      const stateZip = [state, zip].filter(Boolean).join(' ');
      const addrParts = [street];
      if (city && !street.toLowerCase().includes(city.toLowerCase())) addrParts.push(city);
      if (stateZip && !street.toLowerCase().includes(state.toLowerCase() || '__none__')) {
        addrParts.push(stateZip);
      }
      fullAddress = addrParts.filter(Boolean).join(', ').trim();
      ownerOrEntity = entityIdx >= 0 ? (row[entityIdx] || '').trim() : '';
    } else {
      const nonEmpty = row.map((c) => c.trim()).filter(Boolean);
      if (nonEmpty.length === 1) {
        fullAddress = nonEmpty[0];
      } else if (nonEmpty.length >= 2) {
        fullAddress = nonEmpty[0];
        ownerOrEntity = nonEmpty[1];
      }
    }

    const descriptor =
      fullAddress && ownerOrEntity && fullAddress.toLowerCase() !== ownerOrEntity.toLowerCase()
        ? `${fullAddress} — ${ownerOrEntity}`
        : fullAddress || ownerOrEntity;

    if (descriptor) {
      allItems.push(descriptor);
    }
  }

  return {
    items: allItems.slice(0, MAX_CSV_LEAD_ROWS),
    totalRows: allItems.length,
  };
}

/**
 * Read up to 6,000 characters from an inspection / disclosure / contractor bid document
 * (`.txt`, `.md`, `.json`).
 */
export function parseInspectionScopeDocument(
  rawText: string,
  filename = 'inspection_scope.txt'
): { filename: string; content: string; truncated: boolean } {
  const cleaned = String(rawText || '').replace(/^\uFEFF/, '').trim();
  const truncated = cleaned.length > MAX_INSPECTION_CHARS;
  return {
    filename,
    content: truncated ? cleaned.slice(0, MAX_INSPECTION_CHARS) : cleaned,
    truncated,
  };
}

function isDisallowedClientHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '::1'
  ) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Validate a single public `https://` walkthrough/listing photo URL.
 */
export function validateHttpsPhotoUrl(
  rawUrl: string
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return { ok: false, error: 'Empty photo URL' };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid URL format' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Photo URLs must use https://' };
  }

  if (isDisallowedClientHost(parsed.hostname)) {
    return { ok: false, error: 'Photo URL must point to a public host' };
  }

  return { ok: true, url: parsed.toString() };
}

/**
 * Parse 1–6 newline/comma/space-separated public HTTPS photo URLs.
 */
export function parseHttpsPhotoUrls(
  rawInput: string,
  existingCount = 0
): { urls: string[]; errors: string[] } {
  const tokens = String(rawInput || '')
    .split(/[\r\n,\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const remaining = Math.max(0, MAX_VISION_PHOTO_URLS - Math.max(0, existingCount));
  const urls: string[] = [];
  const errors: string[] = [];

  for (const token of tokens) {
    if (urls.length >= remaining) {
      errors.push(`Maximum ${MAX_VISION_PHOTO_URLS} walkthrough photos per message`);
      break;
    }
    const res = validateHttpsPhotoUrl(token);
    if (res.ok) {
      if (!urls.includes(res.url)) urls.push(res.url);
    } else {
      errors.push(`${token}: ${res.error}`);
    }
  }

  return { urls, errors };
}

export function formatAttachmentChipLabel(
  attachment: ComposerAttachment,
  photoOrdinal = 1
): string {
  if (attachment.kind === 'csv_leads') {
    const count = Array.isArray(attachment.items) ? attachment.items.length : 0;
    return `${attachment.filename} · ${count} ${count === 1 ? 'row' : 'rows'} ready for Batch LLC Enrichment`;
  }
  if (attachment.kind === 'inspection_doc') {
    return `${attachment.filename} · Inspection Scope`;
  }
  return attachment.label || `Photo ${photoOrdinal}`;
}

/**
 * Pure composer prompt builder combining user instructions with structured
 * CSV/TSV batch lead enrichment rows, inspection scope documents, and HTTPS
 * walkthrough photo URLs.
 */
export function buildPromptWithAttachments(
  userText: string,
  attachments: ComposerAttachment[]
): string {
  const trimmedUser = String(userText || '').trim();
  const list = Array.isArray(attachments) ? attachments : [];
  if (list.length === 0) return trimmedUser;

  const sections: string[] = [];
  if (trimmedUser) {
    sections.push(trimmedUser);
  }

  const csvAttachments = list.filter(
    (a): a is Extract<ComposerAttachment, { kind: 'csv_leads' }> =>
      a?.kind === 'csv_leads' && Array.isArray(a.items) && a.items.length > 0
  );
  if (csvAttachments.length > 0) {
    const mergedItems = csvAttachments
      .flatMap((a) => a.items.map((item) => String(item).trim()).filter(Boolean))
      .slice(0, MAX_CSV_LEAD_ROWS);
    const filenames = csvAttachments.map((a) => a.filename).join(', ');
    if (mergedItems.length > 0) {
      sections.push(
        `Use \`batch_lead_enrichment\` (\`source: "items"\`) to enrich these ${mergedItems.length} lead/LLC rows from "${filenames}":\nitems: ${JSON.stringify(mergedItems)}`
      );
    }
  }

  const inspectionDocs = list.filter(
    (a): a is Extract<ComposerAttachment, { kind: 'inspection_doc' }> =>
      a?.kind === 'inspection_doc' && typeof a.content === 'string' && a.content.trim().length > 0
  );
  const photoAttachments = list.filter(
    (a): a is Extract<ComposerAttachment, { kind: 'photo_url' }> =>
      a?.kind === 'photo_url' && typeof a.url === 'string' && a.url.trim().length > 0
  );

  const validPhotoUrls: string[] = [];
  for (const p of photoAttachments) {
    if (validPhotoUrls.length >= MAX_VISION_PHOTO_URLS) break;
    const check = validateHttpsPhotoUrl(p.url);
    if (check.ok && !validPhotoUrls.includes(check.url)) {
      validPhotoUrls.push(check.url);
    }
  }

  if (inspectionDocs.length > 0 || validPhotoUrls.length > 0) {
    const visionLines: string[] = [
      'Use `vision_rehab_analyzer` to itemize trade-by-trade rehab costs, condition grade, and red-flag hazards:',
    ];
    if (validPhotoUrls.length > 0) {
      visionLines.push(`image_urls: ${JSON.stringify(validPhotoUrls)}`);
    }
    if (inspectionDocs.length > 0) {
      const combinedNotes = inspectionDocs
        .map((doc) => {
          const capped = doc.content.trim().slice(0, MAX_INSPECTION_CHARS);
          return `[Attached Inspection Scope — ${doc.filename}]\n${capped}`;
        })
        .join('\n\n')
        .slice(0, MAX_INSPECTION_CHARS);
      visionLines.push(`inspection_notes:\n"""\n${combinedNotes}\n"""`);
    }
    sections.push(visionLines.join('\n'));
  }

  return sections.join('\n\n').trim();
}

export function buildDealMemoAssignmentContractPrompt(
  data?: Partial<DealMemoCardArtifactData> | null
): string {
  const addr = data?.property_address || 'the subject property';
  const sellerOptions = Array.isArray(data?.seller_options) ? data!.seller_options : [];
  const cashOption =
    sellerOptions.find((o) => o?.id === 'cash_close') || sellerOptions[0] || null;
  const purchasePrice =
    cashOption?.offer_price != null && Number.isFinite(Number(cashOption.offer_price))
      ? Math.round(Number(cashOption.offer_price))
      : null;
  const assignmentFee =
    data?.target_assignment_fee != null && Number.isFinite(Number(data.target_assignment_fee))
      ? Math.round(Number(data.target_assignment_fee))
      : 15000;
  const buyerAsk =
    data?.buyer_ask_price != null && Number.isFinite(Number(data.buyer_ask_price))
      ? Math.round(Number(data.buyer_ask_price))
      : purchasePrice != null
      ? purchasePrice + assignmentFee
      : null;

  const pricePart = purchasePrice != null ? ` with purchase price $${purchasePrice.toLocaleString()}` : '';
  const feePart = ` and assignment fee $${assignmentFee.toLocaleString()}`;
  const askPart = buyerAsk != null ? ` (total end-buyer price $${buyerAsk.toLocaleString()})` : '';

  return `Generate an Assignment of Contract PDF for "${addr}"${pricePart}${feePart}${askPart}.`;
}

export function createDealMemoMarkdownBlob(
  data?: Partial<DealMemoCardArtifactData> | null
): Blob {
  const md =
    typeof data?.markdown_memo === 'string' && data.markdown_memo.trim().length > 0
      ? data.markdown_memo
      : `# 3-Option Offer & Dispo Deal Memo — ${data?.property_address || 'Subject Property'}\n\n${
          data?.executive_summary || ''
        }\n`;
  return new Blob([md], { type: 'text/markdown;charset=utf-8' });
}

export function downloadDealMemoMarkdown(
  data?: Partial<DealMemoCardArtifactData> | null,
  filename?: string
): Blob {
  const blob = createDealMemoMarkdownBlob(data);
  const slug = String(data?.property_address || 'property')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const targetName = filename || `aiwholesail-deal-memo-${slug || 'packet'}.md`;

  if (
    typeof URL !== 'undefined' &&
    typeof document !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = targetName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  return blob;
}

// ============ Single-Flight Auth Fetch Bridge (`fetchWithAuth`) ============

type FetchWithAuthFn = (
  url: string,
  init?: RequestInit,
  fallbackToken?: string
) => Promise<Response>;

let cachedFetchWithAuth: FetchWithAuthFn | null = null;
let testFetchOverride: FetchWithAuthFn | null = null;

export function setAgentFetchOverride(fn: FetchWithAuthFn | null): void {
  testFetchOverride = fn;
}

async function invokeFetchWithAuth(
  url: string,
  init: RequestInit = {},
  fallbackToken?: string
): Promise<Response> {
  if (testFetchOverride) {
    return testFetchOverride(url, init, fallbackToken);
  }
  if (!cachedFetchWithAuth) {
    try {
      const apiClientMod = (await import('@/lib/api-client')) as {
        fetchWithAuth?: FetchWithAuthFn;
      };
      if (typeof apiClientMod.fetchWithAuth === 'function') {
        cachedFetchWithAuth = apiClientMod.fetchWithAuth;
      }
    } catch {
      // Running in standalone Node test runner (`node --test`) without Vite alias resolver
    }
  }
  if (cachedFetchWithAuth) {
    return cachedFetchWithAuth(url, init, fallbackToken);
  }

  const headers = new Headers(init.headers || {});
  if (fallbackToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${fallbackToken}`);
  }
  return fetch(url, { ...init, headers });
}

export async function runAgent(opts: RunAgentOptions): Promise<void> {
  const { apiBaseUrl, accessToken, messages, sessionId, effort = 'balanced', signal, onEvent } = opts;

  let resp: Response;
  try {
    resp = await invokeFetchWithAuth(
      `${apiBaseUrl}/api/ai/agent/chat`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          messages,
          effort,
          ...(sessionId ? { session_id: sessionId } : {}),
        }),
        signal,
      },
      accessToken || undefined
    );
  } catch (err) {
    if ((err as Error).name === 'AbortError') return;
    onEvent({ type: 'error', message: `network error: ${(err as Error).message}` });
    return;
  }

  if (!resp.ok) {
    let msg = `HTTP ${resp.status}`;
    try {
      const body = await resp.json();
      msg = body?.error || body?.message || msg;
    } catch {
      /* non-JSON body */
    }
    onEvent({ type: 'error', message: msg });
    return;
  }
  if (!resp.body) {
    onEvent({ type: 'error', message: 'empty response body' });
    return;
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      if (signal?.aborted) return;
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let idx: number;
      while ((idx = buffer.indexOf(SSE_DELIMITER)) >= 0) {
        const rawEvent = buffer.slice(0, idx);
        buffer = buffer.slice(idx + SSE_DELIMITER.length);
        const dataLine = rawEvent
          .split('\n')
          .find((l) => l.startsWith('data:'));
        if (!dataLine) continue;
        const payload = dataLine.slice('data:'.length).trim();
        if (!payload) continue;
        try {
          const ev = JSON.parse(payload) as AgentEvent;
          onEvent(ev);
        } catch {
          // skip malformed line
        }
      }
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') return;
    onEvent({ type: 'error', message: `stream error: ${(err as Error).message}` });
  }
}

export function citationUrl(c: CitationData): string | null {
  if (c.type === 'search_result_location' && c.source) return c.source;
  if (c.source && c.source.startsWith('http')) return c.source;
  return null;
}

// ============ Session history & Portfolio Context ============

export interface ChatSessionSummary {
  id: string;
  title: string | null;
  created_at: string;
  updated_at: string;
  message_count: number;
}

export interface PersistedChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: CitationData[] | null;
  tool_events: string[] | null;
  artifacts?: AgentArtifact[] | null;
  created_at: string;
}

export interface LoadedSession {
  session: { id: string; title: string | null; created_at: string; updated_at: string };
  messages: PersistedChatMessage[];
}

export interface AgentContextSummary {
  tier: string;
  memories?: Array<{
    category: string;
    memory_key: string;
    memory_value: string;
    updated_at: string;
  }>;
  pipeline: {
    total: number;
    stages: Record<string, number>;
    hot_leads: Array<{
      id: string;
      address: string;
      price: number | null;
      arv: number | null;
      status: string;
      score: number | null;
    }>;
  };
  buyers: { total: number };
  alerts: { total: number; active: number };
  contracts: {
    recent: Array<{
      id: string;
      contract_type: string;
      address: string;
      created_at: string;
    }>;
  };
  favorites: { total: number };
  sequences: { active_enrollments: number };
  skip_trace: { used: number; limit: number };
}

async function authedFetch(apiBaseUrl: string, token = '', path = '', init?: RequestInit) {
  const resp = await invokeFetchWithAuth(
    `${apiBaseUrl}${path}`,
    {
      ...init,
      headers: {
        ...(init?.headers || {}),
      },
    },
    token || undefined
  );
  if (!resp.ok) {
    let msg = `HTTP ${resp.status}`;
    try {
      const body = await resp.json();
      msg = body?.error || body?.message || msg;
    } catch { /* ignore */ }
    throw new Error(msg);
  }
  return resp.json();
}

export async function fetchSessions(
  apiBaseUrl: string,
  accessToken = '',
  limit = 25
): Promise<ChatSessionSummary[]> {
  const data = await authedFetch(apiBaseUrl, accessToken, `/api/ai/agent/sessions?limit=${limit}`);
  return (data?.sessions || []) as ChatSessionSummary[];
}

export async function fetchSession(
  apiBaseUrl: string,
  accessToken = '',
  sessionId: string
): Promise<LoadedSession> {
  return (await authedFetch(apiBaseUrl, accessToken, `/api/ai/agent/sessions/${sessionId}`)) as LoadedSession;
}

export async function deleteSession(
  apiBaseUrl: string,
  accessToken = '',
  sessionId: string
): Promise<void> {
  await authedFetch(apiBaseUrl, accessToken, `/api/ai/agent/sessions/${sessionId}`, { method: 'DELETE' });
}

export async function fetchAgentContextSummary(
  apiBaseUrl: string,
  accessToken = ''
): Promise<AgentContextSummary> {
  return (await authedFetch(apiBaseUrl, accessToken, '/api/ai/agent/context-summary')) as AgentContextSummary;
}

export async function submitAgentFeedback(
  apiBaseUrl: string,
  accessToken = '',
  payload: {
    session_id?: string | null;
    prompt_text?: string;
    response_text?: string;
    effort_level?: AgentEffortLevel;
    model_used?: string | null;
    tools_invoked?: string[];
    rubric_score?: number;
    user_rating: 'up' | 'down' | 'deal_closed' | 'saved_time';
  }
): Promise<void> {
  await authedFetch(apiBaseUrl, accessToken, '/api/ai/agent/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export interface FrontierEvalReport {
  total: number;
  passed: number;
  failed: number;
  pass_rate_pct: number;
  duration_ms: number;
  captured_user_regressions?: number;
  axes: Record<string, { total: number; passed: number }>;
  cases: Array<{ axis: string; name: string; passed: boolean; duration_ms: number; detail?: string }>;
}

export async function fetchFrontierEvals(
  apiBaseUrl: string,
  accessToken = ''
): Promise<FrontierEvalReport> {
  return (await authedFetch(apiBaseUrl, accessToken, '/api/ai/agent/evals')) as FrontierEvalReport;
}

export interface AgentProviderStatus {
  perplexity_configured: boolean;
  active_provider: 'perplexity' | 'openai' | 'gemini' | 'anthropic' | 'none' | string;
  key_hint: string | null;
  features: string[];
  saved?: boolean;
  persisted_to?: string;
}

export async function fetchProviderStatus(
  apiBaseUrl: string,
  accessToken = ''
): Promise<AgentProviderStatus> {
  const data = await authedFetch(apiBaseUrl, accessToken, '/api/ai/agent/provider-status');
  return {
    perplexity_configured: Boolean(data?.perplexity_configured),
    active_provider: String(data?.active_provider || (data?.perplexity_configured ? 'perplexity' : 'fallback')),
    key_hint: data?.key_hint ? String(data.key_hint) : null,
    features: Array.isArray(data?.features)
      ? data.features.map((f: unknown) => String(f))
      : ['agent_api', 'decisions_api', 'web_search', 'browser_agent'],
  };
}

export async function savePerplexityApiKey(
  apiBaseUrl: string,
  accessToken = '',
  apiKey: string
): Promise<AgentProviderStatus> {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    throw new Error('Please enter a Perplexity API key (pplx-...)');
  }
  const data = await authedFetch(apiBaseUrl, accessToken, '/api/ai/agent/perplexity-key', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: trimmed }),
  });
  return {
    perplexity_configured: data?.perplexity_configured !== undefined ? Boolean(data.perplexity_configured) : true,
    active_provider: String(data?.active_provider || 'perplexity'),
    key_hint: data?.key_hint ? String(data.key_hint) : trimmed.slice(-4),
    features: Array.isArray(data?.features)
      ? data.features.map((f: unknown) => String(f))
      : ['agent_api', 'decisions_api', 'web_search', 'browser_agent'],
  };
}

// ============ Live Web & Docket Monitors REST Helpers ============

export interface AgentMonitorItem {
  id: string;
  monitor_type: WebMonitorType | string;
  name: string;
  target_url_or_query: string;
  domain_filter?: string[];
  schedule: WebMonitorSchedule | string;
  is_active: boolean;
  last_summary?: string | null;
  last_run_at?: string | null;
  is_due?: boolean;
  latest_status?: 'succeeded' | 'blocked_ssrf' | 'blocked_captcha' | 'error' | string | null;
  latest_changed?: boolean | null;
}

export interface RunAgentMonitorResponse {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  run_result: Record<string, any> | null;
  monitors: AgentMonitorItem[];
}

export interface SweepDueMonitorsResponse {
  swept_count: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  results: Array<Record<string, any>>;
  monitors: AgentMonitorItem[];
}

export async function fetchAgentMonitors(
  apiBaseUrl: string,
  accessToken = ''
): Promise<AgentMonitorItem[]> {
  const data = await authedFetch(apiBaseUrl, accessToken, '/api/ai/agent/monitors');
  return Array.isArray(data?.monitors) ? (data.monitors as AgentMonitorItem[]) : [];
}

export async function runAgentMonitorNow(
  apiBaseUrl: string,
  accessToken = '',
  monitorId: string
): Promise<RunAgentMonitorResponse> {
  const data = await authedFetch(
    apiBaseUrl,
    accessToken,
    `/api/ai/agent/monitors/${encodeURIComponent(monitorId)}/run`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }
  );
  return {
    run_result: data?.run_result || null,
    monitors: Array.isArray(data?.monitors) ? (data.monitors as AgentMonitorItem[]) : [],
  };
}

export async function sweepDueAgentMonitors(
  apiBaseUrl: string,
  accessToken = ''
): Promise<SweepDueMonitorsResponse> {
  const data = await authedFetch(apiBaseUrl, accessToken, '/api/ai/agent/monitors/sweep-due', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  return {
    swept_count: Number(data?.swept_count) || 0,
    results: Array.isArray(data?.results) ? data.results : [],
    monitors: Array.isArray(data?.monitors) ? (data.monitors as AgentMonitorItem[]) : [],
  };
}

/**
 * Trigger a browser download of a generated Contract / LOI / Assignment / POF PDF,
 * using inline base64 when present or fetching `/api/contracts/:id/download` for
 * historical chat sessions.
 */
export async function downloadAgentContractPdf(opts: {
  apiBaseUrl: string;
  accessToken?: string;
  contractId?: string;
  filename?: string;
  pdfBase64?: string;
}): Promise<void> {
  let b64 = opts.pdfBase64;
  if (!b64 && opts.contractId) {
    const res = await authedFetch(
      opts.apiBaseUrl,
      opts.accessToken || '',
      `/api/contracts/${opts.contractId}/download`
    );
    b64 = res?.pdfBase64;
  }
  if (!b64) {
    throw new Error('PDF data unavailable');
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = opts.filename || 'aiwholesail_contract.pdf';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
