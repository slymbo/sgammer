/** Live trades tape, market activity / news feed, chat, and your own trade history. */
import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { toNum } from '../../../shared/units';
import { fmtPrice, fmtCompact } from '../../../shared/format';
import type { ChatMsg, FeedItem, MyState, TradeWire } from '../../../shared/types';
import { emit } from '../lib/socket';
import { useT, errText } from '../i18n';
import { useToast } from './ui';
import { TraderName } from './TraderName';

type Tab = 'trades' | 'activity' | 'chat' | 'mine';
const time = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function BottomTabs({ trades, feed, chat, me, symbol, canFactCheck, onFactCheck, initial = 'activity' }: {
  trades: TradeWire[]; feed: FeedItem[]; chat: ChatMsg[]; me: MyState | null; symbol: string;
  canFactCheck: boolean; onFactCheck(newsId: string): void; initial?: Tab;
}) {
  const t = useT();
  const [tab, setTab] = useState<Tab>(initial);
  const [seenChat, setSeenChat] = useState(chat.length);
  useEffect(() => { if (tab === 'chat') setSeenChat(chat.length); }, [tab, chat.length]);
  const unread = Math.max(0, chat.length - seenChat);
  const tabs: [Tab, string][] = [['activity', t('tabs.activity')], ['trades', t('tabs.trades')], ['chat', unread ? `${t('tabs.chat')} (${unread})` : t('tabs.chat')], ['mine', t('tabs.mine')]];
  return (
    <div className="panel flex min-h-0 flex-1 flex-col">
      <div className="flex gap-1 overflow-x-auto border-b border-line px-2 pt-1">
        {tabs.map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} className={clsx('whitespace-nowrap border-b-2 px-3 py-2 text-xs font-bold uppercase tracking-wider transition',
            tab === id ? 'border-up text-text' : 'border-transparent text-muted hover:text-text', id === 'chat' && unread && tab !== 'chat' && 'text-warn')}>{label}</button>
        ))}
      </div>
      <div className="min-h-0 flex-1">
        {tab === 'trades' && <Tape trades={trades} symbol={symbol} empty={t('tape.empty')} />}
        {tab === 'mine' && <Tape trades={me?.trades ?? []} symbol={symbol} empty={t('tape.mineEmpty')} />}
        {tab === 'activity' && <Feed feed={feed} canFactCheck={canFactCheck} onFactCheck={onFactCheck} />}
        {tab === 'chat' && <Chat chat={chat} isScammer={me?.role === 'SCAMMER'} canChat={!!me} />}
      </div>
    </div>
  );
}

function AutoScroll({ dep, children, className }: { dep: unknown; children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = ref.current; if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight; }, [dep]);
  useEffect(() => { if (ref.current) ref.current.scrollTop = ref.current.scrollHeight; }, []);
  return <div ref={ref} className={clsx('h-full overflow-y-auto', className)}>{children}</div>;
}

function Tape({ trades, empty, symbol }: { trades: TradeWire[]; empty: string; symbol: string }) {
  const t = useT();
  if (!trades.length) return <div className="p-4 text-sm text-muted">{empty}</div>;
  const rows = trades.slice(-150);
  return (
    <AutoScroll dep={rows.length}>
      <table className="num w-full text-[11px]">
        <thead className="sticky top-0 z-10 bg-panel text-muted [&_th]:bg-panel"><tr className="text-start"><th className="px-3 py-1.5 text-start">{t('tape.time')}</th><th className="text-start">{t('tape.trader')}</th><th className="text-start">{t('tape.side')}</th><th className="text-end">SGAM</th><th className="text-end">{symbol}</th><th className="pe-3 text-end">{t('tape.price')}</th></tr></thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.seq} className="rise border-t border-line/40">
              <td className="px-3 py-1 text-muted">{time(x.ts)}</td>
              <td className="max-w-[110px] truncate font-sans font-semibold"><TraderName name={x.actorName} />{x.kind === 'FORCED' && <span className="ms-1 text-warn" title={t('tape.forced')}>⛽</span>}{x.kind === 'RUG' && <span className="ms-1 text-down">RUG</span>}{x.kind === 'BUNDLE' && <span className="ms-1 text-warn" title={t('tape.bundle')}>📦</span>}{x.kind === 'PULL' && <span className="ms-1 font-black text-down">{t('tape.pull')}</span>}</td>
              <td className={x.side === 'buy' ? 'text-up' : 'text-down'}>{t(`trade.${x.side}`).toUpperCase()}</td>
              <td className="text-end">{fmtCompact(toNum(x.sgam))}</td>
              <td className="text-end">{fmtCompact(toNum(x.coin))}</td>
              <td className="pe-3 text-end">{fmtPrice(x.priceAfter)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </AutoScroll>
  );
}

