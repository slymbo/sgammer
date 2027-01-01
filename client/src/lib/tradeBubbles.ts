/**
 * Buy/sell bubbles drawn INSIDE the price chart: a filled circle with the side's letter
 * (B / S, translated) at the price the trade executed, like launchpad charts.
 *
 * Implemented as a lightweight-charts series primitive, so the circles move and scale with
 * zoom and pan and cost one canvas pass per frame (no DOM nodes per trade).
 */
import type {
  ISeriesPrimitive, IPrimitivePaneView, IPrimitivePaneRenderer, SeriesAttachedParameter, IChartApiBase, ISeriesApi,
  SeriesType, Time, PrimitivePaneViewZOrder,
} from 'lightweight-charts';

/** The canvas target lightweight-charts hands to renderers (fancy-canvas, re-used via the library's types). */
type CanvasRenderingTarget2D = Parameters<IPrimitivePaneRenderer['draw']>[0];

export interface Bubble {
  time: Time;
  price: number;
  side: 'buy' | 'sell';
  /** your own trade: bigger, with a white ring */
  mine: boolean;
  /** dev pulling the liquidity / bundle dump: drawn larger */
  strong?: boolean;
}

const UP = '#22ff88', DOWN = '#ff3b5c';

export class TradeBubbles implements ISeriesPrimitive<Time> {
  private chart: IChartApiBase<Time> | null = null;
  private series: ISeriesApi<SeriesType, Time> | null = null;
  private requestUpdate: (() => void) | null = null;
  private items: Bubble[] = [];
  private letters = { buy: 'B', sell: 'S' };

  private readonly renderer: IPrimitivePaneRenderer = { draw: (target) => this.draw(target) };
  private readonly view: IPrimitivePaneView = { renderer: () => this.renderer, zOrder: (): PrimitivePaneViewZOrder => 'top' };
  private readonly views = [this.view];

  attached(p: SeriesAttachedParameter<Time>) { this.chart = p.chart; this.series = p.series; this.requestUpdate = p.requestUpdate; }
  detached() { this.chart = this.series = this.requestUpdate = null; }
  paneViews() { return this.views; }

  set(items: Bubble[], letters: { buy: string; sell: string }) {
    this.items = items;
    this.letters = letters;
    this.requestUpdate?.();
  }

  private draw(target: CanvasRenderingTarget2D) {
    const chart = this.chart, series = this.series;
    if (!chart || !series || !this.items.length) return;
    const ts = chart.timeScale();
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      for (const b of this.items) {
        const x = ts.timeToCoordinate(b.time);
        const y = series.priceToCoordinate(b.price);
        if (x === null || y === null) continue;
        const r = b.mine ? 9 : b.strong ? 8 : 6.5;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = b.side === 'buy' ? UP : DOWN;
        ctx.globalAlpha = b.mine || b.strong ? 1 : 0.8;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.lineWidth = b.mine ? 2 : 1;
        ctx.strokeStyle = b.mine ? '#ffffff' : 'rgba(0,0,0,0.6)';
        ctx.stroke();
        ctx.fillStyle = b.side === 'buy' ? '#04140b' : '#ffffff';
        ctx.font = `800 ${Math.round(r * 1.15)}px "Inter Variable", system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(b.side === 'buy' ? this.letters.buy : this.letters.sell, x, y + 0.5);
      }
    });
  }
}
