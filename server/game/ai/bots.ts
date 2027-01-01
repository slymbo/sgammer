/**
 * AI traders.
 *
 * Every bot reads the same public information a human sees — price momentum,
 * buy/sell pressure, volume, volatility, active market events, news — plus its
 * own wallet exposure and P&L. Personalities differ in which signals they weight,
 * their thresholds, their sizing and their reaction speed. The seeded RNG only
 * jitters thresholds/sizes and timing so bots are not perfectly predictable;
 * the *direction* of every decision comes from strategy.
 *
 * Bots never touch prices directly: their orders execute through the bonding curve
 * exactly like player orders, with the same validation.
 */
import type { MarketIndicators } from '../../engine/market';
import type { WalletState } from '../../engine/wallet';
import type { AbilityId, Difficulty, Personality } from '../../../shared/types';
import { Rng } from '../rng';

export interface Sentiment {
  /** extra buy appetite from buying frenzies / shill raids / recovery (0..1) */
  buy: number;
  /** extra sell appetite from panic (0..1) */
  sell: number;
  /** 0..1 — diamond-hands event makes bots refuse to sell */
  hold: number;
  /** -1..1 net news tone in the last ~20s (fake or real — bots can't tell unless fact-checked) */
  news: number;
}

export interface BotCtx {
  now: number;
  ind: MarketIndicators;
  sentiment: Sentiment;
  elapsedFrac: number;
  w: WalletState;
  /** value of COIN holdings at spot (SGAM base units) */
  coinValue: bigint;
  /** SGAM reserve the bot wants to keep for the next survival gas payments */
  gasReserve: bigint;
  supplyShare: number;
  abilityReady: (id: AbilityId) => boolean;
  /** a rug pull just happened by this player id (for analysts to call out) */
  recentRugBy: string | null;
  alreadyAccused: (id: string) => boolean;
}

export type BotAction =
  | { kind: 'buy'; sgam: bigint; why: string }
  | { kind: 'sell'; coin: bigint; why: string }
  | { kind: 'ability'; id: AbilityId; arg?: string; why: string }
  | null;

const DIFF = {
  EASY: { reactMin: 3500, reactMax: 7000, gullible: 1.4, discipline: 0.6 },
  NORMAL: { reactMin: 2000, reactMax: 4500, gullible: 1.0, discipline: 0.85 },
  HARD: { reactMin: 1000, reactMax: 2600, gullible: 0.6, discipline: 1.0 },
} as const;

/** Positions worth less than this are treated as closed. */
const DUST_SGAM = 25_000_000n;

const pct = (a: bigint, frac: number) => (a * BigInt(Math.round(Math.max(0, Math.min(1, frac)) * 10_000))) / 10_000n;

export class BotBrain {
  readonly personality: Personality;
  readonly risk: number;
  readonly difficulty: Difficulty;
  private rng: Rng;
  nextAt = 0;
  /** Scammer state machine */
  phase: 'ACCUMULATE' | 'PUMP' | 'DUMP' | 'DONE' = 'ACCUMULATE';
  private targetShare: number;
  private profitTarget: number;
  private dumpAfterFrac: number;
  private lastBuyAt = 0;

  constructor(personality: Personality, difficulty: Difficulty, rng: Rng) {
    this.personality = personality;
    this.difficulty = difficulty;
    this.rng = rng;
    const baseRisk: Record<Personality, number> = { WHALE: 0.5, DEGEN: 0.9, PAPER_HANDS: 0.3, DIAMOND_HANDS: 0.6, SCAMMER: 0.7, ANALYST: 0.45 };
    this.risk = Math.min(1, Math.max(0.1, baseRisk[personality] + rng.range(-0.1, 0.1)));
    this.targetShare = rng.range(0.05, 0.1);
    this.profitTarget = difficulty === 'HARD' ? rng.range(0.6, 0.9) : rng.range(0.4, 0.7);
    this.dumpAfterFrac = rng.range(0.55, 0.8);
  }

  /** Schedule the next decision; whales think slower, degens faster. */
  schedule(now: number) {
    const d = DIFF[this.difficulty];
    const mult = this.personality === 'WHALE' ? 2.5 : this.personality === 'DIAMOND_HANDS' ? 1.8 : this.personality === 'DEGEN' ? 0.7 : 1;
    this.nextAt = now + this.rng.range(d.reactMin, d.reactMax) * mult;
  }