/** Most feed items have a second line; keys without a translated body (e.g. `open`) render none. */
function FeedBody({ k, params }: { k: string; params: FeedItem['params'] }) {
  const t = useT();
  const key = `feed.${k}.body`;
  const text = t(key, params);
  return text === key ? null : <div className="text-[11px] text-muted">{text}</div>;
}

const TONE: Record<string, string> = { good: 'border-l-up', bad: 'border-l-down', warn: 'border-l-warn', info: 'border-l-info', neutral: 'border-l-line' };

function Feed({ feed, canFactCheck, onFactCheck }: { feed: FeedItem[]; canFactCheck: boolean; onFactCheck(id: string): void }) {
  const t = useT();
  return (
    <AutoScroll dep={feed.length} className="space-y-1.5 p-2">
      {feed.map((f) => (
        <div key={f.id} className={clsx('rise rounded-md border-s-2 bg-black/25 px-3 py-1.5', TONE[f.tone])}>
          <div className="flex items-start justify-between gap-2">
            <div className="text-[13px] font-semibold leading-snug">{t(`feed.${f.key}.title`, f.params)}</div>
            <span className="num shrink-0 text-[10px] text-muted">{time(f.ts)}</span>
          </div>
          <FeedBody k={f.key} params={f.params} />
          {f.newsId && (
            <div className="mt-1 flex items-center gap-2">
              {f.factCheck ? (
                <span className={clsx('chip', f.factCheck === 'FAKE' ? 'bg-down/20 text-down' : 'bg-up/15 text-up')}>✔ {t(`feed.checked.${f.factCheck}`)}</span>
              ) : canFactCheck ? (
                <button className="chip bg-info/15 text-info hover:bg-info/25" onClick={() => onFactCheck(f.newsId!)}>🔍 {t('feed.factCheck')}</button>
              ) : <span className="chip bg-white/5 text-muted">{t('feed.unverified')}</span>}
            </div>
          )}
        </div>
      ))}
    </AutoScroll>
  );
}

function Chat({ chat, isScammer, canChat }: { chat: ChatMsg[]; isScammer: boolean; canChat: boolean }) {
  const t = useT();
  const [text, setText] = useState('');
  const [scope, setScope] = useState<'ALL' | 'SCAMMERS'>('ALL');
  const toast = useToast();
  const send = async () => {
    const msg = text.trim();
    if (!msg) return;
    setText('');
    try { await emit('game:chat', { text: msg, scope }); } catch (e) { toast(errText(t, e), 'bad'); setText(msg); }
  };
  return (
    <div className="flex h-full flex-col">
      <AutoScroll dep={chat.length} className="flex-1 space-y-1 p-2">
        {chat.length === 0 && <div className="p-2 text-sm text-muted">{t('chat.empty')}</div>}
        {chat.map((m) => (
          <div key={m.id} className="text-[13px] leading-snug">
            {m.scope === 'SCAMMERS' && <span className="chip me-1 bg-scam/20 text-scam">SCAM</span>}
            <b><TraderName name={m.name} style={{ color: m.color }} /></b> <span className="text-text/90 break-words">{m.text}</span>
          </div>
        ))}
      </AutoScroll>
      <form className="flex gap-2 border-t border-line p-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        {isScammer && (
          <button type="button" onClick={() => setScope(scope === 'ALL' ? 'SCAMMERS' : 'ALL')}
            className={clsx('chip shrink-0', scope === 'SCAMMERS' ? 'bg-scam/25 text-scam' : 'bg-white/5 text-muted')} title={t('chat.toggle')}>
            {scope === 'SCAMMERS' ? '🔒 SCAM' : 'ALL'}
          </button>
        )}
        <input className="input py-2 text-sm" maxLength={200} placeholder={!canChat ? t('chat.joinFirst') : scope === 'SCAMMERS' ? t('chat.placeholderScam') : t('chat.placeholder')} disabled={!canChat} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn btn-ghost px-3 py-2 text-sm" type="submit" disabled={!canChat}>{t('chat.send')}</button>
      </form>
    </div>
  );
}
