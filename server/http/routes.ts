/**
 * REST API. Real-time gameplay goes over Socket.IO (server/socket.ts); this covers
 * wallet sign-in, the persistent SGAM wallet (relief grant), profiles, the global wealth
 * ranking, round history and chart history.
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { config, rules } from '../config';
import { limits } from '../rateLimit';
import { createChallenge, isValidSolanaAddress, verifyAndLogin, signSession, verifySession, bearerToken } from '../auth/siws';
import { buildCandles } from '../../shared/candles';
import { isClean } from '../../shared/moderation';
import { units } from '../../shared/units';
import type { UserPublic } from '../../shared/types';
import type { GameLoop } from '../game/loop';
import { AVATARS } from '../../shared/avatars';
import { refillIfBroke } from '../game/refill';
import type { User } from '../generated/prisma/client';

type AuthedRequest = Request & { userId?: string };


export const userPublic = (u: User): UserPublic => ({
  id: u.id, walletAddress: u.walletAddress, displayName: u.displayName, avatarColor: u.avatarColor, avatar: u.avatar, xp: u.xp, level: u.level,
  isAgent: u.isAgent, balance: u.balance.toString(),
});

export function apiRouter(game: GameLoop): Router {
  const r = Router();

  // Per-IP rate limit for every API call
  r.use((req, res, next) => {
    if (!limits.http.take(`ip:${req.ip}`)) return res.status(429).json({ error: 'RATE_LIMITED' });
    next();
  });

  /** Session from `Authorization: Bearer <token>` — browsers and agents alike. SGAMMER sets no cookies. */
  const sessionUser = (req: Request) => verifySession(bearerToken(req.headers.authorization));
  const auth = (req: AuthedRequest, res: Response, next: NextFunction) => {
    const userId = sessionUser(req);
    if (!userId) return res.status(401).json({ error: 'UNAUTHENTICATED' });
    req.userId = userId;
    next();
  };

  r.get('/health', (_req, res) => res.json({ ok: true, time: Date.now() }));

  /** Public summary of the one game (landing page, status checks, agents). */
  r.get('/game', (_req, res) => {
    const m = game.current;
    if (!m) return res.json({ round: null, rules });
    res.json({
      rules,
      round: {
        id: m.id, number: m.number, status: m.status, coin: m.coin, startedAt: m.startedAt, endsAt: m.endsAt, nextRoundAt: m.nextRoundAt,
        price: m.market.price, marketCap: m.market.marketCap.toString(), counts: m.counts(),
      },
    });
  });

  // ── Sign-In With Solana (humans and agents) ──
  r.post('/auth/challenge', async (req, res) => {
    if (!limits.auth.take(`auth:${req.ip}`)) return res.status(429).json({ error: 'RATE_LIMITED' });
    const address = req.body?.address;
    if (!isValidSolanaAddress(address)) return res.status(400).json({ error: 'Invalid Solana address' });
    const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? 'sgammer').split(',')[0].trim();
    const proto = String(req.headers['x-forwarded-proto'] ?? req.protocol).split(',')[0].trim();
    const { nonce, message } = await createChallenge(address, host, `${proto}://${host}`);
    res.json({ nonce, message });
  });

  const verifySchema = z.object({
    address: z.string(), nonce: z.string().regex(/^[0-9a-f]{32}$/), signature: z.string().min(64).max(100),
    /** set by automated trading agents — they are labelled AGENT in every round */
    agent: z.boolean().optional(),
  });
  r.post('/auth/verify', async (req, res) => {
    if (!limits.auth.take(`auth:${req.ip}`)) return res.status(429).json({ error: 'RATE_LIMITED' });
    const p = verifySchema.safeParse(req.body);
    if (!p.success || !isValidSolanaAddress(p.data.address)) return res.status(400).json({ error: 'INVALID_REQUEST' });
    try {
      const user = await verifyAndLogin(p.data.address, p.data.nonce, p.data.signature, { agent: p.data.agent });
      // No cookie: the browser keeps the token itself (localStorage) and sends it as a Bearer header.
      res.json({ user: userPublic(user), token: signSession(user.id) });
    } catch (e) {
      res.status(401).json({ error: (e as Error).message });
    }
  });

  /** Sessions are stateless tokens held by the client; signing out is forgetting the token. Kept for old clients. */
  r.post('/auth/logout', (_req, res) => { res.json({ ok: true }); });

  /** Current session. Returns { user: null } when signed out (not an error — the app asks on every load). */
  r.get('/auth/me', async (req, res) => {
    const userId = sessionUser(req);
    const u = userId ? await prisma.user.findUnique({ where: { id: userId } }) : null;
    res.json({ user: u ? userPublic(u) : null, playing: u ? game.isPlaying(u.id) : false });
  });

  // ── persistent wallet ──
  /** Refill on request: under 10 SGAM → back to 10,000 (it also happens automatically; see refill.ts). */
  r.post('/wallet/relief', auth, async (req: AuthedRequest, res) => {
    const done = await refillIfBroke(prisma, req.userId!);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: req.userId! } });
    if (!done) return res.status(409).json({ error: 'RELIEF_NOT_NEEDED', user: userPublic(u) });
    res.json({ user: userPublic(u) });
  });

  // ── profile ──
  const profileSchema = z.object({
    displayName: z.string().trim().min(3).max(20).regex(/^[\w .-]+$/, 'Letters, numbers, space, _ . - only').optional(),
    avatarColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    avatar: z.enum(AVATARS).optional(),
  });
  r.patch('/profile', auth, async (req: AuthedRequest, res) => {
    const p = profileSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: p.error.issues[0]?.message ?? 'Invalid profile' });
    // Names are shown to everyone: no adult words, slurs or swearing.
    if (p.data.displayName && !isClean(p.data.displayName)) return res.status(400).json({ error: 'NAME_NOT_ALLOWED' });
    const u = await prisma.user.update({ where: { id: req.userId! }, data: p.data });
    res.json({ user: userPublic(u) });
  });

  /**
   * Delete my account — no e-mail, no support ticket. Removes the account, its stats,
   * achievements and round-chat messages. Finished rounds keep their trades (every chart and
   * every other player's result depends on them) but the seats are anonymised: no user link,
   * no name. Refused while your SGAM is inside the live round.
   */
  r.delete('/profile', auth, async (req: AuthedRequest, res) => {
    const userId = req.userId!;
    if (game.hasOpenSeat(userId)) return res.status(409).json({ error: 'IN_ROUND' });
    const u = await prisma.user.findUnique({ where: { id: userId } });
    if (!u) return res.json({ ok: true });
    const seats = await prisma.matchParticipant.findMany({ where: { userId }, select: { id: true } });
    const ids = seats.map((x) => x.id);
    await prisma.$transaction([
      prisma.chatMessage.deleteMany({ where: { participantId: { in: ids } } }),
      prisma.matchParticipant.updateMany({ where: { userId }, data: { userId: null, name: '—' } }),
      prisma.authNonce.deleteMany({ where: { address: u.walletAddress } }),
      prisma.user.delete({ where: { id: userId } }), // cascades to stats and achievements
    ]);
    res.json({ ok: true });
  });

  r.get('/profile/:id', auth, async (req, res) => {
    const id = String(req.params.id);
    const u = await prisma.user.findUnique({ where: { id }, include: { stats: true, achievements: { orderBy: { unlockedAt: 'desc' } } } });
    if (!u) return res.status(404).json({ error: 'Player not found' });
    const recent = await prisma.matchParticipant.findMany({
      where: { userId: id, match: { status: 'ENDED' } }, orderBy: { joinedAt: 'desc' }, take: 20,
      include: { match: { select: { id: true, number: true, coinName: true, coinSymbol: true, endedAt: true, winnerName: true, playerCount: true } }, wallet: true },
    });
    const wealthRank = (await prisma.user.count({ where: { balance: { gt: u.balance } } })) + 1;
    res.json({
      user: userPublic(u), wealthRank, stats: u.stats, achievements: u.achievements.map((a) => ({ code: a.code, unlockedAt: a.unlockedAt })),
      recent: recent.map((p) => ({
        roundId: p.match.id, number: p.match.number, coin: { name: p.match.coinName, symbol: p.match.coinSymbol }, endedAt: p.match.endedAt,
        rank: p.rank, players: p.match.playerCount, role: p.role, status: p.status,
        finalValue: p.wallet?.finalValue ?? null, startingSgam: p.wallet?.startingSgam ?? null, xpGained: p.xpGained, winnerName: p.match.winnerName,
      })),
    });
  });

  // ── rankings ──
  /** Global ranking. Default: wealth (persistent SGAM balance). Also by XP, round wins, lifetime profit. */
  r.get('/leaderboard', auth, async (req: AuthedRequest, res) => {
    const sort = String(req.query.sort ?? 'wealth');
    const users = await prisma.user.findMany({
      include: { stats: true }, take: 100,
      orderBy: sort === 'wins' ? { stats: { wins: 'desc' } } : sort === 'profit' ? { stats: { totalProfit: 'desc' } } : sort === 'xp' ? { xp: 'desc' } : { balance: 'desc' },
    });
    const me = await prisma.user.findUnique({ where: { id: req.userId! } });
    const myRank = me ? (await prisma.user.count({ where: { balance: { gt: me.balance } } })) + 1 : null;
    res.json({
      total: await prisma.user.count(),
      myRank,
      rows: users.map((u, i) => ({
        rank: i + 1, ...userPublic(u),
        matchesPlayed: u.stats?.matchesPlayed ?? 0, wins: u.stats?.wins ?? 0,
        winRate: u.stats?.matchesPlayed ? u.stats.wins / u.stats.matchesPlayed : 0,
        totalProfit: u.stats?.totalProfit ?? 0n, totalLoss: u.stats?.totalLoss ?? 0n, bestTrade: u.stats?.bestTrade ?? 0n,
      })),
    });
  });

  // ── round history ──
  r.get('/rounds', auth, async (_req, res) => {
    const rounds = await prisma.match.findMany({
      where: { status: 'ENDED' }, orderBy: { number: 'desc' }, take: 30,
      select: { id: true, number: true, coinName: true, coinSymbol: true, endedAt: true, winnerName: true, playerCount: true, finalPrice: true, totalVolume: true, initialPrice: true, rugged: true, ruggedBy: true },
    });
    res.json({ rounds });
  });

  r.get('/rounds/:id', auth, async (req, res) => {
    const m = await prisma.match.findUnique({ where: { id: String(req.params.id) } });
    if (!m) return res.status(404).json({ error: 'Round not found' });
    const ended = m.status === 'ENDED';
    const participants = await prisma.matchParticipant.findMany({
      // NB: `not` alone would also drop NULL personalities (every human and agent)
      where: { matchId: m.id, OR: [{ personality: null }, { NOT: { personality: { startsWith: 'NPC_' } } }] }, orderBy: { rank: 'asc' }, take: 200, include: { wallet: true },
    });
    res.json({
      // The seed drives the AI and the coin's secret fate (when it gets rugged): never reveal it before the end.
      round: ended ? m : { ...m, seed: null, rugged: null, ruggedBy: null },
      participants: participants.map((p) => ({
        id: p.id, name: p.name, kind: p.kind, personality: p.personality, rank: p.rank, status: p.status,
        role: ended ? p.role : null, exposed: p.exposed, xpGained: p.xpGained, userId: p.userId,
        finalValue: p.wallet?.finalValue ?? null, startingSgam: p.wallet?.startingSgam ?? null, realizedPnl: ended ? p.wallet?.realizedPnl ?? null : null,
      })),
    });
  });

  /** Candles rebuilt from the persisted trade log — proves chart history is reconstructable. */
  r.get('/rounds/:id/candles', auth, async (req, res) => {
    const interval = [1, 5, 15, 60, 300].includes(Number(req.query.interval)) ? Number(req.query.interval) : 5;
    const m = await prisma.match.findUnique({ where: { id: String(req.params.id) } });
    if (!m || !m.startedAt) return res.status(404).json({ error: 'Round not found' });
    const trades = await prisma.trade.findMany({ where: { matchId: m.id }, orderBy: { seq: 'asc' } });
    const points = trades.map((t) => ({ ts: t.ts.getTime(), priceBefore: t.priceBefore, priceAfter: t.priceAfter, volume: Number(t.sgam) / 1e6, side: t.side as 'buy' | 'sell' }));
    const end = m.endedAt?.getTime() ?? Date.now();
    res.json({ interval, candles: buildCandles(points, interval, m.startedAt.getTime(), end, m.initialPrice) });
  });

  r.get('/rounds/:id/trades', auth, async (req, res) => {
    const trades = await prisma.trade.findMany({
      where: { matchId: String(req.params.id), match: { status: 'ENDED' } }, orderBy: { seq: 'asc' }, take: 5000,
      include: { participant: { select: { name: true } } },
    });
    res.json({ trades: trades.map((t) => ({ ...t, actorName: t.participant.name, participant: undefined })) });
  });

  return r;
}
