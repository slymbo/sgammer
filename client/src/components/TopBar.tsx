/** Terminal header: this round's coin, price, market cap, supply, traders, gas and the round clock. */
import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { toNum } from '../../../shared/units';
import { fmtPrice, fmtCompact, fmtPct, fmtClock } from '../../../shared/format';
import type { GameView } from '../state/game';
import { isMuted, setMuted } from '../lib/sound';
import { useT, LanguagePicker } from '../i18n';
import { TraderName } from './TraderName';
import { useNow } from './ui';

export function TopBar({ g }: { g: GameView }) {
  const t = useT();
  const now = useNow(250, g.clockOffset);
  const price = g.market.price;
  const prev = useRef(price);
  const [flash, setFlash] = useState<'up' | 'down' | null>(null);
  const [muted, setM] = useState(isMuted());
  useEffect(() => {
    if (price !== prev.current) { setFlash(price > prev.current ? 'up' : 'down'); prev.current = price; const x = setTimeout(() => setFlash(null), 600); return () => clearTimeout(x); }
  }, [price]);

  const live = g.status === 'LIVE';
  const left = live ? (g.endsAt ?? 0) - now : (g.nextRoundAt ?? now) - now;
  const fromOpen = (price - g.market.initialPrice) / g.market.initialPrice;
  const gasIn = g.gas.nextAt ? Math.max(0, g.gas.nextAt - now) : null;
  const { coin } = g.market;

  return (
    <header className="panel flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2 px-3 py-2">
      <div className="min-w-0">
        <div className="text-[10px] uppercase tracking-wider text-muted">{t('top.round', { n: g.number })}</div>
        <div className="flex items-center gap-2">
          <span className="truncate text-base font-black">{coin.name}</span>
          <span className="chip bg-up/10 text-up" dir="ltr">${coin.symbol}</span>
        </div>
        {/* The dev: a name that rugged before shows in red with ☠ (see TraderName) */}
        {g.dev && (
          <div className="truncate text-[11px] text-muted" data-testid="coin-dev">
            {t('top.dev')} <TraderName name={g.dev.name} className="font-semibold text-text" />
            {g.dev.rugs === 0 && <span className="chip ms-1 bg-panel-2 text-muted">{t('top.newDev')}</span>}
          </div>
        )}
      </div>
      <div className={clsx('rounded-lg px-2 py-0.5', flash === 'up' && 'flash-up', flash === 'down' && 'flash-down')}>
        <div className="text-[10px] uppercase tracking-wider text-muted">{t('top.price')}</div>
        <div className={clsx('num text-lg font-black leading-tight', fromOpen >= 0 ? 'text-up glow-up' : 'text-down glow-down')} data-testid="price">{fmtPrice(price)}</div>
      </div>
      <Stat label={t('top.sinceOpen')} value={fmtPct(fromOpen)} tone={fromOpen >= 0 ? 'up' : 'down'} />
      <Stat label="1m" value={fmtPct(g.market.change60s)} tone={g.market.change60s >= 0 ? 'up' : 'down'} className="hidden sm:block" />
      <Stat label={t('top.mcap')} value={`${fmtCompact(toNum(g.market.marketCap))} SGAM`} />
      <Stat label={t('top.supply')} value={`${fmtCompact(toNum(g.market.circulating), 1)} / 1B`} className="hidden md:block" />
      <Stat label={t('top.traders')} value={t('top.tradersValue', { n: g.counts.players, online: g.counts.online })} className="hidden sm:block" />
      {live && g.gas.level > 0 && <Stat label={t('top.gas', { level: g.gas.level })} value={t('top.gasValue', { pct: (g.gas.bpsPerLevel * g.gas.level) / 100, s: gasIn !== null ? Math.ceil(gasIn / 1000) : 0 })} tone="warn" className="hidden md:block" />}
      <div className="ms-auto flex items-center gap-2">
        <div className="text-end">
          <div className="text-[10px] uppercase tracking-wider text-muted">{live ? t('top.endsIn') : t('top.nextIn')}</div>
          <div className={clsx('num text-xl font-black', live && left < 30_000 && 'pulse-red')} data-testid="clock">{fmtClock(left)}</div>
        </div>
        <LanguagePicker className="input w-auto px-2 py-1.5 text-xs" />
        <button className="btn btn-ghost px-2 py-1.5 text-sm" onClick={() => { setMuted(!muted); setM(!muted); }} title={t('top.sound')}>{muted ? '🔇' : '🔊'}</button>
      </div>
    </header>
  );
}

function Stat({ label, value, tone, className }: { label: string; value: string; tone?: 'up' | 'down' | 'warn'; className?: string }) {
  return (
    <div className={className}>
      <div className="text-[10px] uppercase tracking-wider text-muted">{label}</div>
      <div className={clsx('num text-sm font-bold', tone === 'up' && 'text-up', tone === 'down' && 'text-down', tone === 'warn' && 'text-warn')}>{value}</div>
    </div>
  );
}
