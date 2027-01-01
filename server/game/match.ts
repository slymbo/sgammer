/**
 * Match — ONE round of the global game (15 minutes by default).
 *
 * Lifecycle: STARTING → LIVE → ENDED (or ABORTED). There is never more than one live
 * round; `GameLoop` (loop.ts) creates the next one after the results break.
 *
 *  - The round mints a fresh, randomly named coin (max supply 1 000 000 000).
 *  - Players join at any time while it is LIVE, bringing their persistent SGAM balance.
 *  - At the bell every remaining coin is redeemed pro-rata from the curve's real reserve
 *    (Market.settle), so every wallet is pure SGAM again and is written back to the user.
 *  - Trading lasts at most `rules.roundSec` (15 min). The dev reacts to the market (fate.ts): a
 *    scam dev pulls the liquidity when the market cap hits their target or the price crashes and
 *    buyers stop; the round ends the instant the market cap is under `rules.deadMarketCap`.
 *  - Players can bundle (one buy over 3–5 anonymous wallets) and rug (dump the bundle at once).
 *    A dump big enough for the market cap can make the dev pull — then the player rugged the coin.
 *
 * Concurrency model: every state change (trade, ability, gas, bot decision) runs
 * synchronously inside a single Node event-loop turn. There is no `await` between
 * validating a request and committing it, so two requests can never interleave —
 * this is what makes trades atomic and double-spending impossible.
 *
 * Scale: public data is broadcast once to the whole room (trades batched every 250 ms,
 * a 1 Hz tick with the top of the ranking); private data goes only to its owner.
 */
import { randomUUID } from 'node:crypto';
import { DEFAULT_CURVE, CurveConfig, quoteBuy } from '../../shared/curve';
import { buildCandles } from '../../shared/candles';
import { units, toNum } from '../../shared/units';
import type {
  Ack, ActiveEvent, AlertKind, ChatMsg, CoinInfo, Difficulty, FeedItem, FeedKind, FeedParams, GameRules, MarketEventType,
  RankingRow, RoundCounts, RoundResults, RoundSnapshot, RoundStatus, RoundTick, TradeAckData, TradeRequest, TradeWire, Tone,
  AbilityId, Personality, PlayerKind, Candle, DevInfo,
} from '../../shared/types';
import { Market, Trade, TradeKind } from '../engine/market';
import { newWallet, debitSgam } from '../engine/wallet';
import { BotBrain, BOT_NAMES, botRoster, Sentiment, BotCtx } from './ai/bots';
import { EVENT_RULES, Effect, pickEvent } from './events';
import { Rng } from './rng';
import { MatchPersistence, PersistenceSink } from './persistence';
import { Participant, newParticipant, rememberRequest, isCompetitor } from './participant';
import { roleForJoiner } from './roles';
import { useAbility } from './abilityActions';
import { SYSTEM_REAL_NEWS, SCAM_HEADLINES, headline } from './abilities';
import * as views from './views';
import { computeRewards } from './progression';
import { drawPlan, newFate, devDecision, commitRug, fakeShortAddress, type RoundFate } from './fate';
import { pickDev } from './devs';
import { maskText } from '../../shared/moderation';

const TICK_MS = 250;
/** smallest player bundle (SGAM) */
export const BUNDLE_MIN_SGAM = 50;
/** a coin that dies this soon after a player's bundle dump was rugged by that player */
const RUG_CREDIT_MS = 30_000;
/** How many leaderboard rows the public tick carries. */
export const TOP_N = 50;
/** Private state is refreshed at least this often so rank/value stay current. */
const ME_REFRESH_MS = 3_000;

export interface MatchHooks {
  /** to everyone watching the game (players and spectators) */
  emitAll(event: string, data: unknown): void;
  /** to one participant's sockets */
  emitTo(participantId: string, event: string, data: unknown): void;
  onEnded(m: Match): void;
}

export interface HumanSeat {
  userId: string; name: string; color: string; avatar?: string; level: number; walletAddress: string; isAgent: boolean;
  /** persistent SGAM balance brought into the round (base units) */
  balance: bigint;
}

export interface NewsItem { id: string; headline: string; tone: 1 | -1; fake: boolean; ts: number; factCheck: 'FAKE' | 'REAL' | null; feedId: string }

export interface MatchOptions {
  id: string;
  number: number;
  coin: CoinInfo;
  rules: GameRules;
  hooks: MatchHooks;
  botCount: number;
  difficulty: Difficulty;
  curve?: CurveConfig;
  seed?: number;
  persistence?: PersistenceSink;
  /** run the internal 250 ms timer (tests drive `tick()` themselves) */
  autoTick?: boolean;
  /** devs who rugged earlier coins: name → coins rugged (shown in red; see devs.ts) */
  ruggers?: ReadonlyMap<string, number>;
}

export class Match {
  readonly id: string;
  readonly number: number;
  readonly coin: CoinInfo;
  readonly rules: GameRules;
  readonly curve: CurveConfig;
  readonly seed: number;
  readonly rng: Rng;
  readonly difficulty: Difficulty;
  private readonly botCount: number;

  status: RoundStatus = 'STARTING';
  readonly createdAt = Date.now();
  startedAt: number | null = null;
  endsAt: number | null = null;
  /** set by the loop during the results break */
  nextRoundAt: number | null = null;

  market: Market;
  readonly participants = new Map<string, Participant>();
  private readonly byUserId = new Map<string, Participant>();
  readonly feed: FeedItem[] = [];
  readonly chat: ChatMsg[] = [];
  effects: Effect[] = [];
  readonly news = new Map<string, NewsItem>();
  gasLevel = 0;
  nextGasAt: number | null = null;
  gasBurned = 0n;
  /** SGAM spent on ability costs (burned) */
  abilityBurned = 0n;
  private nextEventAt = 0;
  lastRug: { by: string; at: number } | null = null;
  /** secret plan for the insiders (bundle, dev) — never sent to clients */
  fate: RoundFate | null = null;
  /** the dev pulled the liquidity */
  rugged = false;
  /** who rugged the coin: a player whose bundle dump made the dev pull, else the dev */
  ruggedBy: string | null = null;
  /** highest price of the launch pump (see marketView) */
  private hypePeak: number | null = null;
  /** highest price since the dev started watching */
  private watchPeak = 0;
  private watchPeakAt = 0;
  /** known ruggers when this round opened (name → coins rugged) */
  readonly ruggers: ReadonlyMap<string, number>;
  /** who launched this coin, and how many coins they had rugged before */
  dev: DevInfo | null = null;
  /** results and balances written to the database (set by the loop after the bell) */
  saved = false;
  private bundleSold = false;
  private warned = false;
  rugPulls = 0;
  scammersExposed = 0;
  results: RoundResults | null = null;
  /** full final table (results.rankings only carries the top) */
  finalRankings: RankingRow[] = [];

