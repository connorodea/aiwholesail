import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import { toast } from 'sonner';
import {
  AlertTriangle, ArrowRight, ArrowUp, Bookmark, BookmarkCheck, Coins, ExternalLink, Home, KanbanSquare, Loader2, MapPin,
  Menu, MoreHorizontal, PanelRight, Plus, Search, Sparkles, Square, Trash2, TrendingUp, Users, X,
} from 'lucide-react';
import InvestmentWorksheet from '@/components/InvestmentWorksheet';
import { useAuth } from '@/contexts/AuthContext';
import { apiFetch, leads as leadsApi } from '@/lib/api-client';
import {
  AGENT_DETAILS, AGENT_IDS, groupByRecency, investmentApi, newIdempotencyKey, ResearchRequestError,
  type AgentConfig, type InvestmentAgent, type Opportunity, type Recommendation, type ResearchOrigin, type ResearchRun, type SavedLead, type Workspace,
} from '@/lib/investment-research';

const ICONS = { flip: Home, wholesale: Coins, market: TrendingUp } as const;
const usd = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);
const domain = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };
const SAMPLE_MARKETS = ['Detroit, MI', 'Cleveland, OH', 'Memphis, TN', 'Birmingham, AL'];
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 focus-visible:ring-offset-[#08090a]';

type Pending = { question: string; agent: InvestmentAgent; workspaceId: string; controller: AbortController };

// Account-scoped: remount on account change so no context survives sign-out/sign-in.
export default function InvestmentWorkspace() {
  const { user } = useAuth();
  return <AgentApp key={user?.id ?? 'anonymous'} email={user?.email ?? ''} />;
}

function AgentApp({ email }: { email: string }) {
  const [params, setParams] = useSearchParams();
  const activeId = params.get('w');
  const [config, setConfig] = useState<AgentConfig | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [runs, setRuns] = useState<ResearchRun[]>([]);
  const [saved, setSaved] = useState<SavedLead[]>([]);
  const [agent, setAgent] = useState<InvestmentAgent>('flip');
  const [draftLocation, setDraftLocation] = useState('');
  const [question, setQuestion] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState('');
  const [remaining, setRemaining] = useState<number | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [deskOpen, setDeskOpen] = useState(false);
  const [subject, setSubject] = useState<{ address: string; price: number | null }>({ address: '', price: null });
  const pendingRef = useRef<Pending | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  const refreshList = useCallback(() => investmentApi.listWorkspaces().then(setWorkspaces).catch(() => {}), []);
  useEffect(() => {
    investmentApi.config().then(setConfig).catch(() => setConfig({ enabled: false, tier: 'none', research_allowed: false }));
    void refreshList();
    return () => pendingRef.current?.controller.abort();
  }, [refreshList]);

  const cancel = useCallback(() => {
    pendingRef.current?.controller.abort();
    pendingRef.current = null;
    setPending(null);
  }, []);

  // Load the selected workspace. A late result from another market is never shown here (UX-04).
  useEffect(() => {
    cancel();
    setError(''); setRuns([]); setSaved([]); setSubject({ address: '', price: null });
    if (!activeId) { setWorkspace(null); return; }
    let live = true;
    setLoadingWorkspace(true);
    investmentApi.getWorkspace(activeId).then(data => {
      if (!live) return;
      setWorkspace(data.workspace); setRuns(data.runs); setSaved(data.leads);
      setSubject({ address: data.workspace.property, price: null });
      const last = data.runs[data.runs.length - 1];
      if (last) setAgent(last.agent);
    }).catch(() => { if (live) { setWorkspace(null); setParams({}, { replace: true }); toast.error('That market could not be opened.'); } })
      .finally(() => live && setLoadingWorkspace(false));
    return () => { live = false; };
  }, [activeId, cancel, setParams]);

  useEffect(() => { if (runs.length || pending) bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [runs.length, pending]);

  async function openMarket(event?: FormEvent, location = draftLocation) {
    event?.preventDefault();
    const next = location.trim();
    if (!next) return;
    try {
      const ws = await investmentApi.openWorkspace(next);
      setDraftLocation('');
      setParams({ w: ws.id });
      setNavOpen(false);
      void refreshList();
      requestAnimationFrame(() => composerRef.current?.focus());
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Could not open that market.'); }
  }

  function newMarket() { cancel(); setParams({}); setNavOpen(false); }

  async function removeWorkspace(ws: Workspace) {
    if (!window.confirm(`Delete ${ws.location} and all its saved research? This cannot be undone.`)) return;
    try {
      await investmentApi.deleteWorkspace(ws.id);
      if (ws.id === activeId) setParams({});
      void refreshList();
    } catch { toast.error('Delete failed.'); }
  }

  async function updateContext(patch: { criteria?: string; property?: string }) {
    if (!workspace) return;
    try { setWorkspace(await investmentApi.updateWorkspace(workspace.id, patch)); } catch { toast.error('Could not save your criteria.'); }
  }

  async function run(text: string, target: InvestmentAgent, origin: ResearchOrigin, property?: string) {
    const prompt = text.trim();
    if (!workspace || !prompt || pendingRef.current) return;
    const controller = new AbortController();
    const p: Pending = { question: prompt, agent: target, workspaceId: workspace.id, controller };
    pendingRef.current = p;
    setPending(p); setAgent(target); setError(''); setQuestion('');
    const focus = property ?? subject.address ?? '';
    if (property !== undefined && property !== subject.address) setSubject({ address: property, price: null });
    try {
      const result = await investmentApi.research({
        agent: target, location: workspace.location, question: prompt, criteria: workspace.criteria,
        property: focus, workspace_id: workspace.id, idempotency_key: newIdempotencyKey(), origin,
      }, controller.signal);
      if (pendingRef.current !== p || controller.signal.aborted) return;
      setRuns(prev => prev.some(r => r.run_id === result.run_id) ? prev : [...prev, result]);
      if (typeof result.remaining_today === 'number') setRemaining(result.remaining_today);
      void refreshList();
    } catch (err) {
      if (pendingRef.current !== p || controller.signal.aborted) return;
      const message = err instanceof Error ? err.message : 'Research failed. Please try again.';
      setError(message);
      if (err instanceof ResearchRequestError && err.code !== 'account_busy') setQuestion(prompt);
    } finally {
      if (pendingRef.current === p) { pendingRef.current = null; setPending(null); }
    }
  }

  async function saveLead(o: Opportunity) {
    if (!workspace) return;
    try {
      const lead = await investmentApi.saveLead(workspace.id, { candidate_id: o.candidate_id });
      setSaved(prev => [lead, ...prev.filter(l => l.id !== lead.id)]);
      toast.success('Lead saved to this market');
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Could not save lead.'); }
  }

  async function removeLead(lead: SavedLead) {
    if (!workspace) return;
    try { await investmentApi.deleteLead(workspace.id, lead.id); setSaved(prev => prev.filter(l => l.id !== lead.id)); }
    catch { toast.error('Could not remove lead.'); }
  }

  async function addToPipeline(lead: { address: string; price: number | null; source_url: string | null; candidate_id?: string | null; observation_date?: string | null }) {
    const res = await leadsApi.create(`agent-${lead.candidate_id || lead.address.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, {
      address: lead.address, price: lead.price ?? undefined, source: 'investment_agent', sourceUrl: lead.source_url, observedAt: lead.observation_date, market: workspace?.location,
    }, `Added from the AI agent (${workspace?.location}). Unverified web lead: confirm status, price and condition.`);
    if (res.error) toast[res.error.toLowerCase().includes('exists') ? 'info' : 'error'](res.error.toLowerCase().includes('exists') ? 'Already in your pipeline' : 'Could not add to pipeline');
    else toast.success('Added to your deal pipeline');
  }

  function analyze(o: Opportunity, target: InvestmentAgent) {
    const verb = target === 'flip' ? 'Validate sold comparables, ARV range and rehab scope for' : target === 'wholesale' ? 'Estimate what a cash buyer would pay and the assignment spread for' : 'Describe the immediate submarket around';
    void run(`${verb} ${o.address}. Recheck the listing status and asking price first and list what is unverified.`, target, 'handoff', o.address);
  }

  function openCalculator(address: string, price: number | null) {
    setSubject({ address, price });
    if (agent === 'market') setAgent('flip');
    setDeskOpen(true);
  }

  const groups = useMemo(() => groupByRecency(workspaces), [workspaces]);
  const lastForAgent = [...runs].reverse().find(r => r.agent === agent && r.state === 'completed');
  const followUps: Recommendation[] = lastForAgent?.recommendations ?? [];
  const blocked = !config?.enabled ? 'Research is not enabled yet.' : !config.research_allowed ? 'Start a free trial or subscribe to run research.' : '';
  const canRun = Boolean(workspace && !pending && !blocked);
  const details = AGENT_DETAILS[agent];

  return (
    <div className="relative flex h-[100dvh] overflow-hidden bg-[#08090a] text-white">
      <a href="#agent-main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2 focus:text-black">Skip to research</a>

      {/* ── Sidebar ─────────────────────────────── */}
      {navOpen && <button aria-label="Close menu" className="fixed inset-0 z-30 bg-black/60 md:hidden" onClick={() => setNavOpen(false)} />}
      <aside aria-label="Markets and history" className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-white/[0.06] bg-[#0b0c0d] transition-transform motion-reduce:transition-none md:static md:translate-x-0 ${navOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex items-center justify-between px-4 pb-3 pt-4">
          <Link to="/" className={`flex items-center gap-2.5 rounded-lg ${FOCUS}`}>
            <Orb size="sm" />
            <span className="text-[15px] font-semibold tracking-tight">AIWholesail <span className="text-cyan-400">Agent</span></span>
          </Link>
          <button className={`rounded-md p-1.5 text-neutral-400 hover:text-white md:hidden ${FOCUS}`} onClick={() => setNavOpen(false)} aria-label="Close menu"><X size={18} /></button>
        </div>
        <div className="px-3">
          <button onClick={newMarket} className={`flex w-full items-center justify-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/[0.06] px-3 py-2.5 text-sm font-medium text-white shadow-[0_0_24px_-8px_rgba(0,196,200,0.6)] hover:bg-cyan-500/10 ${FOCUS}`}>
            <Plus size={16} className="text-cyan-400" /> New market
          </button>
        </div>
        <nav aria-label="Agents" className="mt-4 space-y-0.5 px-3">
          {AGENT_IDS.map(id => { const Icon = ICONS[id]; const active = id === agent; return (
            <button key={id} onClick={() => { setAgent(id); setNavOpen(false); }} aria-current={active ? 'true' : undefined}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm ${active ? 'bg-white/[0.07] text-white' : 'text-neutral-400 hover:bg-white/[0.04] hover:text-white'} ${FOCUS}`}>
              <Icon size={17} className={active ? 'text-cyan-400' : ''} /> {AGENT_DETAILS[id].name}
            </button>); })}
        </nav>
        <div className="mx-4 my-4 border-t border-white/[0.06]" />
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
          {workspace && saved.length > 0 && (
            <SidebarGroup label={`Saved leads · ${workspace.location}`} icon={<Bookmark size={12} />}>
              {saved.map(l => (
                <button key={l.id} onClick={() => { openCalculator(l.address, l.price); setNavOpen(false); }} className={`block w-full truncate rounded-md px-2.5 py-1.5 text-left text-[13px] text-neutral-400 hover:bg-white/[0.04] hover:text-white ${FOCUS}`} title={l.address}>{l.address}</button>
              ))}
            </SidebarGroup>
          )}
          {groups.length === 0 && <p className="px-2.5 text-xs text-neutral-500">Markets you research appear here.</p>}
          {groups.map(g => (
            <SidebarGroup key={g.label} label={g.label}>
              {g.items.map(ws => (
                <div key={ws.id} className={`group flex items-center rounded-md ${ws.id === activeId ? 'bg-white/[0.07]' : 'hover:bg-white/[0.04]'}`}>
                  <button onClick={() => { setParams({ w: ws.id }); setNavOpen(false); }} aria-current={ws.id === activeId ? 'page' : undefined}
                    className={`flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-left text-[13px] ${ws.id === activeId ? 'text-white' : 'text-neutral-400 group-hover:text-white'} ${FOCUS} rounded-md`}>
                    <MapPin size={13} className="shrink-0" /><span className="truncate">{ws.location}</span>
                    {!!ws.run_count && <span className="ml-auto text-[11px] text-neutral-600">{ws.run_count}</span>}
                  </button>
                  <button onClick={() => removeWorkspace(ws)} aria-label={`Delete ${ws.location}`} className={`mr-1 rounded p-1 text-neutral-600 opacity-0 hover:text-red-400 group-hover:opacity-100 focus:opacity-100 ${FOCUS}`}><Trash2 size={13} /></button>
                </div>
              ))}
            </SidebarGroup>
          ))}
        </div>
        <div className="space-y-3 border-t border-white/[0.06] p-3">
          <AllowanceCard config={config} remaining={remaining} />
          <div className="grid grid-cols-3 gap-1 text-[11px]">
            <ToolLink to="/app/pipeline" icon={<KanbanSquare size={15} />} label="Pipeline" />
            <ToolLink to="/app/buyers" icon={<Users size={15} />} label="Buyers" />
            <ToolLink to="/app/search" icon={<Search size={15} />} label="Search" />
          </div>
          <Link to="/account" className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-neutral-400 hover:text-white ${FOCUS}`}>
            <span className="grid size-6 place-items-center rounded-full bg-white/10 text-[11px] font-semibold uppercase text-white">{email.slice(0, 1) || '?'}</span>
            <span className="truncate">{email}</span><MoreHorizontal size={14} className="ml-auto" />
          </Link>
        </div>
      </aside>

      {/* ── Main ────────────────────────────────── */}
      <main id="agent-main" className="relative flex min-w-0 flex-1 flex-col">
        <div aria-hidden className="pointer-events-none absolute -right-40 -top-48 h-[520px] w-[620px] rounded-full bg-[radial-gradient(closest-side,rgba(0,196,200,0.22),rgba(0,196,200,0.06)_55%,transparent)] blur-2xl" />
        <div aria-hidden className="pointer-events-none absolute right-24 top-0 h-[340px] w-[2px] rotate-[24deg] bg-gradient-to-b from-cyan-300/40 to-transparent blur-[2px]" />

        <header className="relative z-10 flex items-center gap-2 px-3 py-3 sm:px-5">
          <button onClick={() => setNavOpen(true)} className={`rounded-lg p-2 text-neutral-300 hover:bg-white/5 md:hidden ${FOCUS}`} aria-label="Open menu"><Menu size={20} /></button>
          {workspace && (
            <button onClick={newMarket} title="Change market" className={`flex min-w-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-neutral-200 hover:border-cyan-500/40 ${FOCUS}`}>
              <MapPin size={13} className="shrink-0 text-cyan-400" /><span className="truncate">{workspace.location}</span>
            </button>
          )}
          <div role="tablist" aria-label="Choose agent" className="mx-auto hidden rounded-full border border-white/10 bg-white/[0.03] p-1 sm:flex">
            {AGENT_IDS.map(id => (
              <button key={id} role="tab" aria-selected={id === agent} onClick={() => setAgent(id)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors motion-reduce:transition-none ${id === agent ? 'bg-cyan-500 text-black' : 'text-neutral-400 hover:text-white'} ${FOCUS}`}>{AGENT_DETAILS[id].name}</button>
            ))}
          </div>
          {workspace && (
            <button onClick={() => setDeskOpen(o => !o)} aria-expanded={deskOpen} aria-controls="deal-desk" className={`ml-auto flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-neutral-300 hover:bg-white/5 sm:ml-0 xl:hidden ${FOCUS}`}>
              <PanelRight size={16} /> Deal desk
            </button>
          )}
        </header>

        <div className="relative z-10 min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl px-4 pb-6 sm:px-6">
            {!workspace && !loadingWorkspace && (
              <section className="flex min-h-[60vh] flex-col items-center justify-center pt-8 text-center">
                <Orb size="lg" />
                <p className="mt-7 text-lg text-neutral-400">Welcome to AIWholesail Agent</p>
                <h1 className="mt-2 text-balance text-4xl font-semibold tracking-tight sm:text-5xl">Where are you investing next?</h1>
                <p className="mt-3 max-w-lg text-sm text-neutral-400">One agent for flippers and wholesalers: find leads, check comps, size your offer and read the market. Every lead links to its source.</p>
                <form onSubmit={openMarket} className="mt-8 flex w-full max-w-xl flex-col gap-2 sm:flex-row">
                  <label htmlFor="market" className="sr-only">City and state, ZIP code, county or property address</label>
                  <div className="relative flex-1">
                    <MapPin className="absolute left-4 top-1/2 size-5 -translate-y-1/2 text-cyan-400" aria-hidden />
                    <input id="market" value={draftLocation} onChange={e => setDraftLocation(e.target.value)} maxLength={160} autoComplete="off"
                      placeholder="City, state, ZIP code or address" className="w-full rounded-2xl border border-white/10 bg-white/[0.04] py-3.5 pl-12 pr-4 text-[15px] placeholder:text-neutral-500 focus:border-cyan-500/60 focus:outline-none focus:ring-2 focus:ring-cyan-500/30" />
                  </div>
                  <button type="submit" disabled={!draftLocation.trim()} className={`inline-flex items-center justify-center gap-2 rounded-2xl bg-cyan-500 px-6 py-3.5 text-sm font-semibold text-black hover:bg-cyan-400 disabled:opacity-40 ${FOCUS}`}>Open market <ArrowRight size={16} /></button>
                </form>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {SAMPLE_MARKETS.map(m => <button key={m} onClick={() => setDraftLocation(m)} className={`rounded-full border border-white/10 px-3 py-1 text-xs text-neutral-400 hover:border-cyan-500/40 hover:text-white ${FOCUS}`}>{m}</button>)}
                </div>
                <p className="mt-3 text-[11px] text-neutral-600">Opening a market is free. Research runs only when you click.</p>
              </section>
            )}
            {loadingWorkspace && <div className="flex min-h-[50vh] items-center justify-center" role="status"><Loader2 className="size-6 animate-spin text-cyan-400" /><span className="sr-only">Loading market</span></div>}

            {workspace && !loadingWorkspace && runs.length === 0 && !pending && (
              <section className="flex flex-col items-center pt-10 text-center sm:pt-16">
                <Orb size="md" />
                <p className="mt-6 text-base text-neutral-400">{details.name} agent · {workspace.location}</p>
                <h1 className="mt-1.5 text-balance text-3xl font-semibold tracking-tight sm:text-4xl">How can I help you in {workspace.location.split(',')[0]}?</h1>
                <p className="mt-2 text-sm text-neutral-500">{details.description}</p>
              </section>
            )}

            {workspace && !loadingWorkspace && runs.length === 0 && !pending && (
              <div className="mt-8 grid gap-3 sm:grid-cols-2">
                {details.actions.map(([label, prompt]) => (
                  <button key={label} disabled={!canRun} onClick={() => void run(prompt, agent, 'starter')}
                    className={`group flex min-h-[104px] flex-col justify-between rounded-2xl border border-white/10 bg-white/[0.025] p-4 text-left text-sm text-neutral-200 transition-colors hover:border-cyan-500/50 hover:bg-cyan-500/[0.04] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none ${FOCUS}`}>
                    <span>{label}</span>
                    <span className="flex items-center justify-between text-neutral-500"><Sparkles size={16} className="text-cyan-400/80" /><ArrowRight size={15} className="opacity-0 transition-opacity group-hover:opacity-100" /></span>
                  </button>
                ))}
              </div>
            )}

            {runs.length > 0 && (
              <ol className="mt-2 space-y-8" aria-label="Research history">
                {runs.map(r => (
                  <li key={r.run_id}>
                    <RunView run={r} busy={!canRun} saved={saved}
                      onSave={saveLead} onPipeline={o => void addToPipeline({ ...o, source_url: o.source_url })} onAnalyze={analyze}
                      onCalculator={o => openCalculator(o.address, o.price)} onFollowUp={rec => void run(rec.question, rec.agent, 'follow_up', rec.candidate_address ?? undefined)} />
                  </li>
                ))}
              </ol>
            )}

            {pending && (
              <div role="status" aria-live="polite" className="mt-8">
                <UserBubble agent={pending.agent} text={pending.question} />
                <div className="mt-4 flex items-start gap-3 rounded-2xl border border-cyan-500/20 bg-cyan-500/[0.04] p-4">
                  <Loader2 className="mt-0.5 size-5 shrink-0 animate-spin text-cyan-400 motion-reduce:animate-none" />
                  <div className="flex-1 text-sm"><p className="font-medium">Researching {workspace?.location}…</p><p className="mt-0.5 text-neutral-400">Searching public sources. This usually takes 20–60 seconds.</p></div>
                  <button onClick={cancel} className={`flex items-center gap-1 rounded-md border border-white/10 px-2 py-1 text-xs text-neutral-300 hover:text-white ${FOCUS}`}><Square size={11} /> Stop</button>
                </div>
              </div>
            )}
            {error && <div role="alert" className="mt-6 flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-100"><AlertTriangle size={16} className="mt-0.5 shrink-0" />{error}</div>}

            {runs.length > 0 && followUps.length > 0 && !pending && (
              <section aria-labelledby="next-steps" className="mt-6">
                <h2 id="next-steps" className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">Suggested next steps</h2>
                <div className="flex flex-wrap gap-2">
                  {followUps.map(rec => (
                    <button key={rec.question} disabled={!canRun} onClick={() => void run(rec.question, rec.agent, 'follow_up', rec.candidate_address ?? undefined)} title={rec.basis || rec.question}
                      className={`flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-neutral-200 hover:border-cyan-500/50 disabled:opacity-50 ${FOCUS}`}>
                      <span className="rounded-full bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-cyan-300">{AGENT_DETAILS[rec.agent].short}</span>{rec.label}
                    </button>
                  ))}
                </div>
              </section>
            )}
            <div ref={bottomRef} />
          </div>
        </div>

        {/* ── Composer ─────────────────────────── */}
        {workspace && (
          <div className="relative z-10 px-3 pb-3 sm:px-6 sm:pb-5">
            <form onSubmit={e => { e.preventDefault(); void run(question, agent, 'custom'); }}
              className="mx-auto w-full max-w-3xl rounded-2xl border border-cyan-500/40 bg-[#0d0f10]/95 p-3 shadow-[0_0_0_1px_rgba(0,196,200,0.08),0_10px_60px_-15px_rgba(0,196,200,0.45)] backdrop-blur">
              <label htmlFor="agent-question" className="sr-only">Ask the {details.name} agent</label>
              <div className="flex items-start gap-2">
                <Sparkles size={18} className="mt-2 shrink-0 text-cyan-400" aria-hidden />
                <textarea id="agent-question" ref={composerRef} rows={2} maxLength={1200} value={question} onChange={e => setQuestion(e.target.value)}
                  onKeyDown={(e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void run(question, agent, 'custom'); } }}
                  placeholder={blocked || `Ask your ${details.name} agent about ${workspace.location}…`} disabled={Boolean(blocked)}
                  className="max-h-40 min-h-[48px] flex-1 resize-none bg-transparent py-1.5 text-[15px] text-white placeholder:text-neutral-500 focus:outline-none disabled:cursor-not-allowed" />
              </div>
              <div className="mt-2 flex items-center gap-2">
                <div role="radiogroup" aria-label="Agent" className="flex gap-1">
                  {AGENT_IDS.map(id => { const Icon = ICONS[id]; return (
                    <button key={id} type="button" role="radio" aria-checked={id === agent} aria-label={AGENT_DETAILS[id].name} title={AGENT_DETAILS[id].name} onClick={() => setAgent(id)}
                      className={`grid size-8 place-items-center rounded-lg border ${id === agent ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-300' : 'border-white/10 text-neutral-400 hover:text-white'} ${FOCUS}`}><Icon size={15} /></button>); })}
                </div>
                <span className="hidden truncate text-[11px] text-neutral-500 sm:inline">{subject.address ? `Focus: ${subject.address}` : 'Uses 1 research credit · Enter to send'}</span>
                <button type="submit" disabled={!canRun || !question.trim()} aria-label="Run research"
                  className={`ml-auto grid size-9 place-items-center rounded-xl bg-cyan-500 text-black hover:bg-cyan-400 disabled:bg-white/10 disabled:text-neutral-500 ${FOCUS}`}><ArrowUp size={18} /></button>
              </div>
            </form>
            <p className="mx-auto mt-2 max-w-3xl text-center text-[11px] text-neutral-600">Research is informational. Verify listings, comps, costs and legal requirements before you make an offer.</p>
          </div>
        )}
      </main>

      {/* ── Deal desk ───────────────────────────── */}
      {workspace && (
        <>
          {deskOpen && <button aria-label="Close deal desk" className="fixed inset-0 z-30 bg-black/60 xl:hidden" onClick={() => setDeskOpen(false)} />}
          <aside id="deal-desk" aria-label="Deal desk" className={`fixed inset-y-0 right-0 z-40 w-[min(22rem,100vw)] overflow-y-auto border-l border-white/[0.06] bg-[#0b0c0d] p-4 transition-transform motion-reduce:transition-none xl:static xl:translate-x-0 ${deskOpen ? 'translate-x-0' : 'translate-x-full'}`}>
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Deal desk</h2>
              <button onClick={() => setDeskOpen(false)} className={`rounded p-1 text-neutral-400 hover:text-white xl:hidden ${FOCUS}`} aria-label="Close deal desk"><X size={16} /></button>
            </div>
            <ContextForm key={workspace.id} workspace={workspace} onSave={updateContext} />
            {agent !== 'market' && <div className="mt-4"><InvestmentWorksheet agent={agent} workspaceId={workspace.id} subject={subject.address} observedPrice={subject.price} /></div>}
            <section className="mt-4" aria-labelledby="saved-title">
              <h3 id="saved-title" className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><BookmarkCheck size={15} className="text-cyan-400" /> Saved leads ({saved.length})</h3>
              {saved.length === 0 && <p className="text-xs text-neutral-500">Save leads from research results to keep them with this market.</p>}
              <ul className="space-y-2">
                {saved.map(l => (
                  <li key={l.id} className="rounded-xl border border-white/10 bg-white/[0.02] p-3 text-xs">
                    <div className="flex justify-between gap-2"><span className="font-medium text-white">{l.address}</span><span className="tabular-nums text-neutral-300">{l.price == null ? 'Price unknown' : usd(l.price)}</span></div>
                    {l.observation_date && <p className="mt-1 text-neutral-500">Observed {l.observation_date}</p>}
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button onClick={() => openCalculator(l.address, l.price)} className={`text-cyan-300 hover:underline ${FOCUS}`}>Run numbers</button>
                      <button onClick={() => void addToPipeline(l)} className={`text-neutral-300 hover:underline ${FOCUS}`}>Add to pipeline</button>
                      {l.source_url && <a href={l.source_url} target="_blank" rel="noopener noreferrer nofollow" className={`text-neutral-400 hover:underline ${FOCUS}`}>Source</a>}
                      <button onClick={() => void removeLead(l)} className={`ml-auto text-neutral-500 hover:text-red-400 ${FOCUS}`}>Remove</button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          </aside>
        </>
      )}
    </div>
  );
}

function Orb({ size }: { size: 'sm' | 'md' | 'lg' }) {
  const box = size === 'sm' ? 'size-7' : size === 'md' ? 'size-14' : 'size-[72px]';
  const icon = size === 'sm' ? 14 : size === 'md' ? 24 : 30;
  return (
    <span aria-hidden className={`relative grid ${box} shrink-0 place-items-center rounded-full bg-[radial-gradient(circle_at_30%_25%,#5de3e7,#00c4c8_45%,#057a7d_80%)] ${size === 'sm' ? '' : 'shadow-[0_0_60px_-6px_rgba(0,196,200,0.75)]'}`}>
      <span className="absolute inset-[18%] rounded-full border border-white/40" />
      <Sparkles size={icon} className="relative text-white drop-shadow" />
    </span>
  );
}

function SidebarGroup({ label, icon, children }: { label: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return <div className="mb-4"><div className="mb-1 flex items-center gap-1.5 px-2.5 text-[11px] font-medium uppercase tracking-wide text-neutral-500">{icon}{label}</div><div className="space-y-0.5">{children}</div></div>;
}

function ToolLink({ to, icon, label }: { to: string; icon: React.ReactNode; label: string }) {
  return <Link to={to} className={`flex flex-col items-center gap-1 rounded-lg py-2 text-neutral-400 hover:bg-white/[0.04] hover:text-white ${FOCUS}`}>{icon}{label}</Link>;
}

function AllowanceCard({ config, remaining }: { config: AgentConfig | null; remaining: number | null }) {
  if (!config) return null;
  if (!config.enabled) return <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-xs text-neutral-400">Research is not enabled on this server yet.</div>;
  const trialOrNone = config.tier === 'trial' || config.tier === 'none';
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
      <div className="flex items-center gap-2 text-sm font-medium"><span className="size-2 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(0,196,200,0.9)]" />{config.tier === 'none' ? 'No active plan' : `${config.tier === 'trial' ? 'Free trial' : config.tier} plan`}</div>
      <p className="mt-1 text-xs text-neutral-400">{remaining === null ? 'Daily research credits reset at midnight UTC.' : `${remaining} research credit${remaining === 1 ? '' : 's'} left today.`}</p>
      {trialOrNone && <Link to="/pricing" className={`mt-2.5 flex items-center justify-center gap-1.5 rounded-lg border border-cyan-500/40 py-1.5 text-xs font-medium text-white hover:bg-cyan-500/10 ${FOCUS}`}>{config.tier === 'none' ? 'Start free trial' : 'Upgrade for more research'} <ArrowRight size={13} /></Link>}
    </div>
  );
}

function ContextForm({ workspace, onSave }: { workspace: Workspace; onSave: (p: { criteria?: string; property?: string }) => void }) {
  const [criteria, setCriteria] = useState(workspace.criteria);
  const [property, setProperty] = useState(workspace.property);
  return (
    <section aria-labelledby="ctx-title" className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <h3 id="ctx-title" className="text-sm font-semibold">Your buy box</h3>
      <p className="mt-0.5 text-xs text-neutral-500">Shared by all three agents in {workspace.location}.</p>
      <label htmlFor="ctx-criteria" className="mt-3 block text-xs font-medium text-neutral-300">Budget & criteria</label>
      <textarea id="ctx-criteria" value={criteria} maxLength={600} onChange={e => setCriteria(e.target.value)} onBlur={() => criteria !== workspace.criteria && onSave({ criteria })}
        placeholder="e.g. Under $120k, 3 bed SFH, $30k min profit" className="mt-1 min-h-[76px] w-full resize-y rounded-lg border border-white/10 bg-black/40 p-2 text-sm placeholder:text-neutral-600 focus:border-cyan-500/60 focus:outline-none focus:ring-1 focus:ring-cyan-500/60" />
      <label htmlFor="ctx-property" className="mt-2 block text-xs font-medium text-neutral-300">Default property focus (optional)</label>
      <input id="ctx-property" value={property} maxLength={240} onChange={e => setProperty(e.target.value)} onBlur={() => property !== workspace.property && onSave({ property })}
        placeholder="Street address" className="mt-1 w-full rounded-lg border border-white/10 bg-black/40 p-2 text-sm placeholder:text-neutral-600 focus:border-cyan-500/60 focus:outline-none focus:ring-1 focus:ring-cyan-500/60" />
      <p className="mt-2 text-[11px] text-neutral-600">Do not enter private personal details. Text is sent to the research provider.</p>
    </section>
  );
}

function UserBubble({ agent, text }: { agent: InvestmentAgent; text: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] rounded-2xl rounded-br-md bg-white/[0.06] px-4 py-2.5 text-sm text-neutral-100">
        <span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-cyan-400">{AGENT_DETAILS[agent].name}</span>{text}
      </div>
    </div>
  );
}

