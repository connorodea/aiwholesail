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
      {/* Subtle static ambient halo behind hero (smooth radial gradient, no large-area blur) */}
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-1/2 -z-10 h-80 w-[min(40rem,100%)] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(0,196,200,0.10)_0%,rgba(0,196,200,0.035)_45%,transparent_84%)]"
      />

      <AgentOrb size="lg" />
      <p className="mt-5 text-[13px] font-medium tracking-[-0.005em] text-white/75">
        Welcome to AIWholesail Agent
      </p>
      <h1 className="mt-1.5 text-balance text-[34px] font-semibold leading-[1.1] tracking-[-0.025em] text-white sm:text-[40px]">
        Where are you investing next?
      </h1>
      <p className="mt-3 max-w-md text-balance text-[15px] leading-[1.5] text-white/80">
        One agent for flippers and wholesalers: find leads, check comps, size your offer and read the market. Every lead links to its source.
      </p>

      <form onSubmit={onSubmit} className="mt-7 flex w-full max-w-xl flex-col gap-2.5 sm:flex-row">
        <label htmlFor="market" className="sr-only">
          City and state, ZIP code, county or property address
        </label>
        <div className="lg-capsule lg-rim relative flex h-14 min-h-[56px] w-full shrink-0 items-center rounded-full px-4 sm:w-auto sm:flex-1">
          <MapPin
            className="pointer-events-none mr-3 size-5 shrink-0 text-cyan-300"
            aria-hidden
          />
          <input
            id="market"
            value={draftLocation}
            onChange={(e) => onDraftLocationChange(e.target.value)}
            maxLength={160}
            autoComplete="off"
            placeholder="City, state, ZIP code or address"
            className="h-full min-h-[44px] min-w-0 flex-1 rounded-lg !border-0 !border-transparent !bg-transparent p-0 text-[15px] !text-white !shadow-none placeholder:!text-white/70 focus:!border-transparent focus:!shadow-none focus-visible:!outline focus-visible:!outline-2 focus-visible:!-outline-offset-2 focus-visible:!outline-cyan-300"
          />
        </div>
        <button
          type="submit"
          disabled={!hasLocation}
          className={`inline-flex h-14 shrink-0 items-center justify-center gap-2 rounded-full bg-cyan-500 px-6 text-[15px] font-semibold text-black shadow-[0_6px_24px_-4px_rgba(0,196,200,0.52),inset_0_1px_0_rgba(255,255,255,0.45)] transition-colors duration-150 motion-reduce:transition-none hover:bg-cyan-400 disabled:cursor-not-allowed disabled:bg-white/[0.12] disabled:text-white/70 disabled:shadow-none ${FOCUS}`}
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
            className={`lg-btn min-h-[44px] rounded-full px-4 text-[13px] font-medium text-white/90 hover:text-white ${FOCUS}`}
          >
            {m}
          </button>
        ))}
      </div>

      <p className="mt-4 text-[12px] text-white/75">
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
        className="pointer-events-none absolute left-1/2 top-6 -z-10 h-64 w-[min(36rem,100%)] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(0,196,200,0.10)_0%,rgba(0,196,200,0.03)_46%,transparent_84%)]"
      />

      <section className="flex flex-col items-center text-center">
        <AgentOrb size="md" />
        <p className="mt-5 text-[13px] font-medium text-white/75">
          {details.name} agent · {workspace.location}
        </p>
        <h1 className="mt-1.5 text-balance text-[28px] font-semibold leading-[1.14] tracking-[-0.02em] text-white sm:text-[36px]">
          How can I help you in {cityLabel}?
        </h1>
        <p className="mt-2.5 max-w-md text-balance text-[15px] leading-[1.5] text-white/80">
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
            className={`lg-surface lg-surface-control lg-surface-interactive group flex min-h-[112px] flex-col justify-between rounded-2xl p-5 text-left text-[15px] font-medium leading-[1.35] text-white/95 hover:text-white disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`}
          >
            <span>{label}</span>
            <span className="mt-4 flex items-center justify-between text-white/75">
              <Sparkles size={15} className="text-cyan-300" />
              <ArrowRight
                size={15}
                className="opacity-0 transition-opacity duration-150 group-hover:opacity-100 motion-reduce:transition-none"
              />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