  readonly persist: PersistenceSink;
  private hooks: MatchHooks;
  private timer: NodeJS.Timeout | null = null;
  private lastSecond = 0;
  private lastSnapshot = 0;
  private lastMeRefresh = 0;
  /** participants whose private state changed and must be re-sent */
  private dirty = new Set<string>();
  /** trades waiting for the next batched broadcast */
  private pendingTrades: TradeWire[] = [];
  /** competitors sorted by round performance (recomputed every second) */
  private ranked: Participant[] = [];
  private rankOf = new Map<string, number>();
  private candleCache: { at: number; candles: Candle[] } | null = null;

  constructor(opts: MatchOptions) {
    this.id = opts.id;
    this.number = opts.number;
    this.coin = opts.coin;
    this.rules = opts.rules;
    this.hooks = opts.hooks;
    this.botCount = opts.botCount;
    this.difficulty = opts.difficulty;
    this.ruggers = opts.ruggers ?? new Map();
    this.curve = opts.curve ?? DEFAULT_CURVE;
    this.seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
    this.rng = new Rng(this.seed);
    this.market = new Market(this.curve);
    this.persist = opts.persistence ?? new MatchPersistence(this.id);
    if (opts.autoTick !== false) this.timer = setInterval(() => this.safeTick(), TICK_MS);
  }

  // ───────────────────────────── participants ─────────────────────────────

  get competitors(): Participant[] { return [...this.participants.values()].filter(isCompetitor); }
  get alive(): Participant[] { return this.competitors.filter((p) => p.status === 'ALIVE'); }
  get users(): Participant[] { return [...this.byUserId.values()]; }
  byUser(userId: string): Participant | undefined { return this.byUserId.get(userId); }

  /** A signed-in player (human or external agent) enters the live round with their balance. */
  addHuman(seat: HumanSeat): Ack<Participant> {
    const existing = this.byUser(seat.userId);
    if (existing) return { ok: true, data: existing };
    if (this.status !== 'LIVE') return { ok: false, error: 'ROUND_NOT_LIVE' };
    if (seat.balance < units(this.rules.minBalance)) return { ok: false, error: 'BALANCE_TOO_LOW', params: { min: this.rules.minBalance } };
    const kind: PlayerKind = seat.isAgent ? 'AGENT' : 'HUMAN';
    const p = newParticipant({
      id: randomUUID(), userId: seat.userId, name: seat.name, color: seat.color, level: seat.level, walletAddress: seat.walletAddress,
      kind, isBot: false, isNpc: false, personality: null, wallet: newWallet(seat.balance), brain: null,
    });
    p.avatar = seat.avatar ?? null;
    p.role = roleForJoiner(this);
    this.participants.set(p.id, p);
    this.byUserId.set(seat.userId, p);
    this.persist.participant(p);
    this.recomputeRanking();
    return { ok: true, data: p };
  }

  setConnected(userId: string, connected: boolean) {
    const p = this.byUser(userId);
    if (p) p.connected = connected;
  }

  // ───────────────────────────── lifecycle ─────────────────────────────

  /** Seat the AI traders and open the market. */
  open(now = Date.now()) {
    if (this.status !== 'STARTING') return;
    this.addBots();
    this.addNpcWhale();
    // The fate comes first: it decides which dev launches the coin (devs.ts).
    this.fate = newFate(drawPlan(new Rng(this.rng.int(1, 2 ** 30)), now, this.rules.roundSec * 1000, this.rules.rugChance));
    this.addInsiders();
    for (const p of this.participants.values()) this.persist.participant(p);
    this.status = 'LIVE';
    this.startedAt = now;
    this.endsAt = now + this.rules.roundSec * 1000;
    this.market = new Market(this.curve, now);
    this.market.open = true;
    this.gasLevel = 1;
    this.nextGasAt = now + this.rules.gasIntervalSec * 1000;
    this.nextEventAt = now + 20_000;
    for (const p of this.participants.values()) p.brain?.schedule(now + 1500);
    this.persist.start();
    this.recomputeRanking();
    this.pushFeed('SYSTEM', 'open', { coin: this.coin.name, symbol: this.coin.symbol, minutes: Math.round(this.rules.roundSec / 60) }, 'good');
    this.bundleBuy();
  }

  private addBots() {
    const roster = botRoster(this.botCount, this.rng, this.botCount >= 3);
    const used = new Set<string>();
    for (const personality of roster) {
      const pool = BOT_NAMES[personality].filter((n) => !used.has(n));
      const name = pool.length ? this.rng.pick(pool) : `${personality.toLowerCase()}_${this.rng.int(1000, 9999)}`;
      used.add(name);
      this.addBot(name, personality);
    }
  }

  private addBot(name: string, personality: Personality) {
    const p = newParticipant({
      id: randomUUID(), userId: null, name, color: '#64748b', level: 0, walletAddress: null, kind: 'BOT', isBot: true, isNpc: false,
      personality, wallet: newWallet(units(this.rules.startingBalance)),
      brain: new BotBrain(personality, this.difficulty, new Rng(this.rng.int(1, 2 ** 30))),
    });
    p.role = personality === 'SCAMMER' ? 'SCAMMER' : 'TRADER';
    this.participants.set(p.id, p);
  }

  /** Outside whale used by WHALE ALERT events. A real wallet trading on the real curve, not ranked. */
  private addNpcWhale() {
    const p = newParticipant({
      id: randomUUID(), userId: null, name: '🐋 Outside Whale', color: '#0ea5e9', level: 0, walletAddress: null,
      kind: 'BOT', isBot: true, isNpc: true, npcRole: 'WHALE', personality: null, wallet: newWallet(units(80_000)), brain: null,
    });
    this.participants.set(p.id, p);
  }

