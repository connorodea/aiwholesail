import type { KeyboardEvent } from 'react';
import { Coins, Home, TrendingUp } from 'lucide-react';

export const AGENT_ICONS = {
  flip: Home,
  wholesale: Coins,
  market: TrendingUp,
} as const;

export const SAMPLE_MARKETS = [
  'Detroit, MI',
  'Cleveland, OH',
  'Memphis, TN',
  'Birmingham, AL',
] as const;

export const FOCUS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-[#08090a]';

export const usd = (n: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(n);

export const domain = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

// Both agent pickers change one setting. Only the checked radio is a Tab stop.
export function agentRadioProps(checked: boolean) {
  return {
    role: 'radio',
    'aria-checked': checked,
    tabIndex: checked ? 0 : -1,
    onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
      const { currentTarget, key } = event;
      const radios = Array.from(currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
      const index = radios.indexOf(currentTarget);
      let next: number;
      switch (key) {
        case 'ArrowRight':
        case 'ArrowDown': next = (index + 1) % radios.length; break;
        case 'ArrowLeft':
        case 'ArrowUp': next = (index + radios.length - 1) % radios.length; break;
        case 'Home': next = 0; break;
        case 'End': next = radios.length - 1; break;
        default: return;
      }
      event.preventDefault();
      radios[next].focus();
      radios[next].click();
    },
  };
}
