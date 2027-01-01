/**
 * Instant P&L — shown right under the buy/sell button.
 *
 * Recomputed on every trade batch (4×/s) from the live curve with the same maths the server
 * uses: "value if you sell now" is a real sell quote for your whole bag (price impact and the
 * 1% fee included), not a spot-price estimate. Display only — the server is authoritative.
 */
import { useMemo } from 'react';
import clsx from 'clsx';
import { quoteSell } from '../../../shared/curve';
import { toNum } from '../../../shared/units';
import { fmtPrice, fmtCompact, fmtPct } from '../../../shared/format';
import type { MarketWire, MyState } from '../../../shared/types';
import { curveFrom } from '../lib/curve';
import { useT } from '../i18n';
import { Money } from './ui';

export function PositionPanel({ market, me }: { market: MarketWire; me: MyState }) {
  const t = useT();
  const w = me.wallet;
  const coin = BigInt(w.coin), sgam = BigInt(w.sgam), basis = BigInt(w.costBasis), start = BigInt(w.startingSgam);
  const sym = market.coin.symbol;

  const sellNow = useMemo(() => {
    if (coin <= 0n) return 0n;
    const { state, cfg } = curveFrom(market);
    const q = quoteSell(state, cfg, coin);
    return q.ok ? q.quote.amountOut : 0n;
  }, [market, coin]);

  const open = sellNow - basis;
  const openPct = basis > 0n ? Number((open * 10_000n) / basis) / 10_000 : 0;
  const round = sgam + sellNow - start;
  const roundPct = start > 0n ? Number((round * 10_000n) / start) / 10_000 : 0;
  const entry = coin > 0n ? toNum(basis) / toNum(coin) : 0;
  const up = open >= 0n;

  return (
    <div className={clsx('rounded-xl border p-3 transition-colors', coin > 0n ? (up ? 'border-up/30 bg-up/[.05]' : 'border-down/30 bg-down/[.06]') : 'border-line bg-black/20')} data-testid="position">
      <div className="mb-2 flex items-center justify-between">
        <span className="panel-title">{t('pos.title')}</span>
        <span className="chip bg-white/5 text-muted">{t('pos.rank', { rank: me.rank })}</span>
      </div>
      {coin > 0n ? (
        <>
          <div className="flex items-end justify-between gap-2">
            <div>
              <div className="text-[11px] text-muted">{t('pos.open')}</div>
              <div className={clsx('num text-2xl font-black leading-none', up ? 'text-up glow-up' : 'text-down glow-down')} data-testid="open-pnl">
                {(open > 0n ? '+' : '') + toNum(open).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span className="text-sm">SGAM</span>
              </div>
            </div>
            <div className={clsx('num text-lg font-black', up ? 'text-up' : 'text-down')}>{fmtPct(openPct)}</div>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
            <Cell k={t('pos.holding')} v={`${fmtCompact(toNum(coin))} ${sym}`} />
            <Cell k={t('pos.sellNow')} v={`${toNum(sellNow).toLocaleString('en-US', { maximumFractionDigits: 2 })} SGAM`} strong />
            <Cell k={t('pos.entry')} v={fmtPrice(entry)} />
            <Cell k={t('pos.now')} v={fmtPrice(market.price)} />
          </div>
        </>
      ) : (
        <div className="text-xs text-muted">{t('pos.none', { symbol: sym })}</div>
      )}
      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-line/60 pt-2 text-[11px]">
        <div className="flex justify-between"><span className="text-muted">{t('pos.round')}</span><span><Money v={toNum(round)} /> <span className="text-muted">({fmtPct(roundPct)})</span></span></div>
        <div className="flex justify-between"><span className="text-muted">{t('pos.realized')}</span><Money v={toNum(w.realizedPnl)} /></div>
        <div className="flex justify-between"><span className="text-muted">{t('pos.sgam')}</span><span className="num">{toNum(sgam).toLocaleString('en-US', { maximumFractionDigits: 2 })}</span></div>
        <div className="flex justify-between"><span className="text-muted">{t('pos.gas')}</span><span className="num text-warn">−{toNum(w.gasPaid).toLocaleString('en-US', { maximumFractionDigits: 2 })}</span></div>
      </div>
    </div>
  );
}

function Cell({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return <div className="flex justify-between gap-2"><span className="text-muted">{k}</span><span className={clsx('num', strong && 'font-bold text-text')}>{v}</span></div>;
}
