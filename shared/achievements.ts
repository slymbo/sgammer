/** Achievement metadata. Names/descriptions are translated on the client (`ach.<CODE>.name/desc`); English kept here as reference. */
export const ACHIEVEMENTS: Record<string, { name: string; description: string; icon: string }> = {
  FIRST_MATCH: { name: 'Welcome to the Trenches', description: 'Finish your first round.', icon: '🎟️' },
  SURVIVOR: { name: 'Survivor', description: 'Still alive when the bell rings.', icon: '🛡️' },
  WINNER: { name: 'Last Degen Standing', description: 'Finish a round in 1st place.', icon: '👑' },
  DOUBLE_UP: { name: 'Double Up', description: 'Finish with at least 2× your starting wallet.', icon: '💰' },
  WHALE_MOVE: { name: 'Whale Move', description: 'Place a single buy of 5,000 SGAM or more.', icon: '🐋' },
  BIG_WIN: { name: 'Big Win', description: 'Realize 1,000+ SGAM profit on a single sell.', icon: '🎯' },
  DIAMOND_HANDS: { name: 'Diamond Hands', description: 'End a round in profit without ever selling the coin.', icon: '💎' },
  RUG_DOCTOR: { name: 'Rug Doctor', description: 'Execute a rug pull as a scammer.', icon: '🧹' },
  PERFECT_CRIME: { name: 'Perfect Crime', description: 'As scammer: finish ≥150% and never get exposed.', icon: '🕶️' },
  SHERLOCK: { name: 'Sherlock', description: 'Correctly call out a scammer.', icon: '🔍' },
  REKT: { name: 'REKT', description: 'Get eliminated. It happens to the best.', icon: '💀' },
  TOP_TEN_PCT: { name: 'Top 10%', description: 'Finish in the top 10% of a round with at least 10 players.', icon: '🏆' },
};

/** XP needed to reach a level: level = floor(sqrt(xp / 100)) + 1 */
export const levelFromXp = (xp: number) => Math.floor(Math.sqrt(Math.max(0, xp) / 100)) + 1;
export const xpForLevel = (level: number) => (level - 1) ** 2 * 100;