  /**
   * The launch bundle (4–8 wallets, each ~0.6–1.5% of the curve depth in SGAM) and the dev.
   * They are market actors, not competitors: they bring their own SGAM and are not ranked.
   */
  private addInsiders() {
    const depth = Number(this.curve.initialVirtualSgam) / 1e6;
    const n = this.rng.int(4, 8);
    for (let i = 0; i < n; i++) {
      const p = newParticipant({
        id: randomUUID(), userId: null, name: fakeShortAddress(this.rng), color: '#f59e0b', level: 0, walletAddress: null,
        kind: 'BOT', isBot: true, isNpc: true, npcRole: 'BUNDLER', personality: null,
        wallet: newWallet(units((depth * this.rng.range(0.006, 0.015)).toFixed(2))), brain: null,
      });
      this.participants.set(p.id, p);
    }
    const devName = pickDev(new Rng(this.rng.int(1, 2 ** 30)), this.fate?.plan?.scammer ?? false, this.ruggers);
    this.dev = { name: devName, rugs: this.ruggers.get(devName) ?? 0 };
    const dev = newParticipant({
      id: randomUUID(), userId: null, name: devName, color: '#ef4444', level: 0, walletAddress: null,
      kind: 'BOT', isBot: true, isNpc: true, npcRole: 'DEV', personality: null, wallet: newWallet(0n), brain: null,
    });
    this.participants.set(dev.id, dev);
  }

  private npcs(role: 'WHALE' | 'BUNDLER' | 'DEV'): Participant[] {
    return [...this.participants.values()].filter((p) => p.npcRole === role);
  }

  /** Every bundle wallet buys in the same instant the market opens. */
  private bundleBuy() {
    let sgam = 0n, n = 0;
    for (const b of this.npcs('BUNDLER')) {
      const r = this.execTrade(b, 'buy', b.wallet.sgam, 0n, 'BUNDLE');
      if (r.ok) { sgam += r.trade.sgam; n++; }
    }
    if (n) this.pushFeed('EVENT', 'bundleBuy', { n, sgam: Math.round(toNum(sgam)), symbol: this.coin.symbol }, 'warn');
  }

  /** Every bundle wallet sells everything in the same instant. */
  private bundleSell(now: number) {
    if (this.bundleSold) return;
    this.bundleSold = true;
    let sgam = 0n, n = 0;
    for (const b of this.npcs('BUNDLER')) {
      if (b.wallet.coin <= 0n) continue;
      const r = this.execTrade(b, 'sell', b.wallet.coin, 0n, 'BUNDLE');
      if (r.ok) { sgam += r.trade.sgam; n++; }
    }
    if (!n) return;
    this.addEffect('PANIC_SELLING', now);
    this.pushFeed('EVENT', 'bundleSell', { n, sgam: Math.round(toNum(sgam)), symbol: this.coin.symbol }, 'bad');
    this.alert('BUNDLE', { n, symbol: this.coin.symbol });
    this.persist.event('MARKET_EVENT', 'BUNDLE_SELL', '', now, null, { n, sgam: sgam.toString() });
  }

  /** The dev takes every SGAM the curve holds. The coin is dead; the round ends this tick. */
  private pullLiquidity(now: number) {
    const dev = this.npcs('DEV')[0];
    if (!dev || this.rugged) return;
    const t = this.market.pullLiquidity(dev.id, dev.wallet, now);
    if (!t) return;
    this.rugged = true;
    this.ruggedBy = this.rugCredit(now);
    this.afterTrade(dev, t);
    const by = this.ruggedBy ?? dev.name;
    this.pushFeed('EVENT', 'rugged', { sgam: Math.round(toNum(t.sgam)), symbol: this.coin.symbol, dev: by }, 'bad');
    this.alert('RUGGED', { symbol: this.coin.symbol, dev: by });
    this.persist.event('MARKET_EVENT', 'RUGGED', '', now, dev.id, { sgam: t.sgam.toString() });
  }

  /** Insiders act on the secret plan (fate.ts). Their orders are real orders on the curve. */
  private runInsiders(now: number) {
    const f = this.fate;
    if (!f) return;
    const plan = f.plan;
    if (plan && !f.rug && this.startedAt !== null) {
      const v = this.marketView(now);
      // The launch bundle takes profit at its own target (the dev may or may not follow).
      if (plan.bundleGreed !== null && !this.bundleSold && now >= plan.minAt && v.marketCap >= v.hypeMarketCap * plan.bundleGreed) this.bundleSell(now);
      const reason = devDecision(plan, v);
      if (reason) { commitRug(f, reason, now, plan.leadMs, this.rng); this.warned = false; }
    }
    if (!this.warned && f.warnAt !== null && now >= f.warnAt) {
      this.warned = true;
      this.addEffect('PANIC_SELLING', now);
      this.pushFeed('EVENT', 'rugRisk', { symbol: this.coin.symbol }, 'bad');
      this.alert('RUG_RISK', { symbol: this.coin.symbol });
    }
    if (f.bundleSellAt !== null && now >= f.bundleSellAt) this.bundleSell(now);
    if (f.rug && f.rugAt !== null && now >= f.rugAt) { this.bundleSell(now); this.pullLiquidity(now); }
  }

  /** What the dev watches (fate.ts): market cap vs launch, price vs peak, and whether traders still buy. */
  marketView(now: number) {
    let flow = 0;
    for (let i = this.market.trades.length - 1; i >= 0; i--) {
      const t = this.market.trades[i];
      if (t.ts < now - 10_000) break;
      if (t.kind === 'PULL') continue;
      flow += (t.side === 'buy' ? 1 : -1) * toNum(t.sgam);
    }
    const supply = Number(this.curve.totalSupply / 1_000_000n);
    // The launch pump's top, frozen once the dev may act: GREED needs a new high above it.
    const watching = !!this.fate?.plan && now >= this.fate.plan.minAt;
    if (this.hypePeak === null && watching) this.hypePeak = this.market.matchHigh;
    if (watching && this.market.price > this.watchPeak) { this.watchPeak = this.market.price; this.watchPeakAt = now; }
    return {
      now, marketCap: toNum(this.market.marketCap), launchMarketCap: this.market.initialPrice * supply,
      hypeMarketCap: (this.hypePeak ?? this.market.matchHigh) * supply,
      price: this.market.price, peakPrice: this.watchPeak || this.market.price, sinceHighMs: this.watchPeakAt ? now - this.watchPeakAt : 0, netFlow10s: flow,
    };
  }

