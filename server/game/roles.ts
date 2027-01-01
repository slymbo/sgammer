/**
 * Hidden roles in the always-on game.
 *
 * Players join at any time, so roles are dealt on join instead of at a fixed start:
 *  - AI bots with the Scammer personality are scammers; every other bot is a trader.
 *  - Each joining human/agent becomes a SCAMMER while scammers are under 1 in 6 of the
 *    signed-in players, a DETECTIVE while detectives are under 1 in 6, otherwise a TRADER.
 *    A little randomness decides who gets the special seats so roles can't be predicted
 *    from join order.
 */
import type { Role } from '../../shared/types';
import type { Match } from './match';

const SHARE = 6;

export function roleForJoiner(m: Match): Role {
  const users = m.users;
  const n = users.length + 1; // including the joiner
  const scammers = users.filter((p) => p.role === 'SCAMMER').length;
  const detectives = users.filter((p) => p.role === 'DETECTIVE').length;
  const r = m.rng.next();
  if (scammers < Math.floor(n / SHARE) || (scammers === 0 && r < 1 / SHARE)) return 'SCAMMER';
  if (detectives < Math.floor(n / SHARE) || (detectives === 0 && r > 1 - 1 / SHARE)) return 'DETECTIVE';
  return 'TRADER';
}
