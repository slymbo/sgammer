/**
 * Socket.IO gateway. Authenticates every connection from the session token (auth.token), validates
 * every payload with zod, rate-limits per user, and forwards to the game loop.
 * Humans (browser) and external agents (scripts/agent.ts) use exactly the same protocol.
 *
 * Client → server            Server → client
 *   game:view                  round:new      a new round opened (re-join it)
 *   game:join                  round:tick     1 Hz public state (top ranking, market, counts)
 *   game:trade                 round:trades   batched trades (every 250 ms) + market
 *   game:bundle / game:rug     (your bundle: buy over 3–5 anonymous wallets / dump it at once)
 *   game:ability               round:me       private state (role, wallet, abilities)
 *   game:chat                  round:feed / round:chat / round:alert / round:ended
 */
import type { Server, Socket } from 'socket.io';
import { z } from 'zod';
import { prisma } from './db';
import { verifySession } from './auth/siws';
import { limits } from './rateLimit';
import type { GameLoop } from './game/loop';
import type { Ack } from '../shared/types';
import { useAbility } from './game/abilityActions';

const tradeSchema = z.object({
  side: z.enum(['buy', 'sell']),
  amount: z.string().regex(/^\d{1,20}$/),
  minOut: z.string().regex(/^\d{1,20}$/),
  clientId: z.string().min(8).max(64),
});
const abilitySchema = z.object({
  id: z.enum(['FAKE_NEWS', 'SHILL_RAID', 'RUG_PULL', 'INVESTIGATE', 'FACT_CHECK', 'ACCUSE']),
  arg: z.string().max(64).optional(),
});
const bundleSchema = z.object({ amount: z.string().regex(/^\d{1,20}$/), minOut: z.string().regex(/^\d{1,20}$/), clientId: z.string().min(8).max(64) });
const rugSchema = z.object({ clientId: z.string().min(8).max(64) });
const chatSchema = z.object({ text: z.string().min(1).max(200), scope: z.enum(['ALL', 'SCAMMERS']).default('ALL') });

type AckFn = (r: Ack<unknown>) => void;

export function registerSockets(io: Server, game: GameLoop) {
  io.use(async (socket, next) => {
    // Browsers and agents pass the session token in auth.token (SGAMMER sets no cookies).
    const token = typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : undefined;
    const userId = verifySession(token);
    if (!userId) return next(new Error('UNAUTHENTICATED'));
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) return next(new Error('UNAUTHENTICATED'));
    socket.data.userId = userId;
    next();
  });

  io.on('connection', (socket: Socket) => {
    const userId: string = socket.data.userId;
    socket.join(`u:${userId}`);
    game.attach(userId);

    socket.on('disconnect', async () => {
      const left = await io.in(`u:${userId}`).fetchSockets();
      if (left.length === 0) game.setConnected(userId, false);
    });

    /** Wrap a handler: rate limit, validate, catch errors, always ack. */
    const on = <T>(event: string, schema: z.ZodType<T> | null, limiter: keyof typeof limits, fn: (data: T) => Promise<Ack<unknown>> | Ack<unknown>) => {
      socket.on(event, async (raw: unknown, ack?: AckFn) => {
        const reply: AckFn = typeof ack === 'function' ? ack : () => {};
        if (!limits[limiter].take(`${limiter}:${userId}`)) return reply({ ok: false, error: 'RATE_LIMITED' });
        let data: T;
        if (schema) {
          const parsed = schema.safeParse(raw ?? {});
          if (!parsed.success) return reply({ ok: false, error: 'INVALID_REQUEST' });
          data = parsed.data;
        } else data = undefined as T;
        try { reply(await fn(data)); } catch (e) {
          console.error(`[socket] ${event} failed`, e);
          reply({ ok: false, error: 'SERVER_ERROR' });
        }
      });
    };

    const seat = () => {
      const m = game.current;
      const p = m?.byUser(userId);
      return m && p ? { m, p } : null;
    };

    on('game:view', null, 'action', () => {
      const snap = game.view(userId);
      return snap ? { ok: true, data: snap } : { ok: false, error: 'ROUND_NOT_LIVE' };
    });
    on('game:join', null, 'action', () => game.join(userId));

    on('game:trade', tradeSchema, 'trade', (req) => {
      const s = seat();
      if (!s) return { ok: false, error: 'NOT_IN_ROUND' };
      return s.m.playerTrade(userId, req);
    });
    on('game:bundle', bundleSchema, 'trade', (req) => {
      const s = seat();
      if (!s) return { ok: false, error: 'NOT_IN_ROUND' };
      return s.m.playerBundle(userId, req);
    });
    on('game:rug', rugSchema, 'trade', (req) => {
      const s = seat();
      if (!s) return { ok: false, error: 'NOT_IN_ROUND' };
      return s.m.playerRug(userId, req);
    });
    on('game:ability', abilitySchema, 'action', ({ id, arg }) => {
      const s = seat();
      if (!s) return { ok: false, error: 'NOT_IN_ROUND' };
      return useAbility(s.m, s.p, id, arg);
    });
    on('game:chat', chatSchema, 'chat', ({ text, scope }) => {
      const m = game.current;
      if (!m) return { ok: false, error: 'NOT_IN_ROUND' };
      return m.sendChat(userId, text, scope);
    });
  });
}
