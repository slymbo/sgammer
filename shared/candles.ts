/**
 * Candle aggregation from the trade log. The trade log is the source of truth —
 * any interval can be rebuilt at any time (server, client or from the database).
 */
export interface PricePoint {
  /** epoch ms */
  ts: number;
  priceBefore: number;
  priceAfter: number;
  /** gross SGAM volume of the trade */
  volume: number;
  side: 'buy' | 'sell';
}

export interface Candle {
  /** bucket start, epoch seconds */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  buyVolume: number;
  sellVolume: number;
  trades: number;
}

/**
 * @param points trades sorted by ts ascending
 * @param intervalSec bucket size in seconds
 * @param startMs market open (epoch ms) — first candle opens at the initial price
 * @param endMs  fill flat candles up to this time (e.g. now)
 * @param initialPrice price before the first trade
 */
export function buildCandles(
  points: PricePoint[], intervalSec: number, startMs: number, endMs: number, initialPrice: number,
): Candle[] {
  const step = Math.max(1, Math.floor(intervalSec));
  const bucketOf = (ms: number) => Math.floor(ms / 1000 / step) * step;
  const first = bucketOf(startMs);
  const last = Math.max(first, bucketOf(endMs));
  const out: Candle[] = [];
  let lastClose = initialPrice;
  let i = 0;
  // Guard against pathological ranges
  const maxBuckets = 20_000;
  for (let t = first, n = 0; t <= last && n < maxBuckets; t += step, n++) {
    const c: Candle = { time: t, open: lastClose, high: lastClose, low: lastClose, close: lastClose, volume: 0, buyVolume: 0, sellVolume: 0, trades: 0 };
    while (i < points.length && bucketOf(points[i].ts) <= t) {
      const p = points[i++];
      if (c.trades === 0) { c.open = p.priceBefore; c.high = Math.max(p.priceBefore, p.priceAfter); c.low = Math.min(p.priceBefore, p.priceAfter); }
      c.high = Math.max(c.high, p.priceBefore, p.priceAfter);
      c.low = Math.min(c.low, p.priceBefore, p.priceAfter);
      c.close = p.priceAfter;
      c.volume += p.volume;
      if (p.side === 'buy') c.buyVolume += p.volume; else c.sellVolume += p.volume;
      c.trades++;
    }
    lastClose = c.close;
    out.push(c);
  }
  return out;
}

/** Re-bucket fine candles (e.g. 1s) into a coarser interval. Input sorted by time. */
export function aggregateCandles(fine: Candle[], intervalSec: number): Candle[] {
  const step = Math.max(1, Math.floor(intervalSec));
  const out: Candle[] = [];
  for (const c of fine) {
    const t = Math.floor(c.time / step) * step;
    const last = out[out.length - 1];
    if (!last || last.time !== t) {
      out.push({ ...c, time: t });
    } else {
      last.high = Math.max(last.high, c.high);
      last.low = Math.min(last.low, c.low);
      last.close = c.close;
      last.volume += c.volume; last.buyVolume += c.buyVolume; last.sellVolume += c.sellVolume; last.trades += c.trades;
    }
  }
  return out;
}

/** Apply one trade to a 1s candle series in place (live updates). */
export function pushTradeToCandles(series: Candle[], p: PricePoint, intervalSec = 1): void {
  const t = Math.floor(p.ts / 1000 / intervalSec) * intervalSec;
  let last = series[series.length - 1];
  if (last && t < last.time) return; // late trade; ignore for live view
  // fill gaps with flat candles
  while (last && last.time + intervalSec < t) {
    const flat: Candle = { time: last.time + intervalSec, open: last.close, high: last.close, low: last.close, close: last.close, volume: 0, buyVolume: 0, sellVolume: 0, trades: 0 };
    series.push(flat); last = flat;
  }
  if (!last || last.time !== t) {
    const c: Candle = { time: t, open: p.priceBefore, high: Math.max(p.priceBefore, p.priceAfter), low: Math.min(p.priceBefore, p.priceAfter), close: p.priceAfter, volume: 0, buyVolume: 0, sellVolume: 0, trades: 0 };
    series.push(c); last = c;
  }
  last.high = Math.max(last.high, p.priceBefore, p.priceAfter);
  last.low = Math.min(last.low, p.priceBefore, p.priceAfter);
  last.close = p.priceAfter;
  last.volume += p.volume;
  if (p.side === 'buy') last.buyVolume += p.volume; else last.sellVolume += p.volume;
  last.trades++;
}
