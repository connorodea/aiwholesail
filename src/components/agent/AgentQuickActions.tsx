import {
  Search,
  Building2,
  Calculator,
  Globe,
  Layers,
  Phone,
  Radar,
  Users,
  FileText,
  Bell,
  Flame,
  Wrench,
} from "lucide-react";

/**
 * Actionable Wholesaler & Real Estate Investor Playbook Cards.
 *
 * Supports `variant="compact"` (4 cards for Cmd+K modal) and `variant="full"`
 * (12 full-lifecycle investor workflows for the Agentic OS Workspace).
 */

export interface QuickActionItem {
  icon: typeof Search;
  category: string;
  label: string;
  hint: string;
  prompt: string;
  tone: "cyan" | "green" | "amber" | "rose";
}

export const AGENT_PLAYBOOK_ACTIONS: QuickActionItem[] = [
  {
    icon: Search,
    category: "Sourcing",
    label: "Hunt wholesale spreads",
    hint: "Top undervalued listings in a ZIP",
    prompt: "Find me the top 5 wholesale deals in 85032 — sort by equity spread and show 70% MAO.",
    tone: "cyan",
  },
  {
    icon: Flame,
    category: "Off-Market",
    label: "Distressed & absentee leads",
    hint: "Pre-foreclosure & high-equity owners",
    prompt: "Find distressed, absentee, or pre-foreclosure off-market leads in ",
    tone: "rose",
  },
  {
    icon: Calculator,
    category: "Underwriting",
    label: "5-Strategy Underwriting",
    hint: "Wholesale · Flip · BRRRR · DSCR · Sub-To",
    prompt:
      "Run full 5-strategy investor underwriting on 123 Main St: list price $240,000, ARV $345,000, 1,650 sqft, built 1984, light_moderate rehab, rent $2,450/mo.",
    tone: "green",
  },
  {
    icon: Building2,
    category: "Valuation",
    label: "Run ARV & comps",
    hint: "Defensible fair-value comp range",
    prompt: "Run comps and ARV valuation for ",
    tone: "amber",
  },
  {
    icon: Phone,
    category: "Acquisitions",
    label: "Skip-trace & cold-call kit",
    hint: "Owner phones + script + 3-step SMS",
    prompt: "Skip-trace the owner of ",
    tone: "cyan",
  },
  {
    icon: Users,
    category: "Dispositions",
    label: "Match cash buyers & blast",
    hint: "Score buyers + write SMS/email pitch",
    prompt: "Check my Deal Pipeline and match my top deal against my Cash Buyers database with a disposition blast.",
    tone: "green",
  },
  {
    icon: FileText,
    category: "Offer & Dispo",
    label: "3-Option Offer & Dispo Packet",
    hint: "Cash MAO · Novation · Creative + Buyer Blast",
    prompt:
      "Generate a 3-Option Offer & Dispo Packet (Cash Close, Novation Partner, and Creative Seller Finance + Cash-Buyer Blast) for 4512 E Cactus Rd, Phoenix, AZ 85032: asking $295,000, ARV $395,000, estimated rehab $38,000, market rent $2,550/mo, inherited absentee owner.",
    tone: "amber",
  },
  {
    icon: Bell,
    category: "Automation",
    label: "Arm 24/7 Spread Alert",
    hint: "Auto-watch any ZIP for $35k+ deals",
    prompt: "Create a daily 24/7 wholesale spread alert for ZIP 48371 with minimum $35,000 spread on single-family houses.",
    tone: "rose",
  },
  {
    icon: Globe,
    category: "Browser Agent",
    label: "Browser Agent: County & LLC",
    hint: "Probabilistic Decisions trace on public URLs",
    prompt:
      "Use the Probabilistic Browser Agent to inspect public real-estate, county assessor, or LLC records and extract parcel & owner findings at ",
    tone: "cyan",
  },
  {
    icon: Radar,
    category: "Monitors",
    label: "Page & News Monitors",
    hint: "Watch county dockets, listings & catalysts",
    prompt:
      "Create a daily Search News monitor for Phoenix AZ zoning changes, major employer relocations, and distressed property auctions, then run a monitor check now.",
    tone: "amber",
  },
  {
    icon: Layers,
    category: "Batch Intel",
    label: "Batch LLC Enrichment",
    hint: "Uncover principals & export enriched CSV",
    prompt:
      "Run batch LLC & owner enrichment on my Deal Pipeline leads to uncover managing principals, distress signals, and a downloadable CSV.",
    tone: "green",
  },
  {
    icon: Wrench,
    category: "Rehab Scope",
    label: "Vision & Bid Rehab Scope",
    hint: "Itemize trade costs from photos or notes",
    prompt:
      "Run a Vision & Inspection Rehab Scope on 123 Main St (1,650 sqft, built 1978): 22-year curling roof shingles, original Federal Pacific panel, dated oak kitchen, worn carpet, and 2006 HVAC.",
    tone: "rose",
  },
];

const TONE_STYLES: Record<string, string> = {
  cyan: "border-cyan-500/30 hover:border-cyan-400/60 hover:bg-cyan-500/10 [&_svg]:text-cyan-400",
  green: "border-emerald-500/30 hover:border-emerald-400/60 hover:bg-emerald-500/10 [&_svg]:text-emerald-400",
  amber: "border-amber-500/30 hover:border-amber-400/60 hover:bg-amber-500/10 [&_svg]:text-amber-400",
  rose: "border-rose-500/30 hover:border-rose-400/60 hover:bg-rose-500/10 [&_svg]:text-rose-400",
};

interface Props {
  onPick: (prompt: string, autoSend: boolean) => void;
  variant?: "compact" | "full";
}

export function AgentQuickActions({ onPick, variant = "compact" }: Props) {
  const items = variant === "full" ? AGENT_PLAYBOOK_ACTIONS : AGENT_PLAYBOOK_ACTIONS.slice(0, 4);

  return (
    <div
      className={
        variant === "full"
          ? "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-w-4xl mx-auto w-full"
          : "grid grid-cols-2 gap-2.5 max-w-md mx-auto w-full"
      }
    >
      {items.map((a) => {
        const autoSend = !a.prompt.endsWith(" ");
        const Icon = a.icon;
        return (
          <button
            key={a.label}
            type="button"
            onClick={() => onPick(a.prompt, autoSend)}
            className={`group text-left rounded-xl border bg-neutral-900/50 px-3.5 py-3 transition-all ${TONE_STYLES[a.tone]}`}
          >
            <div className="flex items-center justify-between mb-1.5">
              <Icon className="h-4 w-4 transition-colors" />
              <span className="text-[10px] font-mono uppercase tracking-wider text-neutral-500 group-hover:text-neutral-300">
                {a.category}
              </span>
            </div>
            <div className="text-sm font-medium text-neutral-100 group-hover:text-white leading-snug">
              {a.label}
            </div>
            <div className="text-[11px] text-neutral-500 mt-0.5 group-hover:text-neutral-400 leading-snug">
              {a.hint}
            </div>
          </button>
        );
      })}
    </div>
  );
}