  /** Test hook: rug this coin — signal now, bundle dump and pull `inMs` later. */
  forceRug(now: number, inMs: number) {
    this.fate = { plan: this.fate?.plan, rug: true, reason: 'FORCED', rugAt: now + inMs, bundleSellAt: now + inMs, warnAt: now };
    this.warned = false;
  }

  /** A coin whose market cap is under the floor is dead: the round is over. */
  get isDead(): boolean { return this.market.marketCap < units(this.rules.deadMarketCap); }

  private safeTick() {
    try { this.tick(); } catch (e) { console.error(`[round ${this.number}] tick error`, e); }
  }

  /** Called every 250 ms. Public so tests and simulations can drive time themselves. */
  tick(now = Date.now()) {
    if (this.status !== 'LIVE') return;
    this.effects = this.effects.filter((e) => e.endsAt > now);
    this.runGas(now);
    this.runEventDirector(now);
    this.runInsiders(now);
    this.runBots(now);
    if (this.isDead) { this.end(now); return; }
    if (now - this.lastSecond >= 1000) {
      this.lastSecond = now;
      this.market.sample(now);
      this.checkEliminations(now);
      this.recomputeRanking();
      if (now >= (this.endsAt ?? Infinity)) { this.end(now); return; }
      this.flushTrades();
      this.broadcastTick(now);
    } else this.flushTrades();
    if (now - this.lastSnapshot >= 10_000) { this.persist.snapshot(this.market.state, this.market.price, now); this.lastSnapshot = now; }
    this.flushDirty(now);
  }

  // ───────────────────────────── trading ─────────────────────────────

  /** Trade request from a player or agent. Everything is validated here. */
  playerTrade(userId: string, req: TradeRequest): Ack<TradeAckData> {
    const p = this.byUser(userId);
    if (!p) return { ok: false, error: 'NOT_IN_ROUND' };
    const cached = p.recentRequests.get(req.clientId);
    if (cached) return cached as Ack<TradeAckData>; // duplicate submit → same answer, no second trade
    const res = this.validateAndTrade(p, req);
    rememberRequest(p, req.clientId, res);
    return res;
  }

  private validateAndTrade(p: Participant, req: TradeRequest): Ack<TradeAckData> {
    if (this.status !== 'LIVE') return { ok: false, error: 'MARKET_CLOSED' };
    if (p.status !== 'ALIVE') return { ok: false, error: 'ELIMINATED' };
    if (req.side !== 'buy' && req.side !== 'sell') return { ok: false, error: 'INVALID_REQUEST' };
    if (!/^\d{1,20}$/.test(req.amount) || !/^\d{1,20}$/.test(req.minOut)) return { ok: false, error: 'INVALID_AMOUNT' };
    const amount = BigInt(req.amount), minOut = BigInt(req.minOut);
    const r = this.execTrade(p, req.side, amount, minOut, 'MANUAL');
    if (!r.ok) return { ok: false, error: r.error };
    return { ok: true, data: { trade: views.tradeWire(this, r.trade), amountOut: r.quote.amountOut.toString(), avgPrice: r.quote.avgPrice, priceImpact: r.quote.priceImpact } };
  }

  /** The one path every order (human, agent, bot, NPC, forced, rug) goes through. */
  execTrade(p: Participant, side: 'buy' | 'sell', amount: bigint, minOut: bigint, kind: TradeKind, feeBps?: number, alias?: string) {
    const now = Date.now();
    const r = side === 'buy'
      ? this.market.buy(p.id, p.wallet, amount, minOut, kind, now)
      : this.market.sell(p.id, p.wallet, amount, minOut, kind, now, feeBps);
    if (r.ok) { if (alias) r.trade.alias = alias; this.afterTrade(p, r.trade); }
    return r;
  }

  // ───────────────────────────── player bundles & rugs ─────────────────────────────

  /**
   * Bundle: one buy split over 3–5 fresh anonymous wallets, all in the same instant. Once per coin.
   * The coins stay in the player's wallet; the tape shows the anonymous wallets (views.tradeWire).
   * `minOut` protects the whole bundle, like a normal buy.
   */
  playerBundle(userId: string, req: { amount: string; minOut: string; clientId: string }): Ack<{ wallets: number; coin: string }> {
    const p = this.byUser(userId);
    if (!p) return { ok: false, error: 'NOT_IN_ROUND' };
    const cached = p.recentRequests.get(req.clientId);
    if (cached) return cached as Ack<{ wallets: number; coin: string }>;
    const res = this.doBundle(p, req);
    rememberRequest(p, req.clientId, res);
    return res;
  }