  decide(c: BotCtx): BotAction {
    const d = DIFF[this.difficulty];
    const spendable = c.w.sgam > c.gasReserve ? c.w.sgam - c.gasReserve : 0n;
    const value = c.w.sgam + c.coinValue;
    const exposure = value > 0n ? Number(c.coinValue) / Number(value) : 0;
    const pnl = c.w.costBasis > 0n ? Number(c.coinValue - c.w.costBasis) / Number(c.w.costBasis) : 0;
    const holding = c.coinValue >= DUST_SGAM || (c.w.coin > 0n && c.w.costBasis === 0n);
    const i = c.ind;
    const jitter = () => this.rng.range(-0.05, 0.05);
    const canSell = holding && this.rng.next() > c.sentiment.hold * 0.85;
    const buy = (frac: number, why: string): BotAction => {
      const g = pct(spendable, frac);
      return g >= 5_000_000n ? { kind: 'buy', sgam: g, why } : null; // ≥5 SGAM
    };
    const sell = (frac: number, why: string): BotAction => {
      if (!canSell) return null;
      // Never leave dust behind: small positions (< 25 SGAM) are closed completely.
      const s = frac >= 0.999 || c.coinValue < DUST_SGAM ? c.w.coin : pct(c.w.coin, frac);
      return s > 0n ? { kind: 'sell', coin: s, why } : null;
    };
    const gull = d.gullible;

    switch (this.personality) {
      case 'DEGEN': {
        if (holding && pnl < -0.4 * d.discipline - jitter()) return sell(1, 'capitulation');
        if (holding && pnl > 1.0 + jitter()) return sell(0.5, 'took profit on a 2x');
        if (holding && c.sentiment.sell > 0.3 && pnl > 0) return sell(0.4, 'panic in the air');
        const score = 0.35 + i.change15s * 4 + (i.buyPressure - 0.5) + c.sentiment.buy + c.sentiment.news * 0.5 * gull - exposure * 0.4 + jitter();
        if (score > 0.55 && exposure < 0.9) return buy(this.rng.range(0.15, 0.35) * this.risk + 0.05, 'aping momentum');
        return null;
      }
      case 'PAPER_HANDS': {
        if (holding) {
          if (pnl < -0.07 - jitter() / 2) return sell(1, 'stop-loss (scared)');
          if (i.change5s < -0.035) return sell(1, 'price dumping');
          if (c.sentiment.sell > 0.15 || c.sentiment.news < -0.2 * gull) return sell(1, 'panic');
          if (pnl > 0.15 + jitter()) return sell(1, 'quick profit');
        } else if (i.change15s > 0.03 && i.buyPressure > 0.6 && c.sentiment.news >= 0) {
          return buy(this.rng.range(0.1, 0.2), 'chasing a green candle');
        } else if (c.sentiment.news > 0.25 * (2 - gull)) {
          return buy(0.12, 'read a bullish headline');
        }
        return null;
      }
      case 'DIAMOND_HANDS': {
        if (holding && pnl > 3 + jitter() * 10) return sell(0.25, 'trimmed a 4x');
        if (c.elapsedFrac < 0.15 && exposure < 0.3) return buy(this.rng.range(0.15, 0.25), 'early conviction');
        if ((i.drawdown > 0.15 || i.change60s < -0.1) && exposure < 0.8) return buy(this.rng.range(0.15, 0.25), 'buying the dip');
        return null;
      }
      case 'WHALE': {
        if (holding && i.fromLow > 0.6 && i.buyPressure > 0.65 && pnl > 0.3 + jitter()) return sell(this.rng.range(0.5, 1), 'selling into euphoria');
        if (holding && pnl < -0.3 * d.discipline) return sell(0.5, 'cutting a losing position');
        if (i.drawdown > 0.25 && i.buyPressure < 0.4 && exposure < 0.6) return buy(this.rng.range(0.25, 0.4), 'buying capitulation');
        if (c.elapsedFrac < 0.1 && exposure < 0.2 && this.rng.chance(0.3)) return buy(0.2, 'opening position');
        return null;
      }
      case 'ANALYST': {
        if (c.recentRugBy && !c.alreadyAccused(c.recentRugBy) && c.abilityReady('ACCUSE') && this.rng.chance(this.difficulty === 'EASY' ? 0.3 : this.difficulty === 'NORMAL' ? 0.55 : 0.8)) {
          return { kind: 'ability', id: 'ACCUSE', arg: c.recentRugBy, why: 'the tape shows who dumped' };
        }
        const trendUp = i.sma5 > i.sma20 * 1.01;
        const trendDown = i.sma5 < i.sma20 * 0.99;
        if (holding) {
          if (pnl < -0.12) return sell(1, 'stop-loss hit');
          if (pnl > 0.25 + jitter()) return sell(0.6, 'take-profit target');
          if (trendDown && i.buyPressure < 0.45) return sell(1, 'bearish MA crossover');
        } else if (trendUp && i.buyPressure > 0.55 && i.volatility30s < 0.6) {
          return buy(0.15 + this.risk * 0.2, 'bullish MA crossover');
        } else if (i.drawdown > 0.4 && i.change5s > 0) {
          return buy(0.12, 'oversold bounce');
        }
        return null;
      }
      case 'SCAMMER':
        return this.scam(c, spendable, pnl, buy, sell);
    }
  }

