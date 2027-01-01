import { describe, it, expect } from 'vitest';
import { Market } from '../server/engine/market';
import { newWallet, debitSgam } from '../server/engine/wallet';
import { DEFAULT_CURVE } from '../shared/curve';
import { units, toNum } from '../shared/units';
import { buildCandles } from '../shared/candles';

function mk() { const m = new Market(DEFAULT_CURVE, 1_000_000); m.open = true; return m; }

describe('market + wallet', () => {
  it('buy debits SGAM exactly and credits COIN at curve price', () => {
    const m = mk(); const w = newWallet(units(10_000));
    const r = m.buy('a', w, units(5000), 0n, 'MANUAL', 1_000_100);
    expect(r.ok).toBe(true); if (!r.ok) return;
    expect(w.sgam).toBe(units(5000));
    expect(w.coin).toBe(r.quote.amountOut);
    expect(w.costBasis).toBe(units(5000));
    expect(w.totalInvested).toBe(units(5000));
    const value = w.sgam + m.valueOf(w.coin);
    // Value after a buy is less than 10k only by fee + own price impact? No: spot rises, so value can exceed cost.
    expect(toNum(value)).toBeGreaterThan(9_000);
  });
  it('prevents overspending and overselling', () => {
    const m = mk(); const w = newWallet(units(100));
    expect(m.buy('a', w, units(100.000001), 0n, 'MANUAL')).toEqual({ ok: false, error: 'INSUFFICIENT_SGAM' });
    expect(m.sell('a', w, 1n, 0n, 'MANUAL')).toEqual({ ok: false, error: 'INSUFFICIENT_COIN' });
    const r = m.buy('a', w, units(100), 0n, 'MANUAL'); expect(r.ok).toBe(true);
    expect(w.sgam).toBe(0n);
    expect(m.buy('a', w, units(1), 0n, 'MANUAL')).toEqual({ ok: false, error: 'INSUFFICIENT_SGAM' });
    expect(m.sell('a', w, w.coin + 1n, 0n, 'MANUAL')).toEqual({ ok: false, error: 'INSUFFICIENT_COIN' });
  });
  it('enforces slippage against shared state (front-run scenario)', () => {
    const m = mk(); const alice = newWallet(units(10_000)); const bob = newWallet(units(10_000));
    const q = m.quoteBuy(units(1000)); if (!q.ok) throw new Error();
    const minOut = (q.quote.amountOut * 99n) / 100n; // 1% slippage
    // Bob's whale buy lands first
    expect(m.buy('bob', bob, units(9000), 0n, 'MANUAL').ok).toBe(true);
    const r = m.buy('alice', alice, units(1000), minOut, 'MANUAL');
    expect(r).toEqual({ ok: false, error: 'SLIPPAGE_EXCEEDED' });
    expect(alice.sgam).toBe(units(10_000)); // untouched on failure
  });
  it('closed market rejects trades', () => {
    const m = new Market(DEFAULT_CURVE); const w = newWallet(units(10));
    expect(m.buy('a', w, units(1), 0n, 'MANUAL')).toEqual({ ok: false, error: 'MARKET_CLOSED' });
  });
  it('realized PnL with average cost', () => {
    const m = mk(); const a = newWallet(units(10_000)); const pump = newWallet(units(100_000));
    m.buy('a', a, units(1000), 0n, 'MANUAL');
    m.buy('p', pump, units(50_000), 0n, 'MANUAL'); // price pumps
    const held = a.coin; const half = held / 2n; const basisBefore = a.costBasis;
    const r = m.sell('a', a, half, 0n, 'MANUAL'); if (!r.ok) throw new Error();
    expect(r.trade.realizedPnl! > 0n).toBe(true);
    expect(a.costBasis).toBe(basisBefore - basisBefore * half / held);
    m.sell('a', a, a.coin, 0n, 'MANUAL');
    expect(a.coin).toBe(0n); expect(a.costBasis).toBe(0n);
    expect(a.realizedPnl).toBe(a.sgam - units(10_000));
  });
  it('sellForSgam raises at least the needed amount', () => {
    const m = mk(); const w = newWallet(units(1000));
    m.buy('a', w, units(1000), 0n, 'MANUAL');
    const r = m.sellForSgam('a', w, units(150)); expect(r?.ok).toBe(true);
    expect(w.sgam).toBeGreaterThanOrEqual(units(150));
    expect(toNum(w.sgam)).toBeLessThan(151);
  });
  it('debitSgam never goes negative', () => {
    const w = newWallet(units(5)); expect(debitSgam(w, units(10))).toBe(units(5)); expect(w.sgam).toBe(0n);
  });
  it('total SGAM is conserved: players + curve reserve + fees == initial', () => {
    const m = mk(); const ws = [1, 2, 3, 4].map(() => newWallet(units(10_000)));
    const start = 40_000n * 1_000_000n;
    for (let i = 0; i < 200; i++) {
      const w = ws[i % 4];
      if (i % 3 === 2 && w.coin > 0n) m.sell('x', w, w.coin / 2n + 1n, 0n, 'MANUAL');
      else if (w.sgam > units(10)) m.buy('x', w, w.sgam / 5n, 0n, 'MANUAL');
    }
    const players = ws.reduce((a, w) => a + w.sgam, 0n);
    expect(players + m.state.realSgam + m.state.feesCollected).toBe(start);
  });
});

describe('candles from trades', () => {
  it('aggregates OHLCV and fills gaps', () => {
    const m = mk(); const w = newWallet(units(100_000));
    m.buy('a', w, units(1000), 0n, 'MANUAL', 1_000_500);
    m.buy('a', w, units(1000), 0n, 'MANUAL', 1_000_900);
    m.sell('a', w, w.coin / 2n, 0n, 'MANUAL', 1_003_200);
    const pts = m.trades.map((t) => ({ ts: t.ts, priceBefore: t.priceBefore, priceAfter: t.priceAfter, volume: toNum(t.sgam), side: t.side }));
    const c = buildCandles(pts, 1, 1_000_000, 1_004_000, m.initialPrice);
    expect(c.length).toBe(5);
    expect(c[0].open).toBe(m.initialPrice);
    expect(c[0].close).toBe(m.trades[1].priceAfter);
    expect(c[0].high).toBe(m.trades[1].priceAfter);
    expect(c[0].volume).toBeCloseTo(2000, 6);
    expect(c[1].trades).toBe(0); expect(c[1].open).toBe(c[0].close); // flat gap candle
    expect(c[3].close).toBeLessThan(c[3].open); // red candle
    const c5 = buildCandles(pts, 5, 1_000_000, 1_004_000, m.initialPrice);
    expect(c5.length).toBe(1); expect(c5[0].trades).toBe(3);
    expect(c5[0].close).toBe(m.price);
  });
});
