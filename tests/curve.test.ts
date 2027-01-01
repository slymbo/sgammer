import { describe, it, expect } from 'vitest';
import {
  DEFAULT_CURVE, initialState, quoteBuy, quoteSell, spotPrice, marketCap, circulatingSupply,
  minOutWithSlippage, maxBuySgam, CurveState, valueAtSpot,
} from '../shared/curve';
import { units, toNum, ceilDiv, toInput } from '../shared/units';

const cfg = DEFAULT_CURVE;
const k = (s: CurveState) => s.virtualSgam * s.virtualCoin;

// Tiny deterministic PRNG for fuzzing
function rng(seed: number) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

describe('units', () => {
  it('converts both directions exactly', () => {
    expect(units(1)).toBe(1_000_000n);
    expect(units('0.000001')).toBe(1n);
    expect(units('12.5')).toBe(12_500_000n);
    expect(toNum(units('1234.567891'))).toBeCloseTo(1234.567891, 6);
    expect(units(-3)).toBe(-3_000_000n);
  });
  it('rejects garbage', () => { expect(() => units('1e5')).toThrow(); expect(() => units('abc')).toThrow(); });
  it('toInput never rounds up (the MAX button must not ask for more than the wallet holds)', () => {
    expect(toInput(units('7500.005'), 2)).toBe('7500');    // toFixed(2) would say 7500.01
    expect(toInput(units('9711.439999'), 2)).toBe('9711.43');
    expect(toInput(units('6338926.123456'))).toBe('6338926.123456');
    expect(toInput(units('12.5'))).toBe('12.5');
    expect(toInput(0n)).toBe('0');
    for (const v of [1n, 999_999n, 123_456_789_012_345n]) expect(units(toInput(v, 2)) <= v).toBe(true);
  });
  it('ceilDiv', () => { expect(ceilDiv(10n, 3n)).toBe(4n); expect(ceilDiv(9n, 3n)).toBe(3n); expect(ceilDiv(0n, 3n)).toBe(0n); });
});

describe('initial state', () => {
  const s = initialState(cfg);
  it('has documented starting price and market cap', () => {
    expect(spotPrice(s)).toBeCloseTo(30_000 / 1_073_000_000, 12);
    expect(toNum(marketCap(s, cfg))).toBeCloseTo(1e9 * 30_000 / 1_073_000_000, 0);
    expect(circulatingSupply(s, cfg)).toBe(0n);
  });
  it('rejects invalid configs', () => {
    expect(() => initialState({ ...cfg, initialVirtualCoin: cfg.curveSupply })).toThrow();
    expect(() => initialState({ ...cfg, curveSupply: cfg.totalSupply + 1n })).toThrow();
    expect(() => initialState({ ...cfg, feeBps: 10_000 })).toThrow();
  });
});

describe('buy', () => {
  const s = initialState(cfg);
  it('raises the price and follows x·y=k', () => {
    const r = quoteBuy(s, cfg, units(1000));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const q = r.quote;
    expect(q.fee).toBe(units(10)); // 1%
    const net = units(990);
    expect(q.amountOut).toBe((s.virtualCoin * net) / (s.virtualSgam + net));
    expect(q.priceAfter).toBeGreaterThan(q.priceBefore);
    expect(q.avgPrice).toBeGreaterThan(q.priceBefore);
    expect(q.avgPrice).toBeLessThan(q.priceAfter / 0.99 + 1e-12);
    expect(k(q.next)).toBeGreaterThanOrEqual(k(s));
    expect(q.next.realSgam).toBe(net);
    expect(q.next.feesCollected).toBe(units(10));
  });
  it('larger buys have larger price impact', () => {
    const a = quoteBuy(s, cfg, units(100)), b = quoteBuy(s, cfg, units(5000));
    if (!a.ok || !b.ok) throw new Error();
    expect(b.quote.priceImpact).toBeGreaterThan(a.quote.priceImpact);
    expect(b.quote.priceAfter).toBeGreaterThan(a.quote.priceAfter);
  });
  it('rejects zero, negative, dust and over-supply buys', () => {
    expect(quoteBuy(s, cfg, 0n)).toEqual({ ok: false, error: 'INVALID_AMOUNT' });
    expect(quoteBuy(s, cfg, -5n)).toEqual({ ok: false, error: 'INVALID_AMOUNT' });
    expect(quoteBuy(s, cfg, 1n)).toEqual({ ok: false, error: 'AMOUNT_TOO_SMALL' });
    expect(quoteBuy(s, cfg, units(10_000_000))).toEqual({ ok: false, error: 'INSUFFICIENT_LIQUIDITY' });
  });
  it('maxBuySgam is fillable and maxBuy+margin is not', () => {
    const m = maxBuySgam(s, cfg);
    const ok = quoteBuy(s, cfg, m);
    expect(ok.ok).toBe(true);
    expect(quoteBuy(s, cfg, m + units(100)).ok).toBe(false);
  });
});

