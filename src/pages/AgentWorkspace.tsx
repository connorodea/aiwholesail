import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowUp,
  Bell,
  Bot,
  Brain,
  Briefcase,
  CheckCircle2,
  FileText,
  FlaskConical,
  Heart,
  History,
  KeyRound,
  LayoutGrid,
  Microscope,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Phone,
  Plus,
  Radar,
  RefreshCw,
  Scale,
  Sparkles,
  Square,
  Trash2,
  Users,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { DashboardNav } from "@/components/DashboardNav";
import { SEOHead } from "@/components/SEOHead";
import { useAuth } from "@/contexts/AuthContext";
import { tokenStorage } from "@/lib/api-client";
import { API_BASE_URL } from "@/lib/platform";
import {
  runAgent,
  fetchSessions,
  fetchSession,
  deleteSession,
  fetchAgentContextSummary,
  fetchAgentMonitors,
  fetchFrontierEvals,
  fetchProviderStatus,
  runAgentMonitorNow,
  savePerplexityApiKey,
  sweepDueAgentMonitors,
  type AgentContextSummary,
  type AgentEffortLevel,
  type AgentEvent,
  type AgentMonitorItem,
  type AgentProviderStatus,
  type ChatMessage,
  type ChatSessionSummary,
  type FrontierEvalReport,
} from "@/lib/agent-stream";
import { AgentMessageStream, type AgentMessage } from "@/components/agent/AgentMessageStream";
import { AgentQuickActions } from "@/components/agent/AgentQuickActions";
import {
  AgentAttachmentTray,
  AgentComposerAttachmentControls,
  buildPromptWithAttachments,
  ingestComposerFiles,
  type ComposerAttachment,
} from "@/components/agent/AgentWorkspaceAttachments";

const SUBAGENT_BADGES = [
  "Deal Hunter",
  "Comp Analyst",
  "Underwriting Matrix",
  "Seller Motivator",
  "Acquisitions & Skip Trace",
  "Cash Buyer Dispo",
  "PDF Contract Engine",
  "Research Scientist",
];

const EFFORT_OPTIONS: Array<{
  id: AgentEffortLevel;
  label: string;
  sub: string;
  icon: typeof Zap;
}> = [
  { id: "fast", label: "Fast", sub: "Perplexity Low · Instant", icon: Zap },
  { id: "balanced", label: "Balanced", sub: "Perplexity Medium + Specialists", icon: Scale },
  { id: "deep_research", label: "Research Scientist", sub: "Perplexity High · Deep Due Diligence", icon: Microscope },
];

const FOLLOWUP_SUGGESTIONS = [
  { label: "Review my Pipeline", prompt: "Show me a summary of my Deal Pipeline and tell me which leads I should follow up on first." },
  { label: "Pierce an LLC Owner", prompt: "How do I pierce the corporate veil on Cactus Equity Partners LLC in AZ and skip-trace the managing member?" },
  { label: "Save my Buy-Box Memory", prompt: "Remember in my investor memory: I target 3+ bed single-family houses in Phoenix AZ and Tampa FL with at least $15,000 assignment fees." },
  { label: "Proof of Funds PDF", prompt: "Generate a $300,000 Proof of Funds PDF letter for my offers." },
];