  private doBundle(p: Participant, req: { amount: string; minOut: string }): Ack<{ wallets: number; coin: string }> {
    if (this.status !== 'LIVE' || !this.market.open) return { ok: false, error: 'MARKET_CLOSED' };
    if (p.status !== 'ALIVE') return { ok: false, error: 'ELIMINATED' };
    if (p.bundle) return { ok: false, error: 'ALREADY_BUNDLED' };
    if (!/^\d{1,20}$/.test(req.amount) || !/^\d{1,20}$/.test(req.minOut)) return { ok: false, error: 'INVALID_AMOUNT' };
    const amount = BigInt(req.amount), minOut = BigInt(req.minOut);
    if (amount < units(BUNDLE_MIN_SGAM)) return { ok: false, error: 'BUNDLE_TOO_SMALL', params: { min: BUNDLE_MIN_SGAM } };
    if (amount > p.wallet.sgam) return { ok: false, error: 'INSUFFICIENT_SGAM' };
    // Split at random (each wallet ≥ 10% of the total) — a bundle never looks like one even buy.
    const n = this.rng.int(3, 5);
    const w = Array.from({ length: n }, () => this.rng.range(1, 2.5));
    const sum = w.reduce((a, b) => a + b, 0);
    const parts = w.map((x) => (amount * BigInt(Math.round((x / sum) * 1e6))) / 1_000_000n);
    parts[n - 1] += amount - parts.reduce((a, b) => a + b, 0n);
    // The whole bundle must give at least minOut: check on a dry run before committing anything.
    let dry = this.market.state, out = 0n;
    for (const part of parts) {
      const q = quoteBuy(dry, this.market.cfg, part);
      if (!q.ok) return { ok: false, error: q.error };
      out += q.quote.amountOut; dry = q.quote.next;
    }
    if (out < minOut) return { ok: false, error: 'SLIPPAGE_EXCEEDED' };
    const aliases = parts.map(() => fakeShortAddress(this.rng));
    const weights: bigint[] = [];
    let got = 0n;
    parts.forEach((part, i) => {
      const r = this.execTrade(p, 'buy', part, 0n, 'BUNDLE', undefined, aliases[i]);
      const c = r.ok ? r.quote.amountOut : 0n;
      weights.push(c); got += c;
    });
    p.bundle = { aliases, weights, coin: got, dumped: false, dumpedAt: null };
    this.pushFeed('EVENT', 'bundleBuy', { n, sgam: Math.round(toNum(amount)), symbol: this.coin.symbol }, 'warn');
    return { ok: true, data: { wallets: n, coin: got.toString() } };
  }

  /**
   * Rug: dump the whole bundle from all its wallets in the same instant, through the curve.
   * Whether the coin dies is up to the market: a dump that is big for the market cap crashes the
   * price, buyers stop, and a scam dev pulls (fate.ts CRASH). Then this player rugged the coin.
   */
  playerRug(userId: string, req: { clientId: string }): Ack<{ sgam: string }> {
    const p = this.byUser(userId);
    if (!p) return { ok: false, error: 'NOT_IN_ROUND' };
    const cached = p.recentRequests.get(req.clientId);
    if (cached) return cached as Ack<{ sgam: string }>;
    const res = this.doRug(p, Date.now());
    rememberRequest(p, req.clientId, res);
    return res;
  }

  private doRug(p: Participant, now: number): Ack<{ sgam: string }> {
    if (this.status !== 'LIVE' || !this.market.open) return { ok: false, error: 'MARKET_CLOSED' };
    if (p.status !== 'ALIVE') return { ok: false, error: 'ELIMINATED' };
    const b = p.bundle;
    if (!b || b.dumped) return { ok: false, error: 'NO_BUNDLE' };
    const total = b.coin < p.wallet.coin ? b.coin : p.wallet.coin; // coins already sold normally are gone
    if (total <= 0n) return { ok: false, error: 'NO_BUNDLE' };
    const wsum = b.weights.reduce((a, c) => a + c, 0n) || 1n;
    let left = total, sgam = 0n;
    b.aliases.forEach((alias, i) => {
      const part = i === b.aliases.length - 1 ? left : (total * b.weights[i]) / wsum;
      left -= part;
      if (part <= 0n) return;
      const r = this.execTrade(p, 'sell', part, 0n, 'BUNDLE', undefined, alias);
      if (r.ok) sgam += r.trade.sgam;
    });
    b.dumped = true; b.dumpedAt = now; b.coin = 0n;
    this.addEffect('PANIC_SELLING', now);
    this.pushFeed('EVENT', 'bundleSell', { n: b.aliases.length, sgam: Math.round(toNum(sgam)), symbol: this.coin.symbol }, 'bad');
    this.alert('BUNDLE', { n: b.aliases.length, symbol: this.coin.symbol });
    this.persist.event('MARKET_EVENT', 'PLAYER_RUG', '', now, p.id, { sgam: sgam.toString() });
    return { ok: true, data: { sgam: sgam.toString() } };
  }

  /** Who gets the blame when the coin dies: a player whose bundle dump came just before, else the dev. */
  private rugCredit(now: number): string | null {
    let best: Participant | null = null;
    for (const p of this.users) {
      const at = p.bundle?.dumpedAt;
      if (at != null && now - at <= RUG_CREDIT_MS && (!best || at > best.bundle!.dumpedAt!)) best = p;
    }
    return best?.name ?? this.dev?.name ?? null;
  }

  afterTrade(p: Participant, t: Trade) {
    p.tradeCount++;
    p.volume += t.sgam;
    if (t.side === 'buy' && t.sgam > p.maxBuy) p.maxBuy = t.sgam;
    if (t.side === 'sell') {
      p.everSold = true;
      if (t.realizedPnl !== null) {
        if (t.realizedPnl > p.bestTrade) p.bestTrade = t.realizedPnl;
        if (t.realizedPnl < p.worstTrade) p.worstTrade = t.realizedPnl;
      }
    }
    const wire = views.tradeWire(this, t);
    if (!p.isBot) { p.trades.push(views.ownTradeWire(this, t)); if (p.trades.length > 200) p.trades.shift(); }
    if (p.bundle && p.bundle.coin > p.wallet.coin) p.bundle.coin = p.wallet.coin; // a normal sell can eat into the bundle
    this.persist.trade(t);
    this.pendingTrades.push(wire);
    this.markDirty(p.id);
  }

  valueOf(p: Participant): bigint { return p.wallet.sgam + this.market.valueOf(p.wallet.coin); }
  /** The share everyone can see: a player's bundle hides in anonymous wallets. */
  publicShare(p: Participant): number {
    const c = this.market.circulating, own = p.wallet.coin - (p.bundle?.coin ?? 0n);
    return c > 0n && own > 0n ? Number((own * 1_000_000n) / c) / 1_000_000 : 0;
  }
  supplyShare(p: Participant): number {
    const c = this.market.circulating;
    return c > 0n ? Number((p.wallet.coin * 1_000_000n) / c) / 1_000_000 : 0;
  }
  /** Round performance in % of the wallet brought in — the per-round ranking key. */
  pnlPct(p: Participant): number {
    const start = p.wallet.startingSgam;
    return start > 0n ? Number(((this.valueOf(p) - start) * 1_000_000n) / start) / 1_000_000 : 0;
  }

