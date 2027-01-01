/**
 * Home (index) for signed-in players: your wallet, the live coin and one big Play button.
 * After a coin is finished the game sends players here with `?again=1`, and the page asks
 * "Play again?" — nobody is put into a new coin without choosing to.
 */
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { Shell } from '../components/Shell';
import { useNow } from '../components/ui';
import { useAuth } from '../state/auth';
import { useT } from '../i18n';
import { fmtClock } from '../../../shared/format';
import { Avatar } from '../components/Avatar';
import { toNum } from '../../../shared/units';

interface GameSummary { round: { number: number; status: string; coin: { name: string; symbol: string }; endsAt: number | null; nextRoundAt: number | null; counts: { players: number } } | null }

export default function Home() {
  const t = useT();
  const nav = useNavigate();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const again = params.get('again') === '1';
  const now = useNow(1000);
  const [game, setGame] = useState<GameSummary | null>(null);
  useEffect(() => { const load = () => api<GameSummary>('/game').then(setGame).catch(() => {}); void load(); const i = setInterval(load, 5_000); return () => clearInterval(i); }, []);
  if (!user) return null;
  const r = game?.round;
  const balance = toNum(user.balance).toLocaleString('en-US', { maximumFractionDigits: 2 });

  return (
    <Shell>
      <div className="mx-auto flex max-w-xl flex-col items-center gap-5 py-6 text-center" data-testid="home">
        <h1 className="text-3xl font-black md:text-5xl" data-testid={again ? 'play-again-prompt' : undefined}>
          {again ? t('home.playAgain') : t('home.welcome', { name: user.displayName })}
        </h1>
        {again && <p className="text-muted">{t('home.againBody')}</p>}
        <div className="panel w-full p-5">
          <div className="panel-title">{t('home.wallet')}</div>
          {/* your round profile picture with your SGAM beside it */}
          <div className="mt-2 flex items-center justify-center gap-4">
            <Avatar avatar={user.avatar} color={user.avatarColor} size={64} title={user.displayName} />
            <div className="num text-4xl font-black text-up" data-testid="home-sgam">{balance} <span className="text-base text-muted">SGAM</span></div>
          </div>
          <div className="mt-2 text-xs text-muted">{t('home.stable')}</div>
        </div>
        {r && (
          <div className="panel flex w-full flex-wrap items-center justify-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
            <span className={r.status === 'LIVE' ? 'chip bg-down/20 text-down' : 'chip bg-warn/15 text-warn'}>{r.status === 'LIVE' ? '● LIVE' : t('home.break')}</span>
            <span>{t('top.round', { n: r.number })}</span>
            <b>{r.coin.name} <span className="text-up" dir="ltr">${r.coin.symbol}</span></b>
            <span className="text-muted">{t('landing.traders', { n: r.counts.players })}</span>
            <span className="num">{r.status === 'LIVE' ? fmtClock((r.endsAt ?? now) - now) : `${t('top.nextIn')} ${fmtClock((r.nextRoundAt ?? now) - now)}`}</span>
          </div>
        )}
        <button className="btn btn-up w-full py-4 text-xl" onClick={() => nav('/play')} data-testid="play">
          {again ? t('home.playAgainBtn') : t('home.play')}
        </button>
        <p className="text-xs text-muted">{t('home.hint')}</p>
      </div>
    </Shell>
  );
}
