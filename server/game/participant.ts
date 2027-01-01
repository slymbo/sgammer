/**
 * A participant is one seat in a round: a human or external agent (identified by user id)
 * or an in-process AI bot. It owns the round wallet and the bookkeeping used for abilities,
 * stats and achievements.
 */
import type { AbilityId, Investigation, Personality, PlayerKind, PlayerStatus, Role, TradeWire } from '../../shared/types';
import type { WalletState } from '../engine/wallet';
import type { BotBrain } from './ai/bots';
import type { Ack } from '../../shared/types';

/** WHALE = outside whale (events). BUNDLER = launch-bundle wallet. DEV = the coin's creator (can pull the liquidity). */
export type NpcRole = 'WHALE' | 'BUNDLER' | 'DEV';

export interface Participant {
  id: string;
  userId: string | null;
  name: string;
  color: string;
  /** profile tree (signed-in players only) */
  avatar?: string | null;
  level: number;
  walletAddress: string | null;
  /** HUMAN / AGENT = signed-in user, BOT = in-process AI */
  kind: PlayerKind;
  isBot: boolean;
  /** NPC = market actor (outside whale, launch bundle, dev) — trades on the curve but is not a competitor */
  isNpc: boolean;
  npcRole: NpcRole | null;
  personality: Personality | null;

  role: Role;
  status: PlayerStatus;
  exposed: boolean;
  eliminatedAt: number | null;
  connected: boolean;

  wallet: WalletState;
  brain: BotBrain | null;

  // abilities
  cooldowns: Partial<Record<AbilityId, number>>;
  uses: Partial<Record<AbilityId, number>>;
  /** last time this player used a manipulation tool (fake news, shill, rug) */
  lastScamActionAt: number;
  investigations: Investigation[];
  accused: Set<string>;

  // idempotency: recent clientId → result
  recentRequests: Map<string, Ack<unknown>>;

  // stats
  trades: TradeWire[];
  tradeCount: number;
  everSold: boolean;
  bestTrade: bigint;
  worstTrade: bigint;
  maxBuy: bigint;
  volume: bigint;
  rugPulled: boolean;
  /** the player's own bundle in this coin (anonymous wallets), see Match.playerBundle */
  bundle: PlayerBundle | null;
  exposedScammer: boolean;
  factCheckedFake: boolean;
}

/**
 * A player's bundle: one buy split over 3–5 anonymous wallets in the same instant. The coins stay
 * in the player's own wallet (so P&L, gas and settlement need nothing special); `coin` is how much
 * of it is the bundle, and `aliases` are the wallet names the tape shows instead of the player's.
 */
export interface PlayerBundle {
  aliases: string[];
  /** bought per alias (the dump sells in the same proportions) */
  weights: bigint[];
  coin: bigint;
  /** the bundle was dumped (the player's rug) */
  dumped: boolean;
  dumpedAt: number | null;
}

export function newParticipant(p: Pick<Participant, 'id' | 'userId' | 'name' | 'color' | 'level' | 'walletAddress' | 'kind' | 'isBot' | 'isNpc' | 'personality' | 'wallet' | 'brain'> & { npcRole?: NpcRole }): Participant {
  return {
    ...p,
    npcRole: p.npcRole ?? null,
    role: 'TRADER',
    status: 'ALIVE',
    exposed: false,
    eliminatedAt: null,
    connected: !p.isBot ? false : true,
    cooldowns: {},
    uses: {},
    lastScamActionAt: 0,
    investigations: [],
    accused: new Set(),
    recentRequests: new Map(),
    trades: [],
    tradeCount: 0,
    everSold: false,
    bestTrade: 0n,
    worstTrade: 0n,
    maxBuy: 0n,
    volume: 0n,
    rugPulled: false,
    bundle: null,
    exposedScammer: false,
    factCheckedFake: false,
  };
}

/** Remember a request result for idempotent retries (bounded). */
export function rememberRequest(p: Participant, clientId: string, result: Ack<unknown>) {
  p.recentRequests.set(clientId, result);
  if (p.recentRequests.size > 64) {
    const first = p.recentRequests.keys().next().value;
    if (first !== undefined) p.recentRequests.delete(first);
  }
}

export const isCompetitor = (p: Participant) => !p.isNpc;
export const shortAddress = (a: string | null) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : null);