describe('sell', () => {
  it('lowers the price, and buy→sell round trip loses exactly fees + rounding', () => {
    const s0 = initialState(cfg);
    const b = quoteBuy(s0, cfg, units(5000)); if (!b.ok) throw new Error();
    const s1 = b.quote.next;
    const sl = quoteSell(s1, cfg, b.quote.amountOut); if (!sl.ok) throw new Error();
    expect(sl.quote.priceAfter).toBeLessThan(sl.quote.priceBefore);
    // Selling everything returns the curve to (almost exactly) its starting virtual reserves
    expect(sl.quote.next.virtualCoin).toBe(s0.virtualCoin);
    expect(sl.quote.next.realCoin).toBe(cfg.curveSupply);
    expect(sl.quote.next.realSgam).toBeGreaterThanOrEqual(0n);
    const lost = units(5000) - sl.quote.amountOut;
    expect(toNum(lost)).toBeGreaterThan(99); // ~1% each way
    expect(toNum(lost)).toBeLessThan(100.1);
  });
  it('cannot sell into an empty curve', () => {
    const s = initialState(cfg);
    expect(quoteSell(s, cfg, units(1000)).ok).toBe(false);
  });
  it('larger sells have larger downward impact', () => {
    const s0 = initialState(cfg);
    const b = quoteBuy(s0, cfg, units(50_000)); if (!b.ok) throw new Error();
    const a = quoteSell(b.quote.next, cfg, b.quote.amountOut / 10n);
    const c = quoteSell(b.quote.next, cfg, b.quote.amountOut / 2n);
    if (!a.ok || !c.ok) throw new Error();
    expect(c.quote.priceAfter).toBeLessThan(a.quote.priceAfter);
    expect(c.quote.priceImpact).toBeLessThan(a.quote.priceImpact);
  });
});

describe('invariants under fuzzing', () => {
  it('k never decreases, reserves never go negative, real/virtual offsets hold', () => {
    const r = rng(42);
    let s = initialState(cfg);
    const holders: bigint[] = [];
    const vgOffset = cfg.initialVirtualSgam, vsOffset = cfg.initialVirtualCoin - cfg.curveSupply;
    for (let i = 0; i < 5000; i++) {
      const before = k(s);
      if (r() < 0.55 || holders.length === 0) {
        const q = quoteBuy(s, cfg, BigInt(Math.floor(r() * 20_000 * 1e6)) + 1n);
        if (q.ok) { s = q.quote.next; holders.push(q.quote.amountOut); }
      } else {
        const idx = Math.floor(r() * holders.length);
        const amt = holders[idx];
        const part = r() < 0.5 ? amt : amt / 2n + 1n;
        const q = quoteSell(s, cfg, part > amt ? amt : part);
        if (q.ok) { s = q.quote.next; holders[idx] = amt - (part > amt ? amt : part); if (holders[idx] === 0n) holders.splice(idx, 1); }
      }
      expect(k(s) >= before).toBe(true);
      expect(s.realSgam >= 0n && s.realCoin >= 0n).toBe(true);
      expect(s.virtualSgam - s.realSgam).toBe(vgOffset);
      expect(s.virtualCoin - s.realCoin).toBe(vsOffset);
    }
    // Everyone exits: the curve can always pay
    for (const h of holders) {
      if (h === 0n) continue;
      const q = quoteSell(s, cfg, h);
      if (q.ok) s = q.quote.next;
    }
    expect(s.realSgam >= 0n).toBe(true);
    expect(s.realCoin).toBeLessThanOrEqual(cfg.curveSupply);
  });
  it('token conservation: circulating == sum of holdings', () => {
    let s = initialState(cfg); let held = 0n;
    for (const g of [100, 2500, 7, 9999, 300]) { const q = quoteBuy(s, cfg, units(g)); if (!q.ok) throw new Error(); s = q.quote.next; held += q.quote.amountOut; }
    const q = quoteSell(s, cfg, held / 3n); if (!q.ok) throw new Error(); s = q.quote.next; held -= held / 3n;
    expect(circulatingSupply(s, cfg)).toBe(held);
  });
});

describe('helpers', () => {
  it('slippage minOut', () => {
    expect(minOutWithSlippage(10_000n, 100)).toBe(9_900n);
    expect(minOutWithSlippage(10_000n, 0)).toBe(10_000n);
    expect(minOutWithSlippage(10_000n, 99_999)).toBe(0n);
  });
  it('valueAtSpot matches price', () => {
    const s = initialState(cfg);
    expect(toNum(valueAtSpot(s, units(1_000_000)))).toBeCloseTo(spotPrice(s) * 1_000_000, 4);
  });
});
