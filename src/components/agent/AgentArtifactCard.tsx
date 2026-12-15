import { useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  Briefcase,
  Building2,
  Calculator,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Layers,
  Mail,
  MessageSquare,
  Phone,
  PlusCircle,
  Bell,
  Radar,
  RefreshCw,
  ShieldAlert,
  Terminal,
  Users,
  Sparkles,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { API_BASE_URL } from "@/lib/platform";
import {
  buildBatchEnrichmentCsvText,
  buildBatchSkipTracePrompt,
  buildBrowserFollowupPrompts,
  buildDealMemoAssignmentContractPrompt,
  buildVisionUnderwritingPrompt,
  buildWebMonitorRunPrompt,
  downloadAgentContractPdf,
  downloadDealMemoMarkdown,
  evaluateBrowserProbabilityPills,
  formatBrowserRunStatusBadge,
  formatBrowserStepAction,
  formatObservedOutputText,
  formatVisionConditionBadge,
  formatWebMonitorScheduleBadge,
  formatWebMonitorTypeBadge,
  type AgentArtifact,
  type BatchEnrichmentRow,
  type BatchEnrichmentTableArtifactData,
  type BrowserAgentRunArtifactData,
  type BrowserAgentStep,
  type DealMemoCardArtifactData,
  type DealMemoSellerOption,
  type VisionRehabReportArtifactData,
  type VisionTradeBreakdownItem,
  type WebMonitorCardArtifactData,
  type WebMonitorRecord,
} from "@/lib/agent-stream";

interface Props {
  artifact: AgentArtifact;
  onPrompt?: (prompt: string) => void;
}

function fmtMoney(n: unknown): string {
  const num = Number(n);
  if (!Number.isFinite(num)) return "—";
  const sign = num < 0 ? "-" : "";
  return `${sign}$${Math.abs(Math.round(num)).toLocaleString()}`;
}

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success("Copied to clipboard");
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Failed to copy");
    }
  };
  return (
    <button
      type="button"
      onClick={handleCopy}
      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 transition-colors"
    >
      {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3 text-cyan-400" />}
      {copied ? "Copied" : label}
    </button>
  );
}

