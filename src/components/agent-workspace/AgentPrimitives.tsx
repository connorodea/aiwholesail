import { useLayoutEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { AGENT_DETAILS, AGENT_IDS, type InvestmentAgent } from '@/lib/investment-research';
import { FOCUS } from './utils';

export function AgentOrb({ size }: { size: 'sm' | 'md' | 'lg' }) {
  const box = size === 'sm' ? 'size-7' : size === 'md' ? 'size-14' : 'size-[68px]';
  const icon = size === 'sm' ? 13 : size === 'md' ? 22 : 26;
  const glow =
    size === 'sm'
      ? ''
      : size === 'md'
        ? 'shadow-[0_0_48px_-8px_rgba(0,196,200,0.48),inset_0_1px_1px_rgba(255,255,255,0.45)]'
        : 'shadow-[0_0_64px_-8px_rgba(0,196,200,0.52),inset_0_1px_1.5px_rgba(255,255,255,0.5)]';

  return (
    <span
      aria-hidden
      className={`relative grid ${box} shrink-0 place-items-center rounded-full bg-[radial-gradient(circle_at_30%_22%,#a3f1f4_0%,#00c4c8_48%,#057a7d_92%)] ring-1 ring-white/20 ${glow}`}
    >
      <span className="pointer-events-none absolute inset-[14%] rounded-full border border-white/30" />
      <Sparkles size={icon} strokeWidth={1.9} className="relative text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.28)]" />
    </span>
  );
}

/**
 * Refined, static Apple-Intelligence-style ambient teal glow behind the hero
 * and top chrome. Low opacity, purely atmospheric, never animated.
 */
export function AmbientBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[460px] overflow-hidden">
      <div className="mx-auto h-full max-w-4xl bg-[radial-gradient(ellipse_62%_48%_at_50%_-6%,rgba(0,196,200,0.16),rgba(0,196,200,0.04)_52%,transparent_78%)]" />
    </div>
  );
}

/**
 * iOS / macOS-inspired segmented control with a single sliding elevated pill
 * over a recessed translucent track. Overrides global [role="tablist"] and
 * [role="tab"] rules in index.css with higher-specificity !important utilities
 * so selected contrast is always crisp and legible.
 */
export function AgentSegmentedControl({
  agent,
  onSelect,
}: {
  agent: InvestmentAgent;
  onSelect: (id: InvestmentAgent) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<Partial<Record<InvestmentAgent, HTMLButtonElement | null>>>({});
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const update = () => {
      const track = trackRef.current;
      const activeBtn = buttonRefs.current[agent];
      if (!track || !activeBtn) return;
      setPill({ left: activeBtn.offsetLeft, width: activeBtn.offsetWidth });
    };

    update();
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(track);
    return () => ro.disconnect();
  }, [agent]);

  return (
    <div
      ref={trackRef}
      role="tablist"
      aria-label="Choose agent"
      className="relative mx-auto hidden items-center rounded-full border !border-white/[0.08] !bg-white/[0.06] p-1 backdrop-blur-xl sm:inline-flex"
    >
      {pill && (
        <span
          aria-hidden
          style={{
            width: `${pill.width}px`,
            transform: `translate3d(${pill.left}px, 0, 0)`,
          }}
          className="pointer-events-none absolute bottom-1 left-0 top-1 rounded-full bg-white/[0.14] shadow-[0_1px_3px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.16)] transition-[transform,width] duration-200 ease-out motion-reduce:transition-none"
        />
      )}
      {AGENT_IDS.map((id) => {
        const selected = id === agent;
        return (
          <button
            key={id}
            ref={(el) => {
              buttonRefs.current[id] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onSelect(id)}
            className={`relative z-10 min-h-[34px] whitespace-nowrap rounded-full px-2.5 py-1.5 text-[12px] font-medium transition-colors duration-150 motion-reduce:transition-none lg:px-3.5 lg:text-[13px] ${
              selected
                ? `${!pill ? 'bg-white/[0.14] ' : ''}!text-cyan-300 aria-selected:!text-cyan-300`
                : '!text-white/60 hover:!text-white/90'
            } ${FOCUS}`}
          >
            {AGENT_DETAILS[id].name}
          </button>
        );
      })}
    </div>
  );
}