  // ───────────────────────────── ranking ─────────────────────────────

  /** Rank by % gain on the wallet brought in, so a 10 SGAM wallet and a 1M SGAM wallet compete fairly. */
  recomputeRanking() {
    const rows = this.competitors.map((p) => ({ p, pct: this.pnlPct(p), v: this.valueOf(p) }));
    rows.sort((a, b) => b.pct - a.pct || (b.v > a.v ? 1 : b.v < a.v ? -1 : 0));
    this.ranked = rows.map((r) => r.p);
    this.rankOf = new Map(this.ranked.map((p, i) => [p.id, i + 1]));
  }
  rank(p: Participant): number { return this.rankOf.get(p.id) ?? this.ranked.length + 1; }
  get top(): Participant[] { return this.ranked.slice(0, TOP_N); }

  // ───────────────────────────── survival gas ─────────────────────────────

  /** Gas for one wallet: entry wallet × 0.05% × level. The level rises every interval. */
  gasFor(p: Participant): bigint {
    return (p.wallet.startingSgam * BigInt(this.rules.gasBpsPerLevel) * BigInt(Math.max(1, this.gasLevel))) / 10_000n;
  }

  private runGas(now: number) {
    if (!this.nextGasAt || now < this.nextGasAt || !this.startedAt) return;
    for (const p of this.alive) {
      const amount = this.gasFor(p);
      if (p.wallet.sgam < amount) {
        // Not enough SGAM: force-sell just enough coin through the curve.
        const r = this.market.sellForSgam(p.id, p.wallet, amount - p.wallet.sgam, now);
        if (r?.ok) this.afterTrade(p, r.trade);
      }
      const paid = debitSgam(p.wallet, amount);
      p.wallet.gasPaid += paid;
      this.gasBurned += paid;
      this.markDirty(p.id);
    }
    this.pushFeed('GAS', 'gas', { level: this.gasLevel, pct: (this.rules.gasBpsPerLevel * this.gasLevel) / 100 }, 'warn');
    this.gasLevel++;
    this.nextGasAt = now + this.rules.gasIntervalSec * 1000;
  }

  // ───────────────────────────── elimination ─────────────────────────────

  /** A wallet that falls under the minimum balance is REKT for the rest of the round. */
  private checkEliminations(now: number) {
    const min = units(this.rules.minBalance);
    for (const p of this.alive) {
      if (this.valueOf(p) >= min) continue;
      if (p.wallet.coin > 0n) { const r = this.market.sell(p.id, p.wallet, p.wallet.coin, 0n, 'FORCED', now); if (r.ok) this.afterTrade(p, r.trade); }
      p.status = 'ELIMINATED';
      p.eliminatedAt = now;
      if (!p.isBot || this.competitors.length < 200) this.pushFeed('ELIMINATION', 'rekt', { name: p.name, min: this.rules.minBalance }, 'bad');
      this.persist.event('ELIMINATION', p.name, '', now, p.id);
      this.markDirty(p.id);
    }
  }

  // ───────────────────────────── AI ─────────────────────────────

  sentiment(now: number): Sentiment {
    const s: Sentiment = { buy: 0, sell: 0, hold: 0, news: 0 };
    for (const e of this.effects) { s.buy += e.buy; s.sell += e.sell; s.hold += e.hold; }
    for (const n of this.news.values()) {
      const age = now - n.ts;
      if (age > 20_000) continue;
      const weight = n.factCheck === 'FAKE' ? -0.3 : 1; // debunked news backfires
      s.news += n.tone * weight * 0.5 * (1 - age / 20_000);
    }
    const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
    return { buy: clamp(s.buy, 0, 1), sell: clamp(s.sell, 0, 1), hold: clamp(s.hold, 0, 1), news: clamp(s.news, -1, 1) };
  }

  elapsedFrac(now: number) {
    if (!this.startedAt || !this.endsAt) return 0;
    return Math.min(1, (now - this.startedAt) / (this.endsAt - this.startedAt));
  }

  private runBots(now: number) {
    const bots = this.alive.filter((p) => p.brain && now >= p.brain.nextAt);
    if (!bots.length) return;
    const ind = this.market.indicators(now);
    const sentiment = this.sentiment(now);
    const elapsedFrac = this.elapsedFrac(now);
    const recentRugBy = this.lastRug && now - this.lastRug.at < 30_000 ? this.lastRug.by : null;
    for (const p of bots) {
      const brain = p.brain!;
      const ctx: BotCtx = {
        now, ind, sentiment, elapsedFrac, w: p.wallet, coinValue: this.market.valueOf(p.wallet.coin), gasReserve: this.gasFor(p) * 3n,
        supplyShare: this.supplyShare(p), recentRugBy: recentRugBy !== p.id ? recentRugBy : null,
        abilityReady: (id) => views.abilityState(this, p, id, now).available,
        alreadyAccused: (id) => p.accused.has(id),
      };
      const a = brain.decide(ctx);
      if (a?.kind === 'buy') this.execTrade(p, 'buy', a.sgam, 0n, 'BOT');
      else if (a?.kind === 'sell') this.execTrade(p, 'sell', a.coin, 0n, 'BOT');
      else if (a?.kind === 'ability') useAbility(this, p, a.id as AbilityId, a.arg);
      brain.schedule(now);
    }
  }

  // ───────────────────────────── market events ─────────────────────────────

  private runEventDirector(now: number) {
    if (now < this.nextEventAt) return;
    this.nextEventAt = now + this.rng.range(25_000, 45_000);
    const ind = this.market.indicators(now);
    const rugBot = this.alive.find((p) => p.brain?.personality === 'SCAMMER' && views.abilityState(this, p, 'RUG_PULL', now).available);
    this.triggerEvent(pickEvent(this.rng, { ind, elapsedFrac: this.elapsedFrac(now), aiRugReady: !!rugBot }), now, rugBot);
  }

  addEffect(type: MarketEventType, now: number): Effect {
    const r = EVENT_RULES[type];
    const e: Effect = { id: randomUUID(), type, startedAt: now, endsAt: now + r.durationMs, buy: r.buy, sell: r.sell, hold: r.hold };
    if (r.durationMs > 0) this.effects.push(e);
    return e;
  }

