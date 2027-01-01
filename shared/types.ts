/**
 * Wire protocol shared by server and client.
 *
 * SGAMMER v2 runs exactly ONE global game: a continuous 15-minute round, then a short
 * results break, then a new round with a freshly minted, randomly named coin.
 *
 * Amounts that must be exact are sent as decimal strings of base units (6 decimals).
 * Display-only numbers (price, percentages) are plain numbers.
 * User-facing text is sent as translation keys + params (see client/src/i18n).
 */
import type { Candle } from './candles';
export type { Candle };

export type Role = 'TRADER' | 'SCAMMER' | 'DETECTIVE';
export type Personality = 'WHALE' | 'DEGEN' | 'PAPER_HANDS' | 'DIAMOND_HANDS' | 'SCAMMER' | 'ANALYST';
/** STARTING: bots seated, market not yet open. LIVE: trading. ENDED: results break. */
export type RoundStatus = 'STARTING' | 'LIVE' | 'ENDED' | 'ABORTED';
export type Difficulty = 'EASY' | 'NORMAL' | 'HARD';
export type PlayerStatus = 'ALIVE' | 'ELIMINATED';
export type PlayerKind = 'HUMAN' | 'AGENT' | 'BOT';

/** Game rules. Fixed by the server (env), never chosen by clients. */
export interface GameRules {
  roundSec: number;
  breakSec: number;
  /** Minimum wallet (SGAM, display units) to enter a round; below it you are eliminated. */
  minBalance: number;
  /** One-time grant on first sign-in. */
  startingBalance: number;
  /** Refill: a wallet under `minBalance` is set back to this many SGAM (automatic, no cooldown). */
  reliefAmount: number;
  maxSupply: string;
  feeBps: number;
  gasIntervalSec: number;
  /** gas per interval = entry wallet × gasBpsPerLevel × level / 10 000 */
  gasBpsPerLevel: number;
  /** Share of devs that are scammers (they pull the liquidity when the market gives a reason, see fate.ts). */
  rugChance: number;
  /** The round ends the moment the coin's market cap falls under this (SGAM, display units). */
  deadMarketCap: number;
  /** Smallest player bundle (SGAM). */
  bundleMinSgam: number;
}

export interface CoinInfo {
  name: string;
  symbol: string;
}

/** Public row for the live leaderboard (top N only — the field can have thousands of players). */
export interface PlayerPublic {
  id: string;
  name: string;
  kind: PlayerKind;
  personality?: Personality | null;
  level: number;
  color: string;
  /** profile tree of a signed-in player (null for AI traders) */
  avatar?: string | null;
  wallet?: string | null; // short wallet address for humans/agents
  status: PlayerStatus;
  value: string;
  pnl: string;
  pnlPct: number;
  rank: number;
  /** Revealed role: only exposed players during the round, everyone after it. */
  role: Role | null;
  exposed: boolean;
  /** share of circulating supply held (0..1) */
  supplyShare: number;
}

/** BUNDLE = launch-bundle wallets (buy together, sell together). PULL = the dev pulling the liquidity. */
export type TradeKind = 'MANUAL' | 'BOT' | 'FORCED' | 'RUG' | 'NPC' | 'BUNDLE' | 'PULL';

export interface TradeWire {
  seq: number;
  ts: number;
  side: 'buy' | 'sell';
  actorId: string;
  actorName: string;
  kind: TradeKind;
  sgam: string;
  coin: string;
  fee: string;
  priceBefore: number;
  priceAfter: number;
}

export interface MarketWire {
  coin: CoinInfo;
  price: number;
  initialPrice: number;
  virtualSgam: string;
  virtualCoin: string;
  realSgam: string;
  realCoin: string;
  circulating: string;
  totalSupply: string;
  curveSupply: string;
  marketCap: string;
  feesCollected: string;
  feeBps: number;
  volume: string;
  buys: number;
  sells: number;
  high: number;
  low: number;
  change60s: number;
  buyPressure: number;
}

