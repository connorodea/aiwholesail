import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AlertTriangle, Loader2, MapPin, Menu, PanelRight } from 'lucide-react';
import { AgentSegmentedControl, AmbientBackdrop } from '@/components/agent-workspace/AgentPrimitives';
import '@/components/agent-workspace/glass.css';
import { DealDesk } from '@/components/agent-workspace/DealDesk';
import { PendingRunCard, RunView } from '@/components/agent-workspace/ResearchFeed';
import { FOCUS } from '@/components/agent-workspace/utils';
import { MarketPickerHero, WorkspaceEmptyHero } from '@/components/agent-workspace/WelcomeHero';
import { WorkspaceComposer } from '@/components/agent-workspace/WorkspaceComposer';
import { WorkspaceSidebar } from '@/components/agent-workspace/WorkspaceSidebar';
import { useAuth } from '@/contexts/AuthContext';
import { leads as leadsApi } from '@/lib/api-client';
import {
  AGENT_DETAILS, groupByRecency, investmentApi, newIdempotencyKey, ResearchRequestError,
  type AgentConfig, type InvestmentAgent, type Opportunity, type Recommendation, type ResearchOrigin, type ResearchRun, type SavedLead, type Workspace,
} from '@/lib/investment-research';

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
  const activeMarket = useRef(activeId);
  const focusAfterOpen = useRef(false);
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
    activeMarket.current = activeId;
    cancel();
    setWorkspace(null);
    setDeskOpen(false);
    setError(''); setRuns([]); setSaved([]); setSubject({ address: '', price: null });
    if (!activeId) { focusAfterOpen.current = false; setLoadingWorkspace(false); return; }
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

  useEffect(() => {
    if (workspace && focusAfterOpen.current) {
      focusAfterOpen.current = false;
      composerRef.current?.focus({ preventScroll: true });
    }
  }, [workspace]);

  useEffect(() => {
    const sidebar = window.matchMedia('(min-width: 768px)');
    const desk = window.matchMedia('(min-width: 1280px)');
    const resetSidebar = () => setNavOpen(false);
    const resetDesk = () => setDeskOpen(false);
    sidebar.addEventListener('change', resetSidebar);
    desk.addEventListener('change', resetDesk);
    return () => {
      sidebar.removeEventListener('change', resetSidebar);
      desk.removeEventListener('change', resetDesk);
    };
  }, []);

  useEffect(() => {
    if (runs.length || pending) {
      const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      bottomRef.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'end' });
    }
  }, [runs.length, pending]);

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
      focusAfterOpen.current = true;
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Could not open that market.'); }
  }

  function newMarket() { cancel(); setParams({}); setNavOpen(false); }

  async function removeWorkspace(ws: Workspace) {
    if (!window.confirm(`Delete ${ws.location} and all its saved research? This cannot be undone.`)) return;
    try {
      await investmentApi.deleteWorkspace(ws.id);
      if (ws.id === activeMarket.current) setParams({});
      void refreshList();
    } catch { toast.error('Delete failed.'); }
  }

  async function updateContext(patch: { criteria?: string; property?: string }) {
    if (!workspace) return;
    try {
      const updated = await investmentApi.updateWorkspace(workspace.id, patch);
      setWorkspace(current => current?.id === updated.id ? { ...current, ...patch } : current);
    } catch { toast.error('Could not save your criteria.'); }
  }

  async function run(text: string, target: InvestmentAgent, origin: ResearchOrigin, property?: string) {
    const prompt = text.trim();
    if (!workspace || !prompt || pendingRef.current || blocked || loadingWorkspace) return;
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
      // Quota and entitlement errors change what the sidebar should say.
      if (err instanceof ResearchRequestError && ['daily_quota', 'platform_quota', 'entitlement_required'].includes(err.code ?? '')) {
        if (err.code === 'daily_quota') setRemaining(0);
        investmentApi.config().then(setConfig).catch(() => {});
      }
      if (err instanceof ResearchRequestError && err.code !== 'account_busy') setQuestion(prompt);
    } finally {
      if (pendingRef.current === p) { pendingRef.current = null; setPending(null); }
    }
  }

  async function saveLead(o: Opportunity) {
    if (!workspace) return;
    try {
      const lead = await investmentApi.saveLead(workspace.id, { candidate_id: o.candidate_id });
      if (activeMarket.current !== workspace.id) return;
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
    setDeskOpen(!window.matchMedia('(min-width: 1280px)').matches);
  }

  const groups = useMemo(() => groupByRecency(workspaces), [workspaces]);
  const lastForAgent = [...runs].reverse().find(r => r.agent === agent && r.state === 'completed');
  const followUps: Recommendation[] = lastForAgent?.recommendations ?? [];
  // Never leave a dead end: without evidence-based follow-ups, offer the agent's starter research.
  const nextSteps: Recommendation[] = followUps.length
    ? followUps
    : AGENT_DETAILS[agent].actions.map(([label, question]) => ({ label, question, agent }));
  const blocked = !config?.enabled ? 'Research is not enabled yet.' : !config.research_allowed ? 'Start a free trial or subscribe to run research.' : '';
  const canRun = Boolean(workspace && !pending && !blocked);

  return (
    <div className="relative flex h-[100dvh] w-full overflow-hidden bg-[#08090a] text-white [color-scheme:dark] [overflow-wrap:anywhere] motion-reduce:[&_*]:!transition-none motion-reduce:[&_*]:!animate-none">
      <a href="#agent-main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-white focus:px-3 focus:py-3 focus:text-sm focus:font-medium focus:text-black focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-cyan-300">Skip to research</a>

      <AmbientBackdrop />

      <WorkspaceSidebar
        email={email}
        navOpen={navOpen}
        onCloseNav={() => setNavOpen(false)}
        agent={agent}
        onSelectAgent={setAgent}
        onNewMarket={newMarket}
        workspace={workspace}
        activeId={activeId}
        saved={saved}
        groups={groups}
        onSelectWorkspace={id => setParams({ w: id })}
        onRemoveWorkspace={ws => void removeWorkspace(ws)}
        onOpenCalculator={openCalculator}
        config={config}
        remaining={remaining}
      />

      {/* ── Main ────────────────────────────────── */}
      <main id="agent-main" tabIndex={-1} className="relative z-10 flex min-w-0 flex-1 flex-col">
        <header className="lg-edge-fade-top pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center gap-2 px-3 pb-4 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-4 sm:pt-3.5 lg:px-5">
          <button
            type="button"
            onClick={() => setNavOpen(true)}
            className={`lg-btn lg-btn-float pointer-events-auto grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-full text-white/90 hover:text-white md:hidden ${FOCUS}`}
            aria-label="Open menu"
            aria-controls="market-sidebar"
            aria-expanded={navOpen}
          >
            <Menu size={20} />
          </button>

          {workspace && (
            <button
              type="button"
              onClick={newMarket}
              title="Change market"
              className={`lg-btn lg-btn-float pointer-events-auto flex min-h-[44px] min-w-[44px] max-w-[140px] shrink items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-white/95 hover:text-white md:max-w-[110px] lg:max-w-[170px] xl:max-w-[185px] ${FOCUS}`}
            >
              <MapPin size={13} className="shrink-0 text-cyan-300" />
              <span className="truncate">{workspace.location}</span>
            </button>
          )}

          <AgentSegmentedControl agent={agent} onSelect={setAgent} className="pointer-events-auto mx-auto hidden sm:inline-flex" />

          {workspace && (
            <button
              type="button"
              onClick={() => setDeskOpen(o => !o)}
              aria-expanded={deskOpen}
              aria-controls="deal-desk"
              className={`lg-btn lg-btn-float pointer-events-auto ml-auto flex min-h-[44px] min-w-[44px] shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-white/90 hover:text-white sm:ml-0 xl:hidden ${FOCUS}`}
            >
              <PanelRight size={16} />
              <span>Deal desk</span>
            </button>
          )}
        </header>

        <div className={`relative z-10 min-h-0 flex-1 overflow-y-auto scroll-pt-[calc(5.25rem+env(safe-area-inset-top))] sm:scroll-pt-[calc(6.5rem+env(safe-area-inset-top))] ${workspace ? 'scroll-pb-[calc(20.5rem+env(safe-area-inset-bottom))] sm:scroll-pb-[calc(15.5rem+env(safe-area-inset-bottom))]' : 'scroll-pb-[calc(7.5rem+env(safe-area-inset-bottom))] sm:scroll-pb-8'}`}>
          <div className="mx-auto w-full max-w-3xl px-4 pt-[calc(4.75rem+env(safe-area-inset-top))] sm:px-6 sm:pt-[calc(6rem+env(safe-area-inset-top))]">
            {!workspace && !loadingWorkspace && (
              <MarketPickerHero
                draftLocation={draftLocation}
                onDraftLocationChange={setDraftLocation}
                onSubmit={openMarket}
              />
            )}

            {loadingWorkspace && (
              <div className="flex min-h-[55vh] items-center justify-center" role="status">
                <Loader2 className="size-6 animate-spin text-cyan-400 motion-reduce:animate-none" />
                <span className="sr-only">Loading market</span>
              </div>
            )}

            {workspace && !loadingWorkspace && blocked && (
              <div role="status" className="lg-surface-teal mt-6 flex flex-col gap-3 rounded-2xl px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-[14px] leading-[1.5]">
                  <p className="font-semibold text-white">{config?.enabled ? 'Research needs an active trial or plan' : 'Research is not available yet'}</p>
                  <p className="mt-0.5 text-white/80">
                    {config?.enabled
                      ? 'You can still open markets, review saved research and run the numbers. Start a free trial to run new research.'
                      : 'You can still review saved research and run the numbers.'}
                  </p>
                </div>
                {config?.enabled && (
                  <Link to="/pricing" className={`inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full bg-cyan-500 px-5 text-[14px] font-semibold text-black shadow-[0_4px_20px_-4px_rgba(0,196,200,0.5),inset_0_1px_0_rgba(255,255,255,0.45)] transition-colors hover:bg-cyan-400 ${FOCUS}`}>
                    Start free trial
                  </Link>
                )}
              </div>
            )}

            {workspace && !loadingWorkspace && runs.length === 0 && !pending && (
              <WorkspaceEmptyHero
                workspace={workspace}
                agent={agent}
                canRun={canRun}
                onSelectStarter={prompt => void run(prompt, agent, 'starter')}
              />
            )}

            {runs.length > 0 && (
              <ol className="mt-5 space-y-10" aria-label="Research history">
                {runs.map(r => (
                  <li key={r.run_id}>
                    <RunView
                      run={r}
                      busy={!canRun}
                      saved={saved}
                      onSave={saveLead}
                      onPipeline={o => void addToPipeline({ ...o, source_url: o.source_url })}
                      onAnalyze={analyze}
                      onCalculator={o => openCalculator(o.address, o.price)}
                      onFollowUp={rec => void run(rec.question, rec.agent, 'follow_up', rec.candidate_address ?? undefined)}
                    />
                  </li>
                ))}
              </ol>
            )}

            {pending && (
              <PendingRunCard
                agent={pending.agent}
                question={pending.question}
                location={workspace?.location}
                onCancel={cancel}
              />
            )}

            {error && (
              <div role="alert" className="lg-surface mt-6 flex items-start gap-2.5 rounded-2xl !border-white/50 px-4 py-3 text-[14px] leading-[1.5] text-white">
                <AlertTriangle size={16} className="mt-0.5 shrink-0 text-white" />
                <span>{error}</span>
              </div>
            )}

            {runs.length > 0 && nextSteps.length > 0 && !pending && !blocked && (
              <section aria-labelledby="next-steps" className="mt-8">
                <h2 id="next-steps" className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-white/75">
                  {followUps.length ? 'Suggested next steps' : `Try one of these in ${workspace?.location ?? 'this market'}`}
                </h2>
                <div className="flex flex-wrap gap-2">
                  {nextSteps.map(rec => (
                    <button
                      key={rec.question}
                      type="button"
                      disabled={!canRun}
                      onClick={() => void run(rec.question, rec.agent, 'follow_up', rec.candidate_address ?? undefined)}
                      title={rec.basis || rec.question}
                      className={`lg-btn inline-flex min-h-[44px] items-center gap-2 rounded-full px-3.5 py-2 text-left text-[13px] font-medium text-white/95 hover:text-white disabled:cursor-not-allowed disabled:text-white/65 ${FOCUS}`}
                    >
                      <span className="shrink-0 whitespace-nowrap rounded-full bg-cyan-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.04em] text-cyan-200 ring-1 ring-inset ring-cyan-300/40">
                        {AGENT_DETAILS[rec.agent].short}
                      </span>
                      <span>{rec.label}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            <div ref={bottomRef} className={workspace ? 'h-[calc(20.5rem+env(safe-area-inset-bottom))] sm:h-[calc(15.5rem+env(safe-area-inset-bottom))]' : 'h-[calc(7.5rem+env(safe-area-inset-bottom))] sm:h-12'} />
          </div>
        </div>

        <div className={`lg-edge-fade-bottom pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col items-center gap-2.5 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-5 sm:px-6 sm:pb-[max(1.25rem,env(safe-area-inset-bottom))] ${!workspace ? 'sm:hidden' : ''}`}>
          <div className="pointer-events-auto flex w-full justify-center sm:hidden">
            <AgentSegmentedControl agent={agent} onSelect={setAgent} className="inline-flex max-w-full" />
          </div>
          {workspace && (
            <WorkspaceComposer
              workspace={workspace}
              agent={agent}
              onSelectAgent={setAgent}
              question={question}
              onQuestionChange={setQuestion}
              onSubmit={() => void run(question, agent, 'custom')}
              composerRef={composerRef}
              blocked={blocked}
              canRun={canRun}
              subjectAddress={subject.address}
            />
          )}
        </div>
      </main>

      {workspace && (
        <DealDesk
          workspace={workspace}
          agent={agent}
          deskOpen={deskOpen}
          onCloseDesk={() => setDeskOpen(false)}
          subject={subject}
          saved={saved}
          onSaveContext={patch => void updateContext(patch)}
          onOpenCalculator={openCalculator}
          onAddToPipeline={l => void addToPipeline(l)}
          onRemoveLead={l => void removeLead(l)}
        />
      )}
    </div>
  );
}
