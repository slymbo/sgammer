import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Difficulty, GameRules } from '../shared/types';

// Outside DDEV, read .env (Node's built-in loader). Real environment variables win.
const envPath = resolve(process.cwd(), '.env');
if (!process.env.DATABASE_URL && existsSync(envPath)) process.loadEnvFile(envPath);

const num = (name: string, def: number, lo: number, hi: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name] !== '' && process.env[name] !== undefined ? Math.max(lo, Math.min(hi, v)) : def;
};

const isProd = process.env.NODE_ENV === 'production';

export const config = {
  port: Number(process.env.PORT ?? 4000),
  trustProxy: process.env.TRUST_PROXY === '1',
  isProd,
  jwtSecret: process.env.JWT_SECRET ?? '',
  sessionDays: 7,
  nonceTtlMs: 5 * 60_000,
  /** AI traders seated in every round (scale test: BOT_COUNT=2000). */
  botCount: num('BOT_COUNT', 24, 0, 5000),
  difficulty: (['EASY', 'NORMAL', 'HARD'].includes(process.env.BOT_DIFFICULTY ?? '') ? process.env.BOT_DIFFICULTY : 'NORMAL') as Difficulty,
  /** Sign-in rate limit per IP. Relaxed outside production so load tests can sign in thousands of agents. */
  authBurst: num('AUTH_RATE_BURST', isProd ? 20 : 2000, 1, 100_000),
  authPerSec: num('AUTH_RATE_PER_SEC', isProd ? 1 : 200, 0.01, 100_000),
};

/** The rules of the one global game. Tests override ROUND_SEC/BREAK_SEC to run fast. */
export const rules: GameRules = {
  roundSec: num('ROUND_SEC', 15 * 60, 20, 24 * 3600),
  breakSec: num('BREAK_SEC', 20, 3, 600),
  minBalance: 10,
  startingBalance: 10_000,
  // under 10 SGAM → the wallet is set back to 10,000 (server/game/refill.ts), no cooldown
  reliefAmount: 10_000,
  maxSupply: '1000000000',
  feeBps: 100,
  gasIntervalSec: 60,
  gasBpsPerLevel: 5,
  /** 95% of coins get rugged at a random moment; 5% survive the full round. Tests set RUG_CHANCE. */
  rugChance: num('RUG_CHANCE', 0.95, 0, 1),
  deadMarketCap: 5_000,
};

if (!config.jwtSecret || config.jwtSecret.length < 24) {
  if (config.isProd) throw new Error('JWT_SECRET must be set (≥24 chars) in production');
  config.jwtSecret = 'dev-insecure-secret-change-me-000000';
}