export type FeedKind = 'EVENT' | 'NEWS' | 'SYSTEM' | 'ELIMINATION' | 'EXPOSE' | 'GAS' | 'ABILITY' | 'ACCUSE';
export type Tone = 'good' | 'bad' | 'warn' | 'neutral' | 'info';
export type FeedParams = Record<string, string | number>;

export interface FeedItem {
  id: string;
  ts: number;
  kind: FeedKind;
  /** translation key: the client renders `feed.<key>.title` / `feed.<key>.body` */
  key: string;
  params: FeedParams;
  tone: Tone;
  /** set on NEWS items so detectives can fact-check them */
  newsId?: string;
  factCheck?: 'FAKE' | 'REAL' | null;
}

export interface ChatMsg {
  id: string;
  ts: number;
  playerId: string;
  name: string;
  color: string;
  text: string;
  scope: 'ALL' | 'SCAMMERS' | 'SYSTEM';
}

export type MarketEventType =
  | 'WHALE_ALERT' | 'FOMO' | 'PANIC_SELLING' | 'FAKE_NEWS' | 'RUG_PULL' | 'DIAMOND_HANDS' | 'MARKET_RECOVERY' | 'SHILL_RAID';

export interface ActiveEvent {
  id: string;
  type: MarketEventType;
  startedAt: number;
  endsAt: number;
}

/** A non-blocking signal: the client flashes it, nothing moves, trading continues. */
export type AlertKind = 'RUG' | 'PANIC' | 'SCAM' | 'FAKE_NEWS' | 'BUNDLE' | 'RUG_RISK' | 'RUGGED';
export interface AlertSignal { kind: AlertKind; ts: number; params: FeedParams }

export type AbilityId = 'FAKE_NEWS' | 'SHILL_RAID' | 'RUG_PULL' | 'INVESTIGATE' | 'FACT_CHECK' | 'ACCUSE';

/** Why something can't be done right now — a translation key (`reason.<code>`) plus an optional number. */
export interface Reason { code: string; n?: number }

export interface AbilityState {
  id: AbilityId;
  /** SGAM cost (display) */
  cost: number;
  cooldownUntil: number;
  usesLeft: number | null;
  available: boolean;
  reason: Reason | null;
  needsTarget: 'player' | 'news' | 'headline' | null;
}

export interface Investigation {
  ts: number;
  targetId: string;
  targetName: string;
  verdict: 'SUSPICIOUS' | 'CLEAN';
  /** translation keys + params (`inv.<key>`) */
  details: { key: string; params: FeedParams }[];
}

export interface Objective {
  id: string;
  done: boolean;
}

export interface WalletWire {
  sgam: string;
  coin: string;
  value: string;
  costBasis: string;
  realizedPnl: string;
  unrealizedPnl: string;
  totalInvested: string;
  /** wallet brought into this round */
  startingSgam: string;
  gasPaid: string;
  feesPaid: string;
}

export interface MyState {
  participantId: string;
  role: Role;
  status: PlayerStatus;
  rank: number;
  wallet: WalletWire;
  abilities: AbilityState[];
  /** fellow scammers — only scammers see each other */
  fellowScammers: { id: string; name: string }[];
  investigations: Investigation[];
  objectives: Objective[];
  accusedIds: string[];
  /** own trades (most recent 200) for chart markers & history */
  trades: TradeWire[];
  /** your bundle in this coin (null = none yet). `coin` is part of wallet.coin. */
  bundle: { wallets: number; coin: string; value: string; dumped: boolean } | null;
}

export interface RankingRow {
  participantId: string;
  userId: string | null;
  name: string;
  rank: number;
  kind: PlayerKind;
  personality: Personality | null;
  role: Role;
  status: PlayerStatus;
  startValue: string;
  finalValue: string;
  pnl: string;
  pnlPct: number;
  trades: number;
  bestTrade: string;
  worstTrade: string;
  eliminatedAt: number | null;
  exposed: boolean;
  xpGained: number;
  achievements: string[];
}

