/**
 * SGAMMER server entry point: Express (REST) + Socket.IO (real-time) on one port.
 * In production it also serves the built client from /dist.
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import express from 'express';
import { Server } from 'socket.io';
import { config } from './config';
import { prisma } from './db';
import { apiRouter } from './http/routes';
import { registerSockets } from './socket';
import { GameLoop } from './game/loop';
import { testHooks } from './http/testHooks';

async function main() {
  const app = express();
  if (config.trustProxy) app.set('trust proxy', 1);
  app.disable('x-powered-by');
  // BigInt amounts are serialised as decimal strings
  app.set('json replacer', (_k: string, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
  app.use(express.json({ limit: '16kb' }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });

  const http = createServer(app);
  const io = new Server(http, { path: '/socket.io', serveClient: false, pingInterval: 10_000, pingTimeout: 8_000, maxHttpBufferSize: 16_384 });

  // The one global game: a new 15-minute round with a fresh coin, forever.
  const game = new GameLoop(io);

  if (process.env.TEST_HOOKS === '1' && !config.isProd) { app.use('/api/test', testHooks(game)); console.log('[sgammer] TEST HOOKS ENABLED'); }
  app.use('/api', apiRouter(game));
  registerSockets(io, game);

  const dist = resolve(process.cwd(), 'dist');
  if (existsSync(dist)) {
    // The built assets use relative URLs; <base href> and the meta tag tell the page which folder it runs in
    // (BASE_PATH, e.g. /staging behind the proxy), so one build works at / and in a folder.
    const base = config.basePath;
    const page = readFileSync(resolve(dist, 'index.html'), 'utf8')
      .replace('<head>', `<head>\n    <base href="${base}/" />\n    <meta name="sgammer-base" content="${base}" />`);
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api|socket\.io).*/, (_req, res) => { res.type('html').setHeader('Cache-Control', 'no-cache'); res.send(page); });
  }

  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[http]', err);
    res.status(500).json({ error: 'Server error' });
  });

  http.listen(config.port, () => console.log(`[sgammer] server listening on :${config.port}`));
  await game.boot();

  const shutdown = async (sig: string) => {
    console.log(`[sgammer] ${sig} — shutting down`);
    await game.shutdown();
    io.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((e) => { console.error(e); process.exit(1); });
