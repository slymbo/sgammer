/**
 * The coin's fate — the dev reacts to the market.
 *
 * When the coin opens, the dev gets a secret character (`DevPlan`):
 *  - a scam dev (probability `rules.rugChance`) WILL pull the liquidity — but only when the market
 *    gives a reason. An honest dev never pulls.
 *  - GREED: the market cap made a new high well above the launch pump (a random multiple of the
 *    highest market cap of the first minute) → take the money at the top.
 *  - CRASH: the price fell far from its peak (a bundle dump, a player's rug, a panic) AND buyers
 *    stopped (net selling over the last 10 s) → the coin is dying, take what is left.
 *  - STALL: people stopped buying — no new high for the dev's patience (1.5–6 min) → the hype is
 *    over, take the money.
 *  - If people keep buying (new highs) and the target is not reached, the dev waits. If no reason comes before
 *    the last stretch of the round, the coin survives to the bell — even with a scam dev.
 *
 * Once the dev decides, the rug is committed: the RUG RISK signal flashes now, the launch bundle
 * dumps a few seconds later and the pull follows (6–12 s after the signal).
 *
 * The launch bundle (NPC insiders) has its own target: it may dump when the market cap is high
 * without the dev pulling — and its dump can be the CRASH that makes the dev pull.
 *
 * Nothing here sets a price: the plan only says WHEN insiders act. Their orders go through the curve
 * like everyone else's, and the pull moves only SGAM the curve really holds.
 */
import type { Rng } from './rng';
import { isClean } from '../../shared/moderation';

export type RugReason = 'GREED' | 'CRASH' | 'STALL' | 'FORCED';

/** The dev's secret character, drawn once per coin. */
export interface DevPlan {
  scammer: boolean;
  /** GREED: pull when market cap ≥ (highest market cap before `minAt`) × greed */
  greed: number;
  /** CRASH: pull when price ≤ (peak since the dev started watching) × (1 − crash) while buyers have stopped */
  crash: number;
  /** STALL: pull when the price made no new high for this long */
  patienceMs: number;
  /** the launch bundle dumps when market cap ≥ launch-pump high × bundleGreed (null = only together with a rug) */
  bundleGreed: number | null;
  /** no decision before this (the coin needs a moment to trade) … */
  minAt: number;
  /** … or after this: a dev still waiting here lets the coin live to the bell */
  lastAt: number;
  /** signal → pull delay once the dev decides */
  leadMs: number;
  /** honest devs: a scary but false rug-risk signal (null = none) */
  falseAlarmAt: number | null;
}

/** The plan plus what has been decided so far (times are null until the dev decides). */
export interface RoundFate {
  plan?: DevPlan;
  /** the dev has decided to pull (set by `devDecision`, or by the test hook) */
  rug: boolean;
  reason?: RugReason | null;
  rugAt: number | null;
  bundleSellAt: number | null;
  warnAt: number | null;
}

/** What the dev watches, every tick. */
export interface MarketView {
  now: number;
  marketCap: number;
  launchMarketCap: number;
  /** the highest market cap of the launch pump (before `minAt`) — the level GREED must beat */
  hypeMarketCap: number;
  price: number;
  /** highest price since `minAt` (the launch pump does not count: it always fades) */
  peakPrice: number;
  /** time since that peak was set (people buying make new highs) */
  sinceHighMs: number;
  /** SGAM bought − SGAM sold by everyone over the last 10 s (the dev's own pull not counted) */
  netFlow10s: number;
}

const BASE58 = '123456789ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** A wallet-looking short name, e.g. "7xKp…3fQa" (bundle wallets look like anonymous addresses). */
export function fakeShortAddress(rng: Rng): string {
  const pick = (n: number) => Array.from({ length: n }, () => BASE58[rng.int(0, BASE58.length - 1)]).join('');
  for (;;) { const name = `${pick(4)}…${pick(4)}`; if (isClean(name)) return name; } // random letters can spell words
}

export function drawPlan(rng: Rng, startedAt: number, roundMs: number, rugChance: number): DevPlan {
  const scammer = rng.chance(rugChance);
  return {
    scammer,
    greed: rng.range(1.03, 1.3),
    crash: rng.range(0.12, 0.3),
    patienceMs: Math.min(rng.range(90_000, 360_000), roundMs * 0.4),
    bundleGreed: rng.chance(0.6) ? rng.range(1.0, 1.2) : null,
    // Keep decisions away from the very start and the very end (scaled for short test rounds).
    minAt: startedAt + Math.min(60_000, roundMs * 0.15),
    lastAt: startedAt + roundMs - Math.min(30_000, roundMs * 0.1),
    leadMs: Math.min(rng.range(6_000, 12_000), roundMs * 0.05),
    falseAlarmAt: !scammer && rng.chance(0.5) ? startedAt + rng.range(roundMs * 0.2, roundMs * 0.8) : null,
  };
}

export function newFate(plan: DevPlan): RoundFate {
  return { plan, rug: false, reason: null, rugAt: null, bundleSellAt: null, warnAt: plan.falseAlarmAt };
}

/** Does the dev pull now? Pure: the same market always gives the same answer. */
export function devDecision(plan: DevPlan, v: MarketView): RugReason | null {
  if (!plan.scammer || v.now < plan.minAt || v.now > plan.lastAt) return null;
  if (v.marketCap >= v.hypeMarketCap * plan.greed) return 'GREED';
  if (v.price <= v.peakPrice * (1 - plan.crash) && v.netFlow10s <= 0) return 'CRASH';
  if (v.sinceHighMs >= plan.patienceMs) return 'STALL';
  return null;
}

/** Commit the rug: signal now, bundle dump 0–4 s before the pull, pull after the lead time. */
export function commitRug(f: RoundFate, reason: RugReason, now: number, leadMs: number, rng: Rng) {
  f.rug = true;
  f.reason = reason;
  f.warnAt = now;
  f.rugAt = now + leadMs;
  f.bundleSellAt = Math.max(now, f.rugAt - Math.round(rng.range(0, Math.min(4_000, leadMs))));
}
