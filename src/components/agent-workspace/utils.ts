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
