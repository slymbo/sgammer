/**
 * ROUND-COIN BONDING CURVE — constant-product with virtual reserves
 * ===========================================================
 *
 * Model (same family as Pump.fun):
 *
 *     k = Vg · Vs           (Vg = virtual SGAM reserve, Vs = virtual coin reserve)
 *     spot price P = Vg / Vs   (SGAM per coin)
 *
 * BUY  with gross g SGAM:
 *     fee   = ceil(g · feeBps / 10000)          (rounded UP, in favour of the protocol)
 *     net   = g − fee
 *     out   = floor(Vs · net / (Vg + net))      (rounded DOWN, in favour of the curve)
 *     Vg' = Vg + net,  Vs' = Vs − out
 *
 * SELL s coin:
 *     gross = floor(Vg · s / (Vs + s))          (rounded DOWN)
 *     fee   = ceil(gross · feeBps / 10000)
 *     net   = gross − fee                       (paid to the seller)
 *     Vg' = Vg − gross,  Vs' = Vs + s
 *
 * Because every division rounds against the trader, k never decreases
 * (k' ≥ k), so the curve can always pay every seller: the real SGAM
 * reserve can never go negative. Buying raises P, selling lowers P,
 * and larger orders move P further (price impact grows with size).
 *
 * "Virtual" reserves give the curve a non-zero starting price and depth.
 * The *real* reserves track what the curve actually holds:
 *     realSgam  — SGAM deposited by buyers (net of fees) minus SGAM paid out
 *     realCoin — coin not yet sold out of the curve
 * circulating supply = curveSupply − realCoin.
 */
import { ceilDiv } from './units';
import { units } from './units';

export interface CurveConfig {
  totalSupply: bigint;
  /** coin sellable through the curve (initial realCoin). */
  curveSupply: bigint;
  initialVirtualSgam: bigint;
  initialVirtualCoin: bigint;
  /** Trading fee in basis points (100 = 1%). */
  feeBps: number;
}

export interface CurveState {
  virtualSgam: bigint;
  virtualCoin: bigint;
  realSgam: bigint;
  realCoin: bigint;
  feesCollected: bigint;
}

export const DEFAULT_CURVE: CurveConfig = {
  totalSupply: units(1_000_000_000),
  curveSupply: units(1_000_000_000),
  initialVirtualSgam: units(30_000),
  initialVirtualCoin: units(1_073_000_000),
  feeBps: 100,
};

export function initialState(cfg: CurveConfig): CurveState {
  if (cfg.curveSupply > cfg.totalSupply) throw new Error('curveSupply > totalSupply');
  if (cfg.initialVirtualCoin <= cfg.curveSupply) {
    throw new Error('initialVirtualCoin must exceed curveSupply (otherwise price → ∞ before sell-out)');
  }
  if (cfg.feeBps < 0 || cfg.feeBps >= 10_000) throw new Error('feeBps out of range');
  return {
    virtualSgam: cfg.initialVirtualSgam,
    virtualCoin: cfg.initialVirtualCoin,
    realSgam: 0n,
    realCoin: cfg.curveSupply,
    feesCollected: 0n,
  };
}

/** Price scaled by 1e18 for exact comparisons. */
export const PRICE_SCALE = 10n ** 18n;
export function spotPriceScaled(s: Pick<CurveState, 'virtualSgam' | 'virtualCoin'>): bigint {
  return (s.virtualSgam * PRICE_SCALE) / s.virtualCoin;
}
/** Display price (SGAM per coin). */
export function spotPrice(s: Pick<CurveState, 'virtualSgam' | 'virtualCoin'>): number {
  return Number(spotPriceScaled(s)) / 1e18;
}

/** Value of `coin` base units at spot price, in SGAM base units (floored). */
export function valueAtSpot(s: Pick<CurveState, 'virtualSgam' | 'virtualCoin'>, coin: bigint): bigint {
  return (coin * s.virtualSgam) / s.virtualCoin;
}

export function marketCap(s: CurveState, cfg: CurveConfig): bigint {
  return valueAtSpot(s, cfg.totalSupply);
}
export function circulatingSupply(s: CurveState, cfg: CurveConfig): bigint {
  return cfg.curveSupply - s.realCoin;
}

export type CurveError = 'INVALID_AMOUNT' | 'INSUFFICIENT_LIQUIDITY' | 'AMOUNT_TOO_SMALL';

