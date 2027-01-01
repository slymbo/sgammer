/**
 * Who launches each coin — the dev.
 *
 * Devs have readable names that come back round after round, so players can learn who rugged
 * them. A dev who has pulled the liquidity before is a known rugger: the client shows the
 * name in red with a ☠ count (the owner's request: "mention his name with red for the next time").
 *
 * The choice uses the coin's secret fate, so the name is a real but imperfect tell:
 *  - a coin that will be rugged is launched by a known rugger 70% of the time (when there is one),
 *    otherwise by a new name;
 *  - a coin that will survive is launched by a new name, except 15% of the time by a known
 *    rugger who "went legit".
 * So a red name means a rug is very likely, and a new name is safer but usually still a rug
 * (95% of coins are). The fate itself stays secret.
 */
import type { Rng } from './rng';
import { isClean } from '../../shared/moderation';

const FIRST = ['Launch', 'Moon', 'Stealth', 'Based', 'Alpha', 'Builder', 'Fair', 'Locked', 'Rocket', 'Gem', 'Chart', 'Pixel', 'Turbo', 'Lucky'];
const SECOND = ['Leo', 'Rick', 'Nina', 'Omar', 'Sid', 'Bella', 'Kai', 'Mira', 'Tariq', 'Yuki', 'Lena', 'Ravi', 'Zoe', 'Ivan', 'Nico', 'Ada'];

export const DEV_NAME_COUNT = FIRST.length * SECOND.length;

/** Every name a dev can have (checked by tests/moderation.test.ts). */
export function allDevNames(): string[] {
  return FIRST.flatMap((a) => SECOND.map((b) => a + b));
}

/** A dev name that has never rugged (`ruggers` = name → number of coins rugged). */
function freshName(rng: Rng, ruggers: ReadonlyMap<string, number>): string {
  for (let i = 0; i < 60; i++) {
    const name = FIRST[rng.int(0, FIRST.length - 1)] + SECOND[rng.int(0, SECOND.length - 1)];
    if (!ruggers.has(name) && isClean(name)) return name;
  }
  // Every combination has rugged already: add a number so the new dev is still recognisable as new.
  for (;;) {
    const name = `${FIRST[rng.int(0, FIRST.length - 1)]}${SECOND[rng.int(0, SECOND.length - 1)]}${rng.int(2, 99)}`;
    if (!ruggers.has(name)) return name;
  }
}

export function pickDev(rng: Rng, willRug: boolean, ruggers: ReadonlyMap<string, number>): string {
  const known = [...ruggers.keys()].sort(); // sorted: same seed → same dev
  const reuse = known.length > 0 && rng.chance(willRug ? 0.7 : 0.15);
  return reuse ? known[rng.int(0, known.length - 1)] : freshName(rng, ruggers);
}
