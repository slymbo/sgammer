/**
 * Your secret role: objectives, abilities (with live cooldowns), and — for detectives —
 * private investigation results. Player-targeted abilities use the player selected on the
 * leaderboard.
 */
import { useState } from 'react';
import clsx from 'clsx';
import { ROLE_COLORS, type AbilityState, type MyState, type PlayerPublic } from '../../../shared/types';
import { SCAM_HEADLINES, headline as fill } from '../../../shared/headlines';
import { emit } from '../lib/socket';
import { sfx } from '../lib/sound';
import { useT, errText } from '../i18n';
import { useToast, useNow } from './ui';

const ICON: Record<string, string> = { FAKE_NEWS: '📰', SHILL_RAID: '🚀', RUG_PULL: '🧹', INVESTIGATE: '🕵️', FACT_CHECK: '🔍', ACCUSE: '🚔' };

export function RolePanel({ me, players, target, offset, symbol }: { me: MyState; players: PlayerPublic[]; target: string | null; offset: number; symbol: string }) {
  const t = useT();
  const color = ROLE_COLORS[me.role];
  const toast = useToast();
  const now = useNow(500, offset);
  const [busy, setBusy] = useState<string | null>(null);
  const [headline, setHeadline] = useState('bullish:0');
  const targetP = players.find((p) => p.id === target);
  const isMe = targetP?.id === me.participantId;

  async function use(a: AbilityState) {
    let arg: string | undefined;
    if (a.needsTarget === 'player') {
      if (!targetP || isMe) return toast(t('ability.pickPlayer'), 'info');
      if (a.id === 'ACCUSE' && !confirm(t('ability.accuseConfirm', { name: targetP.name, pct: me.role === 'DETECTIVE' ? 2.5 : 5 }))) return;
      arg = targetP.id;
    }
    if (a.needsTarget === 'headline') arg = headline;
    if (a.id === 'RUG_PULL' && !confirm(t('ability.rugConfirm', { symbol }))) return;
    setBusy(a.id);
    try {
      const res = await emit<any>('game:ability', { id: a.id, arg });
      if (a.id === 'ACCUSE') res?.correct ? (sfx.win(), toast(t('ability.accuseRight', { name: targetP?.name ?? '' }), 'good')) : (sfx.error(), toast(t('ability.accuseWrong', { name: targetP?.name ?? '' }), 'bad'));
      else if (a.id === 'INVESTIGATE') toast(`${t('inv.title')}: ${t(`inv.${res?.verdict}`)}`, res?.verdict === 'SUSPICIOUS' ? 'bad' : 'good');
      else toast(t('ability.used', { name: t(`ability.${a.id}.name`) }), 'good');
    } catch (e) { sfx.error(); toast(errText(t, e), 'bad'); }
    finally { setBusy(null); }
  }

  return (
    <div className="panel flex flex-col gap-3 p-3">
      <div className="flex items-center justify-between">
        <span className="panel-title">{t('role.secret')}</span>
        <span className="chip" style={{ background: color + '22', color }} data-testid="role">{t(`role.${me.role}`).toUpperCase()}</span>
      </div>
      <p className="text-xs text-muted">{t(`role.blurb.${me.role}`)}</p>
      {me.fellowScammers.length > 0 && <div className="text-xs"><span className="text-muted">{t('role.fellow')}: </span>{me.fellowScammers.slice(0, 8).map((f) => <b key={f.id} className="text-scam">{f.name} </b>)}</div>}

      <div className="space-y-1">
        {me.objectives.map((o) => (
          <div key={o.id} className="flex items-center gap-2 text-xs"><span className={o.done ? 'text-up' : 'text-muted'}>{o.done ? '✔' : '○'}</span><span className={o.done ? 'text-text' : 'text-muted'}>{t(`objective.${o.id}`)}</span></div>
        ))}
      </div>

      {me.role === 'SCAMMER' && (
        <select className="input py-1.5 text-xs" value={headline} onChange={(e) => setHeadline(e.target.value)} aria-label={t('ability.FAKE_NEWS.name')}>
          {(['bullish', 'bearish'] as const).flatMap((tone) => SCAM_HEADLINES[tone].map((h, i) => <option key={`${tone}:${i}`} value={`${tone}:${i}`}>{tone === 'bullish' ? '📈' : '📉'} {fill(h, symbol)}</option>))}
        </select>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
        {me.abilities.map((a) => {
          const cd = Math.max(0, Math.ceil((a.cooldownUntil - now) / 1000));
          const reason = cd > 0 ? `${cd}s` : a.reason ? t(`reason.${a.reason.code}`, { n: a.reason.n ?? 0 }) : null;
          const desc = t(`ability.${a.id}.desc`);
          return (
            <button key={a.id} onClick={() => use(a)} disabled={!a.available || busy !== null} title={desc}
              className={clsx('group flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-2 text-start transition',
                a.available ? 'border-line bg-panel-2 hover:border-up/50' : 'border-line/50 bg-black/20 opacity-60')}>
              <span className="text-lg">{ICON[a.id]}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2 text-xs font-bold">
                  <span className="truncate">{t(`ability.${a.id}.name`)}{a.needsTarget === 'player' && targetP && !isMe ? ` → ${targetP.name}` : ''}</span>
                  <span className="num shrink-0 text-[10px] text-muted">{a.cost ? `${a.cost} SGAM` : ''}{a.usesLeft !== null ? ` · ${t('ability.left', { n: a.usesLeft })}` : ''}</span>
                </div>
                <div className="truncate text-[11px] text-muted">{reason ?? desc}</div>
              </div>
            </button>
          );
        })}
      </div>

      {me.investigations.length > 0 && (
        <div className="space-y-1.5">
          <div className="panel-title">{t('inv.caseFile')}</div>
          {[...me.investigations].reverse().map((inv) => (
            <div key={inv.ts} className={clsx('rounded-md border-s-2 bg-black/30 px-2 py-1.5 text-[11px]', inv.verdict === 'SUSPICIOUS' ? 'border-s-down' : 'border-s-up')}>
              <b>{inv.targetName}</b> — <span className={inv.verdict === 'SUSPICIOUS' ? 'text-down' : 'text-up'}>{t(`inv.${inv.verdict}`)}</span>
              <ul className="mt-0.5 text-muted">{inv.details.map((d) => <li key={d.key}>• {t(`inv.${d.key}`, d.params)}</li>)}</ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
