import { useMemo, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Bot,
  CheckCircle2,
  Compass,
  DollarSign,
  Loader2,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { CitationChip } from "./CitationChip";
import { AgentArtifactCard } from "./AgentArtifactCard";
import { useAuth } from "@/contexts/AuthContext";
import { API_BASE_URL } from "@/lib/platform";
import {
  formatToolLabel,
  submitAgentFeedback,
  type AgentArtifact,
  type AgentEffortLevel,
  type CitationData,
  type RubricResult,
} from "@/lib/agent-stream";

export interface AgentMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  citations: CitationData[];
  toolEvents: string[];
  activeTool?: string | null;
  artifacts?: AgentArtifact[];
  rubric?: RubricResult | null;
  curiosityPrompts?: string[];
  modelUsed?: string | null;
  effort?: AgentEffortLevel;
  userPrompt?: string;
  status: "streaming" | "done" | "error";
  errorMessage?: string;
}

interface Props {
  msg: AgentMessage;
  sessionId?: string | null;
  onPrompt?: (prompt: string) => void;
}

function expandCollapsedPipeTableLine(line: string): string {
  const sepRegex = /\|\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|/;
  const sepMatch = sepRegex.exec(line);
  if (!sepMatch || sepMatch.index === undefined) return line;

  const sepStr = sepMatch[0].trim();
  const colCount = sepStr.split("|").slice(1, -1).length;
  if (colCount < 1) return line;
  const pipesPerRow = colCount + 1;

  const beforeSep = line.slice(0, sepMatch.index).trim();
  const afterSep = line.slice(sepMatch.index + sepMatch[0].length).trim();

  // Extract header row (last `pipesPerRow` pipes in `beforeSep`)
  const beforePipes: number[] = [];
  for (let i = 0; i < beforeSep.length; i++) {
    if (beforeSep[i] === "|") beforePipes.push(i);
  }
  if (beforePipes.length < pipesPerRow) return line;

  const headerStart = beforePipes[beforePipes.length - pipesPerRow];
  const prefixProse = beforeSep.slice(0, headerStart).trim();
  const headerRow = beforeSep.slice(headerStart).trim();

  // Extract body rows (`pipesPerRow` pipes per row) from `afterSep`
  const bodyRows: string[] = [];
  let cursor = 0;
  while (cursor < afterSep.length) {
    while (cursor < afterSep.length && /\s/.test(afterSep[cursor])) cursor++;
    if (cursor >= afterSep.length || afterSep[cursor] !== "|") break;

    let pipeCount = 0;
    let endIdx = -1;
    for (let j = cursor; j < afterSep.length; j++) {
      if (afterSep[j] === "|") {
        pipeCount++;
        if (pipeCount === pipesPerRow) {
          endIdx = j;
          break;
        }
      }
    }
    if (endIdx === -1) break;
    bodyRows.push(afterSep.slice(cursor, endIdx + 1).trim());
    cursor = endIdx + 1;
  }

  const trailingProse = afterSep.slice(cursor).trim();
  const tableBlock = [headerRow, sepStr, ...bodyRows].join("\n");

  return [prefixProse, tableBlock, trailingProse].filter(Boolean).join("\n\n");
}

/**
 * Repairs streaming/multi-turn Markdown artifacts (glued sentences across tool
 * turns, missing blank lines before headings/tables, and collapsed single-line
 * pipe tables) without altering fenced code blocks.
 */
