/**
 * The refill: a wallet that falls under 10 SGAM gets a fresh 10,000 SGAM (owner's rule).
 *
 * SGAM is the game's stable coin (1 SGAM = 1 virtual dollar, no real value), so going broke
 * never locks anyone out: the balance is set back to `rules.reliefAmount` (10,000) — not
 * added on top, so a player can't stack refills. There is no cooldown.
 *
 * It happens automatically at the bell (progression.ts, inside the round's save transaction)
 * and when a broke player enters a round (loop.ts). `POST /api/wallet/relief` does the same
 * on request (agents, older clients). It is one conditional update, so two at once can only
 * refill once. Together with the bell, these are the only writes to `User.balance`.
 */
import { prisma } from '../db';
import { units } from '../../shared/units';
import { rules } from '../config';

type Db = Pick<typeof prisma, 'user'>;

/** Refill the user's balance if it is under the 10 SGAM minimum. Returns true if it refilled. */
export async function refillIfBroke(db: Db, userId: string): Promise<boolean> {
  const done = await db.user.updateMany({
    where: { id: userId, balance: { lt: units(rules.minBalance) } },
    data: { balance: units(rules.reliefAmount), reliefAt: new Date() },
  });
  return done.count === 1;
}
