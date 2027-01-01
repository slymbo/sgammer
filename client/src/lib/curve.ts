/** Rebuild the curve state from the market wire so the client can quote with the server's exact maths. */
import type { CurveConfig, CurveState } from '../../../shared/curve';
import type { MarketWire } from '../../../shared/types';

export function curveFrom(m: MarketWire): { state: CurveState; cfg: CurveConfig } {
  return {
    state: { virtualSgam: BigInt(m.virtualSgam), virtualCoin: BigInt(m.virtualCoin), realSgam: BigInt(m.realSgam), realCoin: BigInt(m.realCoin), feesCollected: BigInt(m.feesCollected) },
    cfg: { totalSupply: BigInt(m.totalSupply), curveSupply: BigInt(m.curveSupply), initialVirtualSgam: 0n, initialVirtualCoin: 0n, feeBps: m.feeBps },
  };
}