  triggerEvent(type: MarketEventType, now: number, rugBot?: Participant) {
    const sym = this.coin.symbol;
    switch (type) {
      case 'WHALE_ALERT': {
        const whale = this.npcs('WHALE')[0];
        const ind = this.market.indicators(now);
        const sellIt = whale.wallet.coin > 0n && (ind.fromLow > 0.5 || this.rng.chance(0.35));
        const r = sellIt
          ? this.execTrade(whale, 'sell', (whale.wallet.coin * BigInt(this.rng.int(60, 100))) / 100n, 0n, 'NPC')
          : this.execTrade(whale, 'buy', units(Math.min(Number(whale.wallet.sgam) / 1e6, this.rng.range(3000, 8000)).toFixed(2)), 0n, 'NPC');
        if (r.ok) this.pushFeed('EVENT', sellIt ? 'whaleSell' : 'whaleBuy', { sgam: Math.round(Number(r.trade.sgam) / 1e6), symbol: sym }, sellIt ? 'bad' : 'good');
        break;
      }
      case 'FOMO':
        this.addEffect('FOMO', now);
        this.publishNews(headline(this.rng.pick(SYSTEM_REAL_NEWS.bullish), sym), 1, false, now);
        this.pushFeed('EVENT', 'fomo', { symbol: sym }, 'good');
        break;
      case 'PANIC_SELLING':
        this.addEffect('PANIC_SELLING', now);
        this.pushFeed('EVENT', 'panic', { symbol: sym }, 'bad');
        this.alert('PANIC', { symbol: sym });
        break;
      case 'FAKE_NEWS': {
        const bullish = this.rng.chance(0.5);
        this.publishNews(headline(this.rng.pick(bullish ? SCAM_HEADLINES.bullish : SCAM_HEADLINES.bearish), sym), bullish ? 1 : -1, true, now);
        break;
      }
      case 'DIAMOND_HANDS':
        this.addEffect('DIAMOND_HANDS', now);
        this.pushFeed('EVENT', 'diamond', { symbol: sym }, 'good');
        break;
      case 'MARKET_RECOVERY':
        this.addEffect('MARKET_RECOVERY', now);
        this.publishNews(headline(this.rng.pick(SYSTEM_REAL_NEWS.bullish), sym), 1, false, now);
        this.pushFeed('EVENT', 'recovery', { symbol: sym }, 'good');
        break;
      case 'RUG_PULL':
        if (rugBot) useAbility(this, rugBot, 'RUG_PULL');
        break;
      case 'SHILL_RAID':
        break; // only triggered by the scammer ability
    }
    this.persist.event('MARKET_EVENT', type, '', now);
  }

  publishNews(text: string, tone: 1 | -1, fake: boolean, now: number, authorId?: string): NewsItem {
    const id = randomUUID();
    const feed = this.pushFeed('NEWS', 'news', { headline: text }, tone > 0 ? 'good' : 'bad', id);
    const n: NewsItem = { id, headline: text, tone, fake, ts: now, factCheck: null, feedId: feed.id };
    this.news.set(id, n);
    this.persist.event('NEWS', text, fake ? 'FAKE' : 'REAL', now, authorId ?? null, { tone });
    return n;
  }

  // ───────────────────────────── chat & feed ─────────────────────────────

