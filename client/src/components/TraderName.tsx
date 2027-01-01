/**
 * A trader's name — in red with ☠ if that name has rugged a coin before.
 *
 * The server sends the known ruggers with each round snapshot (`RoundSnapshot.ruggers`).
 * Devs come back round after round (server/game/devs.ts), so a red name warns players
 * that this trader has pulled the liquidity before.
 */
import { createContext, useContext } from 'react';
import clsx from 'clsx';
import { useT } from '../i18n';

const Ruggers = createContext<Record<string, number>>({});
export const RuggersProvider = Ruggers.Provider;

export function useRugs(name: string | null | undefined): number {
  const map = useContext(Ruggers);
  return name ? (map[name] ?? 0) : 0;
}

export function TraderName({ name, className, style }: { name: string; className?: string; style?: React.CSSProperties }) {
  const t = useT();
  const rugs = useRugs(name);
  if (!rugs) return <span className={className} style={style} title={name}>{name}</span>;
  return (
    <span className={clsx(className, 'font-black text-down')} title={t('rugger.title', { n: rugs })} data-testid="rugger-name">
      ☠ {name}<span className="ms-0.5 text-[0.8em]">×{rugs}</span>
    </span>
  );
}
