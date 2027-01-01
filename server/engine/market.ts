/**
 * Market — the single authoritative market for one round's coin.
 *
 * Every mutation is synchronous: validate → quote → mutate curve → mutate wallet.
 * Node runs this on one thread with no await in between, so two trades can never
 * interleave (no double-spend, no stale price). Callers serialize per match.
 */
import {
  CurveConfig, CurveState, initialState, quoteBuy, quoteSell, spotPrice, valueAtSpot,
  marketCap, circulatingSupply, Quote, CurveError,
} from '../../shared/curve';
import { applyBuyToWallet, applySellToWallet, creditSgam, redeemCoin, WalletState } from './wallet';

export type { TradeKind } from '../../shared/types';
import type { TradeKind } from '../../shared/types';

export interface Trade {
  seq: number;
  ts: number;
  side: 'buy' | 'sell';
  actorId: string;
  kind: TradeKind;
  /** buy: gross SGAM paid. sell: net SGAM received. */
  sgam: bigint;
  coin: bigint;
  fee: bigint;
  priceBefore: number;
  priceAfter: number;
  realizedPnl: bigint | null;
  /** bundle trades: the anonymous wallet shown on the tape instead of the trader's name */
  alias?: string;
}

export type TradeError = CurveError | 'INSUFFICIENT_SGAM' | 'INSUFFICIENT_COIN' | 'SLIPPAGE_EXCEEDED' | 'MARKET_CLOSED';
export type TradeResult = { ok: true; trade: Trade; quote: Quote } | { ok: false; error: TradeError };

export interface MarketIndicators {
  price: number;
  /** relative change over the window */
  change5s: number;
  change15s: number;
  change60s: number;
  /** fraction of SGAM volume that was buys in the last 15 s (0.5 = neutral) */
  buyPressure: number;
  volume15s: number;
  volatility30s: number;
  /** drawdown from match high */
  drawdown: number;
  /** gain from match low */
  fromLow: number;
  sma5: number;
  sma20: number;
  matchHigh: number;
  matchLow: number;
}

export class Market {
  readonly cfg: CurveConfig;
  state: CurveState;
  readonly trades: Trade[] = [];
  open = false;
  readonly openedAt: number;
  readonly initialPrice: number;
  private seq = 0;
  /** ring of (ts, price) samples, one per second, for indicators */
  private samples: { ts: number; price: number }[] = [];
  matchHigh: number;
  matchLow: number;
  volume = 0n;
  buys = 0;
  sells = 0;

  constructor(cfg: CurveConfig, now = Date.now()) {
    this.cfg = cfg;
    this.state = initialState(cfg);
    this.openedAt = now;
    this.initialPrice = spotPrice(this.state);
    this.matchHigh = this.matchLow = this.initialPrice;
    this.samples.push({ ts: now, price: this.initialPrice });
  }

  get price(): number { return spotPrice(this.state); }
  valueOf(coin: bigint): bigint { return valueAtSpot(this.state, coin); }
  get marketCap(): bigint { return marketCap(this.state, this.cfg); }
  get circulating(): bigint { return circulatingSupply(this.state, this.cfg); }

  quoteBuy(sgam: bigint, feeBps?: number) { return quoteBuy(this.state, this.cfg, sgam, feeBps); }
  quoteSell(coin: bigint, feeBps?: number) { return quoteSell(this.state, this.cfg, coin, feeBps); }

  buy(actorId: string, w: WalletState, sgamIn: bigint, minOut: bigint, kind: TradeKind, now = Date.now()): TradeResult {
    if (!this.open) return { ok: false, error: 'MARKET_CLOSED' };
    if (sgamIn <= 0n) return { ok: false, error: 'INVALID_AMOUNT' };
    if (sgamIn > w.sgam) return { ok: false, error: 'INSUFFICIENT_SGAM' };
    const q = this.quoteBuy(sgamIn);
    if (!q.ok) return q;
    if (q.quote.amountOut < minOut) return { ok: false, error: 'SLIPPAGE_EXCEEDED' };
    // --- commit (no failure possible past this point) ---
    this.state = q.quote.next;
    applyBuyToWallet(w, sgamIn, q.quote.amountOut, q.quote.fee);
    const t = this.record(now, 'buy', actorId, kind, sgamIn, q.quote.amountOut, q.quote, null);
    this.buys++;
    return { ok: true, trade: t, quote: q.quote };
  }

  sell(actorId: string, w: WalletState, coinIn: bigint, minOut: bigint, kind: TradeKind, now = Date.now(), feeBps?: number): TradeResult {
    if (!this.open) return { ok: false, error: 'MARKET_CLOSED' };
    if (coinIn <= 0n) return { ok: false, error: 'INVALID_AMOUNT' };
    if (coinIn > w.coin) return { ok: false, error: 'INSUFFICIENT_COIN' };
    const q = this.quoteSell(coinIn, feeBps);
    if (!q.ok) return q;
    if (q.quote.amountOut < minOut) return { ok: false, error: 'SLIPPAGE_EXCEEDED' };
    this.state = q.quote.next;
    const pnl = applySellToWallet(w, coinIn, q.quote.amountOut, q.quote.fee);
    const t = this.record(now, 'sell', actorId, kind, q.quote.amountOut, coinIn, q.quote, pnl);
    this.sells++;
    return { ok: true, trade: t, quote: q.quote };
  }

