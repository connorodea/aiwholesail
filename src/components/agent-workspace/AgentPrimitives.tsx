import { useLayoutEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { AGENT_DETAILS, AGENT_IDS, type InvestmentAgent } from '@/lib/investment-research';
import { AGENT_ICONS, agentRadioProps, FOCUS } from './utils';

export function AgentOrb({ size }: { size: 'sm' | 'md' | 'lg' }) {
  const box = size === 'sm' ? 'size-7' : size === 'md' ? 'size-14' : 'size-[68px]';
  const icon = size === 'sm' ? 13 : size === 'md' ? 22 : 26;
  const glow =
    size === 'sm'
      ? 'shadow-[0_0_16px_-4px_rgba(0,196,200,0.45),inset_0_1px_1px_rgba(255,255,255,0.45)]'
      : size === 'md'
        ? 'shadow-[0_0_48px_-8px_rgba(0,196,200,0.52),inset_0_1px_1.5px_rgba(255,255,255,0.55)]'
        : 'shadow-[0_0_68px_-8px_rgba(0,196,200,0.58),inset_0_1.5px_2px_rgba(255,255,255,0.6)]';

  return (
    <span
      aria-hidden
      className={`relative grid ${box} shrink-0 place-items-center rounded-full bg-[radial-gradient(circle_at_30%_22%,#a3f1f4_0%,#00c4c8_48%,#057a7d_92%)] ring-1 ring-white/25 ${glow}`}
    >
      <span className="pointer-events-none absolute inset-[14%] rounded-full border border-white/35" />
      <Sparkles size={icon} strokeWidth={1.9} className="relative text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.28)]" />
    </span>
  );
}

/**
 * Calm ambient teal light fields and faint noise grain behind the entire
 * workspace so Liquid Glass surfaces have depth and light to refract.
 * Fully static under prefers-reduced-motion.
 */
export function AmbientBackdrop() {
  return (
    <div aria-hidden className="lg-backdrop">
      <div className="lg-aurora lg-aurora-top" />
      <div className="lg-aurora lg-aurora-left" />
      <div className="lg-aurora lg-aurora-right" />
      <div className="lg-aurora lg-aurora-bottom" />
      <div className="lg-grain" />
    </div>
  );
}

// Liquid Glass pill tab bar with icon above label and a sliding darker inset glass pill.
export function AgentSegmentedControl({
  agent,
  onSelect,
  className = 'mx-auto hidden sm:inline-flex',
}: {
  agent: InvestmentAgent;
  onSelect: (id: InvestmentAgent) => void;
  className?: string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<Partial<Record<InvestmentAgent, HTMLButtonElement | null>>>({});
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const update = () => {
      const track = trackRef.current;
      const activeBtn = buttonRefs.current[agent];
      if (!track || !activeBtn || activeBtn.offsetWidth === 0) return;
      setPill({ left: activeBtn.offsetLeft, width: activeBtn.offsetWidth });
    };

    update();
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(track);
    let active = true;
    document.fonts?.ready.then(() => {
      if (active) update();
    }).catch(() => {});
    return () => {
      active = false;
      ro.disconnect();
    };
  }, [agent]);

  return (
    <div
      ref={trackRef}
      role="radiogroup"
      aria-label="Choose agent"
      className={`lg-pill lg-rim items-center rounded-full p-1.5 ${className}`}
    >
      {pill && (
        <span
          aria-hidden
          style={{
            width: `${pill.width}px`,
            transform: `translate3d(${pill.left}px, 0, 0)`,
          }}
          className="lg-pill-active pointer-events-none absolute bottom-1.5 left-0 top-1.5 z-0 rounded-full transition-[transform,width] duration-200 ease-out motion-reduce:transition-none"
        />
      )}
      {AGENT_IDS.map((id) => {
        const Icon = AGENT_ICONS[id];
        const selected = id === agent;
        return (
          <button
            key={id}
            ref={(el) => {
              buttonRefs.current[id] = el;
            }}
            type="button"
            {...agentRadioProps(selected)}
            aria-label={AGENT_DETAILS[id].name}
            onClick={() => onSelect(id)}
            className={`group relative z-10 flex min-h-[46px] min-w-[64px] flex-col items-center justify-center gap-0.5 whitespace-nowrap rounded-full px-2.5 py-1 transition-colors duration-150 motion-reduce:transition-none sm:min-w-[68px] sm:px-3 lg:px-3.5 2xl:min-w-[108px] 2xl:px-4 ${
              selected
                ? `${!pill ? 'lg-pill-active ' : ''}text-cyan-200`
                : 'text-white/85 hover:text-white'
            } ${FOCUS}`}
          >
            <Icon
              size={17}
              strokeWidth={selected ? 2 : 1.75}
              aria-hidden
              className={`shrink-0 transition-colors duration-150 motion-reduce:transition-none ${
                selected
                  ? 'text-cyan-300 drop-shadow-[0_0_8px_rgba(0,196,200,0.6)]'
                  : 'text-white/85 group-hover:text-white'
              }`}
            />
            <span className={`text-[11px] leading-[1.2] tracking-[0.005em] ${selected ? 'font-semibold' : 'font-medium'}`}>
              <span className="hidden lg:inline">{AGENT_DETAILS[id].name}</span>
              <span className="lg:hidden">{AGENT_DETAILS[id].short}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
