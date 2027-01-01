/**
 * GameLoop — the ONE global game.
 *
 * Runs forever: open a round with a freshly minted coin → 15 minutes of trading → the bell
 * (settlement + results) → a short results break → next round. Players and agents join the
 * live round at any time with their persistent SGAM balance; spectators watch the same room.
 *
 * Socket rooms:  game      everyone signed in (public round data, serialised once)
 *                p:<pid>   one participant's private state
 *                u:<uid>   all sockets of one user (multi-tab, reconnects)
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'socket.io';
import { prisma } from '../db';
import { refillIfBroke } from './refill';
import { config, rules } from '../config';
import { units } from '../../shared/units';
import { DEFAULT_CURVE, type CurveConfig } from '../../shared/curve';
import type { Ack, GameRules, RoundSnapshot } from '../../shared/types';
import { Match, MatchOptions } from './match';
import { mintCoin } from './coinName';
import { Rng } from './rng';
import { saveRoundResults } from './progression';

export const GAME_ROOM = 'game';

/** Minimum virtual SGAM depth of a round's curve (env MIN_CURVE_DEPTH). */
export const MIN_DEPTH = units(config.minCurveDepth);

/**
 * Curve depth for a new coin. Max supply is always 1 000 000 000; what scales is the virtual
 * SGAM reserve (the starting depth). A curve that is too thin for the crowd would swing 25% on
 * one order and sell out its whole supply in seconds; too deep and nothing moves. So the depth
 * is half of the SGAM that played the previous round (at least MIN_DEPTH, and at least what
 * the AI traders alone bring). See docs/bonding-curve.md.
 */
export function curveForRound(lastLiquidity: bigint, bots: number, startingBalance: number, feeBps = DEFAULT_CURVE.feeBps): CurveConfig {
  const botMoney = units(startingBalance) * BigInt(bots);
  let depth = lastLiquidity / 2n;
  if (depth < botMoney) depth = botMoney;
  if (depth < MIN_DEPTH) depth = MIN_DEPTH;
  return { ...DEFAULT_CURVE, feeBps, initialVirtualSgam: depth };
}

export class GameLoop {
  current: Match | null = null;
  private nextTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  private recentSymbols: string[] = [];
  private roundNumber = 0;
  private endListeners: ((m: Match) => void)[] = [];
  /** SGAM that entered the previous round (all wallets) — sizes the next coin's curve. */
  private lastLiquidity = 0n;
  /** devs who rugged a coin: name → coins rugged (loaded at boot, updated at every rug) */
  private ruggers = new Map<string, number>();

  constructor(private io: Server, readonly gameRules: GameRules = rules, private overrides: Partial<MatchOptions> = {}) {}

  onRoundEnded(fn: (m: Match) => void) { this.endListeners.push(fn); }

  /** A crash/restart loses in-memory state: an unfinished round is void (balances were never touched). */
  async boot() {
    const r = await prisma.match.updateMany({ where: { status: { in: ['STARTING', 'LIVE'] } }, data: { status: 'ABORTED', endedAt: new Date() } });
    if (r.count) console.log(`[game] voided ${r.count} unfinished round(s) — balances unchanged`);
    const last = await prisma.match.aggregate({ _max: { number: true } });
    this.roundNumber = last._max.number ?? 0;
    const rugs = await prisma.match.groupBy({ by: ['ruggedBy'], where: { ruggedBy: { not: null } }, _count: { _all: true } });
    for (const r of rugs) if (r.ruggedBy) this.ruggers.set(r.ruggedBy, r._count._all);
    await this.startRound();
  }

