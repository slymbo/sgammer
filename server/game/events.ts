/**
 * Market events. Events NEVER set prices. They only:
 *   - change the demand/supply appetite of AI traders (sentiment), or
 *   - cause a real participant (NPC whale, AI scammer) to place a real order through the curve, or
 *   - publish news (real or fake) that traders may react to.
 */
import type { MarketEventType } from '../../shared/types';
import type { MarketIndicators } from '../engine/market';
import { Rng } from './rng';

export interface Effect {
  id: string;
  type: MarketEventType;
  startedAt: number;
  endsAt: number;
  buy: number;
  sell: number;
  hold: number;
}

export const EVENT_RULES: Record<MarketEventType, { title: string; durationMs: number; buy: number; sell: number; hold: number; describe: string }> = {
  WHALE_ALERT: { title: 'WHALE ALERT', durationMs: 0, buy: 0, sell: 0, hold: 0, describe: 'An outside whale places a large real order on the curve.' },
  FOMO: { title: 'BUYING FRENZY', durationMs: 25_000, buy: 0.3, sell: 0, hold: 0, describe: 'Buying appetite rises for 25s.' },
  PANIC_SELLING: { title: 'PANIC SELLING', durationMs: 20_000, sell: 0.35, buy: 0, hold: 0, describe: 'Selling appetite rises for 20s.' },
  FAKE_NEWS: { title: 'BREAKING NEWS', durationMs: 0, buy: 0, sell: 0, hold: 0, describe: 'A misleading headline hits the timeline.' },
  RUG_PULL: { title: 'RUG PULL', durationMs: 20_000, buy: 0, sell: 0.5, hold: 0, describe: 'A large holder dumps their whole bag; panic for 20s.' },
  DIAMOND_HANDS: { title: 'DIAMOND HANDS', durationMs: 25_000, buy: 0, sell: 0, hold: 0.8, describe: 'Holders refuse to sell for 25s.' },
  MARKET_RECOVERY: { title: 'MARKET RECOVERY', durationMs: 25_000, buy: 0.3, sell: 0, hold: 0.2, describe: 'Buyers return after a drawdown, for 25s.' },
  SHILL_RAID: { title: 'SHILL RAID', durationMs: 20_000, buy: 0.35, sell: 0, hold: 0, describe: 'A coordinated pump: buying appetite rises for 20s.' },
};

export interface DirectorCtx {
  ind: MarketIndicators;
  elapsedFrac: number;
  aiRugReady: boolean;
}

/** Weighted pick based on market conditions — the market "reacts" to its own state. */
export function pickEvent(rng: Rng, c: DirectorCtx): MarketEventType {
  const w: [MarketEventType, number][] = [
    ['WHALE_ALERT', 2],
    ['FOMO', c.ind.drawdown < 0.1 && c.ind.change60s > 0 ? 2.5 : 1.2],
    ['PANIC_SELLING', c.ind.fromLow > 0.8 ? 2.5 : 1],
    ['FAKE_NEWS', 1.5],
    ['DIAMOND_HANDS', 1],
    ['MARKET_RECOVERY', c.ind.drawdown > 0.25 ? 3 : 0],
    ['RUG_PULL', c.aiRugReady && c.elapsedFrac >= 0.3 ? 1.5 : 0],
  ];
  const total = w.reduce((a, [, x]) => a + x, 0);
  let r = rng.next() * total;
  for (const [t, x] of w) { if ((r -= x) <= 0) return t; }
  return 'WHALE_ALERT';
}
