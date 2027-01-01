/**
 * Live store for the one global game.
 *
 * On mount (and on every reconnect / new round) the client asks for a snapshot, then
 * applies deltas: round:trades (batched, 4 Hz), round:tick (1 Hz), round:me (private),
 * round:feed, round:chat, round:alert, round:ended. When the player chose to play, the client
 * joins the live round automatically (a wallet under 10 SGAM is refilled by the server first).
 *
 * The client never computes balances it reports to the server; values derived here
 * (live P&L) use the same curve maths as the server, for display only.
 */
import { useCallback, useEffect, useReducer, useRef } from 'react';
import { getSocket, emit } from '../lib/socket';
import { pushTradeToCandles } from '../../../shared/candles';
import type {
  AlertSignal, Candle, ChatMsg, FeedItem, MyState, RankingRow, RoundResults, RoundSnapshot, RoundTick, TradeBatch,
} from '../../../shared/types';
import { sfx } from '../lib/sound';

export interface GameView extends RoundSnapshot {
  /** server clock offset: serverNow − clientNow */
  clockOffset: number;
  /** latest flashing signal (rug / panic / scam / fake news) — never blocks the UI */
  alert: AlertSignal | null;
  /** bumps whenever candles change so the chart can update */
  candleVersion: number;
}

type Action =
  | { t: 'snapshot'; s: RoundSnapshot }
  | { t: 'tick'; k: RoundTick }
  | { t: 'trades'; b: TradeBatch }
  | { t: 'me'; me: MyState }
  | { t: 'feed'; item: FeedItem }
  | { t: 'chat'; msg: ChatMsg }
  | { t: 'alert'; a: AlertSignal | null }
  | { t: 'ended'; roundId: string; results: RoundResults; mine: RankingRow | null };

/** Copy-on-write: new array and a fresh last candle, so reducers stay pure (StrictMode-safe). */
function cloneCandles(c: Candle[]): Candle[] {
  const out = c.slice();
  if (out.length) out[out.length - 1] = { ...out[out.length - 1] };
  return out;
}

function fillTo(candles: Candle[], nowMs: number) {
  const last = candles[candles.length - 1];
  if (!last) return;
  const t = Math.floor(nowMs / 1000);
  let c = last;
  while (c.time < t) {
    c = { time: c.time + 1, open: c.close, high: c.close, low: c.close, close: c.close, volume: 0, buyVolume: 0, sellVolume: 0, trades: 0 };
    candles.push(c);
  }
}

function reducer(s: GameView | null, a: Action): GameView | null {
  if (a.t === 'snapshot') return { ...a.s, clockOffset: a.s.now - Date.now(), alert: null, candleVersion: (s?.candleVersion ?? 0) + 1 };
  if (!s) return s;
  switch (a.t) {
    case 'tick': {
      if (a.k.roundId !== s.id) return s; // a tick from the next round arrives before its snapshot
      const live = a.k.status === 'LIVE';
      const candles = live ? cloneCandles(s.candles) : s.candles;
      if (live) fillTo(candles, a.k.now);
      const { roundId: _r, ...k } = a.k;
      return { ...s, ...k, candles, clockOffset: a.k.now - Date.now(), candleVersion: s.candleVersion + (live ? 1 : 0) };
    }
    case 'trades': {
      if (a.b.roundId !== s.id) return s;
      const lastSeq = s.trades.at(-1)?.seq ?? 0;
      const fresh = a.b.trades.filter((t) => t.seq > lastSeq);
      if (!fresh.length) return { ...s, market: a.b.market };
      const candles = cloneCandles(s.candles);
      for (const t of fresh) pushTradeToCandles(candles, { ts: t.ts, priceBefore: t.priceBefore, priceAfter: t.priceAfter, volume: Number(t.sgam) / 1e6, side: t.side });
      return { ...s, trades: [...s.trades, ...fresh].slice(-300), candles, market: a.b.market, candleVersion: s.candleVersion + 1 };
    }
    case 'me': return s.me && s.me.participantId !== a.me.participantId && s.status !== 'LIVE' ? s : { ...s, me: a.me };
    case 'feed': {
      const i = s.feed.findIndex((f) => f.id === a.item.id);
      const feed = i >= 0 ? s.feed.map((f, j) => (j === i ? a.item : f)) : [...s.feed, a.item].slice(-200);
      return { ...s, feed };
    }
    case 'chat': return s.chat.some((c) => c.id === a.msg.id) ? s : { ...s, chat: [...s.chat, a.msg].slice(-200) };
    case 'alert': return { ...s, alert: a.a };
    case 'ended': {
      if (a.roundId !== s.id) return s;
      // The dev who just rugged is a known rugger from now on (red name everywhere).
      const by = a.results.ruggedBy;
      const ruggers = by ? { ...s.ruggers, [by]: (s.ruggers[by] ?? 0) + 1 } : s.ruggers;
      return { ...s, status: 'ENDED', ruggers, results: { ...a.results, mine: a.mine ?? s.results?.mine ?? null } };
    }
  }
  return s;
}

