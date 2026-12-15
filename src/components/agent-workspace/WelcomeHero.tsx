import type { FormEvent } from 'react';
import { ArrowRight, MapPin, Sparkles } from 'lucide-react';
import { AGENT_DETAILS, type InvestmentAgent, type Workspace } from '@/lib/investment-research';
import { AgentOrb } from './AgentPrimitives';
import { FOCUS, SAMPLE_MARKETS } from './utils';

export function MarketPickerHero({
  draftLocation,
  onDraftLocationChange,
  onSubmit,
}: {
  draftLocation: string;
  onDraftLocationChange: (value: string) => void;
  onSubmit: (event?: FormEvent, location?: string) => void;
}) {
  const hasLocation = Boolean(draftLocation.trim());

  return (
    <section className="relative flex min-h-[68vh] flex-col items-center justify-center py-8 text-center sm:py-12">
      {/* Subtle static Siri/Apple Intelligence halo behind hero */}
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-1/2 -z-10 h-72 w-[min(36rem,100%)] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(0,196,200,0.14),rgba(0,196,200,0.03)_58%,transparent)] blur-2xl"
      />

      <AgentOrb size="lg" />
      <p className="mt-5 text-[13px] font-medium tracking-[-0.005em] text-white/60">
        Welcome to AIWholesail Agent
      </p>
      <h1 className="mt-1.5 text-balance text-[34px] font-semibold leading-[1.1] tracking-[-0.025em] text-white sm:text-[40px]">
        Where are you investing next?
      </h1>
      <p className="mt-3 max-w-md text-balance text-[15px] leading-[1.5] text-white/60">
        One agent for flippers and wholesalers: find leads, check comps, size your offer and read the market. Every lead links to its source.
      </p>

      <form onSubmit={onSubmit} className="mt-7 flex w-full max-w-xl flex-col gap-2.5 sm:flex-row">
        <label htmlFor="market" className="sr-only">
          City and state, ZIP code, county or property address
        </label>
        <div className="relative flex-1">
          <MapPin
            className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-cyan-400"
            aria-hidden
          />
          <input
            id="market"
            value={draftLocation}
            onChange={(e) => onDraftLocationChange(e.target.value)}
            maxLength={160}
            autoComplete="off"
            placeholder="City, state, ZIP code or address"
            className="h-14 w-full rounded-2xl !border !border-white/[0.11] !bg-white/[0.05] pl-12 pr-4 text-[15px] !text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] backdrop-blur-xl transition-[border-color,box-shadow,background-color] duration-200 motion-reduce:transition-none placeholder:!text-white/40 hover:!border-white/[0.18] focus:!border-cyan-400/60 focus:!bg-white/[0.07] focus:!shadow-[0_0_0_1px_rgba(0,196,200,0.32),0_0_38px_-6px_rgba(0,196,200,0.45)]"
          />
        </div>
        <button
          type="submit"
          disabled={!hasLocation}
          className={`inline-flex h-14 shrink-0 items-center justify-center gap-2 rounded-2xl bg-cyan-500 px-6 text-[15px] font-semibold text-black shadow-[0_4px_20px_-4px_rgba(0,196,200,0.45)] transition-colors duration-150 motion-reduce:transition-none hover:bg-cyan-400 disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40 disabled:shadow-none ${FOCUS}`}
        >
          <span>Open market</span>
          <ArrowRight size={16} />
        </button>
      </form>

      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {SAMPLE_MARKETS.map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => onDraftLocationChange(m)}
            className={`min-h-[44px] rounded-full border border-white/[0.08] bg-white/[0.03] px-3.5 text-[13px] font-medium text-white/65 transition-colors hover:border-white/[0.16] hover:bg-white/[0.07] hover:text-white sm:min-h-[36px] ${FOCUS}`}
          >
            {m}
          </button>
        ))}
      </div>

      <p className="mt-4 text-[12px] text-white/45">
        Opening a market is free. Research runs only when you click.
      </p>
    </section>
  );
}

export function WorkspaceEmptyHero({
  workspace,
  agent,
  canRun,
  onSelectStarter,
}: {
  workspace: Workspace;
  agent: InvestmentAgent;
  canRun: boolean;
  onSelectStarter: (prompt: string) => void;
}) {
  const details = AGENT_DETAILS[agent];
  const cityLabel = workspace.location.split(',')[0];

  return (
    <div className="relative pt-8 sm:pt-14">
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-8 -z-10 h-56 w-[min(32rem,100%)] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(0,196,200,0.13),rgba(0,196,200,0.03)_58%,transparent)] blur-2xl"
      />

      <section className="flex flex-col items-center text-center">
        <AgentOrb size="md" />
        <p className="mt-5 text-[13px] font-medium text-white/60">
          {details.name} agent · {workspace.location}
        </p>
        <h1 className="mt-1.5 text-balance text-[28px] font-semibold leading-[1.14] tracking-[-0.02em] text-white sm:text-[36px]">
          How can I help you in {cityLabel}?
        </h1>
        <p className="mt-2.5 max-w-md text-balance text-[15px] leading-[1.5] text-white/60">
          {details.description}
        </p>
      </section>

      <div className="mt-8 grid gap-3 sm:grid-cols-2">
        {details.actions.map(([label, prompt]) => (
          <button
            key={label}
            type="button"
            disabled={!canRun}
            onClick={() => onSelectStarter(prompt)}
            className={`group flex min-h-[112px] flex-col justify-between rounded-2xl border border-white/[0.07] bg-white/[0.03] p-5 text-left text-[15px] font-medium leading-[1.35] text-white/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-colors duration-150 motion-reduce:transition-none hover:border-white/[0.14] hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:bg-white/[0.02] disabled:text-white/40 ${FOCUS}`}
          >
            <span>{label}</span>
            <span className="mt-4 flex items-center justify-between text-white/40">
              <Sparkles size={15} className="text-cyan-400/80" />
              <ArrowRight
                size={15}
                className="opacity-0 transition-[opacity,transform] duration-150 group-hover:translate-x-0.5 group-hover:opacity-100 motion-reduce:transform-none motion-reduce:transition-none"
              />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