type RunProps = {
  run: ResearchRun; busy: boolean; saved: SavedLead[];
  onSave: (o: Opportunity) => void; onPipeline: (o: Opportunity) => void; onAnalyze: (o: Opportunity, a: InvestmentAgent) => void;
  onCalculator: (o: Opportunity) => void; onFollowUp: (r: Recommendation) => void;
};

function RunView({ run, busy, saved, onSave, onPipeline, onAnalyze, onCalculator }: RunProps) {
  const savedKeys = new Set(saved.map(l => l.candidate_id));
  const sourceById = new Map(run.sources.map(s => [s.source_id, s]));
  return (
    <article aria-label={`${AGENT_DETAILS[run.agent].name} research`}>
      <UserBubble agent={run.agent} text={run.question} />
      <div className="mt-4 flex gap-3">
        <Orb size="sm" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-neutral-500">
            <span className="font-semibold text-cyan-400">{AGENT_DETAILS[run.agent].name}</span><span>· {run.location}</span>
            <time dateTime={run.researched_at}>· {new Date(run.researched_at).toLocaleString()}</time>
            {run.cached && <span className="rounded bg-white/5 px-1.5 py-0.5">Saved result (not re-run)</span>}
          </div>
          {run.state === 'insufficient_evidence' && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100"><AlertTriangle size={16} className="mt-0.5 shrink-0" /><span>No evidence found. Nothing below is a finding. Try a nearby ZIP code or a specific address.</span></div>
          )}
          <div className="prose prose-sm prose-invert mt-3 max-w-none prose-headings:text-white prose-p:text-neutral-200 prose-li:text-neutral-200 prose-strong:text-white">
            {/* Links inside model text are not vetted; only returned sources are clickable. */}
            <ReactMarkdown skipHtml components={{ a: ({ children }) => <span className="text-neutral-100">{children}</span>, img: () => null }}>{run.answer}</ReactMarkdown>
          </div>
          {run.warnings.map(w => <p key={w} className="mt-2 text-xs text-amber-300">{w}</p>)}

          {run.opportunities.length > 0 && (
            <section className="mt-5" aria-label="Property leads">
              <h4 className="text-xs font-medium uppercase tracking-wide text-neutral-500">Property leads to verify ({run.opportunities.length})</h4>
              <div className="mt-2 grid gap-3">
                {run.opportunities.map(o => {
                  const isSaved = Boolean(o.candidate_id && savedKeys.has(o.candidate_id));
                  return (
                    <div key={o.candidate_id || o.address} className="rounded-2xl border border-white/10 bg-white/[0.025] p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-white">{o.address}</p>
                          <p className="mt-0.5 text-[11px] text-neutral-500">Web lead · status unverified · observed {o.observation_date}</p>
                        </div>
                        <div className="text-right">
                          <p className="text-base font-semibold tabular-nums">{o.price == null ? 'Price unknown' : usd(o.price)}</p>
                          {o.price != null && <p className="text-[11px] text-neutral-500">Observed asking price</p>}
                        </div>
                      </div>
                      {o.reasoning && <p className="mt-2 text-sm text-neutral-300">{o.reasoning}</p>}
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                        {o.source_ids.map(id => sourceById.get(id)).filter(Boolean).map(s => (
                          <a key={s!.source_id} href={s!.url} target="_blank" rel="noopener noreferrer nofollow" className={`inline-flex items-center gap-1 rounded-full border border-white/10 px-2 py-0.5 text-neutral-300 hover:border-cyan-500/50 hover:text-white ${FOCUS}`}>
                            <ExternalLink size={11} />{domain(s!.url)}{s!.date && <span className="text-neutral-500">· {s!.date}</span>}
                          </a>
                        ))}
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2 border-t border-white/[0.06] pt-3 text-xs">
                        <button onClick={() => onSave(o)} disabled={isSaved || !o.candidate_id} className={`inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 hover:border-cyan-500/50 disabled:opacity-60 ${FOCUS}`}>
                          {isSaved ? <BookmarkCheck size={13} className="text-cyan-400" /> : <Bookmark size={13} />}{isSaved ? 'Saved' : 'Save lead'}
                        </button>
                        <button onClick={() => onCalculator(o)} className={`rounded-lg border border-white/10 px-2.5 py-1.5 hover:border-cyan-500/50 ${FOCUS}`}>Run numbers</button>
                        <button onClick={() => onPipeline(o)} className={`inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 hover:border-cyan-500/50 ${FOCUS}`}><KanbanSquare size={13} />Pipeline</button>
                        {run.agent === 'wholesale' && <BuyerMatch opportunity={o} />}
                        <span className="ml-auto flex flex-wrap gap-1.5">
                          {AGENT_IDS.map(target => (
                            <button key={target} disabled={busy} onClick={() => onAnalyze(o, target)} className={`rounded-lg bg-cyan-500/10 px-2.5 py-1.5 text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-50 ${FOCUS}`}>
                              {AGENT_DETAILS[target].short} <ArrowRight className="inline size-3" />
                            </button>
                          ))}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {(run.unknowns.length > 0 || run.assumptions.length > 0) && (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {run.unknowns.length > 0 && <InfoList title="Not verified yet" items={run.unknowns} />}
              {run.assumptions.length > 0 && <InfoList title="Assumptions" items={run.assumptions} />}
            </div>
          )}

          {run.sources.length > 0 && (
            <details className="mt-4 rounded-xl border border-white/[0.06] px-3 py-2">
              <summary className={`cursor-pointer text-xs font-medium text-neutral-400 ${FOCUS}`}>Sources ({run.sources.length}) · retrieved {new Date(run.researched_at).toLocaleDateString()}</summary>
              <ol className="mt-2 space-y-1.5 text-xs">
                {run.sources.map(s => (
                  <li key={s.url} className="flex gap-2">
                    <span className="text-neutral-600">{s.source_id}</span>
                    <a href={s.url} target="_blank" rel="noopener noreferrer nofollow" className={`min-w-0 break-words text-neutral-300 underline decoration-white/20 underline-offset-2 hover:text-white ${FOCUS}`}>{s.title}</a>
                    <span className="ml-auto shrink-0 text-neutral-600">{s.date || 'date unknown'}</span>
                  </li>
                ))}
              </ol>
            </details>
          )}
        </div>
      </div>
    </article>
  );
}

function InfoList({ title, items }: { title: string; items: string[] }) {
  return <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3"><h5 className="text-[11px] font-medium uppercase tracking-wide text-neutral-500">{title}</h5><ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-neutral-300">{items.map(i => <li key={i}>{i}</li>)}</ul></div>;
}

// Matches the lead against the user's own buyer list. No outreach is sent.
function BuyerMatch({ opportunity }: { opportunity: Opportunity }) {
  const [state, setState] = useState<'idle' | 'loading' | 'done'>('idle');
  const [matches, setMatches] = useState<{ name: string; score: number }[]>([]);
  async function match() {
    setState('loading');
    const res = await apiFetch<{ matches: { buyer: { name?: string }; matchScore: number }[] }>('/api/buyers/match', { method: 'POST', body: JSON.stringify({ property: { address: opportunity.address, price: opportunity.price ?? 0 } }) });
    const list = res.data?.matches ?? [];
    setMatches(list.filter(m => m.matchScore > 0).slice(0, 3).map(m => ({ name: m.buyer?.name || 'Buyer', score: m.matchScore })));
    setState('done');
  }
  if (state === 'done') return <span className="self-center text-neutral-400">{matches.length ? `Buyers: ${matches.map(m => `${m.name} (${m.score})`).join(', ')}` : <>No buyer matches · <Link to="/app/buyers" className="underline">add buyers</Link></>}</span>;
  return <button onClick={match} disabled={state === 'loading'} className={`inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 hover:border-cyan-500/50 ${FOCUS}`}>{state === 'loading' ? <Loader2 size={13} className="animate-spin" /> : <Users size={13} />}Match buyers</button>;
}