export interface GameApi {
  view: GameView | null;
  /** enter the live round (auto-called when the balance allows) */
  join(): Promise<void>;
  joinError: string | null;
}

/**
 * `autoJoin`: the player asked to play (pressed Play / Play again) — join the live round as soon as it is there.
 * `onNewRoundIdle`: a new coin opened but the player did not ask to play again → the page sends them Home.
 */
export function useGame(opts: { autoJoin: boolean; onNewRoundIdle?: () => void }): GameApi {
  const [view, dispatch] = useReducer(reducer, null);
  const alertTimer = useRef<number | undefined>(undefined);
  const joinError = useRef<string | null>(null);
  const viewRef = useRef<GameView | null>(null);
  viewRef.current = view;
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const join = useCallback(async () => {
    try {
      const s = await emit<RoundSnapshot>('game:join');
      joinError.current = null;
      dispatch({ t: 'snapshot', s });
    } catch (e) { joinError.current = (e as Error).message; throw e; }
  }, []);

  useEffect(() => {
    const sock = getSocket();
    const load = async () => {
      try {
        const s = await emit<RoundSnapshot>('game:view');
        dispatch({ t: 'snapshot', s });
        const o = optsRef.current;
        if (s.status === 'LIVE' && !s.me && o.autoJoin) await join().catch(() => {});
      } catch { /* no live round yet — the next round:new will load it */ }
    };
    const handlers: Record<string, (d: any) => void> = {
      'round:new': () => {
        if (!optsRef.current.autoJoin && optsRef.current.onNewRoundIdle) { optsRef.current.onNewRoundIdle(); return; }
        sfx.start(); void load();
      },
      'round:tick': (k: RoundTick) => dispatch({ t: 'tick', k }),
      'round:trades': (b: TradeBatch) => dispatch({ t: 'trades', b }),
      'round:me': (me: MyState) => dispatch({ t: 'me', me }),
      'round:feed': (item: FeedItem) => {
        dispatch({ t: 'feed', item });
        if (item.kind === 'NEWS') sfx.news();
      },
      'round:chat': (msg: ChatMsg) => dispatch({ t: 'chat', msg }),
      'round:alert': (a: AlertSignal) => {
        sfx.alert();
        dispatch({ t: 'alert', a });
        window.clearTimeout(alertTimer.current);
        alertTimer.current = window.setTimeout(() => dispatch({ t: 'alert', a: null }), 6000);
      },
      'round:ended': (d: { roundId: string; results: RoundResults }) => {
        // Our own row isn't in the public top — fetch our snapshot for it.
        dispatch({ t: 'ended', roundId: d.roundId, results: d.results, mine: null });
        const v = viewRef.current;
        if (v?.me) emit<RoundSnapshot>('game:view').then((s) => dispatch({ t: 'snapshot', s })).catch(() => {});
        if (v?.me && d.results.rankings[0]?.participantId === v.me.participantId) sfx.win();
      },
      connect: () => { void load(); }, // reconnect → resync everything
    };
    for (const [ev, fn] of Object.entries(handlers)) sock.on(ev, fn);
    if (sock.connected) void load();
    return () => { for (const [ev, fn] of Object.entries(handlers)) sock.off(ev, fn); };
  }, [join]);

  return { view, join, joinError: joinError.current };
}