  private async startRound() {
    if (this.stopped) return;
    const id = randomUUID();
    const number = ++this.roundNumber;
    const seed = Math.floor(Math.random() * 2 ** 31);
    const coin = mintCoin(new Rng(seed ^ 0x5eed), this.recentSymbols);
    this.recentSymbols = [...this.recentSymbols.slice(-9), coin.symbol];
    const curve = curveForRound(this.lastLiquidity, config.botCount, this.gameRules.startingBalance, this.gameRules.feeBps);
    const m = new Match({
      id, number, coin, seed, curve, rules: this.gameRules, botCount: config.botCount, difficulty: config.difficulty, ruggers: new Map(this.ruggers), ...this.overrides,
      hooks: {
        emitAll: (ev, data) => this.io.to(GAME_ROOM).emit(ev, data),
        emitTo: (pid, ev, data) => this.io.to(`p:${pid}`).emit(ev, data),
        onEnded: (mm) => void this.handleEnded(mm),
      },
    });
    try {
      await prisma.match.create({
        data: {
          id, number, status: 'LIVE', coinName: coin.name, coinSymbol: coin.symbol, seed, initialPrice: m.market.initialPrice, startedAt: new Date(),
          curveConfig: JSON.parse(JSON.stringify(m.curve, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))),
        },
      });
    } catch (e) {
      console.error('[game] could not create round, retrying in 5s', e);
      m.dispose();
      this.roundNumber--;
      this.nextTimer = setTimeout(() => void this.startRound(), 5000);
      return;
    }
    const previous = this.current;
    this.current = m;
    m.open();
    previous?.dispose();
    console.log(`[game] round #${number} open — ${coin.name} ($${coin.symbol}), ${config.botCount} AI traders`);
    // Everyone watching gets the new round; players re-join it from the client.
    for (const s of await this.io.in(GAME_ROOM).fetchSockets()) s.emit('round:new', { roundId: m.id });
  }

  private async handleEnded(m: Match) {
    const next = Date.now() + this.gameRules.breakSec * 1000;
    m.nextRoundAt = next;
    m.broadcastTick();
    const rugger = m.results?.ruggedBy;
    if (rugger) this.ruggers.set(rugger, (this.ruggers.get(rugger) ?? 0) + 1);
    this.lastLiquidity = m.competitors.reduce((a, p) => a + p.wallet.startingSgam, 0n);
    // Results (and balances) are saved before the next round opens, so a player's next
    // entry always sees their settled balance.
    try { await saveRoundResults(m); } catch (e) { console.error(`[game] failed to save round #${m.number}`, e); }
    finally { m.saved = true; }
    for (const fn of this.endListeners) { try { fn(m); } catch (e) { console.error(e); } }
    m.persist.stop();
    if (this.stopped) return;
    this.nextTimer = setTimeout(() => void this.startRound(), Math.max(0, next - Date.now()));
  }

  // ───────────── players ─────────────

  /** Subscribe a socket's user to the game room (+ their private room if seated). */
  attach(userId: string) {
    const m = this.current;
    this.io.in(`u:${userId}`).socketsJoin(GAME_ROOM);
    const p = m?.byUser(userId);
    if (m && p) { this.io.in(`u:${userId}`).socketsJoin(`p:${p.id}`); p.connected = true; }
  }

  /** Enter the live round with the persistent balance. */
  async join(userId: string): Promise<Ack<RoundSnapshot>> {
    const m = this.current;
    if (!m || m.status !== 'LIVE') return { ok: false, error: 'ROUND_NOT_LIVE' };
    const existing = m.byUser(userId);
    if (existing) { this.attach(userId); return { ok: true, data: m.snapshotFor(existing.id) }; }
    // A wallet under 10 SGAM gets a fresh 10,000 before entering (refill.ts) — nobody is locked out.
    await refillIfBroke(prisma, userId);
    const u = await prisma.user.findUnique({ where: { id: userId } });
    if (!u) return { ok: false, error: 'UNAUTHENTICATED' };
    if (m !== this.current) return { ok: false, error: 'ROUND_NOT_LIVE' }; // round changed while we read the balance
    const r = m.addHuman({
      userId: u.id, name: u.displayName, color: u.avatarColor, avatar: u.avatar, level: u.level, walletAddress: u.walletAddress, isAgent: u.isAgent, balance: u.balance,
    });
    if (!r.ok) return r;
    this.attach(userId);
    return { ok: true, data: m.snapshotFor(r.data!.id) };
  }

  /** What a viewer sees: the live round (or the results break), seated or not. */
  view(userId: string): RoundSnapshot | null {
    const m = this.current;
    if (!m) return null;
    const p = m.byUser(userId);
    return m.snapshotFor(p?.id ?? null);
  }

  setConnected(userId: string, connected: boolean) { this.current?.setConnected(userId, connected); }

  /** True while the user's money is inside the live round. */
  isPlaying(userId: string): boolean {
    const m = this.current;
    return !!m && m.status === 'LIVE' && !!m.byUser(userId);
  }

  /** True from joining until the round's results are saved: the user's account must not change meanwhile. */
  hasOpenSeat(userId: string): boolean {
    const m = this.current;
    return !!m && !!m.byUser(userId) && (m.status === 'LIVE' || (m.status === 'ENDED' && !m.saved));
  }

  get minBalance() { return units(this.gameRules.minBalance); }

  async shutdown() {
    this.stopped = true;
    if (this.nextTimer) clearTimeout(this.nextTimer);
    const m = this.current;
    if (!m) return;
    const live = m.status === 'LIVE';
    m.abort();
    await m.persist.flush().catch(() => {});
    m.dispose();
    if (live) await prisma.match.update({ where: { id: m.id }, data: { status: 'ABORTED', endedAt: new Date() } }).catch(() => {});
  }
}
