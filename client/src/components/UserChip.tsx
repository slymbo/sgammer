/**
 * Your round profile picture with your SGAM right beside it (header of every page and of the game).
 * In the game, while you are seated, it shows your live wallet value; otherwise your saved balance.
 */
import { useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { toNum } from '../../../shared/units';
import { xpForLevel } from '../../../shared/achievements';
import type { UserPublic } from '../../../shared/types';
import { Avatar } from './Avatar';

export function UserChip({ user, liveValue, className }: { user: UserPublic; liveValue?: string | null; className?: string }) {
  const nav = useNavigate();
  const lvl = user.level;
  const into = (user.xp - xpForLevel(lvl)) / Math.max(1, xpForLevel(lvl + 1) - xpForLevel(lvl));
  const sgam = toNum(liveValue ?? user.balance);
  return (
    <button onClick={() => nav(`/profile/${user.id}`)} data-testid="user-chip"
      className={clsx('flex min-w-0 items-center gap-2 rounded-full border border-line bg-panel py-1 pe-3 ps-1 hover:border-up/40', className)}>
      <Avatar avatar={user.avatar} color={user.avatarColor} size={32} title={user.displayName} />
      <span className="min-w-0 text-start leading-tight">
        <span className="num block whitespace-nowrap text-sm font-black text-up" data-testid="chip-sgam">
          {sgam.toLocaleString('en-US', { maximumFractionDigits: 0 })} <span className="text-[10px] font-bold text-muted">SGAM</span>
        </span>
        <span className="flex items-center gap-1.5 text-[10px] text-muted">
          <span className="max-w-[90px] truncate">{user.displayName}</span> · Lv {lvl}
          <span className="h-1 w-8 overflow-hidden rounded bg-line"><span className="block h-full bg-up" style={{ width: `${Math.round(into * 100)}%` }} /></span>
        </span>
      </span>
    </button>
  );
}