export interface Quote {
  side: 'buy' | 'sell';
  /** buy: gross SGAM in.  sell: coin in. */
  amountIn: bigint;
  /** buy: coin out.  sell: net SGAM out. */
  amountOut: bigint;
  /** Fee charged, always in SGAM. */
  fee: bigint;
  /** SGAM that actually moves the virtual SGAM reserve (buy: net in, sell: gross out). */
  reserveSgamDelta: bigint;
  priceBefore: number;
  priceAfter: number;
  /** Average execution price, SGAM per coin, fee-inclusive. */
  avgPrice: number;
  /** (avgPrice − priceBefore) / priceBefore, signed. */
  priceImpact: number;
  next: CurveState;
}

export type QuoteResult = { ok: true; quote: Quote } | { ok: false; error: CurveError };

function fee(amount: bigint, feeBps: number): bigint {
  return ceilDiv(amount * BigInt(feeBps), 10_000n);
}

export function quoteBuy(s: CurveState, cfg: CurveConfig, sgamIn: bigint, feeBpsOverride?: number): QuoteResult {
  if (sgamIn <= 0n) return { ok: false, error: 'INVALID_AMOUNT' };
  const f = fee(sgamIn, feeBpsOverride ?? cfg.feeBps);
  const net = sgamIn - f;
  if (net <= 0n) return { ok: false, error: 'AMOUNT_TOO_SMALL' };
  const out = (s.virtualCoin * net) / (s.virtualSgam + net);
  if (out <= 0n) return { ok: false, error: 'AMOUNT_TOO_SMALL' };
  if (out > s.realCoin) return { ok: false, error: 'INSUFFICIENT_LIQUIDITY' };
  const next: CurveState = {
    virtualSgam: s.virtualSgam + net,
    virtualCoin: s.virtualCoin - out,
    realSgam: s.realSgam + net,
    realCoin: s.realCoin - out,
    feesCollected: s.feesCollected + f,
  };
  const pb = spotPrice(s);
  const avg = Number(sgamIn) / Number(out);
  return {
    ok: true,
    quote: {
      side: 'buy', amountIn: sgamIn, amountOut: out, fee: f, reserveSgamDelta: net,
      priceBefore: pb, priceAfter: spotPrice(next), avgPrice: avg, priceImpact: (avg - pb) / pb, next,
    },
  };
}

export function quoteSell(s: CurveState, cfg: CurveConfig, coinIn: bigint, feeBpsOverride?: number): QuoteResult {
  if (coinIn <= 0n) return { ok: false, error: 'INVALID_AMOUNT' };
  const gross = (s.virtualSgam * coinIn) / (s.virtualCoin + coinIn);
  if (gross <= 0n) return { ok: false, error: 'AMOUNT_TOO_SMALL' };
  if (gross > s.realSgam) return { ok: false, error: 'INSUFFICIENT_LIQUIDITY' };
  const f = fee(gross, feeBpsOverride ?? cfg.feeBps);
  const net = gross - f;
  if (net <= 0n) return { ok: false, error: 'AMOUNT_TOO_SMALL' };
  const next: CurveState = {
    virtualSgam: s.virtualSgam - gross,
    virtualCoin: s.virtualCoin + coinIn,
    realSgam: s.realSgam - gross,
    realCoin: s.realCoin + coinIn,
    feesCollected: s.feesCollected + f,
  };
  const pb = spotPrice(s);
  const avg = Number(net) / Number(coinIn);
  return {
    ok: true,
    quote: {
      side: 'sell', amountIn: coinIn, amountOut: net, fee: f, reserveSgamDelta: gross,
      priceBefore: pb, priceAfter: spotPrice(next), avgPrice: avg, priceImpact: (avg - pb) / pb, next,
    },
  };
}

/** Minimum acceptable output for a quote given a slippage tolerance in bps. */
export function minOutWithSlippage(amountOut: bigint, slippageBps: number): bigint {
  const bps = BigInt(Math.max(0, Math.min(10_000, Math.floor(slippageBps))));
  return (amountOut * (10_000n - bps)) / 10_000n;
}

/** Largest SGAM buy the curve can fill (before fee) — used to cap "MAX" buttons. */
export function maxBuySgam(s: CurveState, cfg: CurveConfig): bigint {
  // out = Vs·net/(Vg+net) ≤ realCoin  ⇔  net ≤ realCoin·Vg / (Vs − realCoin)
  const denom = s.virtualCoin - s.realCoin;
  if (denom <= 0n) return 0n;
  const net = (s.realCoin * s.virtualSgam) / denom;
  return (net * 10_000n) / BigInt(10_000 - cfg.feeBps);
}
