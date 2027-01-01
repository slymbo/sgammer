/**
 * Round profile picture: the player's tree (shared/avatars.ts) on their colour.
 * Plain inline SVG — bundled, no image requests, sharp at every size.
 */
import clsx from 'clsx';
import { AVATARS, isAvatar, DEFAULT_AVATAR, type AvatarId } from '../../../shared/avatars';

const TRUNK = '#7c4a23';
const LINE = { stroke: '#0b0f14', strokeWidth: 1.2, strokeLinejoin: 'round' as const };

/** Each tree is drawn in a 40×40 box; the circle behind it is the player's colour. */
const TREES: Record<AvatarId, React.ReactElement> = {
  oak: <g {...LINE}><rect x="18" y="22" width="4" height="12" fill={TRUNK} /><circle cx="14" cy="18" r="7" fill="#16a34a" /><circle cx="26" cy="18" r="7" fill="#16a34a" /><circle cx="20" cy="12" r="8" fill="#22c55e" /></g>,
  pine: <g {...LINE}><rect x="18" y="29" width="4" height="6" fill={TRUNK} /><path d="M20 5 L29 17 H11 Z" fill="#15803d" /><path d="M20 11 L31 24 H9 Z" fill="#166534" /><path d="M20 17 L33 30 H7 Z" fill="#14532d" /></g>,
  palm: <g {...LINE}><path d="M19 35 Q18 24 21 14 L23 14 Q21 24 22 35 Z" fill="#a16207" /><path d="M22 13 Q12 8 6 15 Q14 11 21 15 Z" fill="#22c55e" /><path d="M22 13 Q32 8 35 16 Q29 11 22 15 Z" fill="#16a34a" /><path d="M22 13 Q20 4 12 5 Q19 8 21 14 Z" fill="#15803d" /><path d="M22 13 Q26 4 33 7 Q26 8 23 14 Z" fill="#22c55e" /></g>,
  cactus: <g {...LINE}><path d="M16 35 V12 a4 4 0 0 1 8 0 V35 Z" fill="#16a34a" /><path d="M16 24 H12 a3 3 0 0 1 -3 -3 V15 a2 2 0 0 1 4 0 V20 H16 Z" fill="#22c55e" /><path d="M24 20 H27 V13 a2 2 0 0 1 4 0 V18 a4 4 0 0 1 -4 4 H24 Z" fill="#22c55e" /></g>,
  birch: <g {...LINE}><rect x="18" y="16" width="4" height="19" fill="#f5f5f4" /><path d="M18 22 h2 M20 27 h2 M18 31 h2" stroke="#111" /><ellipse cx="20" cy="13" rx="9" ry="8" fill="#a3e635" /></g>,
  blossom: <g {...LINE}><path d="M19 35 V22 L14 17 M21 35 V24 L26 18" stroke={TRUNK} strokeWidth="3" fill="none" /><circle cx="13" cy="15" r="6" fill="#f9a8d4" /><circle cx="27" cy="15" r="6" fill="#f9a8d4" /><circle cx="20" cy="10" r="7" fill="#f472b6" /></g>,
  autumn: <g {...LINE}><rect x="18" y="22" width="4" height="12" fill={TRUNK} /><circle cx="14" cy="18" r="7" fill="#ea580c" /><circle cx="26" cy="18" r="7" fill="#dc2626" /><circle cx="20" cy="12" r="8" fill="#f59e0b" /></g>,
  snowpine: <g {...LINE}><rect x="18" y="29" width="4" height="6" fill={TRUNK} /><path d="M20 5 L29 17 H11 Z" fill="#166534" /><path d="M20 11 L31 24 H9 Z" fill="#14532d" /><path d="M20 17 L33 30 H7 Z" fill="#052e16" /><path d="M20 5 L24 10 H16 Z" fill="#fff" /><path d="M11 24 H15 M25 24 H31 M7 30 H12 M28 30 H33" stroke="#fff" strokeWidth="2" /></g>,
  baobab: <g {...LINE}><path d="M15 35 Q17 24 16 17 H24 Q23 24 25 35 Z" fill="#a8763e" /><ellipse cx="20" cy="14" rx="13" ry="5" fill="#65a30d" /></g>,
  bonsai: <g {...LINE}><path d="M11 29 H29 L27 35 H13 Z" fill="#b45309" /><path d="M20 29 Q17 24 22 20 Q25 17 21 14" stroke={TRUNK} strokeWidth="3" fill="none" /><ellipse cx="14" cy="19" rx="6" ry="4" fill="#15803d" /><ellipse cx="25" cy="13" rx="7" ry="4.5" fill="#16a34a" /></g>,
  willow: <g {...LINE}><rect x="18" y="18" width="4" height="17" fill={TRUNK} /><path d="M7 26 Q8 8 20 7 Q32 8 33 26 Q30 20 28 27 Q26 19 23 26 Q20 18 17 26 Q14 19 12 27 Q10 20 7 26 Z" fill="#4ade80" /></g>,
  cypress: <g {...LINE}><rect x="18" y="30" width="4" height="5" fill={TRUNK} /><ellipse cx="20" cy="18" rx="6" ry="14" fill="#166534" /></g>,
};

export function Avatar({ avatar, color, size = 24, className, title }: { avatar?: string | null; color: string; size?: number; className?: string; title?: string }) {
  const id = isAvatar(avatar) ? avatar : DEFAULT_AVATAR;
  return (
    <svg viewBox="0 0 40 40" width={size} height={size} className={clsx('shrink-0 rounded-full ring-1 ring-white/15', className)} role="img" aria-label={title ?? id} data-avatar={id}>
      <circle cx="20" cy="20" r="20" fill={color} />
      <clipPath id={`av-${id}`}><circle cx="20" cy="20" r="20" /></clipPath>
      <g clipPath={`url(#av-${id})`}>{TREES[id]}</g>
    </svg>
  );
}

/** The tree picker on your own profile. */
export function AvatarPicker({ value, color, onPick }: { value: string; color: string; onPick(id: AvatarId): void }) {
  return (
    <div className="flex flex-wrap gap-2" data-testid="avatar-picker">
      {AVATARS.map((id) => (
        <button key={id} type="button" onClick={() => onPick(id)} aria-pressed={id === value} data-testid={`avatar-${id}`}
          className={clsx('rounded-full p-0.5 transition', id === value ? 'ring-2 ring-up' : 'opacity-70 hover:opacity-100')}>
          <Avatar avatar={id} color={color} size={36} />
        </button>
      ))}
    </div>
  );
}