  sendChat(userId: string, text: string, scope: 'ALL' | 'SCAMMERS'): Ack {
    const p = this.byUser(userId);
    if (!p) return { ok: false, error: 'NOT_IN_ROUND' };
    // eslint-disable-next-line no-control-regex
    // Control characters out, rude words masked (★★★) — the message still goes through.
    const clean = maskText(text.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200));
    if (!clean) return { ok: false, error: 'EMPTY_MESSAGE' };
    if (scope === 'SCAMMERS' && (p.role !== 'SCAMMER' || this.status !== 'LIVE')) return { ok: false, error: 'SCAMMERS_ONLY' };
    const msg: ChatMsg = { id: randomUUID(), ts: Date.now(), playerId: p.id, name: p.status === 'ELIMINATED' ? `💀 ${p.name}` : p.name, color: p.color, text: clean, scope };
    if (scope === 'SCAMMERS') {
      for (const s of this.users.filter((h) => h.role === 'SCAMMER')) this.hooks.emitTo(s.id, 'round:chat', msg);
    } else {
      this.chat.push(msg);
      if (this.chat.length > 200) this.chat.shift();
      this.hooks.emitAll('round:chat', msg);
    }
    if (this.status === 'LIVE') this.persist.chatMsg(p.id, scope, clean, msg.ts);
    return { ok: true };
  }

  pushFeed(kind: FeedKind, key: string, params: FeedParams, tone: Tone, newsId?: string): FeedItem {
    const item: FeedItem = { id: randomUUID(), ts: Date.now(), kind, key, params, tone, newsId, factCheck: newsId ? null : undefined };
    this.feed.push(item);
    if (this.feed.length > 300) this.feed.shift();
    this.hooks.emitAll('round:feed', item);
    return item;
  }

  /** Flash a signal on every screen (rug pull, panic, scam exposed, fake news). Never blocks trading. */
  alert(kind: AlertKind, params: FeedParams = {}) { this.hooks.emitAll('round:alert', { kind, ts: Date.now(), params }); }

  /** Re-broadcast an updated feed item (e.g. fact-check verdict attached). */
  updateFeed(item: FeedItem) { this.hooks.emitAll('round:feed', item); }

  // ───────────────────────────── end ─────────────────────────────

  /** The bell: redeem every coin pro-rata, rank everyone, hand results to the loop. */
  end(now = Date.now()) {
    if (this.status !== 'LIVE') return;
    this.flushTrades();
    this.status = 'ENDED';
    const holders = [...this.participants.values()].map((p) => ({ id: p.id, w: p.wallet }));
    const s = this.market.settle(holders);
    for (const [pid, { pnl }] of s.payouts) {
      const p = this.participants.get(pid)!;
      if (pnl > p.bestTrade) p.bestTrade = pnl;
      if (pnl < p.worstTrade) p.worstTrade = pnl;
    }
    this.recomputeRanking();
    const rankings = views.rankings(this);
    for (const row of rankings) {
      const p = this.participants.get(row.participantId)!;
      if (!p.isBot) { const r = computeRewards(this, p, row.rank); row.xpGained = r.xp; row.achievements = r.achievements; }
    }
    this.finalRankings = rankings;
    this.results = {
      endedAt: now, coin: this.coin, winnerName: rankings[0]?.name ?? null, rankings: rankings.slice(0, 100), players: rankings.length,
      settlement: { reserve: s.reserve.toString(), holders: s.payouts.size, perCoin: s.held > 0n ? Number(s.reserve) / Number(s.held) : 0 },
      stats: {
        totalTrades: this.market.trades.length, totalVolume: this.market.volume.toString(), finalPrice: this.market.price,
        peakPrice: this.market.matchHigh, lowPrice: this.market.matchLow, rugPulls: this.rugPulls, scammersExposed: this.scammersExposed,
        durationMs: now - (this.startedAt ?? now),
      },
      endReason: this.rugged ? 'RUGGED' : 'BELL',
      finalMarketCap: this.market.marketCap.toString(),
      ruggedBy: this.rugged ? (this.ruggedBy ?? this.dev?.name ?? null) : null,
    };
    this.pushFeed('SYSTEM', this.rugged ? 'endRugged' : 'end', { winner: this.results.winnerName ?? '—', symbol: this.coin.symbol, dev: this.results.ruggedBy ?? '—' }, this.rugged ? 'bad' : 'info');
    this.persist.snapshot(this.market.state, this.market.price, now);
    this.hooks.emitAll('round:ended', { roundId: this.id, results: this.results });
    for (const p of this.users) this.hooks.emitTo(p.id, 'round:me', views.myState(this, p));
    this.hooks.onEnded(this);
  }

  /** The player's own results row (sent individually — the public table only has the top). */
  myResult(p: Participant): RankingRow | null { return this.finalRankings.find((r) => r.participantId === p.id) ?? null; }

  /** Abort (server shutdown): the round is void and no balance is changed. */
  abort() {
    if (this.status === 'ENDED' || this.status === 'ABORTED') return;
    this.status = 'ABORTED';
    this.market.open = false;
    this.hooks.emitAll('round:error', { error: 'ROUND_ABORTED' });
  }

  dispose() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.persist.stop();
  }

  // ───────────────────────────── broadcasting ─────────────────────────────

  markDirty(pid: string) { this.dirty.add(pid); }

  private flushTrades() {
    if (!this.pendingTrades.length) return;
    const trades = this.pendingTrades;
    this.pendingTrades = [];
    this.hooks.emitAll('round:trades', { roundId: this.id, trades, market: views.marketWire(this) });
  }

  private flushDirty(now: number) {
    const refreshAll = now - this.lastMeRefresh >= ME_REFRESH_MS;
    if (refreshAll) {
      this.lastMeRefresh = now;
      for (const p of this.users) if (p.connected) this.dirty.add(p.id);
    }
    for (const pid of this.dirty) {
      const p = this.participants.get(pid);
      if (p && !p.isBot) this.hooks.emitTo(pid, 'round:me', views.myState(this, p));
    }
    this.dirty.clear();
  }

  broadcastTick(now = Date.now()) { this.hooks.emitAll('round:tick', this.tickData(now)); }

  counts(): RoundCounts {
    let humans = 0, agents = 0, bots = 0, alive = 0, online = 0;
    for (const p of this.competitors) {
      if (p.kind === 'HUMAN') humans++; else if (p.kind === 'AGENT') agents++; else bots++;
      if (p.status === 'ALIVE') alive++;
      if (!p.isBot && p.connected) online++;
    }
    return { players: humans + agents + bots, alive, humans, agents, bots, online };
  }

  private gasWire() { return { level: this.gasLevel, nextAt: this.status === 'LIVE' ? this.nextGasAt : null, bpsPerLevel: this.rules.gasBpsPerLevel }; }

  tickData(now = Date.now()): RoundTick {
    return {
      roundId: this.id, now, status: this.status, endsAt: this.endsAt, nextRoundAt: this.nextRoundAt, gas: this.gasWire(),
      counts: this.counts(), players: views.publicPlayers(this), market: views.marketWire(this), events: this.activeEvents(),
    };
  }

  activeEvents(): ActiveEvent[] {
    return this.effects.map((e) => ({ id: e.id, type: e.type, startedAt: e.startedAt, endsAt: e.endsAt }));
  }

  /** 1-second candles for the whole round, rebuilt at most once per second (shared by every joiner). */
  candles(now = Date.now()): Candle[] {
    if (!this.startedAt) return [];
    if (this.candleCache && (now - this.candleCache.at < 1000 || this.status !== 'LIVE')) return this.candleCache.candles;
    const points = this.market.trades.map((t) => ({ ts: t.ts, priceBefore: t.priceBefore, priceAfter: t.priceAfter, volume: Number(t.sgam) / 1e6, side: t.side }));
    const end = this.status === 'LIVE' ? now : (this.results?.endedAt ?? now);
    const candles = buildCandles(points, 1, this.startedAt, end, this.market.initialPrice);
    this.candleCache = { at: now, candles };
    return candles;
  }

  snapshotFor(viewerId: string | null): RoundSnapshot {
    const now = Date.now();
    const viewer = viewerId ? this.participants.get(viewerId) : undefined;
    const results = this.results && viewer ? { ...this.results, mine: this.myResult(viewer) } : this.results;
    return {
      id: this.id, number: this.number, status: this.status, rules: this.rules, now,
      startedAt: this.startedAt, endsAt: this.endsAt, nextRoundAt: this.nextRoundAt, gas: this.gasWire(), counts: this.counts(),
      players: views.publicPlayers(this), market: views.marketWire(this),
      trades: this.market.trades.slice(-200).map((t) => views.tradeWire(this, t)),
      candles: this.candles(now), feed: this.feed.slice(-100), chat: this.chat.slice(-100), events: this.activeEvents(),
      me: viewer ? views.myState(this, viewer) : null, results,
      dev: this.dev, ruggers: Object.fromEntries(this.ruggers),
    };
  }
}