  /** Sell just enough coin to raise `sgamNeeded` net SGAM (forced liquidation). Sells everything if not enough. */
  sellForSgam(actorId: string, w: WalletState, sgamNeeded: bigint, now = Date.now()): TradeResult | null {
    if (w.coin <= 0n || sgamNeeded <= 0n) return null;
    // Binary search the smallest coin amount whose net output ≥ sgamNeeded.
    let lo = 1n, hi = w.coin;
    const full = this.quoteSell(hi);
    if (!full.ok || full.quote.amountOut <= sgamNeeded) return this.sell(actorId, w, w.coin, 0n, 'FORCED', now);
    while (lo < hi) {
      const mid = (lo + hi) / 2n;
      const q = this.quoteSell(mid);
      if (q.ok && q.quote.amountOut >= sgamNeeded) hi = mid; else lo = mid + 1n;
    }
    return this.sell(actorId, w, lo, 0n, 'FORCED', now);
  }

  /**
   * RUG: the dev takes every SGAM the curve really holds and closes the market.
   *
   * No SGAM is created or destroyed — `realSgam` moves into the dev's wallet. What disappears
   * is the *virtual* depth, which was never anyone's money: with nothing left behind the coin
   * it is worth exactly what it can be redeemed for, 0. So the curve is left with zero SGAM
   * (price 0, market cap 0) and every holder redeems 0 at settlement.
   * Recorded as a trade (kind PULL, 0 coin) so the chart, tape and history show the crash.
   */
  pullLiquidity(actorId: string, w: WalletState, now = Date.now()): Trade | null {
    if (!this.open) return null;
    const taken = this.state.realSgam;
    const priceBefore = this.price;
    creditSgam(w, taken);
    w.transfersNet += taken;
    this.state = { ...this.state, virtualSgam: 0n, realSgam: 0n };
    this.open = false;
    const t: Trade = {
      seq: ++this.seq, ts: now, side: 'sell', actorId, kind: 'PULL', sgam: taken, coin: 0n, fee: 0n,
      priceBefore, priceAfter: 0, realizedPnl: null,
    };
    this.trades.push(t);
    this.matchLow = 0;
    this.samples.push({ ts: now, price: 0 });
    return t;
  }

  private record(now: number, side: 'buy' | 'sell', actorId: string, kind: TradeKind, sgam: bigint, coin: bigint, q: Quote, pnl: bigint | null): Trade {
    const t: Trade = {
      seq: ++this.seq, ts: now, side, actorId, kind, sgam, coin, fee: q.fee,
      priceBefore: q.priceBefore, priceAfter: q.priceAfter, realizedPnl: pnl,
    };
    this.trades.push(t);
    this.volume += side === 'buy' ? sgam : q.reserveSgamDelta;
    this.matchHigh = Math.max(this.matchHigh, q.priceAfter);
    this.matchLow = Math.min(this.matchLow, q.priceAfter);
    return t;
  }

  /**
   * Close the round: every holder's coin is redeemed for a pro-rata share of the SGAM the
   * curve really holds (realSgam). This equals what unwinding the whole circulating supply
   * through the curve would return (before fees), split fairly instead of first-come-first-
   * served. Rounding is down, so the curve never pays out more than it holds.
   */
  settle(holders: { id: string; w: WalletState }[]): { reserve: bigint; paid: bigint; held: bigint; payouts: Map<string, { payout: bigint; pnl: bigint }> } {
    this.open = false;
    const reserve = this.state.realSgam;
    let held = 0n;
    for (const h of holders) held += h.w.coin;
    const payouts = new Map<string, { payout: bigint; pnl: bigint }>();
    let paid = 0n;
    if (held > 0n) {
      for (const h of holders) {
        if (h.w.coin <= 0n) continue;
        const payout = (reserve * h.w.coin) / held;
        const pnl = redeemCoin(h.w, payout);
        paid += payout;
        payouts.set(h.id, { payout, pnl });
      }
    }
    // Redeemed coins are retired back into the curve, so circulating supply returns to zero.
    this.state = { ...this.state, realSgam: reserve - paid, realCoin: this.state.realCoin + held };
    return { reserve, paid, held, payouts };
  }

  /** Call ~once per second to keep the indicator sample series current. */
  sample(now = Date.now()): void {
    this.samples.push({ ts: now, price: this.price });
    const cutoff = now - 120_000;
    while (this.samples.length > 2 && this.samples[0].ts < cutoff) this.samples.shift();
  }

  private priceAt(ts: number): number {
    // last sample at or before ts
    let p = this.samples[0].price;
    for (const s of this.samples) { if (s.ts <= ts) p = s.price; else break; }
    return p;
  }

  indicators(now = Date.now()): MarketIndicators {
    const price = this.price;
    const ch = (ms: number) => { const p = this.priceAt(now - ms); return p > 0 ? (price - p) / p : 0; };
    let buyV = 0, sellV = 0;
    for (let i = this.trades.length - 1; i >= 0; i--) {
      const t = this.trades[i];
      if (t.ts < now - 15_000) break;
      const v = Number(t.sgam) / 1e6;
      if (t.side === 'buy') buyV += v; else sellV += v;
    }
    const recent = this.samples.filter((s) => s.ts >= now - 30_000).map((s) => s.price);
    let vol = 0;
    for (let i = 1; i < recent.length; i++) vol += Math.abs(Math.log(recent[i] / recent[i - 1]));
    const sma = (n: number) => {
      const xs = this.samples.slice(-n).map((s) => s.price);
      return xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
    };
    return {
      price,
      change5s: ch(5_000), change15s: ch(15_000), change60s: ch(60_000),
      buyPressure: buyV + sellV > 0 ? buyV / (buyV + sellV) : 0.5,
      volume15s: buyV + sellV,
      volatility30s: vol,
      drawdown: this.matchHigh > 0 ? (this.matchHigh - price) / this.matchHigh : 0,
      fromLow: this.matchLow > 0 ? (price - this.matchLow) / this.matchLow : 0,
      sma5: sma(5), sma20: sma(20),
      matchHigh: this.matchHigh, matchLow: this.matchLow,
    };
  }
}
