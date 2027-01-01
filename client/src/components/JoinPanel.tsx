/**
 * Shown in place of the trade panel when you are not in the live round: enter with your balance.
 * A wallet under 10 SGAM is refilled to 10,000 by the server as you enter (server/game/refill.ts).
 */
import { useState } from 'react';
import { toNum, units } from '../../../shared/units';
import type { GameRules, RoundStatus, UserPublic } from '../../../shared/types';
import { useT, errText } from '../i18n';
import { Spinner, useToast } from './ui';

export function JoinPanel({ user, rules, status, onJoin }: { user: UserPublic; rules: GameRules; status: RoundStatus; onJoin(): Promise<void> }) {
  const t = useT();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const balance = BigInt(user.balance);
  const broke = balance < units(rules.minBalance);

  const join = async () => { setBusy(true); try { await onJoin(); } catch (e) { toast(errText(t, e), 'bad'); } finally { setBusy(false); } };

  return (
    <div className="panel flex flex-col gap-3 p-4 text-center" data-testid="join-panel">
      <div className="panel-title">{t('join.title')}</div>
      <div className="num text-3xl font-black">{toNum(balance).toLocaleString('en-US', { maximumFractionDigits: 2 })} <span className="text-base text-muted">SGAM</span></div>
      {status !== 'LIVE' ? (
        <p className="text-sm text-muted">{t('join.waitNext')}</p>
      ) : (
        <>
          <p className={broke ? 'text-sm text-warn' : 'text-sm text-muted'}>{broke ? t('join.refillNote', { min: rules.minBalance, n: rules.reliefAmount }) : t('join.explain', { min: rules.minBalance })}</p>
          <button className="btn btn-up w-full py-3 text-base" disabled={busy} onClick={join} data-testid="join">
            {busy ? <Spinner /> : broke ? t('join.refillEnter', { n: rules.reliefAmount }) : t('join.enter')}
          </button>
        </>
      )}
    </div>
  );
}
