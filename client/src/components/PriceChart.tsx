/**
 * Candlestick + volume chart (TradingView lightweight-charts v5).
 * Data comes only from real trades: the server sends a 1-second candle history and
 * every new trade updates it; coarser intervals are re-aggregated client-side.
 * Zoom (wheel/pinch) and pan (drag) are built into the library.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createChart, CandlestickSeries, HistogramSeries, ColorType, CrosshairMode,
  type IChartApi, type ISeriesApi, type UTCTimestamp, type Time,
} from 'lightweight-charts';
import { TradeBubbles, type Bubble } from '../lib/tradeBubbles';
import { useT } from '../i18n';
import clsx from 'clsx';
import { aggregateCandles } from '../../../shared/candles';
import { fmtCompact } from '../../../shared/format';

/** Market cap in SGAM, compact (e.g. 414.16K) — same format as the top bar. */
const fmtMcap = (v: number) => fmtCompact(v);
import type { Candle, TradeWire } from '../../../shared/types';

export const INTERVALS = [
  { label: '1s', sec: 1 }, { label: '5s', sec: 5 }, { label: '15s', sec: 15 }, { label: '1m', sec: 60 }, { label: '5m', sec: 300 },
];

const UP = '#22ff88', DOWN = '#ff3b5c';
const BIG_TRADE_SGAM = 1500;

interface Props {
  candles: Candle[];
  version: number;
  myTrades: TradeWire[];
  tape: TradeWire[];
  myId: string | null;
  /** coins in existence (1 billion): the chart plots market cap = price × supply, like the top bar */
  supply: number;
}