export function normalizeAssistantMarkdown(raw: string): string {
  if (!raw) return "";
  const segments = raw.split(/(```[\s\S]*?```)/g);

  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg; // preserve fenced code blocks verbatim

      let s = seg;

      // 1. Insert paragraph break when sentence punctuation is glued directly to a capital word or bold heading
      s = s.replace(/([a-z0-9)"'])([.!?])([A-Z][a-z])/g, "$1$2\n\n$3");
      s = s.replace(/([a-z0-9)"'])([.!?])(\*\*[A-Z])/g, "$1$2\n\n$3");

      // 2. Ensure blank line before ATX headings (#, ##, ###) glued after text
      s = s.replace(/([.!?:)])\s*(#{1,6}\s+)/g, "$1\n\n$2");
      s = s.replace(/([^\n])\n(#{1,6}\s+)/g, "$1\n\n$2");

      // 3. Expand collapsed single-line pipe tables (e.g. `| Stage | Count | |---|---| | Lead | 2 |`)
      s = s
        .split("\n")
        .map((line) => (line.includes("|") && /-{2,}/.test(line) ? expandCollapsedPipeTableLine(line) : line))
        .join("\n");

      // 4. Ensure blank lines surround pipe tables so remark-gfm always parses them as <table>
      s = s.replace(/([^\n|][^\n]*)\n(\|[^\n]+\|\n\|\s*:?-{2,})/g, "$1\n\n$2");
      s = s.replace(/(\|[^\n]+\|)\n([^\n|\s][^\n]*)/g, "$1\n\n$2");

      return s;
    })
    .join("");
}

const MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h1 className="text-base lg:text-base !font-semibold text-white [.light_&]:text-slate-900 mt-4 mb-2 tracking-tight first:mt-0">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="text-[15px] lg:text-[15px] !font-semibold text-white [.light_&]:text-slate-900 mt-4 mb-2 pb-1 border-b border-white/[0.06] [.light_&]:border-slate-200 tracking-tight first:mt-0">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="text-sm lg:text-sm !font-semibold text-neutral-100 [.light_&]:text-slate-900 mt-3 mb-1 first:mt-0">
      {children}
    </h3>
  ),
  h4: ({ children }) => (
    <h4 className="text-[13.5px] !font-semibold text-neutral-200 [.light_&]:text-slate-800 mt-2.5 mb-1 first:mt-0">
      {children}
    </h4>
  ),
  p: ({ children }) => (
    <p className="text-[13.5px] leading-[1.65] text-neutral-200 [.light_&]:text-slate-700 my-2 first:mt-0 last:mb-0">
      {children}
    </p>
  ),
  ul: ({ children }) => (
    <ul className="my-2 pl-5 list-disc space-y-1 text-[13.5px] text-neutral-200 [.light_&]:text-slate-700">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="my-2 pl-5 list-decimal space-y-1.5 text-[13.5px] text-neutral-200 [.light_&]:text-slate-700">
      {children}
    </ol>
  ),
  li: ({ children }) => (
    <li className="leading-[1.6] pl-0.5 marker:text-cyan-400 [.light_&]:marker:text-cyan-600">
      {children}
    </li>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold text-white [.light_&]:text-slate-900">{children}</strong>
  ),
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-cyan-400 hover:text-cyan-300 [.light_&]:text-cyan-700 [.light_&]:hover:text-cyan-800 underline underline-offset-2 transition-colors"
    >
      {children}
    </a>
  ),
  hr: () => <hr className="my-3 border-neutral-800 [.light_&]:border-slate-200" />,
  blockquote: ({ children }) => (
    <blockquote className="my-2.5 border-l-2 border-cyan-500/50 [.light_&]:border-cyan-600/60 bg-cyan-500/[0.04] [.light_&]:bg-cyan-500/[0.06] pl-3 pr-2 py-1.5 rounded-r-lg text-xs text-neutral-300 [.light_&]:text-slate-700">
      {children}
    </blockquote>
  ),
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto rounded-xl border border-neutral-800 bg-neutral-950/70 [.light_&]:border-slate-200 [.light_&]:bg-white [.light_&]:shadow-sm">
      <table className="w-full text-xs text-left border-collapse">{children}</table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="bg-neutral-900/90 text-neutral-300 border-b border-neutral-800 [.light_&]:bg-slate-50 [.light_&]:text-slate-700 [.light_&]:border-slate-200">
      {children}
    </thead>
  ),
  tbody: ({ children }) => (
    <tbody className="divide-y divide-neutral-800/70 [.light_&]:divide-slate-200">{children}</tbody>
  ),
  tr: ({ children }) => (
    <tr className="hover:bg-white/[0.02] [.light_&]:hover:bg-slate-50/80 transition-colors">
      {children}
    </tr>
  ),
  th: ({ children }) => (
    <th className="px-3 py-2 font-semibold text-[11px] uppercase tracking-wider text-neutral-300 [.light_&]:text-slate-600">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="px-3 py-2 border-t border-neutral-800/70 text-neutral-200 [.light_&]:border-slate-200 [.light_&]:text-slate-700 align-top">
      {children}
    </td>
  ),
  pre: ({ children }) => (
    <pre className="my-2.5 p-3 overflow-x-auto rounded-xl bg-neutral-900 border border-neutral-800 text-xs text-cyan-200 [.light_&]:bg-slate-50 [.light_&]:border-slate-200 [.light_&]:text-cyan-900 font-mono leading-relaxed">
      {children}
    </pre>
  ),
  code: ({ className, children }) => {
    const rawText = String(children ?? "");
    const isBlock = Boolean(className?.includes("language-")) || rawText.includes("\n");
    if (isBlock) {
      return <code className="text-xs text-cyan-200 [.light_&]:text-cyan-900 font-mono">{children}</code>;
    }
    return (
      <code className="bg-neutral-900 border border-neutral-800 rounded px-1.5 py-0.5 text-xs text-cyan-300 [.light_&]:bg-slate-100 [.light_&]:border-slate-200 [.light_&]:text-cyan-800 font-mono">
        {children}
      </code>
    );
  },
};

export function AgentMessageStream({ msg, sessionId, onPrompt }: Props) {
  const { session } = useAuth();
  const [rated, setRated] = useState<string | null>(null);

  const groupedTools = useMemo(() => {
    const map = new Map<string, { name: string; count: number; lastIndex: number }>();
    msg.toolEvents.forEach((name, idx) => {
      const existing = map.get(name);
      if (existing) {
        existing.count += 1;
        existing.lastIndex = idx;
      } else {
        map.set(name, { name, count: 1, lastIndex: idx });
      }
    });
    return Array.from(map.values());
  }, [msg.toolEvents]);

  const normalizedMarkdown = useMemo(() => normalizeAssistantMarkdown(msg.text), [msg.text]);

  if (msg.role === "user") {
    return (
      <div className="flex justify-end mb-4">
        <div className="max-w-[82%] rounded-2xl bg-cyan-500/15 border border-cyan-500/30 [.light_&]:bg-cyan-500/10 [.light_&]:border-cyan-600/30 px-4 py-2.5 text-sm text-neutral-100 [.light_&]:text-slate-900 whitespace-pre-wrap leading-relaxed">
          {msg.text}
        </div>
      </div>
    );
  }

  const artifacts = msg.artifacts || [];

  const handleFeedback = async (rating: "up" | "down" | "deal_closed") => {
    if (!session?.access_token || rated) return;
    setRated(rating);
    try {
      await submitAgentFeedback(API_BASE_URL, session.access_token, {
        session_id: sessionId || null,
        prompt_text: msg.userPrompt,
        response_text: msg.text,
        effort_level: msg.effort || "balanced",
        model_used: msg.modelUsed || null,
        tools_invoked: msg.toolEvents,
        rubric_score: msg.rubric?.overall_score,
        user_rating: rating,
      });
      toast.success(
        rating === "down"
          ? "Logged to Regression Eval Queue"
          : rating === "deal_closed"
          ? "Logged high-reward deal trajectory!"
          : "Reinforcement feedback recorded"
      );
    } catch {
      /* non-fatal */
    }
  };

  return (
    <div className="flex justify-start mb-6 gap-3">
      <div className="hidden sm:flex h-7 w-7 rounded-lg bg-cyan-500/15 border border-cyan-500/30 [.light_&]:bg-cyan-500/10 [.light_&]:border-cyan-600/30 items-center justify-center shrink-0 mt-0.5">
        <Sparkles className="h-3.5 w-3.5 text-cyan-400 [.light_&]:text-cyan-700" />
      </div>

      <div className="flex-1 min-w-0 max-w-[96%] space-y-2.5">
        {/* Multi-Agent & Tool Execution Trace (deduplicated with ×N count) */}
        {groupedTools.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {groupedTools.map(({ name, count, lastIndex }) => {
              const { label, isSubagent } = formatToolLabel(name);
              const isRunning =
                msg.status === "streaming" &&
                msg.activeTool === name &&
                lastIndex === msg.toolEvents.length - 1;
              return (
                <span
                  key={name}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                    isSubagent
                      ? "bg-cyan-500/10 border-cyan-500/30 text-cyan-300 [.light_&]:border-cyan-600/30 [.light_&]:text-cyan-800"
                      : "bg-neutral-900 border-neutral-800 text-neutral-300 [.light_&]:bg-slate-100 [.light_&]:border-slate-200 [.light_&]:text-slate-700"
                  }`}
                >
                  {isRunning ? (
                    <Loader2 className="h-3 w-3 animate-spin text-cyan-400 [.light_&]:text-cyan-700" />
                  ) : isSubagent ? (
                    <Bot className="h-3 w-3 text-cyan-400 [.light_&]:text-cyan-700" />
                  ) : (
                    <Wrench className="h-3 w-3 text-neutral-400 [.light_&]:text-slate-500" />
                  )}
                  <span>
                    {label}
                    {count > 1 ? ` ×${count}` : ""}
                  </span>
                  {!isRunning && (
                    <CheckCircle2 className="h-3 w-3 text-emerald-400/80 [.light_&]:text-emerald-600" />
                  )}
                </span>
              );
            })}
          </div>
        )}

        {/* Interactive Generative Real Estate Artifacts */}
        {artifacts.length > 0 && (
          <div className="space-y-2">
            {artifacts.map((art) => (
              <AgentArtifactCard key={art.id} artifact={art} onPrompt={onPrompt} />
            ))}
          </div>
        )}

        {/* Streamed Assistant Markdown Narrative */}
        {(msg.text || msg.status === "streaming") && (
          <div className="min-w-0 max-w-none break-words text-[13.5px] leading-[1.65] text-neutral-200 [.light_&]:text-slate-700">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={MARKDOWN_COMPONENTS}>
              {normalizedMarkdown}
            </ReactMarkdown>
            {msg.citations.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1">
                {msg.citations.map((c, i) => (
                  <CitationChip key={`${msg.id}-cite-${i}`} index={i + 1} citation={c} />
                ))}
              </div>
            )}
            {msg.status === "streaming" && (
              <span className="inline-block w-2 h-4 bg-cyan-400 [.light_&]:bg-cyan-600 align-middle ml-1 animate-pulse rounded-sm" />
            )}
          </div>
        )}

        {msg.status === "error" && (
          <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300 [.light_&]:bg-rose-50 [.light_&]:border-rose-200 [.light_&]:text-rose-700">
            Error: {msg.errorMessage || "unknown"}
          </div>
        )}

        {/* Verifiable Rubric Score + Reinforcement Learning Feedback Bar */}
        {msg.status === "done" && (msg.text || artifacts.length > 0) && (
          <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500 [.light_&]:text-slate-500">
            <div className="flex flex-wrap items-center gap-2">
              {msg.rubric && (
                <span
                  title={`Tool Grounding ${Math.round(msg.rubric.breakdown.tool_grounding * 100)}% · Math Verifiability ${Math.round(msg.rubric.breakdown.math_verifiability * 100)}% · Citations ${Math.round(msg.rubric.breakdown.citation_fidelity * 100)}%`}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium border ${
                    msg.rubric.overall_score >= 85
                      ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/25 [.light_&]:bg-emerald-50 [.light_&]:text-emerald-700 [.light_&]:border-emerald-200"
                      : "bg-amber-500/10 text-amber-300 border-amber-500/25 [.light_&]:bg-amber-50 [.light_&]:text-amber-700 [.light_&]:border-amber-200"
                  }`}
                >
                  <ShieldCheck className="h-3 w-3" />
                  {msg.rubric.overall_score}% Verifiable Rubric
                </span>
              )}
              {msg.modelUsed && (
                <span className="font-mono text-[10px] text-neutral-500 [.light_&]:text-slate-500">
                  {msg.modelUsed}
                </span>
              )}
              {msg.citations.length > 0 && (
                <span>
                  · {msg.citations.length} source{msg.citations.length === 1 ? "" : "s"}
                </span>
              )}
            </div>

            {session?.access_token && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={Boolean(rated)}
                  onClick={() => void handleFeedback("up")}
                  className={`p-1 rounded hover:bg-neutral-800 [.light_&]:hover:bg-slate-100 transition-colors ${
                    rated === "up"
                      ? "text-emerald-400 [.light_&]:text-emerald-600"
                      : "text-neutral-500 hover:text-neutral-200 [.light_&]:text-slate-500 [.light_&]:hover:text-slate-900"
                  }`}
                  title="Helpful (Reinforcement +1)"
                >
                  <ThumbsUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={Boolean(rated)}
                  onClick={() => void handleFeedback("deal_closed")}
                  className={`p-1 rounded hover:bg-neutral-800 [.light_&]:hover:bg-slate-100 transition-colors ${
                    rated === "deal_closed"
                      ? "text-cyan-400 [.light_&]:text-cyan-700"
                      : "text-neutral-500 hover:text-cyan-300 [.light_&]:text-slate-500 [.light_&]:hover:text-cyan-700"
                  }`}
                  title="Actionable Deal Signal"
                >
                  <DollarSign className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={Boolean(rated)}
                  onClick={() => void handleFeedback("down")}
                  className={`p-1 rounded hover:bg-neutral-800 [.light_&]:hover:bg-slate-100 transition-colors ${
                    rated === "down"
                      ? "text-rose-400 [.light_&]:text-rose-600"
                      : "text-neutral-500 hover:text-rose-300 [.light_&]:text-slate-500 [.light_&]:hover:text-rose-600"
                  }`}
                  title="Flag as Regression Case"
                >
                  <ThumbsDown className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Continual Learning Curiosity Follow-Up Prompts */}
        {msg.status === "done" &&
          onPrompt &&
          Array.isArray(msg.curiosityPrompts) &&
          msg.curiosityPrompts.length > 0 && (
            <div className="pt-1 flex flex-wrap gap-1.5">
              {msg.curiosityPrompts.map((cp) => (
                <button
                  key={cp}
                  type="button"
                  onClick={() => onPrompt(cp)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] bg-neutral-900/80 hover:bg-neutral-800 text-neutral-300 hover:text-cyan-300 border border-neutral-800 hover:border-cyan-500/30 [.light_&]:bg-white [.light_&]:hover:bg-cyan-500/[0.08] [.light_&]:text-slate-700 [.light_&]:hover:text-cyan-800 [.light_&]:border-slate-200 [.light_&]:hover:border-cyan-600/35 [.light_&]:shadow-sm transition-colors text-left"
                >
                  <Compass className="h-3 w-3 text-cyan-400 [.light_&]:text-cyan-700 shrink-0" />
                  <span className="line-clamp-1">{cp}</span>
                </button>
              ))}
            </div>
          )}
      </div>
    </div>
  );
}
