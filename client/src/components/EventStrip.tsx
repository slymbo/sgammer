/**
 * Market signals.
 *
 * EventStrip: active market events with remaining-time bars, overlaid on the chart.
 * SignalFlash: rug pulls, panics, exposed scammers and debunked news FLASH — a pulsing
 * frame around the screen and a banner — but nothing moves, nothing is covered that you
 * click, and trading never pauses. Everything is `pointer-events: none` and fixed-position,
 * so the layout never shifts.
 */
import clsx from 'clsx';
import type { ActiveEvent, AlertSignal } from '../../../shared/types';
import { useT } from '../i18n';
import { useNow } from './ui';

const STYLE: Record<string, string> = {
  FOMO: 'text-up bg-up/10', SHILL_RAID: 'text-warn bg-warn/10', MARKET_RECOVERY: 'text-up bg-up/10',
  PANIC_SELLING: 'text-down bg-down/10', RUG_PULL: 'text-down bg-down/15', DIAMOND_HANDS: 'text-info bg-info/10',
};

export function EventStrip({ events, offset }: { events: ActiveEvent[]; offset: number }) {
  const t = useT();
  const now = useNow(250, offset);
  if (!events.length) return null;
  return (
    <div className="pointer-events-none absolute start-3 top-16 z-10 flex flex-wrap gap-1.5 sm:top-10">
      {events.map((e) => {
        const frac = Math.max(0, Math.min(1, (e.endsAt - now) / (e.endsAt - e.startedAt)));
        return (
          <div key={e.id} className={clsx('rise overflow-hidden rounded-md text-[11px] font-black tracking-wider', STYLE[e.type] ?? 'bg-white/5')}>
            <div className="px-2 py-1">{t(`event.${e.type}`)} · {Math.max(0, Math.ceil((e.endsAt - now) / 1000))}s</div>
            <div className="h-0.5 bg-current opacity-60" style={{ width: `${frac * 100}%` }} />
          </div>
        );
      })}
    </div>
  );
}

const SIGNAL_COLOR: Record<AlertSignal['kind'], string> = {
  RUG: '#ff3b5c', PANIC: '#ff3b5c', SCAM: '#f59e0b', FAKE_NEWS: '#f59e0b', BUNDLE: '#f59e0b', RUG_RISK: '#ff3b5c', RUGGED: '#ff3b5c',
};

export function SignalFlash({ alert }: { alert: AlertSignal | null }) {
  const t = useT();
  if (!alert) return null;
  const color = SIGNAL_COLOR[alert.kind];
  return (
    <>
      <div key={`frame-${alert.ts}`} aria-hidden className="signal-frame pointer-events-none fixed inset-0 z-40" style={{ ['--signal' as string]: color }} />
      <div key={`pill-${alert.ts}`} role="status" aria-live="assertive"
        className="signal-pill pointer-events-none fixed start-1/2 top-2 z-40 max-w-[92vw] -translate-x-1/2 rounded-full border-2 bg-black/85 px-4 py-1.5 text-center text-sm font-black shadow-2xl rtl:translate-x-1/2 md:text-base"
        style={{ borderColor: color, color }} data-testid="signal">
        {t(`alert.${alert.kind}`, alert.params)}
      </div>
    </>
  );
}
