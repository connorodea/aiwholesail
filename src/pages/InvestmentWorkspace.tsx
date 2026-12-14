import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownRight, ArrowRight, ArrowUpRight, Coins, House, Loader2, MapPin, Search, TrendingUp, X } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { DashboardNav } from '@/components/DashboardNav';
import InvestmentWorksheet from '@/components/InvestmentWorksheet';
import { useAuth } from '@/contexts/AuthContext';
import { AGENT_DETAILS, requestInvestmentResearch, type InvestmentAgent, type Opportunity, type Recommendation, type ResearchResult } from '@/lib/investment-research';

const agents = Object.keys(AGENT_DETAILS) as InvestmentAgent[];
const icons = { flip: House, wholesale: Coins, market: TrendingUp };
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const toolLinks = {
  flip: ['/tools/arv-calculator', 'ARV calculator'],
  wholesale: ['/tools/wholesale-deal-calculator', 'Wholesale deal calculator'],
  market: ['/markets', 'Market guides'],
} as const;

type Turn = { question: string; result: ResearchResult };
const inputClass = 'w-full rounded-xl border border-border bg-background px-3.5 py-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-cyan-500/60';

// Keep active research scoped to the authenticated account in memory. Remount
// on account changes so one user's context cannot survive sign-out/sign-in.
export default function InvestmentWorkspace() {
  const { user } = useAuth();
  return <Workspace key={user?.id ?? 'anonymous'} />;
}

