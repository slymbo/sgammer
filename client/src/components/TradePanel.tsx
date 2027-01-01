/**
 * Buy / sell panel with the instant P&L right under it.
 *
 * Quotes are computed locally with the SAME curve maths the server uses (shared/curve.ts)
 * from the latest market state — for display only. The server re-executes the trade on the
 * authoritative state and enforces `minOut` (your slippage tolerance), so the client can
 * never set its own price.
 */
import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { quoteBuy, quoteSell, minOutWithSlippage, maxBuySgam } from '../../../shared/curve';
import { units, toNum, toInput } from '../../../shared/units';
import { fmtPrice, fmtPct } from '../../../shared/format';
import type { MarketWire, MyState, TradeAckData } from '../../../shared/types';
import { emit } from '../lib/socket';
import { curveFrom } from '../lib/curve';
import { sfx } from '../lib/sound';
import { useT, errText } from '../i18n';
import { useToast, Spinner } from './ui';
import { PositionPanel } from './PositionPanel';

const SLIPPAGES = [50, 100, 300, 500]; // bps

function parseAmount(s: string): bigint | null {
  const v = s.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{0,6})?$/.test(v)) return null;
  try { return units(v); } catch { return null; }
}

const fmt = (n: number, d = 2) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: Math.min(d, 2) });