export function AgentArtifactCard({ artifact, onPrompt }: Props) {
  const { session } = useAuth();
  const [showDetails, setShowDetails] = useState(false);
  const [showObservedOutput, setShowObservedOutput] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [copiedBlast, setCopiedBlast] = useState(false);
  const [showSellerPitch, setShowSellerPitch] = useState(false);
  const [activeTab, setActiveTab] = useState<"call" | "sms" | "email" | "mail">("call");

  const d = artifact.data || {};

  // -------------------------------------------------------------------------
  // 1. MULTI-STRATEGY UNDERWRITING REPORT CARD
  // -------------------------------------------------------------------------
  if (artifact.kind === "underwriting_report") {
    const prop = d.property || {};
    const w = d.wholesale || {};
    const flip = d.fix_and_flip || {};
    const brrrr = d.brrrr || {};
    const rent = d.rental || {};
    const subto = d.creative_finance || {};
    const rehab = d.rehab || {};

    return (
      <div className="my-3 rounded-xl border border-cyan-500/25 bg-neutral-900/80 overflow-hidden shadow-lg shadow-black/30">
        <div className="px-4 py-3 border-b border-neutral-800 flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-cyan-500/10 via-transparent to-transparent">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center">
              <Calculator className="h-4 w-4 text-cyan-400" />
            </div>
            <div>
              <div className="text-sm font-semibold text-white">{artifact.title}</div>
              {artifact.subtitle && <div className="text-xs text-neutral-400">{artifact.subtitle}</div>}
            </div>
          </div>
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
            5-Strategy Matrix
          </span>
        </div>

        {/* Strategy KPI Tiles */}
        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {/* Wholesale */}
          <div className="rounded-lg bg-neutral-950/80 border border-neutral-800 p-3">
            <div className="flex items-center justify-between text-[11px] text-neutral-400 mb-1">
              <span className="font-semibold text-cyan-400 uppercase tracking-wider">Wholesale (70%)</span>
              <span>Fee {fmtMoney(w.target_assignment_fee)}</span>
            </div>
            <div className="text-lg font-semibold text-white">{fmtMoney(w.mao_70_standard)} <span className="text-xs text-neutral-400 font-normal">MAO</span></div>
            <div className="text-[11px] text-neutral-400 mt-1">
              Anchor: <span className="text-neutral-200">{fmtMoney(w.opening_anchor_offer)}</span> · 75%: <span className="text-neutral-200">{fmtMoney(w.mao_75_aggressive)}</span>
            </div>
          </div>

          {/* Fix & Flip */}
          <div className="rounded-lg bg-neutral-950/80 border border-neutral-800 p-3">
            <div className="flex items-center justify-between text-[11px] text-neutral-400 mb-1">
              <span className="font-semibold text-emerald-400 uppercase tracking-wider">Fix &amp; Flip</span>
              <span>{flip.cash_on_cash_roi_pct ?? 0}% CoC</span>
            </div>
            <div className={`text-lg font-semibold ${(flip.net_profit || 0) >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
              {fmtMoney(flip.net_profit)} <span className="text-xs text-neutral-400 font-normal">Net</span>
            </div>
            <div className="text-[11px] text-neutral-400 mt-1">
              All-In: <span className="text-neutral-200">{fmtMoney(flip.total_all_in_cost)}</span> · {flip.holding_months || 5}mo hold
            </div>
          </div>

          {/* BRRRR */}
          <div className="rounded-lg bg-neutral-950/80 border border-neutral-800 p-3">
            <div className="flex items-center justify-between text-[11px] text-neutral-400 mb-1">
              <span className="font-semibold text-amber-400 uppercase tracking-wider">BRRRR ({brrrr.refi_ltv_pct || 75}% Refi)</span>
              <span>DSCR {brrrr.post_refi_dscr ?? "—"}x</span>
            </div>
            <div className="text-lg font-semibold text-white">
              {fmtMoney(brrrr.post_refi_monthly_cash_flow)}<span className="text-xs text-neutral-400 font-normal">/mo</span>
            </div>
            <div className="text-[11px] text-neutral-400 mt-1">
              Cash Left: <span className="text-neutral-200">{fmtMoney(brrrr.cash_left_in_deal)}</span>
            </div>
          </div>

          {/* Buy & Hold DSCR */}
          <div className="rounded-lg bg-neutral-950/80 border border-neutral-800 p-3">
            <div className="flex items-center justify-between text-[11px] text-neutral-400 mb-1">
              <span className="font-semibold text-sky-400 uppercase tracking-wider">Buy &amp; Hold</span>
              <span className={rent.dscr_qualifies_1_25 ? "text-emerald-400" : "text-amber-400"}>
                DSCR {rent.dscr ?? "—"}x
              </span>
            </div>
            <div className="text-lg font-semibold text-white">
              {rent.cap_rate_pct ?? 0}% <span className="text-xs text-neutral-400 font-normal">Cap Rate</span>
            </div>
            <div className="text-[11px] text-neutral-400 mt-1">
              Rent: <span className="text-neutral-200">{fmtMoney(rent.estimated_monthly_rent)}/mo</span> · CF: <span className="text-neutral-200">{fmtMoney(rent.monthly_net_cash_flow)}/mo</span>
            </div>
          </div>

          {/* Subject-To / Creative */}
          <div className="rounded-lg bg-neutral-950/80 border border-neutral-800 p-3">
            <div className="flex items-center justify-between text-[11px] text-neutral-400 mb-1">
              <span className="font-semibold text-purple-400 uppercase tracking-wider">Subject-To / Creative</span>
              <span>{subto.assumed_rate_pct ?? 3.75}% note</span>
            </div>
            <div className="text-lg font-semibold text-white">
              {fmtMoney(subto.monthly_net_cash_flow)}<span className="text-xs text-neutral-400 font-normal">/mo</span>
            </div>
            <div className="text-[11px] text-neutral-400 mt-1">
              Entry: <span className="text-neutral-200">{fmtMoney(subto.total_entry_fee)}</span> ({subto.entry_cash_on_cash_pct ?? 0}% CoC)
            </div>
          </div>

          {/* Rehab Scope */}
          <div className="rounded-lg bg-neutral-950/80 border border-neutral-800 p-3">
            <div className="flex items-center justify-between text-[11px] text-neutral-400 mb-1">
              <span className="font-semibold text-rose-400 uppercase tracking-wider">Rehab Estimate</span>
              <span>${rehab.cost_per_sqft ?? 0}/sqft</span>
            </div>
            <div className="text-lg font-semibold text-white">{fmtMoney(rehab.total_rehab)}</div>
            <div className="text-[11px] text-neutral-400 mt-1 truncate">
              {rehab.rehab_tier?.replace(/_/g, " ")} · {prop.sqft || 1500} sqft
            </div>
          </div>
        </div>

        {/* Expandable Itemized Rehab Breakdown */}
        {rehab.line_items && (
          <div className="px-4 pb-2">
            <button
              type="button"
              onClick={() => setShowDetails((v) => !v)}
              className="flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300 transition-colors"
            >
              {showDetails ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              {showDetails ? "Hide itemized rehab schedule" : "View itemized rehab schedule"}
            </button>
            {showDetails && (
              <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-2 p-2.5 rounded-lg bg-neutral-950/70 border border-neutral-800 text-xs">
                {Object.entries(rehab.line_items).map(([k, val]) => (
                  <div key={k}>
                    <div className="text-neutral-500 capitalize">{k.replace(/_/g, " ")}</div>
                    <div className="text-neutral-200 font-medium">{fmtMoney(val)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Chained Action Buttons */}
        {onPrompt && (
          <div className="px-4 py-2.5 bg-neutral-950/60 border-t border-neutral-800 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() =>
                onPrompt(
                  `Save "${prop.address}" to my Pipeline at ask ${fmtMoney(prop.list_price)}, ARV ${fmtMoney(prop.arv)}, rehab ${fmtMoney(rehab.total_rehab)}, MAO ${fmtMoney(w.mao_70_standard)}.`
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 transition-colors"
            >
              <PlusCircle className="h-3.5 w-3.5" /> Save to Pipeline
            </button>
            <button
              type="button"
              onClick={() =>
                onPrompt(
                  `Generate a Letter of Intent PDF for "${prop.address}" with purchase price ${w.mao_70_standard || prop.purchase_price} and 10-day inspection.`
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 transition-colors"
            >
              <FileText className="h-3.5 w-3.5 text-cyan-400" /> Generate LOI PDF
            </button>
            <button
              type="button"
              onClick={() =>
                onPrompt(
                  `Generate a Seller Cold-Call & 3-step SMS outreach kit for "${prop.address}" anchored at ${fmtMoney(w.opening_anchor_offer)} up to ${fmtMoney(w.mao_70_standard)}.`
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 transition-colors"
            >
              <MessageSquare className="h-3.5 w-3.5 text-emerald-400" /> Outreach Script
            </button>
            <button
              type="button"
              onClick={() =>
                onPrompt(
                  `Match "${prop.address}" against my Cash Buyers database at asking price ${fmtMoney(w.end_buyer_price_at_mao70)} (ARV ${fmtMoney(prop.arv)}, rehab ${fmtMoney(rehab.total_rehab)}).`
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 transition-colors"
            >
              <Users className="h-3.5 w-3.5 text-amber-400" /> Match Cash Buyers
            </button>
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // 2. INTERACTIVE DEAL CARDS GRID (ON-MARKET & OFF-MARKET)
  // -------------------------------------------------------------------------
  if (artifact.kind === "deal_cards") {
    const leads = Array.isArray(d.leads) ? d.leads : [];
    if (leads.length === 0) return null;

    return (
      <div className="my-3 rounded-xl border border-neutral-800 bg-neutral-900/60 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-cyan-400" />
            <span className="text-xs font-semibold text-neutral-100">{artifact.title}</span>
          </div>
          {artifact.subtitle && <span className="text-[11px] text-neutral-400">{artifact.subtitle}</span>}
        </div>

        <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {leads.slice(0, 6).map((item: Record<string, any>, idx: number) => {
            const spread = item.spread != null ? Number(item.spread) : null;
            const addr = item.address || `Property #${idx + 1}`;
            return (
              <div
                key={item.zpid || item.parcel_id || idx}
                className="rounded-lg bg-neutral-950/90 border border-neutral-800 hover:border-cyan-500/40 transition-colors p-3 flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-xs font-semibold text-white leading-snug line-clamp-2">{addr}</div>
                    {spread != null && (
                      <span
                        className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          spread >= 30000
                            ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                            : spread > 0
                            ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                            : "bg-neutral-800 text-neutral-400"
                        }`}
                      >
                        {spread >= 0 ? `+${fmtMoney(spread)}` : fmtMoney(spread)} spread
                      </span>
                    )}
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-300">
                    {item.price != null && (
                      <span>
                        Ask <strong className="text-white">{fmtMoney(item.price)}</strong>
                      </span>
                    )}
                    {item.estimated_value != null && (
                      <span>
                        ARV/Zest <strong className="text-cyan-300">{fmtMoney(item.estimated_value)}</strong>
                      </span>
                    )}
                  </div>

                  <div className="mt-1 text-[11px] text-neutral-500 flex flex-wrap gap-2">
                    {(item.bedrooms != null || item.bathrooms != null) && (
                      <span>{item.bedrooms ?? "?"}bd / {item.bathrooms ?? "?"}ba</span>
                    )}
                    {item.sqft != null && <span>· {Number(item.sqft).toLocaleString()} sqft</span>}
                    {item.days_on_market != null && <span>· {item.days_on_market} DOM</span>}
                    {item.owner_name && <span>· Owner: {item.owner_name}</span>}
                  </div>

                  {Array.isArray(item.distress_signals) && item.distress_signals.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {item.distress_signals.slice(0, 3).map((sig: string) => (
                        <span key={sig} className="px-1.5 py-0.5 rounded text-[10px] bg-amber-500/10 text-amber-300 border border-amber-500/20">
                          {sig}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-neutral-800/80 flex flex-wrap items-center gap-1.5">
                  {onPrompt && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          onPrompt(
                            `Run full 5-strategy investor underwriting on ${addr}${item.zpid ? ` (zpid ${item.zpid})` : ""}${item.price ? ` listed at ${fmtMoney(item.price)}` : ""}${item.estimated_value ? ` with ARV ${fmtMoney(item.estimated_value)}` : ""}.`
                          )
                        }
                        className="px-2 py-0.5 rounded text-[11px] font-medium bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 transition-colors"
                      >
                        Underwrite
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onPrompt(
                            `Skip-trace the owner of ${addr} and prepare a cold-call & SMS script.`
                          )
                        }
                        className="px-2 py-0.5 rounded text-[11px] font-medium bg-neutral-800 hover:bg-neutral-700 text-neutral-200 transition-colors"
                      >
                        Skip Trace
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onPrompt(
                            `Save ${addr}${item.zpid ? ` (zpid ${item.zpid})` : ""} to my Pipeline${item.price ? ` at price ${item.price}` : ""}${item.estimated_value ? ` and ARV ${item.estimated_value}` : ""}.`
                          )
                        }
                        className="px-2 py-0.5 rounded text-[11px] font-medium bg-neutral-800 hover:bg-neutral-700 text-neutral-200 transition-colors"
                      >
                        + Pipeline
                      </button>
                    </>
                  )}
                  {item.url && (
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ml-auto inline-flex items-center gap-1 text-[11px] text-neutral-400 hover:text-cyan-300"
                    >
                      Zillow <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // 3. CONTRACT / LOI / ASSIGNMENT / POF DOWNLOADABLE PDF CARD
  // -------------------------------------------------------------------------
  if (artifact.kind === "contract_pdf") {
    const handleDownload = async () => {
      setDownloading(true);
      try {
        await downloadAgentContractPdf({
          apiBaseUrl: API_BASE_URL,
          accessToken: session?.access_token || "",
          contractId: d.contract_id,
          filename: d.pdf_filename || `${d.contract_type || "contract"}.pdf`,
          pdfBase64: d.pdf_base64,
        });
        toast.success("Downloaded PDF document");
      } catch (err) {
        toast.error((err as Error).message || "Failed to download PDF");
      } finally {
        setDownloading(false);
      }
    };

    return (
      <div className="my-3 rounded-xl border border-cyan-500/30 bg-neutral-900/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center shrink-0">
            <FileText className="h-5 w-5 text-cyan-400" />
          </div>
          <div>
            <div className="text-xs uppercase tracking-wider text-cyan-400 font-semibold">
              Branded PDF Ready
            </div>
            <div className="text-sm font-semibold text-white">{artifact.title}</div>
            <div className="text-xs text-neutral-400 mt-0.5">
              {d.property_address ? `${d.property_address} · ` : ""}
              Amount: <span className="text-neutral-200">{fmtMoney(d.purchase_price)}</span>
              {d.assignment_fee ? ` · Assignment Fee: ${fmtMoney(d.assignment_fee)}` : ""}
              {d.closing_date ? ` · Close: ${d.closing_date}` : ""}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleDownload}
            disabled={downloading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-neutral-950 transition-colors disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            {downloading ? "Preparing…" : "Download PDF"}
          </button>
          <Link
            to="/app/contracts"
            className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs text-neutral-300 hover:text-white bg-neutral-800 hover:bg-neutral-700 transition-colors"
          >
            Vault <ExternalLink className="h-3 w-3" />
          </Link>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // 4. SKIP TRACE OWNER DOSSIER CARD
  // -------------------------------------------------------------------------
  if (artifact.kind === "skip_trace_result") {
    const people = Array.isArray(d.people) ? d.people : [];
    return (
      <div className="my-3 rounded-xl border border-neutral-800 bg-neutral-900/80 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Phone className="h-4 w-4 text-cyan-400" />
            <span className="text-xs font-semibold text-white">{artifact.title}</span>
          </div>
          {d.quota && (
            <span className="text-[11px] text-neutral-400">
              Quota: {d.quota.used}/{d.quota.limit} ({d.quota.tier})
            </span>
          )}
        </div>
        <div className="p-3 space-y-2.5">
          {people.length === 0 && (
            <div className="text-xs text-neutral-400">No owner contact records matched upstream.</div>
          )}
          {people.map((p: Record<string, any>, i: number) => (
            <div key={p.person_id || i} className="rounded-lg bg-neutral-950/80 border border-neutral-800 p-3">
              <div className="flex items-center justify-between">
                <div className="text-sm font-semibold text-white">
                  {p.name} {p.age ? <span className="text-xs text-neutral-400 font-normal">· Age {p.age}</span> : null}
                </div>
                {onPrompt && (
                  <button
                    type="button"
                    onClick={() =>
                      onPrompt(
                        `Build a personalized Seller Cold-Call & SMS outreach script for owner ${p.name} at ${d.query?.street || p.mailing_address || "the property"}.`
                      )
                    }
                    className="px-2 py-0.5 rounded text-[11px] bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 hover:bg-cyan-500/25"
                  >
                    Write Outreach Script
                  </button>
                )}
              </div>
              {p.mailing_address && (
                <div className="text-xs text-neutral-400 mt-1">Mailing: {p.mailing_address}</div>
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                {(p.phones || []).map((ph: string) => (
                  <span key={ph} className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-neutral-900 border border-neutral-700 text-xs text-emerald-300">
                    <Phone className="h-3 w-3" /> {ph}
                    <CopyButton text={ph} label="Copy" />
                  </span>
                ))}
                {(p.emails || []).map((em: string) => (
                  <span key={em} className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-neutral-900 border border-neutral-700 text-xs text-cyan-300">
                    <Mail className="h-3 w-3" /> {em}
                    <CopyButton text={em} label="Copy" />
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // 5. CASH BUYER MATCHES CARD
  // -------------------------------------------------------------------------
  if (artifact.kind === "buyer_matches") {
    const matches = Array.isArray(d.matches) ? d.matches : [];
    return (
      <div className="my-3 rounded-xl border border-neutral-800 bg-neutral-900/80 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-cyan-400" />
            <span className="text-xs font-semibold text-white">{artifact.title}</span>
          </div>
          <Link to="/app/buyers" className="text-[11px] text-cyan-400 hover:underline inline-flex items-center gap-1">
            Buyers CRM <ExternalLink className="h-3 w-3" />
          </Link>
        </div>
        <div className="p-3 space-y-2">
          {matches.slice(0, 5).map((m: Record<string, any>) => (
            <div key={m.buyer_id || m.name} className="rounded-lg bg-neutral-950/80 border border-neutral-800 p-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-white">
                  {m.name} {m.company ? <span className="text-neutral-400 font-normal">· {m.company}</span> : null}
                </div>
                <div className="text-[11px] text-neutral-400">
                  {[m.email, m.phone].filter(Boolean).join(" · ") || "No contact info"}
                </div>
                {Array.isArray(m.match_reasons) && m.match_reasons.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {m.match_reasons.map((r: string) => (
                      <span key={r} className="px-1.5 py-0.5 rounded text-[10px] bg-neutral-800 text-neutral-300">
                        {r}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                {m.match_score}% Match
              </span>
            </div>
          ))}
          {d.blast?.sms && (
            <div className="pt-2 border-t border-neutral-800 flex items-center justify-between gap-2">
              <div className="text-xs text-neutral-300 truncate">{d.blast.sms}</div>
              <CopyButton text={d.blast.sms} label="Copy Buyer SMS" />
            </div>
          )}
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // 6. SELLER / BUYER OUTREACH KIT CARD
  // -------------------------------------------------------------------------
  if (artifact.kind === "outreach_kit") {
    const isDispo = d.channel_type === "disposition";
    return (
      <div className="my-3 rounded-xl border border-neutral-800 bg-neutral-900/80 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-cyan-400" />
            <span className="text-xs font-semibold text-white">{artifact.title}</span>
          </div>
          <Link to="/app/sequences" className="text-[11px] text-cyan-400 hover:underline">
            Sequences
          </Link>
        </div>
        {isDispo ? (
          <div className="p-3 space-y-3">
            <div className="rounded-lg bg-neutral-950 p-3 border border-neutral-800">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-semibold uppercase text-cyan-400">Cash Buyer SMS Blast</span>
                <CopyButton text={d.sms_script || ""} />
              </div>
              <pre className="text-xs text-neutral-200 whitespace-pre-wrap font-sans">{d.sms_script}</pre>
            </div>
            <div className="rounded-lg bg-neutral-950 p-3 border border-neutral-800">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-semibold uppercase text-emerald-400">Deal Sheet Email</span>
                <CopyButton text={`Subject: ${d.email_subject}\n\n${d.email_body}`} />
              </div>
              <div className="text-xs font-semibold text-white mb-1">Subject: {d.email_subject}</div>
              <pre className="text-xs text-neutral-300 whitespace-pre-wrap font-sans">{d.email_body}</pre>
            </div>
          </div>
        ) : (
          <div className="p-3">
            <div className="flex flex-wrap gap-1.5 mb-2.5">
              {([
                ["call", "Cold Call Script"],
                ["sms", "3-Step SMS Drip"],
                ["email", "Agent Offer Email"],
                ["mail", "Direct Mail"],
              ] as const).map(([key, lbl]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveTab(key)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                    activeTab === key
                      ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                      : "bg-neutral-800 text-neutral-400 hover:text-neutral-200"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <div className="rounded-lg bg-neutral-950 p-3 border border-neutral-800">
              {activeTab === "call" && (
                <>
                  <div className="flex justify-end mb-1"><CopyButton text={d.cold_call_script || ""} label="Copy Script" /></div>
                  <pre className="text-xs text-neutral-200 whitespace-pre-wrap font-sans leading-relaxed">{d.cold_call_script}</pre>
                </>
              )}
              {activeTab === "sms" && (
                <div className="space-y-2">
                  {(d.sms_sequence || []).map((sms: string, i: number) => (
                    <div key={i} className="p-2 rounded bg-neutral-900 border border-neutral-800 flex items-start justify-between gap-2">
                      <span className="text-xs text-neutral-200">{sms}</span>
                      <CopyButton text={sms} />
                    </div>
                  ))}
                </div>
              )}
              {activeTab === "email" && (
                <>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-semibold text-white">Subject: {d.agent_offer_email?.subject}</span>
                    <CopyButton text={d.agent_offer_email?.body || ""} label="Copy Email" />
                  </div>
                  <pre className="text-xs text-neutral-200 whitespace-pre-wrap font-sans leading-relaxed">{d.agent_offer_email?.body}</pre>
                </>
              )}
              {activeTab === "mail" && (
                <>
                  <div className="flex justify-end mb-1"><CopyButton text={d.direct_mail_copy || ""} /></div>
                  <p className="text-xs text-neutral-200 leading-relaxed">{d.direct_mail_copy}</p>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // 7. PIPELINE LEAD / SUMMARY / SPREAD ALERT CARDS
  // -------------------------------------------------------------------------
  if (artifact.kind === "pipeline_lead" || artifact.kind === "pipeline_summary" || artifact.kind === "alert_card") {
    const targetHref = artifact.kind === "alert_card" ? "/app/alerts" : "/app/pipeline";
    const Icon = artifact.kind === "alert_card" ? Bell : Sparkles;

    return (
      <div className="my-2.5 rounded-xl border border-neutral-800 bg-neutral-900/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center">
            <Icon className="h-4 w-4 text-cyan-400" />
          </div>
          <div>
            <div className="text-xs font-semibold text-white">{artifact.title}</div>
            {artifact.subtitle && <div className="text-[11px] text-neutral-400">{artifact.subtitle}</div>}
          </div>
        </div>
        <Link
          to={targetHref}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-neutral-800 hover:bg-neutral-700 text-cyan-300 transition-colors"
        >
          Open {artifact.kind === "alert_card" ? "Alerts" : "Pipeline"} <ExternalLink className="h-3 w-3" />
        </Link>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // 8. PROBABILISTIC BROWSER DECISION AGENT RUN CARD
  // -------------------------------------------------------------------------
  if (artifact.kind === "browser_agent_run") {
    const run = d as Partial<BrowserAgentRunArtifactData>;
    const steps: BrowserAgentStep[] = Array.isArray(run.steps) ? run.steps : [];
    const totalSteps = Number.isFinite(Number(run.total_steps)) ? Number(run.total_steps) : steps.length;
    const targetUrl = run.final_url || run.start_url || "";
    const safeHref = /^https?:\/\//i.test(targetUrl) ? targetUrl : null;
    const statusBadge = formatBrowserRunStatusBadge(run.status, run.stop_reason);
    const observedText = formatObservedOutputText(run.observed_output, steps);
    const ex = run.extracted_data;
    const followups = buildBrowserFollowupPrompts(run);

    const statusBadgeClasses: Record<string, string> = {
      emerald: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
      cyan: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
      amber: "bg-amber-500/15 text-amber-300 border-amber-500/30",
      rose: "bg-rose-500/15 text-rose-300 border-rose-500/30",
      neutral: "bg-neutral-800 text-neutral-300 border-neutral-700",
    };

    const actionBadgeClasses = (decision?: string): string => {
      switch ((decision || "").toLowerCase()) {
        case "click":
          return "bg-cyan-500/15 text-cyan-300 border-cyan-500/35";
        case "dismiss":
          return "bg-amber-500/15 text-amber-300 border-amber-500/35";
        case "scroll":
          return "bg-neutral-800 text-neutral-200 border-neutral-700";
        case "extract":
          return "bg-emerald-500/15 text-emerald-300 border-emerald-500/35";
        case "blocked_captcha":
        case "blocked_ssrf":
          return "bg-rose-500/15 text-rose-300 border-rose-500/35";
        case "stop":
        default:
          return "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";
      }
    };

    const probBarFillClass: Record<string, string> = {
      emerald: "bg-emerald-400",
      cyan: "bg-cyan-400",
      amber: "bg-amber-400",
      rose: "bg-rose-400",
      neutral: "bg-neutral-500",
    };

    const probPillBorderClass: Record<string, string> = {
      emerald: "border-emerald-500/35 bg-emerald-500/10 text-emerald-200",
      cyan: "border-cyan-500/35 bg-cyan-500/10 text-cyan-200",
      amber: "border-amber-500/35 bg-amber-500/10 text-amber-200",
      rose: "border-rose-500/35 bg-rose-500/10 text-rose-200",
      neutral: "border-neutral-800 bg-neutral-900/90 text-neutral-300",
    };

    return (
      <div className="my-3 rounded-xl border border-cyan-500/25 bg-neutral-900/80 overflow-hidden shadow-lg shadow-black/30">
        {/* Header */}
        <div className="px-4 py-3 border-b border-neutral-800 flex flex-wrap items-start justify-between gap-2.5 bg-gradient-to-r from-cyan-500/10 via-transparent to-transparent">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center shrink-0 mt-0.5">
              <Globe className="h-4 w-4 text-cyan-400" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white leading-snug">{artifact.title}</div>
              {run.goal && (
                <div className="text-xs text-neutral-300 mt-0.5 line-clamp-2">
                  Goal: <span className="text-neutral-100">{run.goal}</span>
                </div>
              )}
              {targetUrl && (
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-neutral-400">
                  {safeHref ? (
                    <a
                      href={safeHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-cyan-300 hover:text-cyan-200 truncate max-w-[340px]"
                    >
                      <span className="truncate">{targetUrl}</span>
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  ) : (
                    <span className="font-mono text-neutral-400 truncate max-w-[340px]">{targetUrl}</span>
                  )}
                  <span>· {totalSteps} {totalSteps === 1 ? "step" : "steps"}</span>
                  {run.model && <span className="font-mono text-[10px] text-neutral-500">· {run.model}</span>}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                statusBadgeClasses[statusBadge.tone] || statusBadgeClasses.neutral
              }`}
            >
              {(run.status === "blocked_captcha" || run.status === "blocked_ssrf") && (
                <ShieldAlert className="h-3 w-3" />
              )}
              {statusBadge.label}
            </span>
            <button
              type="button"
              onClick={() => setShowObservedOutput((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-mono bg-neutral-800 hover:bg-neutral-700 text-cyan-300 border border-neutral-700 transition-colors"
            >
              <Terminal className="h-3 w-3 text-cyan-400" />
              #observed-output
              {showObservedOutput ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </button>
            <CopyButton text={observedText} label="Copy Trace" />
          </div>
        </div>

        {/* Compliance Gate Notice for CAPTCHA / SSRF */}
        {(run.status === "blocked_captcha" ||
          run.stop_reason === "blocked_captcha" ||
          run.status === "blocked_ssrf" ||
          run.stop_reason === "blocked_ssrf") && (
          <div className="px-4 py-2.5 bg-rose-500/10 border-b border-rose-500/25 flex items-start gap-2 text-xs text-rose-200">
            <ShieldAlert className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
            <div>
              {run.status === "blocked_ssrf" || run.stop_reason === "blocked_ssrf"
                ? "SSRF safety guard blocked a non-public or disallowed host before network fetch."
                : "Anti-bot / CAPTCHA gate detected on target page. Per compliance policy, the Browser Agent halted immediately without attempting to bypass or solve the challenge."}
            </div>
          </div>
        )}

        {/* Toggleable #observed-output Terminal Trace */}
        {showObservedOutput && (
          <div className="px-4 py-3 bg-neutral-950 border-b border-neutral-800">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-mono font-semibold text-cyan-400">
                #observed-output · Perplexity Decisions Trace
              </span>
              <CopyButton text={observedText} label="Copy #observed-output" />
            </div>
            <pre className="text-[11px] font-mono text-neutral-200 whitespace-pre-wrap overflow-x-auto leading-relaxed max-h-56 overflow-y-auto">
              {observedText}
            </pre>
          </div>
        )}

        {/* Extracted Real-Estate Findings */}
        {ex && (
          <div className="p-4 border-b border-neutral-800/80 space-y-2.5 bg-neutral-950/40">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-400">
                Extracted Public-Record &amp; Property Findings
              </span>
              {ex.page_title && (
                <span className="text-[11px] text-neutral-400 truncate max-w-[260px]">{ex.page_title}</span>
              )}
            </div>

            {ex.summary && <p className="text-xs text-neutral-200 leading-relaxed">{ex.summary}</p>}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {ex.property_address && (
                <div className="rounded-lg bg-neutral-950/80 border border-neutral-800 p-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-neutral-500">Property Address</div>
                  <div className="text-xs font-semibold text-white mt-0.5">{ex.property_address}</div>
                </div>
              )}
              {ex.parcel_apn && (
                <div className="rounded-lg bg-neutral-950/80 border border-neutral-800 p-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-neutral-500">Parcel / APN</div>
                  <div className="text-xs font-mono font-semibold text-cyan-300 mt-0.5">{ex.parcel_apn}</div>
                </div>
              )}
              {ex.owner_or_entity && (
                <div className="rounded-lg bg-neutral-950/80 border border-neutral-800 p-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-neutral-500">Owner / Entity</div>
                  <div className="text-xs font-semibold text-white mt-0.5">{ex.owner_or_entity}</div>
                </div>
              )}
              {ex.registered_agent_or_principal && (
                <div className="rounded-lg bg-neutral-950/80 border border-neutral-800 p-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-neutral-500">Principal / Reg. Agent</div>
                  <div className="text-xs font-semibold text-emerald-300 mt-0.5">{ex.registered_agent_or_principal}</div>
                </div>
              )}
              {ex.assessed_or_list_value != null && (
                <div className="rounded-lg bg-neutral-950/80 border border-neutral-800 p-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-neutral-500">Assessed / List Value</div>
                  <div className="text-xs font-semibold text-white mt-0.5">{fmtMoney(ex.assessed_or_list_value)}</div>
                </div>
              )}
              {(ex.tax_or_distress_status || ex.zoning_or_use) && (
                <div className="rounded-lg bg-neutral-950/80 border border-neutral-800 p-2.5">
                  <div className="text-[10px] uppercase tracking-wider text-neutral-500">Status / Zoning</div>
                  <div className="text-xs font-medium text-amber-300 mt-0.5">
                    {[ex.tax_or_distress_status, ex.zoning_or_use].filter(Boolean).join(" · ")}
                  </div>
                </div>
              )}
            </div>

            {Array.isArray(ex.key_facts) && ex.key_facts.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {ex.key_facts.map((fact, idx) => (
                  <span
                    key={`${idx}-${fact}`}
                    className="px-2 py-0.5 rounded-md text-[11px] bg-neutral-900 border border-neutral-800 text-neutral-300"
                  >
                    {fact}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Step-by-Step Probabilistic Trajectory */}
        {steps.length > 0 && (
          <div className="p-4 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] text-neutral-400">
              <span className="font-semibold uppercase tracking-wider text-neutral-300">
                Step-by-Step Decisions API Trajectory (6 Calibrated Questions)
              </span>
              <span className="font-mono text-[10px] text-neutral-500">
                Cutoffs: done&gt;={(run.cutoffs?.done_min ?? 0.8).toFixed(2)} · act&gt;={(run.cutoffs?.act_min ?? 0.6).toFixed(2)} · vis&lt;{(run.cutoffs?.target_min ?? 0.5).toFixed(2)}
              </span>
            </div>

            <div className="space-y-2">
              {steps.map((s) => {
                const actionText = formatBrowserStepAction(s);
                const pills = evaluateBrowserProbabilityPills(s.probabilities, run.cutoffs);
                return (
                  <div
                    key={`step-${s.step}`}
                    className="rounded-lg bg-neutral-950/85 border border-neutral-800 p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="text-[11px] font-mono text-neutral-400">Step {s.step}</span>
                        <span
                          className={`px-2 py-0.5 rounded font-mono text-[11px] font-semibold border ${actionBadgeClasses(
                            s.decision
                          )}`}
                        >
                          {actionText}
                        </span>
                        {s.target_label && (
                          <span className="text-xs font-medium text-white truncate max-w-[260px]">
                            “{s.target_label}”
                          </span>
                        )}
                        {s.detail && <span className="text-xs text-neutral-400">{s.detail}</span>}
                      </div>
                      <div className="text-[10px] font-mono text-neutral-500">
                        {s.candidates_count != null ? `${s.candidates_count} targets` : ""}
                        {s.latency_ms ? ` · ${s.latency_ms}ms` : ""}
                      </div>
                    </div>

                    {/* 6 Calibrated Decisions API Probabilities (0.00-1.00 bars & cutoff pills) */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5">
                      {pills.map((pill) => (
                        <div
                          key={pill.key}
                          className={`rounded-md border px-2 py-1.5 ${
                            pill.triggered
                              ? probPillBorderClass[pill.tone] || probPillBorderClass.neutral
                              : probPillBorderClass.neutral
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 text-[10px]">
                            <span className="truncate font-medium">{pill.label}</span>
                            <span className="font-mono font-semibold">{pill.formatted}</span>
                          </div>
                          <div className="mt-1 h-1 w-full rounded-full bg-neutral-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${
                                probBarFillClass[pill.triggered ? pill.tone : "neutral"]
                              }`}
                              style={{ width: `${Math.round(pill.value * 100)}%` }}
                            />
                          </div>
                          <div className="mt-0.5 flex items-center justify-between text-[9px] font-mono text-neutral-500">
                            <span>{pill.cutoffLabel}</span>
                            {pill.triggered && <span className="text-cyan-300 font-semibold">HIT</span>}
                          </div>
                        </div>
                      ))}
                    </div>

                    {Array.isArray(s.top_candidates) && s.top_candidates.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-neutral-400">
                        <span className="font-mono text-neutral-500">Top targets:</span>
                        {s.top_candidates.slice(0, 3).map((tc) => (
                          <span
                            key={`${s.step}-${tc.badge}`}
                            className="px-1.5 py-0.5 rounded bg-neutral-900 border border-neutral-800 font-mono text-neutral-300"
                          >
                            [{tc.badge}] {tc.label} ({Math.round(Number(tc.probability || 0) * 100)}%)
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 1-Click Follow-Up Investor Actions */}
        {onPrompt && (
          <div className="px-4 py-2.5 bg-neutral-950/60 border-t border-neutral-800 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => onPrompt(followups.underwritePrompt)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 transition-colors"
            >
              <Calculator className="h-3.5 w-3.5" /> Underwrite extracted property
            </button>
            <button
              type="button"
              onClick={() => onPrompt(followups.pipelinePrompt)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 transition-colors"
            >
              <PlusCircle className="h-3.5 w-3.5 text-cyan-400" /> Save findings to Pipeline
            </button>
            {followups.skipTracePrompt && (
              <button
                type="button"
                onClick={() => onPrompt(followups.skipTracePrompt!)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 transition-colors"
              >
                <Phone className="h-3.5 w-3.5 text-emerald-400" /> Skip-trace owner / principal
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // 9. WEB & DOCKET MONITOR CARD (PAGE CHANGELOG & SEARCH NEWS)
  // -------------------------------------------------------------------------
  if (artifact.kind === "web_monitor_card") {
    const monData = d as Partial<WebMonitorCardArtifactData>;
    const monitorsList: WebMonitorRecord[] = Array.isArray(monData.monitors) ? monData.monitors : [];
    const primaryMonitor: WebMonitorRecord | null =
      monData.monitor || (monitorsList.length > 0 ? monitorsList[0] : null);
    const latestRun = monData.latest_run || null;

    const typeBadge = formatWebMonitorTypeBadge(primaryMonitor?.monitor_type);
    const scheduleBadge = formatWebMonitorScheduleBadge(
      primaryMonitor?.schedule,
      primaryMonitor?.is_active
    );
    const targetValue = primaryMonitor?.target_url_or_query || "";
    const safeTargetHref = /^https?:\/\//i.test(targetValue) ? targetValue : null;
    const citations: string[] = Array.isArray(latestRun?.citations)
      ? latestRun!.citations.filter((u) => typeof u === "string" && /^https?:\/\//i.test(u))
      : [];
    const findingsText = latestRun?.findings || primaryMonitor?.last_summary || null;
    const diffLines =
      typeof latestRun?.diff_preview === "string" && latestRun.diff_preview.trim().length > 0
        ? latestRun.diff_preview.split(/\r?\n/)
        : [];

    const runPrompt = buildWebMonitorRunPrompt(primaryMonitor);

    return (
      <div className="my-3 rounded-xl border border-cyan-500/25 bg-neutral-900/80 overflow-hidden shadow-lg shadow-black/30">
        {/* Header */}
        <div className="px-4 py-3 border-b border-neutral-800 flex flex-wrap items-start justify-between gap-2.5 bg-gradient-to-r from-cyan-500/10 via-transparent to-transparent">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center shrink-0 mt-0.5">
              <Radar className="h-4 w-4 text-cyan-400" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white leading-snug">
                {primaryMonitor?.name || artifact.title}
              </div>
              {artifact.subtitle && (
                <div className="text-xs text-neutral-400 mt-0.5">{artifact.subtitle}</div>
              )}
              {targetValue && (
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-neutral-400">
                  {safeTargetHref ? (
                    <a
                      href={safeTargetHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-cyan-300 hover:text-cyan-200 truncate max-w-[360px]"
                    >
                      <span className="truncate">{targetValue}</span>
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  ) : (
                    <span className="font-mono text-neutral-300 truncate max-w-[360px]">
                      Query: “{targetValue}”
                    </span>
                  )}
                  {primaryMonitor?.last_run_at && (
                    <span className="text-neutral-500">
                      · Checked {new Date(primaryMonitor.last_run_at).toLocaleString()}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {primaryMonitor && (
              <>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                    typeBadge.tone === "emerald"
                      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                      : "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
                  }`}
                >
                  {typeBadge.label}
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
                    scheduleBadge.tone === "amber"
                      ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                      : "bg-neutral-800 text-neutral-200 border-neutral-700"
                  }`}
                >
                  {scheduleBadge.label}
                </span>
              </>
            )}
            {latestRun && (
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                  latestRun.status === "blocked_captcha" || latestRun.status === "blocked_ssrf"
                    ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
                    : latestRun.changed
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                    : latestRun.baseline_established
                    ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
                    : "bg-neutral-800 text-neutral-400 border-neutral-700"
                }`}
              >
                {latestRun.status === "blocked_captcha"
                  ? "Blocked · CAPTCHA"
                  : latestRun.status === "blocked_ssrf"
                  ? "Blocked · SSRF Guard"
                  : latestRun.changed
                  ? "Change Detected"
                  : latestRun.baseline_established
                  ? "Baseline Snapshot"
                  : "No Diff"}
              </span>
            )}
          </div>
        </div>

        {/* Compliance Gate Notice */}
        {(latestRun?.status === "blocked_captcha" || latestRun?.status === "blocked_ssrf") && (
          <div className="px-4 py-2.5 bg-rose-500/10 border-b border-rose-500/25 flex items-start gap-2 text-xs text-rose-200">
            <ShieldAlert className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
            <div>
              {latestRun.status === "blocked_ssrf"
                ? "SSRF guard blocked a non-public or disallowed target URL before fetching."
                : "Target page presented a CAPTCHA / anti-bot gate. Monitor stopped safely without attempting bypass."}
            </div>
          </div>
        )}

        {/* Latest Diff & Grounded Findings */}
        {(findingsText || diffLines.length > 0 || citations.length > 0) && (
          <div className="p-4 space-y-2.5 bg-neutral-950/40 border-b border-neutral-800/80">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-400">
                Latest Diff &amp; Monitor Findings
              </span>
              {Array.isArray(primaryMonitor?.domain_filter) &&
                primaryMonitor!.domain_filter.length > 0 && (
                  <span className="text-[10px] font-mono text-neutral-400 truncate max-w-[240px]">
                    Domains: {primaryMonitor!.domain_filter.join(", ")}
                  </span>
                )}
            </div>

            {findingsText && (
              <p className="text-xs text-neutral-200 whitespace-pre-wrap leading-relaxed">
                {findingsText}
              </p>
            )}

            {diffLines.length > 0 && (
              <div className="rounded-lg bg-neutral-950 border border-neutral-800 p-2.5 font-mono text-[11px] max-h-44 overflow-y-auto space-y-0.5">
                {diffLines.map((line, idx) => {
                  const lineClass = line.startsWith("+")
                    ? "text-emerald-300 bg-emerald-500/10 px-1.5 rounded"
                    : line.startsWith("-")
                    ? "text-rose-300 bg-rose-500/10 px-1.5 rounded"
                    : "text-neutral-400 px-1.5";
                  return (
                    <div key={`diff-${idx}`} className={`whitespace-pre-wrap break-words ${lineClass}`}>
                      {line}
                    </div>
                  );
                })}
              </div>
            )}

            {citations.length > 0 && (
              <div className="pt-1">
                <div className="text-[10px] uppercase tracking-wider text-neutral-500 mb-1">
                  Source Citations
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {citations.map((url, idx) => {
                    let host = url;
                    try {
                      host = new URL(url).hostname.replace(/^www\./, "");
                    } catch {
                      /* fallback raw */
                    }
                    return (
                      <a
                        key={`${idx}-${url}`}
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] bg-neutral-900 hover:bg-neutral-800 text-cyan-300 border border-neutral-800 hover:border-cyan-500/40 transition-colors"
                      >
                        <span>[{idx + 1}] {host}</span>
                        <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                      </a>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Active Monitors Roster (when listing multiple monitors) */}
        {monitorsList.length > (monData.monitor ? 1 : 0) && (
          <div className="p-3 space-y-1.5">
            <div className="text-[10px] uppercase tracking-wider text-neutral-500 px-1">
              Configured Monitors ({monitorsList.length})
            </div>
            <div className="space-y-1.5 max-h-56 overflow-y-auto">
              {monitorsList.map((m) => {
                const mType = formatWebMonitorTypeBadge(m.monitor_type);
                const mSched = formatWebMonitorScheduleBadge(m.schedule, m.is_active);
                return (
                  <div
                    key={m.id}
                    className="rounded-lg bg-neutral-950/80 border border-neutral-800 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">{m.name}</div>
                      <div className="text-[11px] text-neutral-400 truncate max-w-[320px]">
                        {m.target_url_or_query}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-medium border ${
                          mType.tone === "emerald"
                            ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/25"
                            : "bg-cyan-500/10 text-cyan-300 border-cyan-500/25"
                        }`}
                      >
                        {mType.label}
                      </span>
                      <span className="px-2 py-0.5 rounded text-[10px] bg-neutral-800 text-neutral-300">
                        {mSched.label}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 1-Click Monitor Trigger */}
        {onPrompt && (
          <div className="px-4 py-2.5 bg-neutral-950/60 border-t border-neutral-800 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onPrompt(runPrompt)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Run monitor check now
            </button>
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // 10. BATCH LLC & PROPERTY ENRICHMENT TABLE CARD
  // -------------------------------------------------------------------------
  if (artifact.kind === "batch_enrichment_table") {
    const batchData = d as Partial<BatchEnrichmentTableArtifactData>;
    const rows: BatchEnrichmentRow[] = Array.isArray(batchData.rows) ? batchData.rows : [];
    const totalCount = Number.isFinite(Number(batchData.count)) ? Number(batchData.count) : rows.length;
    const skipTraceTopPrompt = buildBatchSkipTracePrompt(rows);

    const handleDownloadEnrichedCsv = () => {
      try {
        const csvContent =
          typeof batchData.csv_text === "string" && batchData.csv_text.trim().length > 0
            ? batchData.csv_text
            : buildBatchEnrichmentCsvText(batchData);
        const blob = new Blob([csvContent], { type: "text/csv" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "aiwholesail_enriched_leads.csv";
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        toast.success("Downloaded enriched CSV");
      } catch (err) {
        toast.error((err as Error).message || "Failed to export CSV");
      }
    };

    const confidenceBadgeClass = (conf?: string): string => {
      const c = (conf || "baseline").toLowerCase();
      if (c === "high") return "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";
      if (c === "medium") return "bg-cyan-500/15 text-cyan-300 border-cyan-500/30";
      return "bg-neutral-800 text-neutral-400 border-neutral-700";
    };

    return (
      <div className="my-3 rounded-xl border border-cyan-500/25 bg-neutral-900/80 overflow-hidden shadow-lg shadow-black/30">
        {/* Header */}
        <div className="px-4 py-3 border-b border-neutral-800 flex flex-wrap items-center justify-between gap-2.5 bg-gradient-to-r from-cyan-500/10 via-transparent to-transparent">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center shrink-0">
              <Layers className="h-4 w-4 text-cyan-400" />
            </div>
            <div>
              <div className="text-sm font-semibold text-white">{artifact.title}</div>
              {artifact.subtitle && <div className="text-xs text-neutral-400">{artifact.subtitle}</div>}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {batchData.source && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono uppercase bg-neutral-800 text-neutral-300 border border-neutral-700">
                {batchData.source === "pipeline" ? "Pipeline Sync" : "Batch Input"}
              </span>
            )}
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
              {totalCount} {totalCount === 1 ? "Entity" : "Entities"}
            </span>
          </div>
        </div>

        {/* Scrollable Institutional Table */}
        <div className="overflow-x-auto max-h-80 overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-neutral-950/95 border-b border-neutral-800 text-[10px] uppercase tracking-wider text-neutral-400">
              <tr>
                <th className="py-2.5 px-3 font-semibold">Address / Entity</th>
                <th className="py-2.5 px-3 font-semibold">Principal / Decision Maker</th>
                <th className="py-2.5 px-3 font-semibold">Distress Signals</th>
                <th className="py-2.5 px-3 font-semibold">Strategy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-800/80">
              {rows.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-4 px-3 text-center text-neutral-400">
                    No leads returned for batch enrichment.
                  </td>
                </tr>
              )}
              {rows.map((row, idx) => {
                const sosHref =
                  row.state_sos_portal && /^https?:\/\//i.test(row.state_sos_portal)
                    ? row.state_sos_portal
                    : null;
                const tags = Array.isArray(row.distress_tags) ? row.distress_tags : [];
                return (
                  <tr
                    key={row.custom_id || `${row.input}-${idx}`}
                    className="hover:bg-neutral-950/60 transition-colors align-top"
                  >
                    <td className="py-2.5 px-3 min-w-[190px]">
                      {row.property_address && row.property_address !== "—" && (
                        <div className="font-semibold text-white leading-snug">{row.property_address}</div>
                      )}
                      <div className="text-[11px] text-cyan-300 font-medium mt-0.5">
                        {row.entity_or_owner || row.input}
                      </div>
                      {sosHref && (
                        <a
                          href={sosHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-1 inline-flex items-center gap-1 text-[10px] text-neutral-400 hover:text-cyan-300"
                        >
                          State SOS Filing <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      )}
                    </td>
                    <td className="py-2.5 px-3 min-w-[160px]">
                      <div className="font-medium text-emerald-300">
                        {row.likely_principal || "—"}
                      </div>
                      {row.confidence && (
                        <span
                          className={`mt-1 inline-block px-1.5 py-0.5 rounded text-[10px] font-medium border capitalize ${confidenceBadgeClass(
                            row.confidence
                          )}`}
                        >
                          {row.confidence} confidence
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 min-w-[170px]">
                      {tags.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {tags.map((tag) => (
                            <span
                              key={`${row.custom_id}-${tag}`}
                              className="px-1.5 py-0.5 rounded text-[10px] bg-amber-500/10 text-amber-300 border border-amber-500/25"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-neutral-500">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 min-w-[150px] text-neutral-200">
                      {row.suggested_strategy || "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Action Bar: CSV Export + 1-Click Skip-Trace Top Principal */}
        <div className="px-4 py-2.5 bg-neutral-950/60 border-t border-neutral-800 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadEnrichedCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-neutral-950 transition-colors"
          >
            <Download className="h-3.5 w-3.5" /> Download Enriched CSV
          </button>
          {onPrompt && (
            <button
              type="button"
              onClick={() => onPrompt(skipTraceTopPrompt)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 transition-colors"
            >
              <Phone className="h-3.5 w-3.5 text-emerald-400" /> Skip-trace top principal
            </button>
          )}
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // 11. VISION & INSPECTION REHAB SCOPE REPORT CARD
  // -------------------------------------------------------------------------
  if (artifact.kind === "vision_rehab_report") {
    const rehabData = d as Partial<VisionRehabReportArtifactData>;
    const condBadge = formatVisionConditionBadge(
      rehabData.condition_grade,
      rehabData.overall_condition
    );
    const redFlags: string[] = Array.isArray(rehabData.red_flags) ? rehabData.red_flags : [];
    const trades: VisionTradeBreakdownItem[] = Array.isArray(rehabData.trade_breakdown)
      ? rehabData.trade_breakdown
      : [];
    const citations: string[] = Array.isArray(rehabData.citations)
      ? rehabData.citations.filter((u) => typeof u === "string" && /^https?:\/\//i.test(u))
      : [];
    const costPerSqft =
      rehabData.cost_per_sqft != null && Number.isFinite(Number(rehabData.cost_per_sqft))
        ? `$${Number(rehabData.cost_per_sqft).toFixed(2).replace(/\.00$/, "")}/sqft`
        : "—";
    const underwritePrompt = buildVisionUnderwritingPrompt(rehabData);

    const gradeToneClasses: Record<string, string> = {
      emerald: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
      cyan: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
      amber: "bg-amber-500/15 text-amber-300 border-amber-500/30",
      rose: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    };

    const tradeConditionClasses = (cond?: string): string => {
      switch ((cond || "").toLowerCase()) {
        case "good":
          return "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";
        case "fair":
          return "bg-cyan-500/15 text-cyan-300 border-cyan-500/30";
        case "poor":
          return "bg-amber-500/15 text-amber-300 border-amber-500/30";
        case "critical":
          return "bg-rose-500/15 text-rose-300 border-rose-500/30";
        default:
          return "bg-neutral-800 text-neutral-300 border-neutral-700";
      }
    };

    return (
      <div className="my-3 rounded-xl border border-cyan-500/25 bg-neutral-900/80 overflow-hidden shadow-lg shadow-black/30">
        {/* Header */}
        <div className="px-4 py-3 border-b border-neutral-800 flex flex-wrap items-start justify-between gap-2.5 bg-gradient-to-r from-cyan-500/10 via-transparent to-transparent">
          <div className="flex items-start gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center shrink-0 mt-0.5">
              <Wrench className="h-4 w-4 text-cyan-400" />
            </div>
            <div>
              <div className="text-sm font-semibold text-white">{artifact.title}</div>
              <div className="text-xs text-neutral-400 mt-0.5">
                {rehabData.property_address || artifact.subtitle || "Subject Property"}
                {rehabData.sqft ? ` · ${Number(rehabData.sqft).toLocaleString()} sqft` : ""}
                {rehabData.year_built ? ` · Built ${rehabData.year_built}` : ""}
                {rehabData.image_count ? ` · ${rehabData.image_count} photo(s)` : ""}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                gradeToneClasses[condBadge.tone] || gradeToneClasses.amber
              }`}
            >
              {condBadge.label}
            </span>
            {rehabData.recommended_rehab_tier && (
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium capitalize bg-neutral-800 text-neutral-200 border border-neutral-700">
                {String(rehabData.recommended_rehab_tier).replace(/_/g, " ")} Tier
              </span>
            )}
          </div>
        </div>

        {/* Total Estimated Rehab & $/sqft KPI Row */}
        <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-2.5 border-b border-neutral-800/80 bg-neutral-950/40">
          <div className="rounded-lg bg-neutral-950/90 border border-neutral-800 p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-cyan-400">
              Total Estimated Rehab
            </div>
            <div className="text-lg font-semibold text-white mt-0.5">
              {fmtMoney(rehabData.total_estimated_rehab)}
            </div>
          </div>

          <div className="rounded-lg bg-neutral-950/90 border border-neutral-800 p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
              Rehab Cost / Sqft
            </div>
            <div className="text-lg font-semibold text-cyan-300 mt-0.5">{costPerSqft}</div>
          </div>

          <div className="rounded-lg bg-neutral-950/90 border border-neutral-800 p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
              Scope Classification
            </div>
            <div className="text-sm font-semibold text-white capitalize mt-1">
              {String(rehabData.recommended_rehab_tier || "light_moderate").replace(/_/g, " ")}
            </div>
          </div>
        </div>

        {/* Red Flags Callout Pills */}
        {redFlags.length > 0 && (
          <div className="px-4 py-3 border-b border-neutral-800/80 bg-rose-500/5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-rose-300 mb-2">
              <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
              Inspection Red Flags ({redFlags.length})
            </div>
            <div className="flex flex-wrap gap-1.5">
              {redFlags.map((flag, idx) => (
                <span
                  key={`flag-${idx}`}
                  className="px-2.5 py-1 rounded-md text-xs font-medium bg-rose-500/15 text-rose-200 border border-rose-500/30"
                >
                  {flag}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Itemized Trade Breakdown Rows */}
        {trades.length > 0 && (
          <div className="p-4 space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-300">
              Itemized Trade Breakdown ({trades.length} Trades)
            </div>
            <div className="divide-y divide-neutral-800/80 rounded-lg border border-neutral-800 bg-neutral-950/80 overflow-hidden">
              {trades.map((t, idx) => (
                <div
                  key={`${t.trade}-${idx}`}
                  className="px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-white capitalize">
                        {String(t.trade || "").replace(/_/g, " ")}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase border ${tradeConditionClasses(
                          t.condition
                        )}`}
                      >
                        {t.condition || "fair"}
                      </span>
                    </div>
                    {t.notes && (
                      <div className="text-[11px] text-neutral-400 mt-0.5 leading-snug">{t.notes}</div>
                    )}
                  </div>
                  <div className="text-xs font-mono font-semibold text-white shrink-0">
                    {fmtMoney(t.estimated_cost)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Grounded Citations (if multimodal / web sources returned) */}
        {citations.length > 0 && (
          <div className="px-4 pb-3 flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] uppercase tracking-wider text-neutral-500 mr-1">Sources:</span>
            {citations.map((url, idx) => (
              <a
                key={`rehab-cit-${idx}`}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] bg-neutral-900 text-cyan-300 border border-neutral-800 hover:border-cyan-500/40"
              >
                [{idx + 1}] Reference <ExternalLink className="h-2.5 w-2.5" />
              </a>
            ))}
          </div>
        )}

        {/* 1-Click Send Rehab to 5-Strategy Underwriting */}
        {onPrompt && (
          <div className="px-4 py-2.5 bg-neutral-950/60 border-t border-neutral-800 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onPrompt(underwritePrompt)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 transition-colors"
            >
              <Calculator className="h-3.5 w-3.5" /> Send Rehab to 5-Strategy Underwriting
            </button>
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // 12. 3-OPTION SELLER ANCHOR & BUYER DISPO DEAL MEMO CARD
  // -------------------------------------------------------------------------
  if (artifact.kind === "deal_memo_card") {
    const memo = d as Partial<DealMemoCardArtifactData>;
    const sellerOptions: DealMemoSellerOption[] = Array.isArray(memo.seller_options)
      ? memo.seller_options
      : [];
    const cashMaoPrice =
      sellerOptions[0]?.offer_price ??
      sellerOptions.find((o) => o?.id === "cash_close")?.offer_price ??
      null;
    const keyRisks: string[] = Array.isArray(memo.key_risks) ? memo.key_risks : [];
    const citations: string[] = Array.isArray(memo.citations)
      ? memo.citations.filter((u) => typeof u === "string" && /^https?:\/\//i.test(u))
      : [];
    const flipProfit = Number(memo.projected_flip_profit ?? 0);
    const buyerRoiPct =
      memo.projected_buyer_roi_pct != null && Number.isFinite(Number(memo.projected_buyer_roi_pct))
        ? Number(memo.projected_buyer_roi_pct)
        : null;
    const rentYieldPct =
      memo.gross_rent_yield_pct != null && Number.isFinite(Number(memo.gross_rent_yield_pct))
        ? Number(memo.gross_rent_yield_pct)
        : null;
    const assignmentContractPrompt = buildDealMemoAssignmentContractPrompt(memo);

    const handleCopyBuyerBlast = async () => {
      try {
        await navigator.clipboard.writeText(memo.buyer_blast_copy || "");
        setCopiedBlast(true);
        toast.success("Copied Cash-Buyer Blast to clipboard");
        setTimeout(() => setCopiedBlast(false), 2000);
      } catch {
        toast.error("Failed to copy Cash-Buyer Blast");
      }
    };

    const handleDownloadMemoMarkdown = () => {
      try {
        downloadDealMemoMarkdown(memo);
        toast.success("Downloaded Deal Memo (.md)");
      } catch (err) {
        toast.error((err as Error).message || "Failed to download Deal Memo");
      }
    };

    const optionAccent = (opt: DealMemoSellerOption, idx: number) => {
      const id = (opt.id || "").toLowerCase();
      if (id === "cash_close" || idx === 0) {
        return {
          border: "border-cyan-500/35",
          pill: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
          title: "text-cyan-400",
          fallbackLabel: "Cash Close",
        };
      }
      if (id === "novation_partner" || idx === 1) {
        return {
          border: "border-emerald-500/35",
          pill: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
          title: "text-emerald-400",
          fallbackLabel: "Novation Partner",
        };
      }
      return {
        border: "border-amber-500/35",
        pill: "bg-amber-500/15 text-amber-300 border-amber-500/30",
        title: "text-amber-400",
        fallbackLabel: "Creative Seller Finance",
      };
    };

    return (
      <div className="my-3 rounded-xl border border-cyan-500/25 bg-neutral-900/80 overflow-hidden shadow-lg shadow-black/30">
        {/* Header */}
        <div className="px-4 py-3 border-b border-neutral-800 flex flex-wrap items-start justify-between gap-2.5 bg-gradient-to-r from-cyan-500/10 via-transparent to-transparent">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center shrink-0 mt-0.5">
              <Briefcase className="h-4 w-4 text-cyan-400" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white leading-snug">
                {artifact.title}
              </div>
              <div className="text-xs text-neutral-400 mt-0.5">
                {artifact.subtitle ||
                  `${memo.property_address || "Subject Property"} · Rehab ${fmtMoney(
                    memo.estimated_rehab
                  )} · Assignment Fee ${fmtMoney(memo.target_assignment_fee)}`}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
              3-Option Offer &amp; Dispo Packet
            </span>
            {memo.mode && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-neutral-800 text-neutral-300 border border-neutral-700">
                {memo.mode === "perplexity_structured_json"
                  ? "Perplexity JSON"
                  : "Institutional Math"}
              </span>
            )}
          </div>
        </div>

        {/* Top KPI Strip: ARV · Cash MAO · Buyer Dispo Ask · Projected Flip Profit */}
        <div className="p-4 grid grid-cols-2 lg:grid-cols-4 gap-2.5 border-b border-neutral-800/80 bg-neutral-950/40">
          <div className="rounded-lg bg-neutral-950/90 border border-neutral-800 p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
              ARV
            </div>
            <div className="text-lg font-semibold text-white mt-0.5">{fmtMoney(memo.arv)}</div>
            <div className="text-[11px] text-neutral-400 mt-0.5">
              Rehab: <span className="text-neutral-200">{fmtMoney(memo.estimated_rehab)}</span>
            </div>
          </div>

          <div className="rounded-lg bg-neutral-950/90 border border-neutral-800 p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-cyan-400">
              Cash MAO
            </div>
            <div className="text-lg font-semibold text-white mt-0.5">
              {fmtMoney(cashMaoPrice)}
            </div>
            <div className="text-[11px] text-neutral-400 mt-0.5">
              Fee: <span className="text-cyan-300">{fmtMoney(memo.target_assignment_fee)}</span>
            </div>
          </div>

          <div className="rounded-lg bg-neutral-950/90 border border-neutral-800 p-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-400">
              Buyer Dispo Ask
            </div>
            <div className="text-lg font-semibold text-white mt-0.5">
              {fmtMoney(memo.buyer_ask_price)}
            </div>
            <div className="text-[11px] text-neutral-400 mt-0.5">
              {rentYieldPct != null ? (
                <>
                  Gross Yield: <span className="text-neutral-200">{rentYieldPct}%</span>
                </>
              ) : (
                "End-Buyer Entry"
              )}
            </div>
          </div>

          <div className="rounded-lg bg-neutral-950/90 border border-neutral-800 p-3">
            <div className="flex items-center justify-between gap-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
              <span>Projected Flip Profit</span>
              {buyerRoiPct != null && (
                <span className="font-mono text-emerald-300">{buyerRoiPct}% ROI</span>
              )}
            </div>
            <div
              className={`text-lg font-semibold mt-0.5 ${
                flipProfit >= 0 ? "text-emerald-400" : "text-rose-400"
              }`}
            >
              {fmtMoney(memo.projected_flip_profit)}
            </div>
            <div className="text-[11px] text-neutral-400 mt-0.5">
              {buyerRoiPct != null ? `${buyerRoiPct}% Buyer ROI` : "Net Flip Spread"}
            </div>
          </div>
        </div>

        {/* 3-Option Seller Anchor Cards */}
        {sellerOptions.length > 0 && (
          <div className="p-4 border-b border-neutral-800/80 space-y-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-300">
              3-Option Seller Anchor Matrix
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              {sellerOptions.map((opt, idx) => {
                const acc = optionAccent(opt, idx);
                return (
                  <div
                    key={opt.id || idx}
                    className={`rounded-lg bg-neutral-950/85 border ${acc.border} p-3 flex flex-col justify-between gap-2`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-1.5 mb-1">
                        <span
                          className={`text-[11px] font-semibold uppercase tracking-wider ${acc.title}`}
                        >
                          {opt.label || acc.fallbackLabel}
                        </span>
                        {opt.timeline && (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${acc.pill}`}
                          >
                            {opt.timeline}
                          </span>
                        )}
                      </div>
                      <div className="text-lg font-semibold text-white">
                        {fmtMoney(opt.offer_price)}
                      </div>
                      {opt.terms_summary && (
                        <p className="text-xs text-neutral-300 mt-1.5 leading-snug">
                          {opt.terms_summary}
                        </p>
                      )}
                    </div>
                    {opt.best_for && (
                      <div className="pt-2 border-t border-neutral-800/80 text-[11px] text-neutral-400">
                        <span className="font-semibold text-neutral-300">Best for:</span>{" "}
                        {opt.best_for}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Executive Summary, Key Risks & Seller Pitch */}
        {(memo.executive_summary || keyRisks.length > 0 || memo.seller_pitch_script || citations.length > 0) && (
          <div className="p-4 space-y-3 bg-neutral-950/30">
            {memo.executive_summary && (
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-cyan-400 mb-1">
                  Executive Summary
                </div>
                <p className="text-xs text-neutral-200 leading-relaxed">
                  {memo.executive_summary}
                </p>
              </div>
            )}

            {keyRisks.length > 0 && (
              <div>
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-400 mb-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                  Key Underwriting Risks ({keyRisks.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {keyRisks.map((risk, idx) => (
                    <span
                      key={`memo-risk-${idx}`}
                      className="px-2.5 py-1 rounded-md text-xs bg-amber-500/10 text-amber-200 border border-amber-500/25"
                    >
                      {risk}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {memo.seller_pitch_script && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowSellerPitch((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-cyan-400 hover:text-cyan-300 transition-colors"
                >
                  {showSellerPitch ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                  {showSellerPitch
                    ? "Hide 3-Option Seller Presentation Script"
                    : "View 3-Option Seller Presentation Script"}
                </button>
                {showSellerPitch && (
                  <div className="mt-2 rounded-lg bg-neutral-950/90 border border-neutral-800 p-3">
                    <div className="flex justify-end mb-1.5">
                      <CopyButton text={memo.seller_pitch_script} label="Copy Seller Script" />
                    </div>
                    <pre className="text-xs text-neutral-200 whitespace-pre-wrap font-sans leading-relaxed">
                      {memo.seller_pitch_script}
                    </pre>
                  </div>
                )}
              </div>
            )}

            {citations.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="text-[10px] uppercase tracking-wider text-neutral-500 mr-1">
                  Sources:
                </span>
                {citations.map((url, idx) => {
                  let host = url;
                  try {
                    host = new URL(url).hostname.replace(/^www\./, "");
                  } catch {
                    /* fallback */
                  }
                  return (
                    <a
                      key={`memo-cit-${idx}`}
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] bg-neutral-900 text-cyan-300 border border-neutral-800 hover:border-cyan-500/40"
                    >
                      [{idx + 1}] {host} <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Action Buttons: Copy Cash-Buyer Blast · Download Deal Memo (.md) · Generate Assignment Contract PDF */}
        <div className="px-4 py-2.5 bg-neutral-950/60 border-t border-neutral-800 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopyBuyerBlast}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-neutral-950 transition-colors"
          >
            {copiedBlast ? (
              <>
                <Check className="h-3.5 w-3.5" /> Copied!
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" /> Copy Cash-Buyer Blast
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleDownloadMemoMarkdown}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 transition-colors"
          >
            <Download className="h-3.5 w-3.5 text-cyan-400" /> Download Deal Memo (.md)
          </button>

          {onPrompt && (
            <button
              type="button"
              onClick={() => onPrompt(assignmentContractPrompt)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 transition-colors"
            >
              <FileText className="h-3.5 w-3.5 text-emerald-400" /> Generate Assignment Contract PDF
            </button>
          )}
        </div>
      </div>
    );
  }

  return null;
}