  /**
   * AI scammer — a pump-and-dump state machine with the same limits as a human scammer:
   *   ACCUMULATE  buy small clips while the chart is quiet, until holding the target share of supply
   *   PUMP        shill raids + bullish fake news, prop the chart, wait until the rug unlocks (30%)
   *   DUMP        rug pull if eligible (≥3% supply), otherwise distribute the bag in chunks
   *   DONE        spread FUD; re-accumulate if the price collapses and time remains
   */
  private scam(c: BotCtx, spendable: bigint, pnl: number, buy: (f: number, w: string) => BotAction, sell: (f: number, w: string) => BotAction): BotAction {
    const i = c.ind;
    const rugUnlocked = c.elapsedFrac >= 0.3;
    const position = c.coinValue >= DUST_SGAM;
    switch (this.phase) {
      case 'ACCUMULATE': {
        if (c.supplyShare >= this.targetShare || c.elapsedFrac > 0.25) { this.phase = 'PUMP'; return null; }
        // Accumulate quietly: small clips, only when nobody is chasing.
        if (i.change15s < 0.03 && c.now - this.lastBuyAt > 2500) { this.lastBuyAt = c.now; return buy(this.rng.range(0.1, 0.18), 'quiet accumulation'); }
        return null;
      }
      case 'PUMP': {
        const ready = rugUnlocked && (pnl > this.profitTarget || c.elapsedFrac > this.dumpAfterFrac || (pnl > 0.3 && i.buyPressure > 0.75));
        if (position && ready) { this.phase = 'DUMP'; return null; }
        // Before the rug unlocks, skim profit on a big pump but keep enough supply to rug later.
        if (!rugUnlocked && pnl > this.profitTarget * 2 && c.supplyShare > 0.06) return sell(0.25, 'skimming profit');
        if (c.abilityReady('SHILL_RAID') && spendable > 400_000_000n) return { kind: 'ability', id: 'SHILL_RAID', why: 'launching shill raid' };
        if (c.abilityReady('FAKE_NEWS') && spendable > 200_000_000n) return { kind: 'ability', id: 'FAKE_NEWS', arg: 'bullish', why: 'planting bullish news' };
        // Make sure the bag is big enough to rug with
        if (c.supplyShare < 0.04 && c.now - this.lastBuyAt > 3000) { this.lastBuyAt = c.now; return buy(0.15, 'topping up the bag'); }
        if (i.change15s < 0 && this.rng.chance(0.3)) return buy(0.08, 'propping the chart');
        return null;
      }
      case 'DUMP': {
        if (!position) { this.phase = 'DONE'; return c.w.coin > 0n ? sell(1, 'dust') : null; }
        if (c.abilityReady('RUG_PULL') && c.supplyShare >= 0.03) { this.phase = 'DONE'; return { kind: 'ability', id: 'RUG_PULL', why: 'rug pull' }; }
        return sell(this.rng.range(0.4, 0.7), 'distributing bags');
      }
      case 'DONE': {
        // After the dump: smear the token so nobody buys the bottom, re-enter if it crashed hard.
        if (c.abilityReady('FAKE_NEWS') && this.rng.chance(0.3) && spendable > 200_000_000n) return { kind: 'ability', id: 'FAKE_NEWS', arg: 'bearish', why: 'spreading FUD' };
        if (!position && i.drawdown > 0.5 && c.elapsedFrac < 0.85) { this.phase = 'ACCUMULATE'; this.targetShare /= 2; return null; }
        if (c.w.coin > 0n) return sell(1, 'exit remainder');
        return null;
      }
    }
  }
}

export const BOT_NAMES: Record<Personality, string[]> = {
  WHALE: ['WhaleWally', 'BigBagBenny', 'DeepPockets', 'TideTom'],
  DEGEN: ['ApeLord', 'SendItSteve', 'YOLOyuki', 'LeverageLarry', 'HypeHolly'],
  PAPER_HANDS: ['NervousNed', 'ShakyPete', 'TissueHands', 'PanicPam'],
  DIAMOND_HANDS: ['HODLhannah', 'SteadyRita', 'NeverSellNico', 'GemGrip'],
  SCAMMER: ['TotallyLegitDev', 'ShadySam', 'RugDoctor', 'TrustMeBro'],
  ANALYST: ['ChartChad', 'FibQueen', 'DeltaDan', 'QuantQuinn'],
};

export function botRoster(count: number, rng: Rng, includeScammer: boolean): Personality[] {
  const base: Personality[] = ['DEGEN', 'ANALYST', 'PAPER_HANDS', 'WHALE', 'DIAMOND_HANDS', 'DEGEN', 'PAPER_HANDS', 'ANALYST'];
  const out: Personality[] = [];
  if (includeScammer && count > 0) out.push('SCAMMER');
  rng.shuffle(base);
  let i = 0;
  while (out.length < count) {
    out.push(base[i % base.length]);
    i++;
    if (i % base.length === 0) rng.shuffle(base);
    if (out.length === 12 && includeScammer) out.push('SCAMMER'); // second scammer in big lobbies
  }
  return out.slice(0, count);
}
