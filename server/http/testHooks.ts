/**
 * Test-only endpoints, mounted ONLY when TEST_HOOKS=1 (set by scripts/lib/testServer.ts,
 * never in production). They let end-to-end tests trigger a market event on demand instead
 * of waiting for the random event director. Events and the bell go through the normal code
 * path — no prices are touched directly. The one fixture is `/balance`: it sets the caller's
 * own persistent balance *between* rounds so the relief grant (balance < 10 SGAM) can be tested.
 */
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { verifySession, bearerToken } from '../auth/siws';
import type { GameLoop } from '../game/loop';

export function testHooks(game: GameLoop): Router {
  const r = Router();
  const schema = z.object({ type: z.enum(['PANIC_SELLING', 'FOMO', 'WHALE_ALERT', 'DIAMOND_HANDS']) });
  r.post('/event', (req, res) => {
    const p = schema.safeParse(req.body);
    const m = game.current;
    if (!p.success || !m || m.status !== 'LIVE') return res.status(400).json({ error: 'INVALID_REQUEST' });
    m.triggerEvent(p.data.type, Date.now());
    res.json({ ok: true });
  });
  /** Rug the live coin: rug-risk signal now, bundle dump + liquidity pull after `inMs` (default 4 s). */
  r.post('/rug', (req, res) => {
    const m = game.current;
    if (!m || m.status !== 'LIVE') return res.status(400).json({ error: 'ROUND_NOT_LIVE' });
    const inMs = Math.max(0, Math.min(60_000, Number(req.body?.inMs ?? 4000)));
    m.forceRug(Date.now(), inMs);
    res.json({ ok: true });
  });
  /** End the live round now (tests the bell without waiting). */
  r.post('/end', (_req, res) => {
    const m = game.current;
    if (!m || m.status !== 'LIVE') return res.status(400).json({ error: 'ROUND_NOT_LIVE' });
    m.end();
    res.json({ ok: true });
  });
  /** Fixture: set your own persistent balance (base units). Refused while you are seated in a round. */
  const balSchema = z.object({ balance: z.string().regex(/^\d{1,20}$/) });
  r.post('/balance', async (req, res) => {
    const userId = verifySession(bearerToken(req.headers.authorization));
    const p = balSchema.safeParse(req.body);
    if (!userId || !p.success) return res.status(400).json({ error: 'INVALID_REQUEST' });
    if (game.isPlaying(userId)) return res.status(409).json({ error: 'IN_ROUND' });
    await prisma.user.update({ where: { id: userId }, data: { balance: BigInt(p.data.balance) } });
    res.json({ ok: true });
  });
  /** Load-test metrics: memory, CPU time and event-loop delay of the server process. */
  const loop = monitorEventLoopDelay({ resolution: 10 });
  loop.enable();
  r.get('/metrics', (req, res) => {
    const mem = process.memoryUsage();
    const cpu = process.cpuUsage();
    const ms = (ns: number) => Math.round(ns / 1e4) / 100;
    const out = {
      rssMb: Math.round(mem.rss / 1048576), heapMb: Math.round(mem.heapUsed / 1048576),
      cpuMs: Math.round((cpu.user + cpu.system) / 1000),
      loopDelayMs: { p50: ms(loop.percentile(50)), p99: ms(loop.percentile(99)), max: ms(loop.max) },
      players: game.current?.competitors.length ?? 0,
    };
    if (req.query.reset) loop.reset();
    res.json(out);
  });
  return r;
}