function Workspace() {
  const [agent, setAgent] = useState<InvestmentAgent>('flip');
  const [draftLocation, setDraftLocation] = useState('');
  const [location, setLocation] = useState('');
  const [criteria, setCriteria] = useState('');
  const [property, setProperty] = useState('');
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const activeRequest = useRef<AbortController | null>(null);
  const resultRef = useRef<HTMLElement>(null);
  const details = AGENT_DETAILS[agent];
  const last = turns[turns.length - 1];
  const current = [...turns].reverse().find(t => t.result.agent === agent);

  useEffect(() => () => { activeRequest.current?.abort(); }, []);

  function applyLocation(event: FormEvent) {
    event.preventDefault();
    const next = draftLocation.trim();
    if (!next || next === location) return;
    activeRequest.current?.abort();
    activeRequest.current = null;
    setBusy(false); setPending(''); setError('');
    setLocation(next); setProperty(''); setTurns([]); setQuestion('');
  }

  function stop() {
    activeRequest.current?.abort(); activeRequest.current = null;
    setBusy(false); setPending('');
  }

  async function run(prompt: string, target: InvestmentAgent = agent, selectedProperty = property) {
    const text = prompt.trim();
    if (!location || draftLocation.trim() !== location || !text || activeRequest.current) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    setAgent(target); setError(''); setPending(text); setBusy(true); setQuestion('');
    // Shared context across all three agents, but bounded to avoid token growth.
    const context = turns.slice(-3).map(t => `${t.result.agent}: ${t.question}\n${t.result.answer}`).join('\n').slice(-2400);
    try {
      const result = await requestInvestmentResearch({ agent: target, location, question: text, criteria, property: selectedProperty, context }, controller.signal);
      if (activeRequest.current !== controller || controller.signal.aborted) return;
      setTurns(previous => [...previous, { question: text, result }].slice(-20));
      requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    } catch (err) {
      if (activeRequest.current === controller && !controller.signal.aborted) {
        setError(err instanceof Error ? err.message : 'Research failed. Please try again.');
        setQuestion(text);
      }
    } finally {
      if (activeRequest.current === controller) { activeRequest.current = null; setBusy(false); setPending(''); }
    }
  }

  function investigate(deal: Opportunity, target: InvestmentAgent) {
    setProperty(deal.address);
    void run(`Investigate ${deal.address} using reliable public sources. Recheck listing availability, asking price and relevant ${AGENT_DETAILS[target].name} evidence. Identify unknowns.`, target, deal.address);
  }
  const recommendations: Recommendation[] = current?.result.recommendations ?? [];
  const marketReady = Boolean(location && draftLocation.trim() === location);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <DashboardNav />
      <main className="mx-auto max-w-6xl px-4 pb-16 pt-24 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm font-medium text-muted-foreground">Investment workspace</p>
          <Link to="/app/search" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">Legacy property search <ArrowUpRight size={15}/></Link>
        </div>
        <h1 className="mt-5 max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">Where are you investing next?</h1>
        <form onSubmit={applyLocation} className="mt-7 flex flex-col gap-2 sm:flex-row">
          <label className="sr-only" htmlFor="investment-location">City, state, ZIP or property address</label>
          <div className="relative flex-1"><MapPin className="absolute left-4 top-3.5 size-5 text-muted-foreground" />
            <input id="investment-location" maxLength={160} value={draftLocation} onChange={e => setDraftLocation(e.target.value)} className={`${inputClass} pl-12`} placeholder="City, state, ZIP code or property address" required />
          </div>
          <button type="submit" disabled={!draftLocation.trim() || location === draftLocation.trim()} className="inline-flex items-center justify-center gap-2 rounded-xl bg-foreground px-6 py-3 text-sm font-semibold text-background disabled:opacity-40">Set market <ArrowRight size={16}/></button>
        </form>
        {location && <p className="mt-2 text-xs text-muted-foreground">Active market: <strong className="text-foreground">{location}</strong>{!marketReady && ' · Apply the new market before researching.'}</p>}

        <div className="mt-8 grid gap-3 sm:grid-cols-3" role="group" aria-label="Investment agents">
          {agents.map(id => { const Icon = icons[id]; return <button key={id} type="button" aria-pressed={id === agent} onClick={() => setAgent(id)} disabled={busy} className={`rounded-2xl border p-5 text-left transition disabled:opacity-60 ${id === agent ? 'border-cyan-500 bg-cyan-500/10 ring-1 ring-cyan-500/40' : 'border-border bg-card hover:border-cyan-500/60'}`}>
            <Icon className="mb-4 size-6"/><span className="block text-lg font-semibold">{AGENT_DETAILS[id].name}</span><span className="mt-1 block text-sm leading-relaxed text-muted-foreground">{AGENT_DETAILS[id].description}</span>
          </button>; })}
        </div>
        <div className="mt-9 grid gap-8 lg:grid-cols-[minmax(0,1fr)_300px]">
          <section className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-semibold tracking-tight">Recommended research{location ? ` in ${location}` : ''}</h2></div>
            {recommendations.length > 0 && <div className="mt-3 grid gap-3 sm:grid-cols-2">{recommendations.map(rec => <button key={rec.question} type="button" onClick={() => void run(rec.question, rec.agent)} disabled={busy || !marketReady} className="group rounded-xl border border-cyan-500/40 bg-cyan-500/5 p-4 text-left disabled:opacity-50 hover:bg-cyan-500/10"><span className="flex justify-between gap-3 text-sm font-semibold">{rec.label}<ArrowUpRight size={16} className="shrink-0"/></span><span className="mt-2 block text-xs text-muted-foreground">{AGENT_DETAILS[rec.agent].name} · Based on previous research</span></button>)}</div>}
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {details.actions.map(([label, prompt]) => <button key={label} type="button" disabled={busy || !marketReady} onClick={() => void run(prompt)} className="group flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 text-left text-sm font-medium hover:border-cyan-500/60 disabled:opacity-50"><span>{label}</span><ArrowUpRight size={16} className="shrink-0 text-muted-foreground group-hover:text-cyan-500"/></button>)}
            </div>
            <form className="mt-5 rounded-2xl border border-border bg-card p-3" onSubmit={e => { e.preventDefault(); void run(question); }}>
              <label htmlFor="investment-question" className="sr-only">Ask the {details.name} agent</label>
              <textarea id="investment-question" className="min-h-[84px] w-full resize-y bg-transparent p-2 text-sm outline-none placeholder:text-muted-foreground" maxLength={1200} placeholder={`Ask your ${details.name.toLowerCase()} agent a question…`} value={question} onChange={e => setQuestion(e.target.value)} />
              <div className="flex flex-wrap items-center justify-between gap-2 px-2"><p className="text-xs text-muted-foreground">Research uses web sources. Each new request uses one research allowance.</p><button disabled={busy || !marketReady || !question.trim()} type="submit" className="flex items-center gap-2 rounded-lg bg-foreground px-4 py-2 text-sm font-semibold text-background disabled:opacity-40"><Search size={15}/> Research</button></div>
            </form>
            {busy && <div role="status" className="mt-5 flex items-start gap-3 rounded-xl border border-border p-4"><Loader2 className="mt-0.5 size-5 shrink-0 animate-spin text-cyan-500"/><div className="flex-1"><p className="font-medium">Researching {location}</p><p className="mt-1 text-sm text-muted-foreground">{pending}</p></div><button onClick={stop} type="button" className="text-sm underline">Cancel</button></div>}
            {error && <div role="alert" className="mt-5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-foreground">{error}</div>}
            <div className="space-y-6">
              {turns.map((turn, index) => <article ref={index === turns.length - 1 ? resultRef : undefined} key={`${index}-${turn.result.researched_at}`} className="scroll-mt-24 mt-6 rounded-2xl border border-border bg-card p-5 sm:p-6">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><span className="font-semibold text-cyan-600 dark:text-cyan-400">{AGENT_DETAILS[turn.result.agent].name}</span><span>· {turn.result.location}</span><span>· {new Date(turn.result.researched_at).toLocaleString()}</span>{turn.result.cached && <span>· Cached research</span>}</div>
                <h3 className="mt-3 text-lg font-semibold">{turn.question}</h3>
                <div className="prose prose-sm mt-4 max-w-none text-foreground dark:prose-invert prose-headings:text-foreground prose-strong:text-foreground prose-p:text-foreground">
                  <ReactMarkdown skipHtml components={{ a: ({ children }) => <span>{children}</span>, img: () => null }}>{turn.result.answer}</ReactMarkdown>
                </div>
                {turn.result.opportunities.length > 0 && <section className="mt-6 space-y-3"><h4 className="text-sm font-semibold">Property leads to verify</h4><p className="text-xs text-muted-foreground">Web-discovered leads; availability, valuation and condition are not independently verified.</p>{turn.result.opportunities.map((item, idx) => <div key={`${item.source_url}-${idx}`} className="rounded-xl border border-border p-4"><div className="flex flex-wrap justify-between gap-2"><strong>{item.address}</strong><span>{item.price == null ? 'Price unknown' : money.format(item.price)}</span></div><p className="mt-2 text-sm text-muted-foreground">{item.reasoning}</p><p className="mt-1 text-xs text-muted-foreground">Observed: {item.observation_date}</p><div className="mt-3 flex flex-wrap items-center gap-3 text-xs"><a href={item.source_url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 underline">View source <ArrowUpRight size={12}/></a>{(['flip','wholesale','market'] as InvestmentAgent[]).map(target => <button key={target} disabled={busy || !marketReady} onClick={() => investigate(item,target)} className="rounded-md border border-border px-2 py-1 hover:border-cyan-500 disabled:opacity-50">{AGENT_DETAILS[target].name} <ArrowRight className="inline size-3"/></button>)}</div></div>)}</section>}
                <details className="mt-6 border-t border-border pt-4" open={index === turns.length - 1}><summary className="cursor-pointer text-sm font-semibold">Web sources ({turn.result.sources.length})</summary><ul className="mt-3 space-y-2 text-sm">{turn.result.sources.map(source => <li key={source.url}><a href={source.url} target="_blank" rel="noopener noreferrer" className="break-words underline decoration-muted-foreground underline-offset-2">{source.title} <ArrowUpRight className="inline size-3"/></a>{source.date && <span className="ml-2 text-xs text-muted-foreground">{source.date}</span>}</li>)}</ul></details>
              </article>)}
            </div>
          </section>
          <aside className="space-y-5">
            <section className="rounded-2xl border border-border bg-card p-5"><h2 className="text-base font-semibold">Investment context</h2><p className="mt-1 text-xs leading-relaxed text-muted-foreground">Shared by all three agents in this session.</p>
              <label className="mt-5 block text-xs font-medium" htmlFor="investment-criteria">Budget & criteria</label><textarea id="investment-criteria" value={criteria} maxLength={600} onChange={e => setCriteria(e.target.value)} className={`${inputClass} mt-2 min-h-[100px] resize-y`} placeholder="e.g. Under $120k, single-family, $30k target profit" />
              <label className="mt-4 block text-xs font-medium" htmlFor="investment-property">Property focus (optional)</label><div className="relative mt-2"><input id="investment-property" className={`${inputClass} pr-9`} maxLength={240} value={property} onChange={e => setProperty(e.target.value)} placeholder="Specific address"/>{property && <button type="button" onClick={() => setProperty('')} aria-label="Clear property" className="absolute right-3 top-3"><X size={16}/></button>}</div>
              <p className="mt-4 text-xs text-muted-foreground">Do not enter private or sensitive personal details. Research is sent to the search provider.</p>
              {last && <p className="mt-4 text-xs font-medium">{last.result.cached ? 'Cached result' : `${last.result.remaining_today} research requests remaining today`}</p>}
            </section>
            <div className={agent === 'market' ? 'hidden' : undefined}><InvestmentWorksheet agent={agent} key={location}/></div>
            <section className="rounded-2xl border border-border p-5"><h2 className="text-base font-semibold">Investment tools</h2><Link className="mt-4 flex items-center justify-between gap-2 text-sm underline underline-offset-2" to={toolLinks[agent][0]}>{toolLinks[agent][1]}<ArrowDownRight size={15}/></Link><Link to="/app/pipeline" className="mt-4 block text-sm underline underline-offset-2">Deal pipeline</Link><Link to="/app/favorites" className="mt-3 block text-sm underline underline-offset-2">Saved properties</Link></section>
            <p className="px-2 text-xs leading-relaxed text-muted-foreground">AI-assisted research is informational. Confirm property data, costs and legal requirements independently before making commitments.</p>
          </aside>
        </div>
      </main>
    </div>
  );
}
