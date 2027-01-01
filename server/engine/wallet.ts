/**
 * Player wallet. All amounts are bigint base units (6 decimals).
 * Cost basis uses the average-cost method:
 *   buy:  basis += SGAM paid (fee included), coin += received
 *   sell: basisSold = basis · sold / coin ; realized += proceeds − basisSold
 */
export interface WalletState {
  sgam: bigint;
  coin: bigint;
  costBasis: bigint;
  realizedPnl: bigint;
  totalInvested: bigint;
  startingSgam: bigint;
  gasPaid: bigint;
  feesPaid: bigint;
  /** SGAM gained/lost outside trading (bounties, bonds, fines) */
  transfersNet: bigint;
}

export function newWallet(startingSgam: bigint): WalletState {
  if (startingSgam < 0n) throw new Error('negative starting balance');
  return { sgam: startingSgam, coin: 0n, costBasis: 0n, realizedPnl: 0n, totalInvested: 0n, startingSgam, gasPaid: 0n, feesPaid: 0n, transfersNet: 0n };
}

export function applyBuyToWallet(w: WalletState, sgamPaid: bigint, coinReceived: bigint, fee: bigint): void {
  if (sgamPaid <= 0n || coinReceived <= 0n) throw new Error('invalid buy');
  if (sgamPaid > w.sgam) throw new Error('INSUFFICIENT_SGAM');
  w.sgam -= sgamPaid;
  w.coin += coinReceived;
  w.costBasis += sgamPaid;
  w.totalInvested += sgamPaid;
  w.feesPaid += fee;
}

/** Returns the realized PnL of this sale. */
export function applySellToWallet(w: WalletState, coinSold: bigint, sgamReceived: bigint, fee: bigint): bigint {
  if (coinSold <= 0n || sgamReceived < 0n) throw new Error('invalid sell');
  if (coinSold > w.coin) throw new Error('INSUFFICIENT_COIN');
  const basisSold = coinSold === w.coin ? w.costBasis : (w.costBasis * coinSold) / w.coin;
  const pnl = sgamReceived - basisSold;
  w.coin -= coinSold;
  w.costBasis -= basisSold;
  w.sgam += sgamReceived;
  w.realizedPnl += pnl;
  w.feesPaid += fee;
  return pnl;
}

/** Remove SGAM for a non-trade reason (gas, bond, fine). Never goes negative. Returns amount taken. */
export function debitSgam(w: WalletState, amount: bigint): bigint {
  const take = amount > w.sgam ? w.sgam : amount < 0n ? 0n : amount;
  w.sgam -= take;
  return take;
}

export function creditSgam(w: WalletState, amount: bigint): void {
  if (amount < 0n) throw new Error('negative credit');
  w.sgam += amount;
}

export function walletValue(w: WalletState, coinValue: bigint): bigint {
  return w.sgam + coinValue;
}

/**
 * End-of-round redemption: the coin is retired and the holder receives `payout` SGAM
 * (their pro-rata share of the curve's real reserve). Booked exactly like a sale so
 * cost basis and realized P&L stay consistent. Returns the realized P&L.
 */
export function redeemCoin(w: WalletState, payout: bigint): bigint {
  if (w.coin <= 0n) return 0n;
  if (payout < 0n) throw new Error('negative payout');
  const pnl = payout - w.costBasis;
  w.coin = 0n;
  w.costBasis = 0n;
  w.sgam += payout;
  w.realizedPnl += pnl;
  return pnl;
}