export function TradePanel({ market, me, live }: { market: MarketWire; me: MyState; live: boolean }) {
  const t = useT();
  const [side, setSide] = useState<'buy' | 'sell' | 'bundle'>('buy');
  /** a bundle is a buy too (split over anonymous wallets by the server) */
  const buying = side !== 'sell';
  const [amount, setAmount] = useState('');
  const [slip, setSlip] = useState(() => Number(localStorage.getItem('sgammer:slip') ?? 100));
  const [pending, setPending] = useState(false);
  /** MAX was pressed: at submit time use the wallet as it is then (gas may have been taken since) */
  const [maxPicked, setMaxPicked] = useState(false);
  const toast = useToast();
  const sym = market.coin.symbol;

  const sgam = BigInt(me.wallet.sgam);
  const coin = BigInt(me.wallet.coin);
  const alive = me.status === 'ALIVE';
  const { state, cfg } = useMemo(() => curveFrom(market), [market]);
  const amt = parseAmount(amount);

  const quote = useMemo(() => {
    if (!amt || amt <= 0n) return null;
    return buying ? quoteBuy(state, cfg, amt) : quoteSell(state, cfg, amt);
  }, [amt, side, state, cfg]);

  const over = amt !== null && (buying ? amt > sgam : amt > coin) && !maxPicked;
  const q = quote?.ok ? quote.quote : null;
  const impactHigh = q ? Math.abs(q.priceImpact) > 0.05 : false;
  const unitIn = buying ? 'SGAM' : sym;
  const unitOut = buying ? sym : 'SGAM';

  const setPct = (pct: number) => {
    if (buying) {
      let v = (sgam * BigInt(pct)) / 100n;
      const cap = maxBuySgam(state, cfg);
      if (v > cap) v = cap;
      setAmount(toInput(v, 2)); // truncated: never more than the wallet holds
    } else {
      const v = pct === 100 ? coin : (coin * BigInt(pct)) / 100n;
      setAmount(toInput(v)); // exact, so MAX sells every last unit
    }
    setMaxPicked(pct === 100);
  };

  async function submit() {
    if (!q || !amt || pending) return;
    // MAX + gas taken since the click: spend what the wallet holds now, with a fresh quote.
    let send = amt, expectOut = q.amountOut;
    const have = buying ? sgam : coin;
    if (maxPicked && send > have) {
      send = have;
      const fresh = buying ? quoteBuy(state, cfg, send) : quoteSell(state, cfg, send);
      if (!fresh.ok) return;
      expectOut = fresh.quote.amountOut;
    }
    setPending(true);
    if (side === 'bundle') {
      try {
        const res = await emit<{ wallets: number; coin: string }>('game:bundle', { amount: send.toString(), minOut: minOutWithSlippage(expectOut, slip).toString(), clientId: crypto.randomUUID() });
        sfx.buy();
        toast(t('bundle.done', { n: res.wallets, amount: fmt(toNum(res.coin), 0), symbol: sym }), 'good');
        setAmount(''); setMaxPicked(false);
      } catch (e) { sfx.error(); toast(errText(t, e), 'bad'); } finally { setPending(false); }
      return;
    }
    try {
      const res = await emit<TradeAckData>('game:trade', {
        side: side as 'buy' | 'sell', amount: send.toString(), minOut: minOutWithSlippage(expectOut, slip).toString(), clientId: crypto.randomUUID(),
      });
      side === 'buy' ? sfx.buy() : sfx.sell();
      const out = toNum(res.amountOut);
      toast(side === 'buy' ? t('trade.bought', { amount: fmt(out, 0), symbol: sym, price: fmtPrice(res.avgPrice) }) : t('trade.sold', { amount: fmt(out), price: fmtPrice(res.avgPrice) }), 'good');
      setAmount('');
      setMaxPicked(false);
    } catch (e) {
      sfx.error();
      toast(errText(t, e), 'bad');
    } finally {
      setPending(false);
    }
  }

  const disabled = !live || !alive || !q || over || pending;
  const errorText = !live ? t('err.MARKET_CLOSED') : !alive ? t('err.ELIMINATED') : over ? t(buying ? 'err.INSUFFICIENT_SGAM' : 'trade.notEnoughCoin', { symbol: sym }) : quote && !quote.ok ? t(`err.${quote.error}`) : null;

  return (
    <div className="panel flex flex-col gap-3 p-3">
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-black/40 p-1">
        {(['buy', 'sell', 'bundle'] as const).map((s) => (
          <button key={s} onClick={() => { setSide(s); setAmount(''); setMaxPicked(false); }} data-testid={`side-${s}`}
            className={clsx('rounded-lg py-2 text-sm font-black uppercase tracking-wider transition',
              side === s ? (s === 'buy' ? 'bg-up text-black' : s === 'sell' ? 'bg-down text-white' : 'bg-warn text-black') : 'text-muted hover:text-text')}>
            {s === 'bundle' ? `📦 ${t('bundle.tab')}` : t(`trade.${s}`)}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-lg bg-black/30 p-2"><div className="text-muted">SGAM</div><div className="num text-sm font-bold" data-testid="sgam-balance">{fmt(toNum(sgam))}</div></div>
        <div className="rounded-lg bg-black/30 p-2"><div className="text-muted"><bdi>${sym}</bdi></div><div className="num text-sm font-bold" data-testid="coin-balance">{fmt(toNum(coin), 0)}</div></div>
      </div>

      {side === 'bundle' && me.bundle ? <BundleHeld me={me} symbol={sym} live={live && alive} /> : (<>
      {side === 'bundle' && <p className="rounded-lg border border-warn/30 bg-warn/10 p-2 text-xs text-warn" data-testid="bundle-explain">{t('bundle.explain')}</p>}
      <label className="block">
        <div className="mb-1 flex justify-between text-xs text-muted"><span>{t('trade.amount', { unit: unitIn })}</span></div>
        {/* LTR box: the unit suffix and the input padding must sit on the same side in RTL languages too. */}
        <div className="relative" dir="ltr">
          <input className="input num pe-16 text-lg font-bold" inputMode="decimal" placeholder="0.00" value={amount} data-testid="amount"
            onChange={(e) => { setAmount(e.target.value); setMaxPicked(false); }} onKeyDown={(e) => e.key === 'Enter' && !disabled && submit()} />
          <span className="absolute end-3 top-1/2 -translate-y-1/2 text-xs font-bold text-muted">{unitIn}</span>
        </div>
      </label>

      <div className="grid grid-cols-4 gap-1">
        {(buying ? [10, 25, 50, 100] : [25, 50, 75, 100]).map((p) => (
          <button key={p} className="btn-ghost btn px-0 py-1.5 text-xs" onClick={() => setPct(p)} disabled={!alive}>{p === 100 ? t('trade.max') : `${p}%`}</button>
        ))}
      </div>

      <div className="space-y-1.5 rounded-lg bg-black/30 p-2.5 text-xs">
        <Row k={t('trade.receive')} v={q ? `${fmt(toNum(q.amountOut), buying ? 0 : 2)} ${unitOut}` : '—'} strong />
        <Row k={t('trade.avgPrice')} v={q ? fmtPrice(q.avgPrice) : '—'} />
        <Row k={t('trade.impact')} v={q ? fmtPct(q.priceImpact) : '—'} className={impactHigh ? 'text-warn' : ''} />
        <Row k={t('trade.fee', { pct: market.feeBps / 100 })} v={q ? `${fmt(toNum(q.fee))} SGAM` : '—'} />
        <Row k={t('trade.minReceived')} v={q ? `${fmt(toNum(minOutWithSlippage(q.amountOut, slip)), buying ? 0 : 2)} ${unitOut}` : '—'} />
      </div>

      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-muted">{t('trade.slippage')}</span>
        <div className="flex gap-1">
          {SLIPPAGES.map((b) => (
            <button key={b} onClick={() => { setSlip(b); localStorage.setItem('sgammer:slip', String(b)); }}
              className={clsx('rounded-md px-2 py-1 font-bold', slip === b ? 'bg-panel-2 text-text ring-1 ring-line' : 'text-muted hover:text-text')}>{b / 100}%</button>
          ))}
        </div>
      </div>

      {impactHigh && <div className="rounded-lg border border-warn/30 bg-warn/10 p-2 text-xs text-warn">{t('trade.highImpact')}</div>}

      <button className={clsx('btn w-full py-3 text-base uppercase tracking-wider', side === 'buy' ? 'btn-up' : side === 'sell' ? 'btn-down' : 'bg-warn font-black text-black hover:brightness-110')} disabled={disabled} onClick={submit} data-testid="submit">
        {pending ? <Spinner /> : errorText && amount ? errorText : side === 'bundle' ? t('bundle.buyBtn', { symbol: sym }) : t(side === 'buy' ? 'trade.buyBtn' : 'trade.sellBtn', { symbol: sym })}
      </button>
      </>)}

      <PositionPanel market={market} me={me} />
    </div>
  );
}

function Row({ k, v, strong, className }: { k: string; v: string; strong?: boolean; className?: string }) {
  return <div className="flex justify-between gap-2"><span className="text-muted">{k}</span><span className={clsx('num', strong && 'font-bold text-text', className)}>{v}</span></div>;
}

/**
 * Your bundle in this coin, and the rug button: dump every bundle wallet in the same instant.
 * The server decides nothing special — the dump goes through the curve; if it is big for the
 * market cap the price crashes, buyers stop and a scam dev pulls (server/game/fate.ts).
 */
function BundleHeld({ me, symbol, live }: { me: MyState; symbol: string; live: boolean }) {
  const t = useT();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const b = me.bundle!;
  const rug = async () => {
    setPending(true);
    try {
      const r = await emit<{ sgam: string }>('game:rug', { clientId: crypto.randomUUID() });
      sfx.sell();
      toast(t('bundle.rugged', { n: b.wallets, sgam: fmt(toNum(r.sgam)) }), 'good');
    } catch (e) { sfx.error(); toast(errText(t, e), 'bad'); } finally { setPending(false); }
  };
  return (
    <div className="flex flex-col gap-2" data-testid="bundle-held">
      <div className="rounded-lg bg-black/30 p-3 text-sm">
        <div className="font-bold">{t('bundle.yours', { n: b.wallets })}</div>
        {b.dumped ? <div className="mt-1 text-xs text-muted">{t('bundle.dumped')}</div> : (
          <div className="num mt-1 text-xs text-muted">{fmt(toNum(b.coin), 0)} <bdi>${symbol}</bdi> · ≈ <b className="text-text">{fmt(toNum(b.value))} SGAM</b></div>
        )}
      </div>
      {!b.dumped && (
        <>
          <button className="btn btn-down w-full py-3 text-base font-black uppercase tracking-wider" disabled={!live || pending || BigInt(b.coin) <= 0n} onClick={rug} data-testid="rug">
            {pending ? <Spinner /> : t('bundle.rugBtn', { n: b.wallets })}
          </button>
          <p className="text-xs text-muted">{t('bundle.rugHint')}</p>
        </>
      )}
    </div>
  );
}
