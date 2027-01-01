/** Player profile: persistent SGAM balance + relief grant, wealth rank, stats, achievements, recent rounds. */
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import clsx from 'clsx';
import { api } from '../lib/api';
import { Shell } from '../components/Shell';
import { RoleBadge, Spinner, useToast } from '../components/ui';
import { Avatar, AvatarPicker } from '../components/Avatar';
import { useAuth } from '../state/auth';
import { useT, errText } from '../i18n';
import { ACHIEVEMENTS, xpForLevel } from '../../../shared/achievements';
import { toNum, units } from '../../../shared/units';
import { useRules } from '../lib/rules';
import { fmtCompact } from '../../../shared/format';
import type { Role, UserPublic } from '../../../shared/types';

const COLORS = ['#22c55e', '#a855f7', '#f59e0b', '#38bdf8', '#ec4899', '#14b8a6', '#f97316', '#84cc16'];

export default function Profile() {
  const t = useT();
  const { id } = useParams();
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [data, setData] = useState<any>(null);
  const [name, setName] = useState('');
  const mine = user?.id === id;
  const rules = useRules();

  const load = () => api(`/profile/${id}`).then((d) => { setData(d); setName(d.user.displayName); }).catch((e) => toast(errText(t, e), 'bad'));
  useEffect(() => { setData(null); void load(); }, [id]);

  const save = async (patch: Partial<UserPublic>) => {
    try { const { user: u } = await api<{ user: UserPublic }>('/profile', { method: 'PATCH', body: patch }); setUser(u); setData({ ...data, user: u }); toast(t('prof.saved'), 'good'); }
    catch (e) { toast(errText(t, e), 'bad'); }
  };
  const relief = async () => {
    try { const r = await api<{ user: UserPublic }>('/wallet/relief', { method: 'POST' }); setUser(r.user); toast(t('join.reliefDone', { n: rules?.reliefAmount ?? 0 }), 'good'); void load(); }
    catch (e) { toast(errText(t, e), 'bad'); }
  };

  if (!data) return <Shell><div className="p-10 text-center"><Spinner /></div></Shell>;
  const u: UserPublic = data.user, s = data.stats ?? {};
  const unlocked = new Set<string>(data.achievements.map((a: any) => a.code));
  const into = (u.xp - xpForLevel(u.level)) / Math.max(1, xpForLevel(u.level + 1) - xpForLevel(u.level));
  const stat = (k: string, v: string | number, tone?: string) => <div className="rounded-lg bg-black/30 p-3"><div className="text-xs text-muted">{k}</div><div className={clsx('num text-lg font-bold', tone)}>{v}</div></div>;
  const low = BigInt(u.balance) < units(rules?.minBalance ?? 0);

  return (
    <Shell>
      <div className="panel flex flex-wrap items-center gap-4 p-5">
        <Avatar avatar={u.avatar} color={u.avatarColor} size={80} title={u.displayName} />
        <div className="min-w-0 flex-1">
          {mine ? (
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void save({ displayName: name }); }}>
              <input className="input max-w-xs text-xl font-black" value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
              <button className="btn btn-ghost" disabled={name === u.displayName}>{t('prof.save')}</button>
            </form>
          ) : <h1 className="text-2xl font-black">{u.displayName}{u.isAgent && <span className="chip ms-2 bg-info/15 text-info">🛰️ {t('kind.AGENT')}</span>}</h1>}
          <div className="num mt-1 break-all text-xs text-muted">{u.walletAddress}</div>
          <div className="mt-2 flex items-center gap-2 text-sm">{t('prof.level')} <b>{u.level}</b><span className="h-1.5 w-40 overflow-hidden rounded bg-line"><span className="block h-full bg-up" style={{ width: `${into * 100}%` }} /></span><span className="text-xs text-muted">{u.xp} XP</span></div>
          {mine && <div className="mt-3 text-xs font-bold uppercase tracking-wider text-muted">{t('prof.avatar')}</div>}
          {mine && <div className="mt-1.5"><AvatarPicker value={u.avatar} color={u.avatarColor} onPick={(avatar) => save({ avatar })} /></div>}
          {mine && <div className="mt-2 flex gap-1.5">{COLORS.map((c) => <button key={c} onClick={() => save({ avatarColor: c })} className={clsx('h-5 w-5 rounded-full', c === u.avatarColor && 'ring-2 ring-white')} style={{ background: c }} />)}</div>}
        </div>
        <div className="text-end">
          <div className="text-xs text-muted">{t('prof.balance')}</div>
          <div className="num text-3xl font-black text-up" data-testid="profile-balance">{toNum(u.balance).toLocaleString('en-US', { maximumFractionDigits: 2 })} <span className="text-sm text-muted">SGAM</span></div>
          <div className="text-xs text-muted">{t('prof.wealthRank', { rank: data.wealthRank })}</div>
          {mine && low && <button className="btn btn-up mt-2 px-3 py-1.5 text-sm" onClick={relief} data-testid="refill">{t('join.relief', { n: rules?.reliefAmount ?? 0 })}</button>}
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-4">
        {stat(t('prof.rounds'), s.matchesPlayed ?? 0)}
        {stat(t('lbp.wins'), s.wins ?? 0)}
        {stat(t('prof.survival'), s.matchesPlayed ? `${((s.survivals / s.matchesPlayed) * 100).toFixed(0)}%` : '—')}
        {stat(t('res.trades'), s.tradesCount ?? 0)}
        {stat(t('prof.profit'), `+${fmtCompact(toNum(s.totalProfit ?? '0'))}`, 'text-up')}
        {stat(t('prof.losses'), `-${fmtCompact(toNum(s.totalLoss ?? '0'))}`, 'text-down')}
        {stat(t('prof.best'), fmtCompact(toNum(s.bestTrade ?? '0')), 'text-up')}
        {stat(t('prof.scamWins'), `${s.scammerWins ?? 0}/${s.scammerGames ?? 0}`)}
      </div>
      <div className="panel mt-4 p-4">
        <div className="panel-title mb-3">{t('prof.achievements')} · {unlocked.size}/{Object.keys(ACHIEVEMENTS).length}</div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {Object.entries(ACHIEVEMENTS).map(([code, a]) => (
            <div key={code} className={clsx('flex items-center gap-3 rounded-lg p-2.5', unlocked.has(code) ? 'bg-up/[.07] ring-1 ring-up/30' : 'bg-black/30 opacity-50 grayscale')}>
              <span className="text-2xl">{a.icon}</span><div><div className="text-sm font-bold">{t(`ach.${code}.name`)}</div><div className="text-xs text-muted">{t(`ach.${code}.desc`)}</div></div>
            </div>
          ))}
        </div>
      </div>
      <div className="panel mt-4 overflow-x-auto p-4">
        <div className="panel-title mb-2">{t('prof.recent')}</div>
        {data.recent.length === 0 ? <div className="text-sm text-muted">{t('prof.noRounds')}</div> : (
          <table className="w-full text-sm">
            <thead className="text-xs text-muted"><tr><th className="py-1 text-start">#</th><th className="text-start">{t('lbp.coin')}</th><th className="text-start">{t('res.role')}</th><th className="text-end">{t('prof.rank')}</th><th className="text-end">P&L</th><th className="text-end">XP</th></tr></thead>
            <tbody>{data.recent.map((r: any) => {
              const pnl = r.finalValue && r.startingSgam ? toNum(BigInt(r.finalValue) - BigInt(r.startingSgam)) : 0;
              return (
                <tr key={r.roundId} className="border-t border-line/50">
                  <td className="num py-1.5">{r.number}</td>
                  <td>{r.coin.name} <span className="text-up" dir="ltr">${r.coin.symbol}</span></td>
                  <td><RoleBadge role={r.role as Role} /></td>
                  <td className="num text-end">{r.status === 'ELIMINATED' ? '💀 ' : ''}#{r.rank ?? '—'} / {r.players}</td>
                  <td className={clsx('num text-end', pnl >= 0 ? 'text-up' : 'text-down')}>{pnl >= 0 ? '+' : ''}{fmtCompact(pnl)}</td>
                  <td className="num text-end text-warn">+{r.xpGained}</td>
                </tr>
              );
            })}</tbody>
          </table>
        )}
      </div>
      {mine && <DeleteAccount />}
    </Shell>
  );
}

/** Delete my account myself — two taps, no e-mail or support needed (see the privacy page). */
function DeleteAccount() {
  const t = useT();
  const toast = useToast();
  const { signOut } = useAuth();
  const [confirming, setConfirming] = useState(false);
  const del = async () => {
    try { await api('/profile', { method: 'DELETE' }); await signOut(); }
    catch (e) { toast(errText(t, e), 'bad'); setConfirming(false); }
  };
  return (
    <div className="panel mt-4 p-4" data-testid="delete-account">
      <div className="panel-title mb-1">{t('prof.deleteTitle')}</div>
      <p className="text-sm text-muted">{t('prof.deleteBody')}</p>
      {confirming ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn bg-down px-3 py-1.5 text-sm font-bold text-white" onClick={del}>{t('prof.deleteConfirm')}</button>
          <button className="btn btn-ghost px-3 py-1.5 text-sm" onClick={() => setConfirming(false)}>{t('prof.deleteCancel')}</button>
        </div>
      ) : <button className="btn btn-ghost mt-3 px-3 py-1.5 text-sm text-down" onClick={() => setConfirming(true)}>{t('prof.delete')}</button>}
    </div>
  );
}
