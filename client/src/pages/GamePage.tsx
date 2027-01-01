/**
 * The one global game. Layout:
 *   desktop — top bar / [ranking | chart + tabs | trade + instant P&L + role]
 *   mobile  — stacked: top bar, chart, trade + P&L, role, ranking, tabs
 * Signals (rug / scam) flash on top without moving anything; trading never pauses.
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useGame } from '../state/game';
import { useAuth } from '../state/auth';
import { emit } from '../lib/socket';
import { useT, errText } from '../i18n';
import { FullScreenLoader, Logo, useToast } from '../components/ui';
import { TopBar } from '../components/TopBar';
import { PriceChart } from '../components/PriceChart';
import { TradePanel } from '../components/TradePanel';
import { JoinPanel } from '../components/JoinPanel';
import { Leaderboard } from '../components/Leaderboard';
import { RolePanel } from '../components/RolePanel';
import { BottomTabs } from '../components/BottomTabs';
import { EventStrip, SignalFlash } from '../components/EventStrip';
import { Results } from '../components/Results';
import { RuggersProvider } from '../components/TraderName';
import { UserChip } from '../components/UserChip';

export default function GamePage() {
  const t = useT();
  const nav = useNavigate();
  const toast = useToast();
  const { user, refresh } = useAuth();
  // Coming to /play means "I want to play". After a coin is finished the player must choose again.
  const [wantsToPlay, setWantsToPlay] = useState(true);
  const goHome = () => nav('/?again=1');
  const { view: g, join } = useGame({ autoJoin: wantsToPlay, onNewRoundIdle: goHome });
  const [target, setTarget] = useState<string | null>(null);
  const seatedIn = useRef<string | null>(null);
  useEffect(() => { if (g?.me && g.status === 'LIVE') seatedIn.current = g.id; }, [g?.id, g?.me?.participantId, g?.status]);
  // The coin I was playing is finished → stop auto-joining until I press Play again.
  useEffect(() => { if (g?.status === 'ENDED' && seatedIn.current === g.id) setWantsToPlay(false); }, [g?.status, g?.id]);
  const [hideResults, setHideResults] = useState<string | null>(null);
  const lastStatus = useRef<string | null>(null);

  // Balance changes only at the bell (or with relief) — refresh it when a round ends or starts.
  useEffect(() => {
    const key = `${g?.id}:${g?.status}`;
    if (g && lastStatus.current !== key) { lastStatus.current = key; if (g.status !== 'LIVE' || !g.me) void refresh(); }
  }, [g?.id, g?.status]);

  if (!g) return <FullScreenLoader text={t('game.connecting')} />;
  if (!user) return null;

  const live = g.status === 'LIVE';
  const factCheck = (newsId: string) => emit('game:ability', { id: 'FACT_CHECK', arg: newsId }).then(() => toast(t('feed.checkedToast'), 'good')).catch((e) => toast(errText(t, e), 'bad'));
  const canFactCheck = !!g.me?.abilities.find((a) => a.id === 'FACT_CHECK' && a.available);
  const symbol = g.market.coin.symbol;

  return (
    <RuggersProvider value={g.ruggers}>
    <div className="flex min-h-full w-full max-w-full flex-col gap-2 overflow-x-hidden p-2 lg:h-full">
      <nav className="flex items-center gap-3 px-1 text-sm">
        <button onClick={() => nav('/')}><Logo size="sm" /></button>
        <span className="hidden sm:inline"><span className="chip whitespace-nowrap bg-up/10 text-up">{t('game.oneGame')}</span></span>
        <div className="ms-auto flex items-center gap-0.5 overflow-x-auto whitespace-nowrap text-muted sm:gap-1">
          <button className="rounded-lg px-2 py-1 hover:text-text" onClick={() => nav('/leaderboard')}>{t('nav.leaderboard')}</button>
          <button className="rounded-lg px-2 py-1 hover:text-text" onClick={() => nav(`/profile/${user.id}`)}>{t('nav.profile')}</button>
          <button className="rounded-lg px-2 py-1 hover:text-text" onClick={() => nav('/rules')}>{t('nav.rules')}</button>
        </div>
        <UserChip user={user} liveValue={g.me?.wallet.value ?? null} className="shrink-0" />
      </nav>
      <TopBar g={g} />
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] gap-2 lg:grid-cols-[270px_minmax(0,1fr)_340px]">
        {/* left */}
        <div className="order-4 flex min-h-0 min-w-0 flex-col gap-2 lg:order-1">
          <div className="flex h-[360px] flex-col lg:h-auto lg:min-h-0 lg:flex-1"><Leaderboard players={g.players} counts={g.counts} me={g.me} selected={target} onSelect={setTarget} /></div>
        </div>
        {/* center */}
        <div className="order-1 flex min-h-0 min-w-0 flex-col gap-2 lg:order-2">
          <div className="panel relative h-[46vh] min-h-[300px] lg:h-auto lg:min-h-0 lg:flex-[3]">
            <EventStrip events={g.events} offset={g.clockOffset} />
            <PriceChart candles={g.candles} version={g.candleVersion} myTrades={g.me?.trades ?? []} tape={g.trades} myId={g.me?.participantId ?? null} supply={Number(BigInt(g.market.totalSupply) / 1_000_000n)} />
          </div>
          <div className="hidden min-h-0 lg:flex lg:flex-[2] lg:flex-col">
            <BottomTabs trades={g.trades} feed={g.feed} chat={g.chat} me={g.me} symbol={symbol} canFactCheck={canFactCheck} onFactCheck={factCheck} />
          </div>
        </div>
        {/* right */}
        <div className="order-2 flex min-h-0 min-w-0 flex-col gap-2 lg:order-3 lg:overflow-y-auto">
          {g.me ? <TradePanel market={g.market} me={g.me} live={live} /> : <JoinPanel user={user} rules={g.rules} status={g.status} onJoin={async () => { await join(); }} />}
          {g.me && <RolePanel me={g.me} players={g.players} target={target} offset={g.clockOffset} symbol={symbol} />}
        </div>
        {/* mobile tabs */}
        <div className="order-5 flex h-[420px] min-w-0 flex-col lg:hidden">
          <BottomTabs trades={g.trades} feed={g.feed} chat={g.chat} me={g.me} symbol={symbol} canFactCheck={canFactCheck} onFactCheck={factCheck} />
        </div>
      </div>
      <SignalFlash alert={g.alert} />
      {g.status === 'ENDED' && g.results && hideResults !== g.id && (
        <Results number={g.number} results={g.results} nextRoundAt={g.nextRoundAt} offset={g.clockOffset} onClose={() => setHideResults(g.id)}
          waiting={wantsToPlay} onPlayAgain={() => setWantsToPlay(true)} onHome={goHome} />
      )}
    </div>
    </RuggersProvider>
  );
}
