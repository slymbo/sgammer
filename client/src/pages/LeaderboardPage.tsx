/** Global ranking: wealth (the SGAM every player keeps), XP, round wins, lifetime profit; plus recent rounds. */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { api } from '../lib/api';
import { Shell } from '../components/Shell';
import { Money, Spinner } from '../components/ui';
import { useT } from '../i18n';
import { toNum } from '../../../shared/units';
import { Avatar } from '../components/Avatar';
import { fmtCompact, fmtPrice } from '../../../shared/format';

type Row = { rank: number; id: string; displayName: string; avatarColor: string; avatar: string; level: number; xp: number; isAgent: boolean; balance: string; matchesPlayed: number; wins: number; winRate: number; totalProfit: string; totalLoss: string };
type Round = { id: string; number: number; coinName: string; coinSymbol: string; endedAt: string; winnerName: string | null; playerCount: number; finalPrice: number | null; initialPrice: number; totalVolume: string; rugged: boolean; ruggedBy: string | null };
type Sort = 'wealth' | 'xp' | 'wins' | 'profit';

/** Lifetime net result: gains minus losses (both stored as positive totals). */
const net = (r: Row) => toNum(BigInt(r.totalProfit) - BigInt(r.totalLoss));

export default function LeaderboardPage() {
  const t = useT();
  const [sort, setSort] = useState<Sort>('wealth');
  const [data, setData] = useState<{ rows: Row[]; total: number; myRank: number | null } | null>(null);
  const [rounds, setRounds] = useState<Round[]>([]);
  useEffect(() => { setData(null); api(`/leaderboard?sort=${sort}`).then(setData).catch(() => setData({ rows: [], total: 0, myRank: null })); }, [sort]);
  useEffect(() => { api<{ rounds: Round[] }>('/rounds').then((r) => setRounds(r.rounds)).catch(() => {}); }, []);
  return (
    <Shell>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-black">{t('lbp.title')}</h1>
          {data?.myRank && <div className="text-sm text-muted">{t('lbp.yourRank', { rank: data.myRank, n: data.total })}</div>}
        </div>
        <div className="flex gap-1 rounded-xl bg-panel p-1">
          {(['wealth', 'xp', 'wins', 'profit'] as const).map((s) => <button key={s} onClick={() => setSort(s)} className={clsx('rounded-lg px-3 py-1.5 text-sm font-bold', sort === s ? 'bg-up text-black' : 'text-muted')}>{t(`lbp.${s}`)}</button>)}
        </div>
      </div>
      <div className="panel overflow-x-auto p-2">
        {!data ? <div className="p-6 text-center"><Spinner /></div> : data.rows.length === 0 ? <div className="p-6 text-center text-muted">{t('lbp.empty')}</div> : (
          <table className="w-full text-sm" data-testid="wealth-table">
            <thead className="text-start text-xs text-muted"><tr><th className="p-2 text-start">#</th><th className="text-start">{t('res.player')}</th><th className="text-end">{t('lbp.balance')}</th><th className="hidden text-end sm:table-cell">{t('lbp.level')}</th><th className="hidden text-end sm:table-cell">{t('lbp.rounds')}</th><th className="hidden text-end sm:table-cell">{t('lbp.wins')}</th><th className="pe-2 text-end">{t('lbp.profit')}</th></tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id} className="border-t border-line/50">
                  <td className="num p-2">{r.rank}</td>
                  <td><Link to={`/profile/${r.id}`} className="flex items-center gap-2 whitespace-nowrap font-semibold hover:text-up"><Avatar avatar={r.avatar} color={r.avatarColor} size={24} />{r.displayName}{r.isAgent && <span className="chip bg-info/15 text-info">🛰️ {t('kind.AGENT')}</span>}</Link></td>
                  <td className="num text-end font-bold">{toNum(r.balance).toLocaleString('en-US', { maximumFractionDigits: 0 })}</td>
                  <td className="num hidden text-end sm:table-cell">{r.level}</td>
                  <td className="num hidden text-end sm:table-cell">{r.matchesPlayed}</td>
                  <td className="num hidden text-end sm:table-cell">{r.wins}</td>
                  <td className="num pe-2 ps-3 text-end"><Money v={net(r)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="panel mt-4 overflow-x-auto p-4">
        <div className="panel-title mb-2">{t('lbp.recentRounds')}</div>
        {rounds.length === 0 ? <div className="text-sm text-muted">{t('lbp.noRounds')}</div> : (
          <table className="w-full text-sm">
            <thead className="text-xs text-muted"><tr><th className="py-1 text-start">#</th><th className="text-start">{t('lbp.coin')}</th><th className="text-start">{t('lbp.winner')}</th><th className="hidden text-end sm:table-cell">{t('res.players')}</th><th className="text-end">{t('res.finalPrice')}</th><th className="hidden text-end sm:table-cell">{t('res.volume')}</th></tr></thead>
            <tbody>{rounds.map((r) => (
              <tr key={r.id} className="border-t border-line/50">
                <td className="num py-1.5">{r.number}</td>
                <td className="pe-2">{r.coinName} <span className="whitespace-nowrap text-up" dir="ltr">${r.coinSymbol}</span> <span className={clsx('chip', r.rugged ? 'bg-down/20 text-down' : 'bg-up/15 text-up')}>{r.rugged ? (r.ruggedBy ? `☠ ${t('lbp.ruggedBy', { dev: r.ruggedBy })}` : t('lbp.rugged')) : t('lbp.survived')}</span></td>
                <td>{r.winnerName ?? '—'}</td>
                <td className="num hidden text-end sm:table-cell">{r.playerCount}</td>
                <td className={clsx('num text-end', (r.finalPrice ?? 0) >= r.initialPrice ? 'text-up' : 'text-down')}>{r.finalPrice !== null ? fmtPrice(r.finalPrice) : '—'}</td>
                <td className="num hidden text-end sm:table-cell">{fmtCompact(toNum(r.totalVolume))}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </Shell>
  );
}