export default function AgentWorkspace() {
  const { user, session: authSession } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [effort, setEffort] = useState<AgentEffortLevel>("balanced");
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
  const [contextSummary, setContextSummary] = useState<AgentContextSummary | null>(null);
  const [monitors, setMonitors] = useState<AgentMonitorItem[]>([]);
  const [runningMonitorId, setRunningMonitorId] = useState<string | null>(null);
  const [sweepingMonitors, setSweepingMonitors] = useState(false);
  const [evalReport, setEvalReport] = useState<FrontierEvalReport | null>(null);
  const [evalRunning, setEvalRunning] = useState(false);
  const [providerStatus, setProviderStatus] = useState<AgentProviderStatus | null>(null);
  const [pplxPopoverOpen, setPplxPopoverOpen] = useState(false);
  const [pplxDrawerEdit, setPplxDrawerEdit] = useState(false);
  const [pplxKeyInput, setPplxKeyInput] = useState("");
  const [pplxSaving, setPplxSaving] = useState(false);
  const [busy, setBusy] = useState(false);

  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const dragDepthRef = useRef(0);
  const initialQueryHandledRef = useRef(false);

  const hasAuthSession = useCallback(
    () =>
      Boolean(
        user ||
          authSession?.access_token ||
          tokenStorage.getAccessToken() ||
          tokenStorage.getRefreshToken()
      ),
    [user, authSession?.access_token]
  );

  const refreshSidebarData = useCallback(() => {
    if (!hasAuthSession()) return;
    const token = authSession?.access_token || "";
    fetchSessions(API_BASE_URL, token, 30)
      .then(setSessions)
      .catch(() => {});
    fetchAgentContextSummary(API_BASE_URL, token)
      .then(setContextSummary)
      .catch(() => {});
    fetchProviderStatus(API_BASE_URL, token)
      .then(setProviderStatus)
      .catch(() => {});
    fetchAgentMonitors(API_BASE_URL, token)
      .then(setMonitors)
      .catch(() => {});
  }, [authSession?.access_token, hasAuthSession]);

  useEffect(() => {
    refreshSidebarData();
  }, [refreshSidebarData]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input]);

  const handleRunEvals = async () => {
    if (!hasAuthSession() || evalRunning) return;
    setEvalRunning(true);
    try {
      const report = await fetchFrontierEvals(API_BASE_URL, authSession?.access_token || "");
      setEvalReport(report);
      toast.success(`Frontier Evals: ${report.passed}/${report.total} passed (${report.pass_rate_pct}%)`);
    } catch (err) {
      toast.error((err as Error).message || "Eval suite failed");
    } finally {
      setEvalRunning(false);
    }
  };

  const handleRunMonitorNow = async (monitor: AgentMonitorItem) => {
    if (!hasAuthSession() || runningMonitorId) return;
    setRunningMonitorId(monitor.id);
    try {
      const res = await runAgentMonitorNow(
        API_BASE_URL,
        authSession?.access_token || "",
        monitor.id
      );
      if (Array.isArray(res.monitors) && res.monitors.length > 0) {
        setMonitors(res.monitors);
      } else {
        refreshSidebarData();
      }
      const changed = Boolean(res.run_result?.latest_run?.changed);
      toast.success(
        changed
          ? `Change detected on "${monitor.name}"`
          : `Checked "${monitor.name}" — snapshot up to date`
      );
    } catch (err) {
      toast.error((err as Error).message || "Monitor check failed");
    } finally {
      setRunningMonitorId(null);
    }
  };

  const handleSweepDueMonitors = async () => {
    if (!hasAuthSession() || sweepingMonitors) return;
    setSweepingMonitors(true);
    try {
      const res = await sweepDueAgentMonitors(API_BASE_URL, authSession?.access_token || "");
      if (Array.isArray(res.monitors)) {
        setMonitors(res.monitors);
      }
      toast.success(
        res.swept_count > 0
          ? `Swept ${res.swept_count} due monitor${res.swept_count === 1 ? "" : "s"}`
          : "All active monitors are up to date (0 due)"
      );
    } catch (err) {
      toast.error((err as Error).message || "Failed to sweep due monitors");
    } finally {
      setSweepingMonitors(false);
    }
  };

  const handleConnectPerplexity = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!hasAuthSession() || pplxSaving) return;
    const trimmed = pplxKeyInput.trim();
    if (!trimmed) {
      toast.error("Paste your Perplexity API key (pplx-...) first");
      return;
    }
    setPplxSaving(true);
    try {
      const updated = await savePerplexityApiKey(API_BASE_URL, authSession?.access_token || "", trimmed);
      setProviderStatus(updated);
      setPplxKeyInput("");
      setPplxPopoverOpen(false);
      setPplxDrawerEdit(false);
      toast.success("Perplexity API Connected — Agent API, Decisions API & Sonar Grounding live!");
    } catch (err) {
      toast.error((err as Error).message || "Failed to validate Perplexity API key");
    } finally {
      setPplxSaving(false);
    }
  };

  const loadHistorySession = useCallback(
    async (id: string) => {
      if (!hasAuthSession()) return;
      abortRef.current?.abort();
      try {
        const data = await fetchSession(API_BASE_URL, authSession?.access_token || "", id);
        const mapped: AgentMessage[] = data.messages.map((m) => ({
          id: m.id,
          role: m.role,
          text: m.content,
          citations: m.citations || [],
          toolEvents: m.tool_events || [],
          artifacts: m.artifacts || [],
          status: "done",
        }));
        setMessages(mapped);
        setSessionId(data.session.id);
      } catch {
        /* non-fatal */
      }
    },
    [authSession?.access_token, hasAuthSession]
  );

  const startNewChat = useCallback(() => {
    abortRef.current?.abort();
    setBusy(false);
    setMessages([]);
    setAttachments([]);
    setSessionId(null);
    setTimeout(() => inputRef.current?.focus(), 20);
  }, []);

  const stopStreaming = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
  }, []);

  const removeSession = useCallback(
    async (id: string) => {
      if (!hasAuthSession()) return;
      try {
        await deleteSession(API_BASE_URL, authSession?.access_token || "", id);
        setSessions((prev) => prev.filter((s) => s.id !== id));
        if (sessionId === id) startNewChat();
      } catch {
        /* non-fatal */
      }
    },
    [authSession?.access_token, hasAuthSession, sessionId, startNewChat]
  );

  const submitText = useCallback(
    async (raw: string) => {
      const q = raw.trim();
      if (!q || busy || !hasAuthSession()) return;
      setInput("");

      const userMsg: AgentMessage = {
        id: `u-${Date.now()}`,
        role: "user",
        text: q,
        citations: [],
        toolEvents: [],
        artifacts: [],
        status: "done",
      };
      const asstId = `a-${Date.now()}`;
      const asstMsg: AgentMessage = {
        id: asstId,
        role: "assistant",
        text: "",
        citations: [],
        toolEvents: [],
        activeTool: null,
        artifacts: [],
        rubric: null,
        curiosityPrompts: [],
        effort,
        userPrompt: q,
        status: "streaming",
      };

      setMessages((prev) => [...prev, userMsg, asstMsg]);
      setBusy(true);

      const ac = new AbortController();
      abortRef.current = ac;

      const history: ChatMessage[] = [...messages, userMsg]
        .filter((m) => m.status !== "error")
        .map((m) => ({ role: m.role, content: m.text }));

      const update = (mut: (m: AgentMessage) => AgentMessage) => {
        setMessages((prev) => prev.map((m) => (m.id === asstId ? mut(m) : m)));
      };

      const onEvent = (ev: AgentEvent) => {
        switch (ev.type) {
          case "session":
            if (!sessionId) setSessionId(ev.id);
            break;
          case "model_route":
            update((m) => ({ ...m, modelUsed: ev.model, effort: ev.effort }));
            break;
          case "text_start":
            update((m) => {
              if (m.text.length > 0 && !m.text.endsWith("\n\n")) {
                return { ...m, text: m.text.endsWith("\n") ? `${m.text}\n` : `${m.text}\n\n` };
              }
              return m;
            });
            break;
          case "text_delta":
            update((m) => ({ ...m, text: m.text + ev.delta }));
            break;
          case "tool_start":
            update((m) => ({
              ...m,
              toolEvents: [...m.toolEvents, ev.name],
              activeTool: ev.name,
            }));
            break;
          case "tool_end":
            update((m) => ({
              ...m,
              activeTool: m.activeTool === ev.name ? null : m.activeTool,
            }));
            break;
          case "artifact":
            update((m) => ({
              ...m,
              artifacts: [...(m.artifacts || []), ev.artifact],
            }));
            break;
          case "citation":
            update((m) => ({ ...m, citations: [...m.citations, ev.data] }));
            break;
          case "rubric":
            update((m) => ({ ...m, rubric: ev.rubric }));
            break;
          case "curiosity_prompts":
            update((m) => ({ ...m, curiosityPrompts: ev.prompts }));
            break;
          case "error":
            update((m) => ({ ...m, status: "error", errorMessage: ev.message, activeTool: null }));
            break;
          case "done":
            update((m) => (m.status === "error" ? m : { ...m, status: "done", activeTool: null }));
            refreshSidebarData();
            break;
          default:
            break;
        }
      };

      try {
        await runAgent({
          apiBaseUrl: API_BASE_URL,
          accessToken: authSession?.access_token || "",
          messages: history,
          sessionId: sessionId || undefined,
          effort,
          signal: ac.signal,
          onEvent,
        });
      } finally {
        setBusy(false);
        abortRef.current = null;
      }
    },
    [busy, messages, sessionId, effort, authSession?.access_token, hasAuthSession, refreshSidebarData]
  );

  useEffect(() => {
    if (initialQueryHandledRef.current || !hasAuthSession()) return;
    const sessParam = searchParams.get("session");
    const qParam = searchParams.get("q");
    if (sessParam) {
      initialQueryHandledRef.current = true;
      void loadHistorySession(sessParam);
      const next = new URLSearchParams(searchParams);
      next.delete("session");
      setSearchParams(next, { replace: true });
    } else if (qParam) {
      initialQueryHandledRef.current = true;
      const next = new URLSearchParams(searchParams);
      next.delete("q");
      setSearchParams(next, { replace: true });
      void submitText(qParam);
    }
  }, [hasAuthSession, searchParams, setSearchParams, loadHistorySession, submitText]);

  const handleComposerSubmit = useCallback(() => {
    if (busy || !hasAuthSession()) return;
    const composed = buildPromptWithAttachments(input, attachments);
    if (!composed) return;
    setAttachments([]);
    void submitText(composed);
  }, [busy, hasAuthSession, input, attachments, submitText]);

  const handleComposerDragEnter = (e: React.DragEvent) => {
    if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes("Files")) {
      e.preventDefault();
      dragDepthRef.current += 1;
      setIsDraggingFiles(true);
    }
  };

  const handleComposerDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes("Files")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    }
  };

  const handleComposerDragLeave = (e: React.DragEvent) => {
    if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes("Files")) {
      e.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDraggingFiles(false);
      }
    }
  };

  const handleComposerDrop = async (e: React.DragEvent) => {
    if (!e.dataTransfer?.files || e.dataTransfer.files.length === 0) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
    if (busy) return;

    try {
      const { added, warnings } = await ingestComposerFiles(e.dataTransfer.files, attachments);
      for (const w of warnings) {
        toast.error(w);
      }
      if (added.length > 0) {
        setAttachments((prev) => [...prev, ...added]);
        const first = added[0];
        if (first.kind === "csv_leads") {
          toast.success(
            `${first.filename} · ${first.items.length} ${
              first.items.length === 1 ? "row" : "rows"
            } ready for Batch LLC Enrichment`
          );
        } else if (first.kind === "inspection_doc") {
          toast.success(`Attached ${first.filename} · Inspection Scope`);
        }
      }
    } catch (err) {
      toast.error((err as Error).message || "Failed to read dropped file");
    }
  };

  const handlePickAction = useCallback(
    (prompt: string, autoSend: boolean) => {
      if (autoSend) {
        void submitText(prompt);
      } else {
        setInput(prompt);
        setTimeout(() => {
          inputRef.current?.focus();
          inputRef.current?.setSelectionRange(prompt.length, prompt.length);
        }, 15);
      }
    },
    [submitText]
  );

  const sessionArtifactsCount = useMemo(
    () => messages.reduce((acc, m) => acc + (m.artifacts?.length || 0), 0),
    [messages]
  );

  const activeMonitorsCount = useMemo(
    () => monitors.filter((m) => m.is_active).length,
    [monitors]
  );

  const dueMonitorsCount = useMemo(
    () => monitors.filter((m) => m.is_active && m.is_due).length,
    [monitors]
  );

  const hasChat = messages.length > 0;

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-[#08090a] text-white flex flex-col">
      <SEOHead
        title="AI Agent Command Center"
        description="Automated Real Estate Research Scientist & Multi-Agent Wholesaling OS."
        noIndex
      />
      <DashboardNav />

      <div className="pt-14 flex-1 flex w-full max-w-full h-[calc(100vh)] overflow-hidden">
        {/* ==================== LEFT SIDEBAR: THREADS & ROSTER ==================== */}
        {leftOpen && (
          <aside className="hidden md:flex w-60 lg:w-64 shrink-0 overflow-x-hidden border-r border-white/[0.06] bg-neutral-950/80 flex-col">
            <div className="p-3 border-b border-white/[0.06] flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={startNewChat}
                className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-neutral-950 transition-colors"
              >
                <Plus className="h-4 w-4" />
                New Deal Thread
              </button>
              <button
                type="button"
                onClick={() => setLeftOpen(false)}
                className="p-2 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-900"
                title="Collapse sidebar"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            </div>

            <div className="px-3.5 py-3 border-b border-white/[0.06]">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-cyan-400 font-semibold mb-2">
                <Bot className="h-3.5 w-3.5" /> 8 Active Specialist Agents
              </div>
              <div className="flex flex-wrap gap-1">
                {SUBAGENT_BADGES.map((b) => (
                  <span
                    key={b}
                    className="px-2 py-0.5 rounded-md text-[10px] bg-neutral-900 border border-neutral-800 text-neutral-300"
                  >
                    {b}
                  </span>
                ))}
              </div>
            </div>

            <div className="px-3.5 pt-3 pb-1.5 flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-neutral-500 font-semibold">
              <History className="h-3 w-3" /> Deal Threads ({sessions.length})
            </div>
            <div className="flex-1 overflow-y-auto px-2 pb-4 space-y-0.5">
              {sessions.length === 0 && (
                <div className="px-2 py-3 text-xs text-neutral-500">
                  Your deal analyses, skip traces, and contract threads save here automatically.
                </div>
              )}
              {sessions.map((s) => (
                <div
                  key={s.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => loadHistorySession(s.id)}
                  onKeyDown={(e) => e.key === "Enter" && loadHistorySession(s.id)}
                  className={`group flex items-start gap-2 rounded-lg px-2.5 py-2 cursor-pointer transition-colors ${
                    s.id === sessionId
                      ? "bg-cyan-500/15 border border-cyan-500/30 text-white"
                      : "hover:bg-neutral-900 text-neutral-300 border border-transparent"
                  }`}
                >
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-medium truncate">
                      {s.title || "Untitled deal thread"}
                    </div>
                    <div className="text-[10px] text-neutral-500 mt-0.5">
                      {s.message_count} messages
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void removeSession(s.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 p-1 rounded text-neutral-500 hover:text-rose-400 hover:bg-neutral-800 transition-all"
                    title="Delete thread"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </aside>
        )}

        {/* ==================== CENTER PANE: CONVERSATIONAL OS ==================== */}
        <main className="flex-1 flex flex-col min-w-0 overflow-x-hidden bg-[#08090a]">
          {/* Sub-header Toolbar */}
          <div className="h-11 px-3 sm:px-4 border-b border-white/[0.06] flex items-center justify-between gap-2 shrink-0 min-w-0">
            <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
              {!leftOpen && (
                <button
                  type="button"
                  onClick={() => setLeftOpen(true)}
                  className="hidden md:inline-flex shrink-0 p-1.5 rounded-md text-neutral-400 hover:text-white hover:bg-neutral-900"
                  title="Show threads"
                >
                  <PanelLeftOpen className="h-4 w-4" />
                </button>
              )}
              <div className="flex items-center gap-2 min-w-0 overflow-hidden">
                <span className="h-2 w-2 rounded-full bg-cyan-400 animate-pulse shrink-0" />
                <span className="text-xs font-semibold text-neutral-200 truncate">
                  Automated Real Estate Research Scientist
                </span>
                <span className="hidden 2xl:inline-block shrink-0 px-2 py-0.5 rounded-full text-[10px] bg-cyan-500/10 text-cyan-300 border border-cyan-500/20">
                  Best Quality for Any Cost
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setPplxPopoverOpen((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border whitespace-nowrap transition-colors ${
                  providerStatus?.perplexity_configured
                    ? "bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/30"
                    : "bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border-cyan-500/35"
                }`}
                title="Configure Perplexity Agent API, Decisions API & Sonar Web Grounding"
              >
                {providerStatus?.perplexity_configured ? (
                  <>
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" />
                    <span>Perplexity API Connected</span>
                    {providerStatus.key_hint && (
                      <span className="hidden 2xl:inline font-mono text-[10px] text-emerald-200/80">
                        ••••{providerStatus.key_hint}
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <KeyRound className="h-3 w-3 text-cyan-400 shrink-0" />
                    <span>Connect Perplexity API</span>
                  </>
                )}
              </button>
              <Link
                to="/app"
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-xs text-neutral-400 hover:text-white hover:bg-neutral-900 whitespace-nowrap transition-colors"
                title="Classic Search Grid"
              >
                <LayoutGrid className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden 2xl:inline">Classic Search Grid</span>
                <span className="hidden sm:inline 2xl:hidden">Grid</span>
              </Link>
              <button
                type="button"
                onClick={() => setRightOpen((v) => !v)}
                className="hidden xl:inline-flex shrink-0 p-1.5 rounded-md text-neutral-400 hover:text-white hover:bg-neutral-900"
                title="Toggle Deal Room & Memory"
              >
                {rightOpen ? <PanelRightClose className="h-4 w-4" /> : <PanelRightOpen className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {/* Inline Perplexity API Engine Popover Bar */}
          {pplxPopoverOpen && (
            <div className="px-4 py-3 border-b border-cyan-500/25 bg-neutral-950/95 shrink-0">
              <form
                onSubmit={handleConnectPerplexity}
                className="max-w-4xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <KeyRound className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                    <span>Perplexity API Engine</span>
                    {providerStatus?.perplexity_configured && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        <CheckCircle2 className="h-3 w-3" /> Active
                        {providerStatus.key_hint ? ` (••••${providerStatus.key_hint})` : ""}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-neutral-400 mt-0.5">
                    Powers Agent API (<span className="font-mono text-cyan-300">low/medium/high</span> effort), 6-question Decisions Browser Agent &amp; Sonar Web Grounding live with zero server restart.
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="password"
                    value={pplxKeyInput}
                    onChange={(e) => setPplxKeyInput(e.target.value)}
                    placeholder="pplx-..."
                    autoComplete="off"
                    className="w-52 sm:w-64 px-2.5 py-1.5 rounded-lg text-xs font-mono bg-neutral-900 border border-neutral-700 focus:border-cyan-500/60 text-white placeholder:text-neutral-500 outline-none"
                  />
                  <button
                    type="submit"
                    disabled={pplxSaving || !pplxKeyInput.trim()}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 disabled:bg-neutral-800 disabled:text-neutral-500 text-neutral-950 transition-colors"
                  >
                    {pplxSaving ? "Validating…" : "Connect Perplexity API"}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Scrollable Message & Artifact Stream */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
            <div className="max-w-4xl mx-auto">
              {!hasChat ? (
                <div className="py-6 sm:py-8 text-center">
                  <div className="inline-flex h-12 w-12 rounded-2xl bg-cyan-500/10 ring-1 ring-cyan-500/30 items-center justify-center mb-4">
                    <Sparkles className="h-6 w-6 text-cyan-400" />
                  </div>
                  <h1 className="text-3xl md:text-4xl font-medium tracking-tight text-white mb-2">
                    Your Autonomous Real Estate Scientist &amp; Deal OS
                  </h1>
                  <p className="text-sm sm:text-base text-neutral-400 max-w-2xl mx-auto mb-7 leading-relaxed font-light">
                    Multi-agent orchestration with Continual Investor Memory, Verifiable Deal Math Rubrics,
                    LLC Veil-Piercing Research, 5-Strategy Underwriting, Skip Tracing, Buyer Matching &amp; PDF Contracts.
                  </p>

                  <AgentQuickActions variant="full" onPick={handlePickAction} />

                  <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
                    {FOLLOWUP_SUGGESTIONS.map((s) => (
                      <button
                        key={s.label}
                        type="button"
                        onClick={() => void submitText(s.prompt)}
                        className="px-3 py-1.5 rounded-full text-xs bg-neutral-900/90 hover:bg-neutral-800 text-neutral-300 hover:text-white border border-neutral-800 transition-colors"
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  {messages.map((m) => (
                    <AgentMessageStream
                      key={m.id}
                      msg={m}
                      sessionId={sessionId}
                      onPrompt={(p) => void submitText(p)}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Composer Bar with Effort Selector + CSV / Inspection / Photo Attachment Tray */}
          <div className="border-t border-white/[0.06] bg-neutral-950/90 px-4 sm:px-6 py-3 shrink-0">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleComposerSubmit();
              }}
              onDragEnter={handleComposerDragEnter}
              onDragOver={handleComposerDragOver}
              onDragLeave={handleComposerDragLeave}
              onDrop={handleComposerDrop}
              className="max-w-4xl mx-auto"
            >
              {/* Effort Mode Selector + Attachment Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center gap-1 rounded-xl bg-neutral-900/90 border border-neutral-800 p-1">
                    {EFFORT_OPTIONS.map((opt) => {
                      const Icon = opt.icon;
                      const active = effort === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setEffort(opt.id)}
                          title={opt.sub}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-all ${
                            active
                              ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                              : "text-neutral-400 hover:text-neutral-200 border border-transparent"
                          }`}
                        >
                          <Icon className="h-3 w-3" />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <AgentComposerAttachmentControls
                    attachments={attachments}
                    onAddAttachments={(added) => setAttachments((prev) => [...prev, ...added])}
                    disabled={busy}
                  />
                </div>

                <span className="hidden xl:inline text-[11px] text-neutral-500">
                  {EFFORT_OPTIONS.find((o) => o.id === effort)?.sub}
                </span>
              </div>

              <AgentAttachmentTray
                attachments={attachments}
                onRemove={(id) => setAttachments((prev) => prev.filter((a) => a.id !== id))}
                onClearAll={() => setAttachments([])}
              />

              <div
                className={`rounded-2xl border transition-all px-4 py-2.5 flex items-end gap-3 shadow-lg shadow-black/40 ${
                  isDraggingFiles
                    ? "bg-cyan-500/10 border-cyan-400 ring-1 ring-cyan-500/35"
                    : "bg-neutral-900/90 border-neutral-800 focus-within:border-cyan-500/50"
                }`}
              >
                <textarea
                  ref={inputRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleComposerSubmit();
                    }
                  }}
                  placeholder={
                    isDraggingFiles
                      ? "Drop .csv/.tsv lead list for Batch LLC Enrichment or .txt/.md/.json inspection scope…"
                      : busy
                      ? "Multi-agent research & tools running…"
                      : "Ask anything — drop a CSV lead list, attach inspection notes/photos, underwrite 3-option offers, or generate PDFs…"
                  }
                  disabled={busy}
                  rows={1}
                  maxLength={8000}
                  className="flex-1 resize-none bg-transparent border-0 outline-none text-sm text-white placeholder:text-neutral-500 leading-relaxed py-1 max-h-[180px]"
                />

                {busy ? (
                  <button
                    type="button"
                    onClick={stopStreaming}
                    aria-label="Stop generation"
                    className="shrink-0 h-9 px-3 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Square className="h-3 w-3 fill-current" /> Stop
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!input.trim() && attachments.length === 0}
                    aria-label="Send message"
                    className="shrink-0 h-9 w-9 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:bg-neutral-800 disabled:text-neutral-600 text-neutral-950 transition-all flex items-center justify-center disabled:cursor-not-allowed"
                  >
                    <ArrowUp className="h-4 w-4" strokeWidth={2.5} />
                  </button>
                )}
              </div>
            </form>
          </div>
        </main>

        {/* ==================== RIGHT SIDEBAR: DEAL ROOM, MEMORY & EVALS ==================== */}
        {rightOpen && (
          <aside className="hidden xl:flex w-72 shrink-0 overflow-x-hidden border-l border-white/[0.06] bg-neutral-950/80 flex-col overflow-y-auto p-3.5 space-y-3.5">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <span className="text-xs font-semibold uppercase tracking-wider text-neutral-300 truncate">
                Deal Room &amp; Memory
              </span>
              {sessionArtifactsCount > 0 && (
                <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                  {sessionArtifactsCount} card{sessionArtifactsCount === 1 ? "" : "s"}
                </span>
              )}
            </div>

            {/* Perplexity API Engine Card */}
            <div className="rounded-xl bg-neutral-900/70 border border-cyan-500/25 p-3 space-y-2.5 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-cyan-400 shrink-0" /> Perplexity API
                </span>
                {providerStatus?.perplexity_configured ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" />
                    Connected
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    {providerStatus?.active_provider && providerStatus.active_provider !== "none"
                      ? `Fallback (${providerStatus.active_provider})`
                      : "Setup Ready"}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-1">
                {["Agent API", "Decisions API", "Sonar Search", "Browser Agent"].map((cap) => (
                  <span
                    key={cap}
                    className="px-1.5 py-0.5 rounded text-[10px] bg-neutral-950/90 border border-neutral-800 text-neutral-300"
                  >
                    {cap}
                  </span>
                ))}
              </div>

              {providerStatus?.perplexity_configured && !pplxDrawerEdit ? (
                <div className="flex items-center justify-between text-[11px] text-neutral-400 pt-0.5">
                  <span>
                    Key active{" "}
                    {providerStatus.key_hint && (
                      <span className="font-mono text-emerald-300">••••{providerStatus.key_hint}</span>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPplxDrawerEdit(true)}
                    className="text-cyan-400 hover:text-cyan-300 font-medium"
                  >
                    Update key
                  </button>
                </div>
              ) : (
                <form onSubmit={handleConnectPerplexity} className="space-y-1.5 pt-0.5">
                  <input
                    type="password"
                    value={pplxKeyInput}
                    onChange={(e) => setPplxKeyInput(e.target.value)}
                    placeholder="Paste pplx-... API key"
                    autoComplete="off"
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs font-mono bg-neutral-950 border border-neutral-700 focus:border-cyan-500/60 text-white placeholder:text-neutral-500 outline-none"
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="submit"
                      disabled={pplxSaving || !pplxKeyInput.trim()}
                      className="flex-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 disabled:bg-neutral-800 disabled:text-neutral-500 text-neutral-950 transition-colors"
                    >
                      {pplxSaving ? "Validating…" : "Connect Perplexity API"}
                    </button>
                    {pplxDrawerEdit && (
                      <button
                        type="button"
                        onClick={() => setPplxDrawerEdit(false)}
                        className="px-2 py-1.5 rounded-lg text-xs text-neutral-400 hover:text-white bg-neutral-800"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </form>
              )}
            </div>

            {/* KPI Grid */}
            <div className="grid grid-cols-2 gap-2">
              <Link
                to="/app/pipeline"
                className="rounded-xl bg-neutral-900/70 hover:bg-neutral-900 border border-neutral-800 p-3 transition-colors"
              >
                <div className="flex items-center justify-between text-neutral-400 text-xs mb-1">
                  <span>Pipeline</span>
                  <Briefcase className="h-3.5 w-3.5 text-cyan-400" />
                </div>
                <div className="text-xl font-semibold text-white">
                  {contextSummary?.pipeline.total ?? "—"}
                </div>
                <div className="text-[10px] text-neutral-500 mt-0.5">Active deals</div>
              </Link>

              <Link
                to="/app/buyers"
                className="rounded-xl bg-neutral-900/70 hover:bg-neutral-900 border border-neutral-800 p-3 transition-colors"
              >
                <div className="flex items-center justify-between text-neutral-400 text-xs mb-1">
                  <span>Cash Buyers</span>
                  <Users className="h-3.5 w-3.5 text-emerald-400" />
                </div>
                <div className="text-xl font-semibold text-white">
                  {contextSummary?.buyers.total ?? "—"}
                </div>
                <div className="text-[10px] text-neutral-500 mt-0.5">In buy-box DB</div>
              </Link>

              <Link
                to="/app/alerts"
                className="rounded-xl bg-neutral-900/70 hover:bg-neutral-900 border border-neutral-800 p-3 transition-colors"
              >
                <div className="flex items-center justify-between text-neutral-400 text-xs mb-1">
                  <span>24/7 Alerts</span>
                  <Bell className="h-3.5 w-3.5 text-amber-400" />
                </div>
                <div className="text-xl font-semibold text-white">
                  {contextSummary?.alerts.active ?? "—"}
                </div>
                <div className="text-[10px] text-neutral-500 mt-0.5">Armed scanners</div>
              </Link>

              <Link
                to="/app/favorites"
                className="rounded-xl bg-neutral-900/70 hover:bg-neutral-900 border border-neutral-800 p-3 transition-colors"
              >
                <div className="flex items-center justify-between text-neutral-400 text-xs mb-1">
                  <span>Saved</span>
                  <Heart className="h-3.5 w-3.5 text-rose-400" />
                </div>
                <div className="text-xl font-semibold text-white">
                  {contextSummary?.favorites.total ?? "—"}
                </div>
                <div className="text-[10px] text-neutral-500 mt-0.5">Bookmarked</div>
              </Link>
            </div>

            {/* Live Web & Docket Monitors */}
            <div className="rounded-xl bg-neutral-900/60 border border-neutral-800 p-3 space-y-2 min-w-0">
              <div className="flex items-center justify-between gap-1.5 min-w-0">
                <span className="text-xs font-semibold text-neutral-200 flex items-center gap-1.5 truncate">
                  <Radar className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                  <span className="truncate">Web &amp; Docket Monitors</span>
                </span>
                <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                  {activeMonitorsCount} active
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] text-neutral-500 truncate">
                  {dueMonitorsCount > 0
                    ? `${dueMonitorsCount} due for sweep`
                    : "Standing watchdogs"}
                </span>
                <button
                  type="button"
                  onClick={() => void handleSweepDueMonitors()}
                  disabled={sweepingMonitors}
                  className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${sweepingMonitors ? "animate-spin" : ""}`} />
                  <span>{sweepingMonitors ? "Sweeping…" : "Sweep Due"}</span>
                </button>
              </div>

              {monitors.length === 0 ? (
                <div className="text-xs text-neutral-500">
                  No active web or docket monitors yet. Ask the agent to watch a county docket, listing URL, or zoning feed.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {monitors.slice(0, 6).map((m) => {
                    const isChecking = runningMonitorId === m.id;
                    const statusDotClass = !m.is_active
                      ? "bg-neutral-500"
                      : m.latest_status === "error" ||
                        m.latest_status === "blocked_captcha" ||
                        m.latest_status === "blocked_ssrf"
                      ? "bg-rose-400"
                      : m.latest_changed
                      ? "bg-emerald-400"
                      : m.is_due
                      ? "bg-amber-400"
                      : "bg-cyan-400";

                    return (
                      <div
                        key={m.id}
                        className="rounded-lg bg-neutral-950/80 border border-neutral-800 px-2.5 py-2 space-y-1 min-w-0"
                      >
                        <div className="flex items-center justify-between gap-1.5 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`h-2 w-2 rounded-full shrink-0 ${statusDotClass}`}
                              title={
                                !m.is_active
                                  ? "Paused"
                                  : m.latest_changed
                                  ? "Change detected"
                                  : m.is_due
                                  ? "Due for check"
                                  : "Active"
                              }
                            />
                            <span
                              className="text-xs font-medium text-neutral-100 truncate"
                              title={m.name}
                            >
                              {m.name}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleRunMonitorNow(m)}
                            disabled={Boolean(runningMonitorId)}
                            className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-neutral-800 hover:bg-neutral-700 text-cyan-300 border border-neutral-700 transition-colors disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`h-2.5 w-2.5 ${isChecking ? "animate-spin" : ""}`}
                            />
                            <span>{isChecking ? "…" : "Check"}</span>
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-1.5 text-[10px]">
                          <span className="px-1.5 py-0.5 rounded bg-neutral-900 border border-neutral-800 text-neutral-300 font-mono lowercase">
                            {m.schedule || "daily"}
                          </span>
                          {m.last_summary && (
                            <span className="text-neutral-400 truncate">
                              {m.last_summary}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Continual Learning Personal Investor Memory */}
            <div className="rounded-xl bg-neutral-900/60 border border-neutral-800 p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-neutral-200 flex items-center gap-1.5">
                  <Brain className="h-3.5 w-3.5 text-cyan-400" /> Continual Memory
                </span>
                <span className="text-[10px] text-neutral-500">
                  {contextSummary?.memories?.length || 0} stored
                </span>
              </div>
              {!contextSummary?.memories?.length ? (
                <div className="text-xs text-neutral-500">
                  Tell the agent your target ZIPs, min assignment fee, or LLC entity and it remembers across sessions.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {contextSummary.memories.slice(0, 5).map((m) => (
                    <div key={m.memory_key} className="rounded-lg bg-neutral-950/80 border border-neutral-800 px-2.5 py-1.5">
                      <div className="text-[10px] uppercase tracking-wider text-cyan-400 font-mono">
                        {m.memory_key.replace(/_/g, " ")}
                      </div>
                      <div className="text-xs text-neutral-200 truncate">{m.memory_value}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Skip Trace Quota Meter */}
            {contextSummary && (
              <div className="rounded-xl bg-neutral-900/60 border border-neutral-800 p-3">
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="flex items-center gap-1.5 text-neutral-300 font-medium">
                    <Phone className="h-3.5 w-3.5 text-cyan-400" /> Skip-Trace Credits
                  </span>
                  <span className="text-neutral-400 font-mono text-[11px]">
                    {contextSummary.skip_trace.used}/{contextSummary.skip_trace.limit}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-neutral-800 overflow-hidden">
                  <div
                    className="h-full bg-cyan-500 transition-all"
                    style={{
                      width: `${
                        contextSummary.skip_trace.limit > 0
                          ? Math.min(100, (contextSummary.skip_trace.used / contextSummary.skip_trace.limit) * 100)
                          : 0
                      }%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Frontier Evals Live Runner */}
            <div className="rounded-xl bg-neutral-900/60 border border-neutral-800 p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-neutral-200 flex items-center gap-1.5">
                  <FlaskConical className="h-3.5 w-3.5 text-emerald-400" /> Frontier Evals
                </span>
                <button
                  type="button"
                  onClick={handleRunEvals}
                  disabled={evalRunning}
                  className="px-2 py-0.5 rounded text-[11px] font-medium bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 transition-colors"
                >
                  {evalRunning ? "Running…" : "Run Benchmark"}
                </button>
              </div>
              {evalReport ? (
                <div className="space-y-1 text-[11px]">
                  <div className="flex items-center justify-between text-emerald-300 font-medium">
                    <span>Pass Rate: {evalReport.pass_rate_pct}%</span>
                    <span>{evalReport.passed}/{evalReport.total} ({evalReport.duration_ms}ms)</span>
                  </div>
                  {Object.entries(evalReport.axes).map(([axis, stat]) => (
                    <div key={axis} className="flex items-center justify-between text-neutral-400">
                      <span className="capitalize">{axis.replace(/_/g, " ")}</span>
                      <span className="text-neutral-200 font-mono">{stat.passed}/{stat.total}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] text-neutral-500">
                  Verify Model vs. Harness, Reasoning, Action Gate &amp; Research fidelity on demand.
                </div>
              )}
            </div>

            {/* Recent Contracts */}
            {contextSummary?.contracts?.recent && contextSummary.contracts.recent.length > 0 && (
              <div className="rounded-xl bg-neutral-900/60 border border-neutral-800 p-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-neutral-200 flex items-center gap-1.5">
                    <FileText className="h-3.5 w-3.5 text-cyan-400" /> Recent Contracts
                  </span>
                  <Link to="/app/contracts" className="text-[11px] text-cyan-400 hover:underline">
                    All
                  </Link>
                </div>
                <div className="space-y-1.5">
                  {contextSummary.contracts.recent.map((c) => (
                    <div key={c.id} className="text-xs text-neutral-300 truncate">
                      <span className="text-neutral-500 capitalize">{c.contract_type.replace(/_/g, " ")}:</span>{" "}
                      {c.address}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
