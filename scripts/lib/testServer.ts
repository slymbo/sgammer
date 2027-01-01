/**
 * Spin up an isolated SGAMMER server for end-to-end tests:
 *   - its own database `sgammer_test` (created + schema pushed on demand), so tests never
 *     touch your dev data or the dev round numbering;
 *   - short rounds (ROUND_SEC / BREAK_SEC) so a whole round can be tested in a minute or two;
 *   - the built client (dist/) served by the same process on http://localhost:<port>.
 *
 * The DDEV database is reached through its published host port (`ddev describe -j`), or set
 * TEST_DATABASE_URL yourself.
 */
import { execSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

export interface TestServer { url: string; dbUrl: string; stop(): Promise<void> }

function ddevDbUrl(name: string): string {
  const d = JSON.parse(execSync('ddev describe -j', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).raw.dbinfo;
  return `postgresql://${d.username}:${d.password}@127.0.0.1:${d.published_port}/${name}`;
}

async function ensureDatabase(url: string) {
  const u = new URL(url);
  const name = u.pathname.slice(1);
  u.pathname = '/postgres';
  const c = new pg.Client({ connectionString: u.toString() });
  await c.connect();
  const r = await c.query('select 1 from pg_database where datname = $1', [name]);
  if (!r.rowCount) await c.query(`create database "${name}"`);
  await c.end();
}

/** Newest mtime under a directory (to decide whether dist/ is stale). */
function newest(dir: string): number {
  let t = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
  }
  return t;
}

export async function startTestServer(opts: { port?: number; roundSec?: number; breakSec?: number; bots?: number; env?: Record<string, string> } = {}): Promise<TestServer> {
  const port = opts.port ?? Number(process.env.TEST_PORT ?? 4100);
  const dbUrl = process.env.TEST_DATABASE_URL ?? ddevDbUrl('sgammer_test');
  await ensureDatabase(dbUrl);
  execSync('npx prisma db push', { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: 'ignore' });
  // Rebuild the client when sources are newer than the build.
  const stale = !existsSync('dist/index.html') || newest('client') > statSync('dist/index.html').mtimeMs || newest('shared') > statSync('dist/index.html').mtimeMs;
  if (stale) { console.log('   building client…'); execSync('npx vite build', { stdio: 'ignore' }); }

  const child: ChildProcess = spawn('node_modules/.bin/tsx', ['server/index.ts'], {
    env: {
      ...process.env, DATABASE_URL: dbUrl, PORT: String(port), NODE_ENV: 'test',
      TEST_HOOKS: '1', ROUND_SEC: String(opts.roundSec ?? 90), BREAK_SEC: String(opts.breakSec ?? 8), BOT_COUNT: String(opts.bots ?? 12),
      // Coins survive unless a test rugs one on purpose (POST /api/test/rug) — keeps runs deterministic.
      RUG_CHANCE: '0', ...opts.env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout!.on('data', (d) => { log += d; if (process.env.SERVER_LOG) process.stdout.write(`[srv] ${d}`); });
  child.stderr!.on('data', (d) => { log += d; if (process.env.SERVER_LOG) process.stderr.write(`[srv] ${d}`); });
  const url = `http://localhost:${port}`;
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) throw new Error(`test server exited:\n${log}`);
    try { const r = await fetch(`${url}/api/game`); if (r.ok && (await r.json()).round) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return {
    url, dbUrl,
    stop: () => new Promise<void>((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.once('exit', () => resolve());
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5000).unref();
    }),
  };
}
