/**
 * Ability rules (who, cost, cooldown, uses, unlock time). Names and descriptions are
 * translated on the client (`ability.<ID>.name` / `.desc`).
 */
import type { AbilityId, Role } from '../../shared/types';

export interface AbilityDef {
  id: AbilityId;
  roles: Role[];
  /** flat SGAM cost */
  cost: number;
  cooldownMs: number;
  maxUses: number | null;
  needsTarget: 'player' | 'news' | 'headline' | null;
  /** earliest use as a fraction of the round */
  unlockAtFrac?: number;
}

export const ABILITIES: Record<AbilityId, AbilityDef> = {
  FAKE_NEWS: { id: 'FAKE_NEWS', roles: ['SCAMMER'], cost: 100, cooldownMs: 45_000, maxUses: 6, needsTarget: 'headline' },
  SHILL_RAID: { id: 'SHILL_RAID', roles: ['SCAMMER'], cost: 250, cooldownMs: 90_000, maxUses: 3, needsTarget: null },
  RUG_PULL: { id: 'RUG_PULL', roles: ['SCAMMER'], cost: 0, cooldownMs: 0, maxUses: 1, needsTarget: null, unlockAtFrac: 0.3 },
  INVESTIGATE: { id: 'INVESTIGATE', roles: ['DETECTIVE'], cost: 0, cooldownMs: 40_000, maxUses: 6, needsTarget: 'player' },
  FACT_CHECK: { id: 'FACT_CHECK', roles: ['DETECTIVE'], cost: 0, cooldownMs: 25_000, maxUses: 8, needsTarget: 'news' },
  ACCUSE: { id: 'ACCUSE', roles: ['TRADER', 'SCAMMER', 'DETECTIVE'], cost: 0, cooldownMs: 60_000, maxUses: 2, needsTarget: 'player' },
};

/** Rug pulls need a real bag: at least this share of circulating supply. */
export const RUG_MIN_SHARE = 0.03;

// Headlines live in shared/ so the client headline picker matches the server exactly.
export { SCAM_HEADLINES, SYSTEM_REAL_NEWS, headline } from '../../shared/headlines';
