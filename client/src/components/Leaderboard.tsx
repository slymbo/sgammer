/**
 * Live ranking of the round (top 50 by % gain on the wallet brought in) plus your own row,
 * wherever you are in a field of thousands. Click a player to target them with an ability.
 */
import clsx from 'clsx';
import { toNum } from '../../../shared/units';
import { fmtCompact } from '../../../shared/format';
import type { MyState, PlayerPublic, RoundCounts } from '../../../shared/types';
import { useT } from '../i18n';
import { TraderName } from './TraderName';
import { Avatar } from './Avatar';
import { Pnl, RoleBadge } from './ui';

export function Leaderboard({ players, counts, me, selected, onSelect }: {
  players: PlayerPublic[]; counts: RoundCounts; me: MyState | null; selected: string | null; onSelect(id: string | null): void;
}) {
  const t = useT();
  const mineVisible = me && players.some((p) => p.id === me.participantId);
  const fellow = new Set(me?.fellowScammers.map((f) => f.id));
  return (
    <div className="panel flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <span className="panel-title">{t('lb.title')}</span>
        <span className="text-xs text-muted">{t('lb.alive', { alive: counts.alive, n: counts.players })}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {players.map((p) => (
          <Row key={p.id} p={p} you={p.id === me?.participantId} ally={fellow.has(p.id)} selected={selected === p.id} onSelect={onSelect} />
        ))}
      </div>
      {me && !mineVisible && (
        <div className="border-t border-line bg-up/[.06] px-3 py-2 text-sm font-bold">{t('lb.yourRank', { rank: me.rank, n: counts.players })}</div>
      )}
    </div>
  );
}

function Row({ p, you, ally, selected, onSelect }: { p: PlayerPublic; you: boolean; ally: boolean; selected: boolean; onSelect(id: string | null): void }) {
  const t = useT();
  const icon = p.kind === 'BOT' ? '🤖' : p.kind === 'AGENT' ? '🛰️' : '';
  return (
    <button onClick={() => onSelect(selected ? null : p.id)}
      className={clsx('flex w-full items-center gap-2 border-b border-line/50 px-3 py-2 text-start transition hover:bg-white/[.03]',
        you && 'bg-up/[.06]', selected && 'ring-1 ring-inset ring-info', p.status === 'ELIMINATED' && 'opacity-45')}>
      <span className="num w-6 text-xs text-muted">{p.status === 'ELIMINATED' ? '💀' : p.rank}</span>
      {p.avatar ? <Avatar avatar={p.avatar} color={p.color} size={24} /> : (
        <span className="h-6 w-6 shrink-0 rounded-full ring-1 ring-white/10" style={{ background: '#1f2937' }}>
          <span className="flex h-full items-center justify-center text-[10px]">{icon}</span>
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <TraderName name={p.name} className={clsx('min-w-0 truncate text-sm font-semibold', you && 'text-up')} />
          {you && <span className="chip bg-up/15 text-up">{t('lb.you')}</span>}
          {ally && !you && <RoleBadge role="SCAMMER" className="shrink-0" />}
          <RoleBadge role={p.role} className="shrink-0" />
        </div>
        <div className="flex items-center gap-2 whitespace-nowrap text-[11px] text-muted">
          {p.kind === 'BOT' && p.personality ? <span className="truncate">{t(`personality.${p.personality}`)}</span> : <span>{p.kind === 'AGENT' ? t('kind.AGENT') : `Lv ${p.level}`}</span>}
          {p.supplyShare > 0.0005 && <span className="num shrink-0">· {(p.supplyShare * 100).toFixed(1)}%</span>}
        </div>
      </div>
      <div className="text-end">
        <div className="num text-sm font-bold">{fmtCompact(toNum(p.value))}</div>
        <Pnl value={p.pnlPct} className="text-[11px]" />
      </div>
    </button>
  );
}
