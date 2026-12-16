import { useState } from 'react';
import { Link } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle, ArrowRight, Bookmark, BookmarkCheck, ExternalLink, KanbanSquare, Loader2, Square, Users,
} from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import {
  AGENT_DETAILS, AGENT_IDS, type InvestmentAgent, type Opportunity, type Recommendation, type ResearchRun, type SavedLead,
} from '@/lib/investment-research';
import { AgentOrb } from './AgentPrimitives';

const addressKey = (address: string) => address.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const PRICE_LABEL: Record<string, string> = {
  observed_asking_price: 'Observed asking price',
  recorded_sale_price: 'Recorded sale price (comp, not for sale)',
  other_reported_price: 'Reported price',
};
import { domain, FOCUS, usd } from './utils';

export function UserBubble({ agent, text }: { agent: InvestmentAgent; text: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[88%] rounded-3xl rounded-br-lg border border-white/[0.08] bg-white/[0.08] px-4 py-3 text-[15px] leading-[1.5] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] sm:max-w-[82%]">
        <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.05em] text-cyan-400">
          {AGENT_DETAILS[agent].name}
        </span>
        <span className="whitespace-pre-wrap">{text}</span>
      </div>
    </div>
  );
}

export function PendingRunCard({
  agent,
  question,
  location,
  onCancel,
}: {
  agent: InvestmentAgent;
  question: string;
  location?: string;
  onCancel: () => void;
}) {
  return (
    <div role="status" aria-live="polite" className="mt-8">
      <UserBubble agent={agent} text={question} />
      <div className="mt-5 flex items-start gap-3.5 rounded-2xl border border-cyan-500/25 bg-cyan-500/[0.045] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
        <Loader2 className="mt-0.5 size-5 shrink-0 animate-spin text-cyan-400 motion-reduce:animate-none" />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-medium text-white">Researching {location}…</p>
          <p className="mt-0.5 text-[13px] leading-[1.45] text-white/60">
            Searching public sources. This usually takes 20–60 seconds.
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.05] px-3 text-[13px] font-medium text-white/80 transition-colors hover:bg-white/[0.1] hover:text-white ${FOCUS}`}
        >
          <Square size={11} />
          <span>Stop</span>
        </button>
      </div>
    </div>
  );
}

type RunProps = {
  run: ResearchRun;
  busy: boolean;
  saved: SavedLead[];
  onSave: (o: Opportunity) => void;
  onPipeline: (o: Opportunity) => void;
  onAnalyze: (o: Opportunity, a: InvestmentAgent) => void;
  onCalculator: (o: Opportunity) => void;
  onFollowUp: (r: Recommendation) => void;
};

export function RunView({
  run,
  busy,
  saved,
  onSave,
  onPipeline,
  onAnalyze,
  onCalculator,
}: RunProps) {
  // Match saved leads by address so the same property shows Saved in every run.
  const savedKeys = new Set(saved.map((l) => addressKey(l.address)));
  const sourceById = new Map(run.sources.map((s) => [s.source_id, s]));

  return (
    <article aria-label={`${AGENT_DETAILS[run.agent].name} research`}>
      <UserBubble agent={run.agent} text={run.question} />
      <div className="mt-5 flex gap-3 sm:gap-3.5">
        <div className="pt-0.5">
          <AgentOrb size="sm" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-white/60">
            <span className="font-semibold text-cyan-400">{AGENT_DETAILS[run.agent].name}</span>
            <span>· {run.location}</span>
            <time dateTime={run.researched_at}>· {new Date(run.researched_at).toLocaleString()}</time>
            {run.cached && (
              <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] text-white/60">
                Saved result (not re-run)
              </span>
            )}
          </div>

          {run.state === 'insufficient_evidence' && (
            <div className="mt-3.5 flex items-start gap-2.5 rounded-2xl border border-white/50 bg-white/[0.08] px-4 py-3 text-[14px] leading-[1.5] text-white">
              <AlertTriangle size={16} className="mt-0.5 shrink-0 text-white" />
              <span>
                No evidence found. Nothing below is a finding. Try a nearby ZIP code or a specific address.
              </span>
            </div>
          )}

          {/* Markdown response — airy Apple readability; links stay inert spans for safety */}
          <div className="mt-3.5 space-y-3 text-[15px] leading-[1.62] text-white/85">
            {/* Links inside model text are not vetted; only returned sources are clickable. */}
            <ReactMarkdown
              skipHtml
              remarkPlugins={[remarkGfm]}
              components={{
                a: ({ children }) => <span className="text-white">{children}</span>,
                img: () => null,
                h1: ({ children }) => (
                  <h2 className="pt-2 text-[19px] font-semibold tracking-[-0.015em] text-white">
                    {children}
                  </h2>
                ),
                h2: ({ children }) => (
                  <h3 className="pt-2 text-[17px] font-semibold tracking-[-0.015em] text-white">
                    {children}
                  </h3>
                ),
                h3: ({ children }) => (
                  <h4 className="pt-1.5 text-[15px] font-semibold text-white">{children}</h4>
                ),
                p: ({ children }) => <p className="leading-[1.62] text-white/85">{children}</p>,
                ul: ({ children }) => (
                  <ul className="list-disc space-y-1.5 pl-5 text-white/85 marker:text-white/60">
                    {children}
                  </ul>
                ),
                ol: ({ children, start }) => (
                  <ol start={start} className="list-decimal space-y-1.5 pl-5 text-white/85 marker:text-white/60">
                    {children}
                  </ol>
                ),
                li: ({ children }) => <li className="leading-[1.58]">{children}</li>,
                strong: ({ children }) => <strong className="font-semibold text-white">{children}</strong>,
                blockquote: ({ children }) => (
                  <blockquote className="border-l-2 border-white/[0.15] pl-3.5 text-white/70">
                    {children}
                  </blockquote>
                ),
                pre: ({ children }) => <pre className="whitespace-pre-wrap">{children}</pre>,
                code: ({ children }) => (
                  <code className="rounded-md bg-white/[0.07] px-1.5 py-0.5 text-[13px] text-white">
                    {children}
                  </code>
                ),
                hr: () => <hr className="my-4 border-white/[0.08]" />,
                table: ({ children }) => (
                  <div className="-mx-1 overflow-x-auto rounded-xl border border-white/[0.08]">
                    <table className="w-full min-w-[520px] border-collapse text-left text-[13px] tabular-nums">{children}</table>
                  </div>
                ),
                thead: ({ children }) => <thead className="bg-white/[0.04] text-white/70">{children}</thead>,
                th: ({ children }) => <th className="px-3 py-2 font-semibold">{children}</th>,
                td: ({ children }) => <td className="border-t border-white/[0.06] px-3 py-2 align-top text-white/85">{children}</td>,
              }}
            >
              {run.answer}
            </ReactMarkdown>
          </div>

          {run.warnings.map((w) => (
            <p key={w} className="mt-2.5 border-l-2 border-cyan-400 pl-3 text-[13px] text-white">
              {w}
            </p>
          ))}

          {/* Apple Wallet / Maps-style Property Lead Place Cards */}
          {run.opportunities.length > 0 && (
            <section className="mt-6" aria-label="Property leads">
              <h4 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-white/60">
                Property leads to verify ({run.opportunities.length})
              </h4>
              <div className="mt-2.5 grid gap-3">
                {run.opportunities.map((o) => {
                  const isSaved = savedKeys.has(addressKey(o.address));
                  return (
                    <div
                      key={o.candidate_id || o.address}
                      className="overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-colors hover:bg-white/[0.045]"
                    >
                      <div className="p-4 sm:p-5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 flex-auto basis-40">
                            <p className="break-words text-[16px] font-semibold leading-[1.3] tracking-[-0.015em] text-white">
                              {o.address}
                            </p>
                            <p className="mt-1 text-[12px] text-white/60">
                              Web lead · status unverified · observed {o.observation_date}
                            </p>
                          </div>
                          <div className="max-w-full text-left sm:text-right">
                            <p
                              className={`tabular-nums tracking-[-0.02em] ${
                                o.price == null
                                  ? 'text-[14px] font-medium text-white/60'
                                  : 'text-[20px] font-semibold leading-[1.15] text-white'
                              }`}
                            >
                              {o.price == null ? 'Price unknown' : usd(o.price)}
                            </p>
                            {o.price != null && (
                              <p className="mt-0.5 text-[11px] text-white/60">{PRICE_LABEL[o.price_kind] ?? 'Reported price'}</p>
                            )}
                          </div>
                        </div>

                        {o.reasoning && (
                          <p className="mt-3 text-[14px] leading-[1.55] text-white/75">{o.reasoning}</p>
                        )}

                        {o.source_ids.length > 0 && (
                          <div className="mt-3 flex flex-wrap items-center gap-1.5">
                            {o.source_ids
                              .map((id) => sourceById.get(id))
                              .filter(Boolean)
                              .map((s) => (
                                <a
                                  key={s!.source_id}
                                  href={s!.url}
                                  target="_blank"
                                  rel="noopener noreferrer nofollow"
                                  className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 text-[12px] text-white/70 transition-colors hover:border-white/[0.16] hover:bg-white/[0.08] hover:text-white ${FOCUS}`}
                                >
                                  <ExternalLink size={11} className="shrink-0 text-white/60" />
                                  <span>{domain(s!.url)}</span>
                                  {s!.date && <span className="text-white/60">· {s!.date}</span>}
                                </a>
                              ))}
                          </div>
                        )}
                      </div>

                      {/* Tinted Apple action bar */}
                      <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] bg-white/[0.015] px-4 py-3 text-[12px] sm:px-5">
                        <button
                          type="button"
                          onClick={() => onSave(o)}
                          disabled={isSaved || !o.candidate_id}
                          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white/[0.06] px-3 font-medium text-white/85 transition-colors hover:bg-white/[0.11] hover:text-white disabled:cursor-default disabled:bg-white/[0.04] disabled:text-white/60 ${FOCUS}`}
                        >
                          {isSaved ? (
                            <BookmarkCheck size={13} className="text-cyan-400" />
                          ) : (
                            <Bookmark size={13} className="text-white/60" />
                          )}
                          <span>{isSaved ? 'Saved' : 'Save lead'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onCalculator(o)}
                          className={`inline-flex min-h-[44px] items-center rounded-xl bg-white/[0.06] px-3 font-medium text-white/85 transition-colors hover:bg-white/[0.11] hover:text-white ${FOCUS}`}
                        >
                          Run numbers
                        </button>
                        <button
                          type="button"
                          onClick={() => onPipeline(o)}
                          className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white/[0.06] px-3 font-medium text-white/85 transition-colors hover:bg-white/[0.11] hover:text-white ${FOCUS}`}
                        >
                          <KanbanSquare size={13} className="text-white/60" />
                          <span>Pipeline</span>
                        </button>
                        {run.agent === 'wholesale' && <BuyerMatch opportunity={o} />}
                        <span className="flex flex-wrap gap-1.5 sm:ml-auto">
                          {AGENT_IDS.map((target) => (
                            <button
                              key={target}
                              type="button"
                              disabled={busy}
                              onClick={() => onAnalyze(o, target)}
                              className={`inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-cyan-500/[0.12] px-3 font-medium text-cyan-300 transition-colors hover:bg-cyan-500/[0.2] hover:text-cyan-200 disabled:bg-white/[0.05] disabled:text-white/60 ${FOCUS}`}
                            >
                              <span>{AGENT_DETAILS[target].short}</span>
                              <ArrowRight className="size-3" />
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
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              {run.unknowns.length > 0 && <InfoList title="Not verified yet" items={run.unknowns} />}
              {run.assumptions.length > 0 && <InfoList title="Assumptions" items={run.assumptions} />}
            </div>
          )}

          {run.sources.length > 0 && (
            <details className="mt-5 rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4">
              <summary className={`min-h-11 cursor-pointer py-3 text-[13px] font-medium text-white/60 hover:text-white/85 ${FOCUS}`}>
                Sources ({run.sources.length}) · retrieved {new Date(run.researched_at).toLocaleDateString()}
              </summary>
              <ol className="mt-3 space-y-2 border-t border-white/[0.06] pt-3 text-[13px]">
                {run.sources.map((s) => (
                  <li key={s.url} className="flex flex-wrap items-baseline gap-x-2.5">
                    <span className="tabular-nums text-[12px] text-white/60">{s.source_id}</span>
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className={`inline-flex min-h-11 min-w-11 flex-1 basis-28 items-center text-white/80 underline decoration-white/20 underline-offset-2 transition-colors hover:text-white hover:decoration-white/50 ${FOCUS}`}
                    >
                      {s.title}
                    </a>
                    <span className="ml-auto text-[12px] tabular-nums text-white/60">
                      {s.date || 'date unknown'}
                    </span>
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
  return (
    <div className="rounded-2xl border border-white/[0.07] bg-white/[0.025] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
      <h5 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-white/60">{title}</h5>
      <ul className="mt-2 list-disc space-y-1.5 pl-4 text-[13px] leading-[1.5] text-white/75 marker:text-white/60">
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  );
}

// Matches the lead against the user's own buyer list. No outreach is sent.
function BuyerMatch({ opportunity }: { opportunity: Opportunity }) {
  const [state, setState] = useState<'idle' | 'loading' | 'done'>('idle');
  const [matches, setMatches] = useState<{ name: string; score: number }[]>([]);

  async function match() {
    setState('loading');
    const res = await apiFetch<{ matches: { buyer: { name?: string }; matchScore: number }[] }>(
      '/api/buyers/match',
      {
        method: 'POST',
        body: JSON.stringify({ property: { address: opportunity.address, price: opportunity.price ?? 0 } }),
      },
    );
    const list = res.data?.matches ?? [];
    setMatches(
      list
        .filter((m) => m.matchScore > 0)
        .slice(0, 3)
        .map((m) => ({ name: m.buyer?.name || 'Buyer', score: m.matchScore })),
    );
    setState('done');
  }

  if (state === 'done') {
    return (
      <span className="self-center text-[12px] text-white/60">
        {matches.length ? (
          `Buyers: ${matches.map((m) => `${m.name} (${m.score})`).join(', ')}`
        ) : (
          <>
            No buyer matches ·{' '}
            <Link to="/app/buyers" className={`inline-flex min-h-11 items-center text-cyan-300 underline underline-offset-2 hover:text-cyan-200 ${FOCUS}`}>
              add buyers
            </Link>
          </>
        )}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={match}
      disabled={state === 'loading'}
      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white/[0.06] px-3 font-medium text-white/85 transition-colors hover:bg-white/[0.11] hover:text-white disabled:bg-white/[0.04] disabled:text-white/60 ${FOCUS}`}
    >
      {state === 'loading' ? (
        <Loader2 size={13} className="animate-spin motion-reduce:animate-none" />
      ) : (
        <Users size={13} className="text-white/60" />
      )}
      <span>Match buyers</span>
    </button>
  );
}