export function PriceChart({ candles, version, myTrades, tape, myId, supply }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const candleSeries = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volSeries = useRef<ISeriesApi<'Histogram'> | null>(null);
  const bubbles = useRef<TradeBubbles | null>(null);
  const t = useT();
  const shown = useRef<{ interval: number; length: number }>({ interval: 0, length: 0 });
  const [interval, setInterval_] = useState(5);
  const [hover, setHover] = useState<Candle | null>(null);

  // Create the chart once
  useEffect(() => {
    if (!box.current) return;
    const fmtTime = (t: Time) => new Date((t as number) * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const c = createChart(box.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#7d8590', fontFamily: '"JetBrains Mono Variable", monospace', fontSize: 11, attributionLogo: false },
      grid: { vertLines: { color: 'rgba(255,255,255,0.035)' }, horzLines: { color: 'rgba(255,255,255,0.035)' } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: '#23262b' },
      timeScale: { borderColor: '#23262b', timeVisible: true, secondsVisible: true, rightOffset: 4, tickMarkFormatter: fmtTime },
      localization: { timeFormatter: fmtTime, priceFormatter: (p: number) => fmtMcap(p) },
    });
    const cs = c.addSeries(CandlestickSeries, {
      upColor: UP, downColor: DOWN, borderVisible: false, wickUpColor: UP, wickDownColor: DOWN,
      priceFormat: { type: 'custom', formatter: (p: number) => fmtMcap(p), minMove: 0.01 },
    });
    const vs = c.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: '', lastValueVisible: false, priceLineVisible: false });
    vs.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    cs.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.22 } });
    c.subscribeCrosshairMove((param) => {
      const d = param.seriesData.get(cs) as { open: number; high: number; low: number; close: number } | undefined;
      const v = param.seriesData.get(vs) as { value: number } | undefined;
      setHover(d && param.time ? { time: param.time as number, open: d.open, high: d.high, low: d.low, close: d.close, volume: v?.value ?? 0, buyVolume: 0, sellVolume: 0, trades: 0 } : null);
    });
    chart.current = c; candleSeries.current = cs; volSeries.current = vs;
    bubbles.current = new TradeBubbles();
    cs.attachPrimitive(bubbles.current);
    return () => { c.remove(); chart.current = null; };
  }, []);

  // Market cap, not price: the same curve (× 1 billion coins), in the numbers the top bar shows.
  const bars = useMemo(() => {
    const src = interval === 1 ? candles : aggregateCandles(candles, interval);
    return src.map((c) => ({ ...c, open: c.open * supply, high: c.high * supply, low: c.low * supply, close: c.close * supply }));
  }, [candles, version, interval, supply]);

  // Push data: full reset on interval change / first load, incremental updates otherwise
  useEffect(() => {
    const cs = candleSeries.current, vs = volSeries.current;
    if (!cs || !vs) return;
    const toBar = (c: Candle) => ({ time: c.time as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close });
    const toVol = (c: Candle) => ({ time: c.time as UTCTimestamp, value: c.volume, color: c.close >= c.open ? 'rgba(34,255,136,0.35)' : 'rgba(255,59,92,0.35)' });
    const prev = shown.current;
    if (prev.interval !== interval || bars.length < prev.length || prev.length === 0) {
      cs.setData(bars.map(toBar));
      vs.setData(bars.map(toVol));
      if (bars.length) chart.current?.timeScale().scrollToRealTime();
    } else {
      for (let i = Math.max(0, prev.length - 1); i < bars.length; i++) { cs.update(toBar(bars[i])); vs.update(toVol(bars[i])); }
    }
    shown.current = { interval, length: bars.length };
  }, [bars, interval]);

  // Buy/sell bubbles inside the chart: your own trades, the launch bundle and the dev,
  // plus big trades from anyone. One bubble per candle and side for other people's trades —
  // the opening rush would otherwise stack dozens of circles on the same bar.
  useEffect(() => {
    if (!bubbles.current) return;
    const bucket = (ts: number) => (Math.floor(ts / 1000 / interval) * interval) as UTCTimestamp;
    const at = (x: TradeWire) => supply * (x.kind === 'PULL' ? x.priceBefore / 2 : (x.priceBefore + x.priceAfter) / 2);
    const list: Bubble[] = [];
    const mineSeen = new Set<string>();
    for (const x of myTrades) {
      const k = `${bucket(x.ts)}:${x.side}`;
      if (mineSeen.has(k)) continue;
      mineSeen.add(k);
      list.push({ time: bucket(x.ts), price: at(x), side: x.side, mine: true });
    }
    const mine = new Set(myTrades.map((x) => x.seq));
    const seen = new Set<string>();
    for (const x of tape) {
      if (mine.has(x.seq) || x.actorId === myId) continue;
      const strong = x.kind === 'BUNDLE' || x.kind === 'PULL';
      if (!strong && Number(x.sgam) / 1e6 < BIG_TRADE_SGAM) continue;
      const k = `${bucket(x.ts)}:${x.side}`;
      if (seen.has(k) || mineSeen.has(k)) continue;
      seen.add(k);
      list.push({ time: bucket(x.ts), price: at(x), side: x.side, mine: false, strong });
    }
    bubbles.current.set(list, { buy: t('chart.buyLetter'), sell: t('chart.sellLetter') });
  }, [myTrades, tape, interval, myId, t, bars, supply]);

  const last = hover ?? bars[bars.length - 1];
  const ch = last ? (last.close - last.open) / (last.open || 1) : 0;

  return (
    <div className="relative flex h-full min-h-[280px] flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
        <div className="flex gap-1">
          {INTERVALS.map((i) => (
            <button key={i.sec} onClick={() => setInterval_(i.sec)}
              className={clsx('rounded-md px-2 py-1 text-xs font-bold transition', interval === i.sec ? 'bg-up/15 text-up' : 'text-muted hover:text-text')}>
              {i.label}
            </button>
          ))}
        </div>
        {last && (
          <div className="num flex flex-wrap gap-x-3 text-[11px] text-muted">
            <span className="font-bold uppercase tracking-wider" data-testid="chart-mcap">{t('chart.mcap')}</span>
            <span>O <b className="text-text">{fmtMcap(last.open)}</b></span>
            <span>H <b className="text-text">{fmtMcap(last.high)}</b></span>
            <span>L <b className="text-text">{fmtMcap(last.low)}</b></span>
            <span>C <b className={ch >= 0 ? 'text-up' : 'text-down'}>{fmtMcap(last.close)}</b></span>
            <span className="hidden sm:inline">V <b className="text-text">{fmtCompact(last.volume)}</b></span>
          </div>
        )}
      </div>
      <div ref={box} className="min-h-0 flex-1" />
      {candles.length === 0 && <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted">{t('chart.waiting')}</div>}
    </div>
  );
}
