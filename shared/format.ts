/** Display formatting helpers (client + server announcements). */
const SUB = '₀₁₂₃₄₅₆₇₈₉';

/** DexScreener-style small price: 0.0000279 → 0.0₄279 */
export function fmtPrice(p: number): string {
  if (!isFinite(p)) return '—';
  if (p === 0) return '0';
  if (p >= 1) return p.toFixed(4);
  const s = p.toFixed(14);
  const m = s.match(/^0\.(0*)(\d{1,4})/);
  if (!m) return p.toPrecision(4);
  const zeros = m[1].length;
  if (zeros < 3) return p.toFixed(zeros + 4);
  const sub = String(zeros).split('').map((d) => SUB[+d]).join('');
  return `0.0${sub}${m[2]}`;
}

export function fmtCompact(n: number, digits = 2): string {
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(digits) + 'B';
  if (a >= 1e6) return (n / 1e6).toFixed(digits) + 'M';
  if (a >= 1e3) return (n / 1e3).toFixed(digits) + 'K';
  return n.toFixed(digits);
}

export function fmtSgam(n: number, compact = false): string {
  if (compact) return fmtCompact(n) + ' SGAM';
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' SGAM';
}

export function fmtPct(n: number, digits = 2): string {
  const v = n * 100;
  return (v > 0 ? '+' : '') + v.toFixed(digits) + '%';
}

export function fmtClock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
