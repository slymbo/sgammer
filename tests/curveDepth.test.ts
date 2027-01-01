/**
 * Per-round curve depth (`curveForRound`).
 *
 * Why this matters: with a thin curve a 2,500 SGAM buy moved the price ~25% and the 1B supply
 * sold out after ~360k SGAM, so P&L swung wildly and big rooms could not fill. Depth now scales
 * with the money in the room. These tests pin that behaviour.
 */
import { describe, expect, it } from 'vitest';
import { curveForRound, MIN_DEPTH } from '../server/game/loop';
import { initialState, maxBuySgam, quoteBuy, quoteSell } from '../shared/curve';
import { units } from '../shared/units';

describe('curveForRound', () => {
  it('never goes below the minimum depth', () => {
    expect(curveForRound(0n, 0, 10_000).initialVirtualSgam).toBe(MIN_DEPTH);
  });

  it('is at least the bots’ combined wallets', () => {
    expect(curveForRound(0n, 100, 10_000).initialVirtualSgam).toBe(units(1_000_000));
  });

  it('follows half of the previous round’s liquidity when the room is big', () => {
    expect(curveForRound(units(50_000_000), 24, 10_000).initialVirtualSgam).toBe(units(25_000_000));
  });

  it('keeps max supply at 1 billion whatever the depth', () => {
    for (const liq of [0n, units(10_000_000), units(10_000_000_000)]) {
      const c = curveForRound(liq, 24, 10_000);
      expect(c.totalSupply).toBe(units(1_000_000_000));
      expect(c.curveSupply).toBe(units(1_000_000_000));
    }
  });

  it('a 2,500 SGAM buy on the minimum curve moves the price under 2%, and selling back loses only fees and impact', () => {
    const cfg = curveForRound(0n, 0, 10_000);
    const s = initialState(cfg);
    const buy = quoteBuy(s, cfg, units(2_500));
    expect(buy.ok).toBe(true);
    if (!buy.ok) return;
    expect(buy.quote.priceAfter / buy.quote.priceBefore - 1).toBeLessThan(0.02);
    const sell = quoteSell(buy.quote.next, cfg, buy.quote.amountOut);
    expect(sell.ok).toBe(true);
    if (!sell.ok) return;
    const loss = 2_500 - Number(sell.quote.amountOut) / 1e6;
    expect(loss).toBeGreaterThan(0); // fees are real
    expect(loss).toBeLessThan(60); // ~2% round-trip fees + tiny impact
  });

  it('a deeper curve can absorb far more SGAM before the supply runs out', () => {
    const thin = curveForRound(0n, 0, 10_000);
    const deep = curveForRound(units(100_000_000), 0, 10_000);
    expect(maxBuySgam(initialState(deep), deep)).toBeGreaterThan(maxBuySgam(initialState(thin), thin) * 100n);
  });
});
