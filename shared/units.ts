/**
 * Fixed-point amounts.
 *
 * Both currencies use 6 decimals and are stored as bigint "base units"
 * so that no floating point rounding ever touches balances.
 *
 *   SGAM — the stable currency players keep between rounds (virtual, non-redeemable)
 *   coin — the memecoin minted for the current round, traded on the bonding curve
 */
export const DECIMALS = 6;
export const UNIT = 1_000_000n;

/** Whole-token number → base units (for config / tests). Accepts up to 6 decimals. */
export function units(n: number | string): bigint {
  const s = typeof n === 'number' ? n.toFixed(DECIMALS) : n;
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`Invalid amount: ${s}`);
  const neg = s.startsWith('-');
  const [i, f = ''] = (neg ? s.slice(1) : s).split('.');
  const frac = (f + '000000').slice(0, DECIMALS);
  const v = BigInt(i) * UNIT + BigInt(frac);
  return neg ? -v : v;
}

/** Base units → JS number (DISPLAY ONLY — never use for accounting). */
export function toNum(v: bigint | string): number {
  const b = typeof v === 'string' ? BigInt(v) : v;
  const neg = b < 0n;
  const a = neg ? -b : b;
  const n = Number(a / UNIT) + Number(a % UNIT) / 1e6;
  return neg ? -n : n;
}

/**
 * Base units → exact decimal text for an input box, TRUNCATED (never rounded up) to `decimals`.
 * Rounding up would ask for more than the wallet holds (the old MAX-button bug).
 */
export function toInput(v: bigint, decimals = DECIMALS): string {
  const a = v < 0n ? 0n : v;
  const step = 10n ** BigInt(DECIMALS - Math.min(decimals, DECIMALS));
  const t = (a / step) * step;
  const frac = (t % UNIT).toString().padStart(DECIMALS, '0').slice(0, decimals).replace(/0+$/, '');
  return frac ? `${t / UNIT}.${frac}` : `${t / UNIT}`;
}

export function ceilDiv(a: bigint, b: bigint): bigint {
  if (b <= 0n) throw new Error('ceilDiv: divisor must be positive');
  if (a <= 0n) return a / b; // truncation toward zero == ceil for non-positive
  return (a + b - 1n) / b;
}

export const minB = (a: bigint, b: bigint) => (a < b ? a : b);
export const maxB = (a: bigint, b: bigint) => (a > b ? a : b);