export interface RoundResults {
  endedAt: number;
  coin: CoinInfo;
  winnerName: string | null;
  /** top of the table (the full table is in the database) */
  rankings: RankingRow[];
  /** the viewer's own row, wherever they placed */
  mine?: RankingRow | null;
  players: number;
  settlement: {
    /** SGAM the curve held at the bell, paid out pro-rata to everyone still holding the coin */
    reserve: string;
    holders: number;
    /** SGAM paid per whole coin */
    perCoin: number;
  };
  stats: {
    totalTrades: number;
    totalVolume: string;
    finalPrice: number;
    peakPrice: number;
    lowPrice: number;
    rugPulls: number;
    scammersExposed: number;
    durationMs: number;
  };
  /** RUGGED = the dev pulled the liquidity and the market cap fell under `deadMarketCap`; BELL = survived to the end. */
  endReason: 'RUGGED' | 'BELL';
  finalMarketCap: string;
  /** the dev who pulled the liquidity (RUGGED only) */
  ruggedBy: string | null;
}

/** The coin's dev. `rugs` = coins this name had rugged before this one (0 = new dev). */
export interface DevInfo { name: string; rugs: number }

export interface RoundCounts { players: number; alive: number; humans: number; agents: number; bots: number; online: number }

export interface RoundSnapshot {
  id: string;
  number: number;
  status: RoundStatus;
  rules: GameRules;
  now: number;
  startedAt: number | null;
  endsAt: number | null;
  /** when the next round opens (during the results break) */
  nextRoundAt: number | null;
  gas: { level: number; nextAt: number | null; bpsPerLevel: number };
  counts: RoundCounts;
  /** top of the live ranking */
  players: PlayerPublic[];
  market: MarketWire;
  /** recent trades for the tape (last 200) */
  trades: TradeWire[];
  /** 1-second candle history of this round's coin */
  candles: Candle[];
  feed: FeedItem[];
  chat: ChatMsg[];
  events: ActiveEvent[];
  me: MyState | null;
  results: RoundResults | null;
  /** who launched this coin */
  dev: DevInfo | null;
  /** every known rugger: name → coins rugged. The client shows these names in red with ☠. */
  ruggers: Record<string, number>;
}

/** Periodic (1 Hz) public delta, identical for every viewer (serialised once for the whole room). */
export interface RoundTick {
  roundId: string;
  now: number;
  status: RoundStatus;
  endsAt: number | null;
  nextRoundAt: number | null;
  gas: RoundSnapshot['gas'];
  counts: RoundCounts;
  players: PlayerPublic[];
  market: MarketWire;
  events: ActiveEvent[];
}

/** Trades are batched (every 250 ms) so thousands of traders don't mean thousands of messages. */
export interface TradeBatch { roundId: string; trades: TradeWire[]; market: MarketWire }

export interface TradeRequest {
  side: 'buy' | 'sell';
  /** buy: SGAM base units; sell: coin base units */
  amount: string;
  /** minimum output in base units (slippage protection) */
  minOut: string;
  /** client-generated idempotency key */
  clientId: string;
}

/** `error` is a code the client translates as `err.<code>` (falls back to the raw text). */
export type Ack<T = unknown> = { ok: true; data?: T } | { ok: false; error: string; params?: FeedParams };

export interface TradeAckData {
  trade: TradeWire;
  amountOut: string;
  avgPrice: number;
  priceImpact: number;
}

export interface UserPublic {
  id: string;
  walletAddress: string;
  displayName: string;
  avatarColor: string;
  /** profile tree id (shared/avatars.ts) */
  avatar: string;
  xp: number;
  level: number;
  isAgent: boolean;
  /** persistent SGAM balance (base units) — the money you keep between rounds */
  balance: string;
}

export const ROLE_COLORS: Record<Role, string> = { TRADER: '#22c55e', SCAMMER: '#ef4444', DETECTIVE: '#38bdf8' };
