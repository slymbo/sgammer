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

/**
 * Every setting comes from an environment variable (so it can be set by DDEV, a .env file, systemd, or
 * GitHub Actions variables/secrets). The second argument is the default; values are clamped to a safe range.
 * The full list with meanings is in docs/development.md#environment and .env.example.
 */
export const config = {
  port: num('PORT', 4000, 1, 65_535),
  trustProxy: process.env.TRUST_PROXY === '1',
  /** Folder the proxy serves the site from ('' or e.g. '/staging'); the proxy strips it before the request arrives. */
  basePath: /^(\/[a-z0-9-]+)+$/.test(process.env.BASE_PATH ?? '') ? process.env.BASE_PATH! : '',
  isProd,
  jwtSecret: process.env.JWT_SECRET ?? '',
  sessionDays: num('SESSION_DAYS', 7, 1, 365),
  nonceTtlMs: num('SIGNIN_NONCE_TTL_SEC', 300, 30, 3600) * 1000,
  /** AI traders seated in every round (scale test: BOT_COUNT=2000). */
  botCount: num('BOT_COUNT', 24, 0, 5000),
  difficulty: (['EASY', 'NORMAL', 'HARD'].includes(process.env.BOT_DIFFICULTY ?? '') ? process.env.BOT_DIFFICULTY : 'NORMAL') as Difficulty,
  /** Sign-in rate limit per IP. Relaxed outside production so load tests can sign in thousands of agents. */
  authBurst: num('AUTH_RATE_BURST', isProd ? 20 : 2000, 1, 100_000),
  authPerSec: num('AUTH_RATE_PER_SEC', isProd ? 1 : 200, 0.01, 100_000),
  /** Other rate limits (token buckets: burst, then per second). */
  httpBurst: num('HTTP_RATE_BURST', isProd ? 60 : 20_000, 1, 1_000_000),
  httpPerSec: num('HTTP_RATE_PER_SEC', isProd ? 10 : 2_000, 0.01, 1_000_000),
  tradeBurst: num('TRADE_RATE_BURST', 8, 1, 1000),
  tradePerSec: num('TRADE_RATE_PER_SEC', 4, 0.01, 1000),
  chatBurst: num('CHAT_RATE_BURST', 5, 1, 1000),
  chatPerSec: num('CHAT_RATE_PER_SEC', 0.5, 0.01, 1000),
  actionBurst: num('ACTION_RATE_BURST', 6, 1, 1000),
  actionPerSec: num('ACTION_RATE_PER_SEC', 1, 0.01, 1000),
  /** Smallest curve depth per round (SGAM): deeper = calmer price (see loop.ts curveForRound). */
  minCurveDepth: num('MIN_CURVE_DEPTH', 300_000, 10_000, 1e9),
  /** A coin that dies this soon after a player's bundle dump was rugged by that player. */
  rugCreditMs: num('RUG_CREDIT_SEC', 30, 1, 600) * 1000,
  /** Players shown in the live ranking (everyone also sees their own rank). */
  leaderboardTop: num('LEADERBOARD_TOP', 50, 10, 500),
};

/** The rules of the one global game. Sent to every client, which shows these numbers in its texts. */
export const rules: GameRules = {
  roundSec: num('ROUND_SEC', 15 * 60, 20, 24 * 3600),
  breakSec: num('BREAK_SEC', 20, 3, 600),
  minBalance: num('MIN_BALANCE', 10, 0, 1e9),
  startingBalance: num('STARTING_BALANCE', 10_000, 1, 1e9),
  // under MIN_BALANCE → the wallet is set back to REFILL_AMOUNT (server/game/refill.ts), no cooldown
  reliefAmount: num('REFILL_AMOUNT', 10_000, 1, 1e9),
  // Fixed by the owner's rule: every coin has exactly 1,000,000,000 max supply (shared/curve.ts).
  maxSupply: '1000000000',
  feeBps: num('FEE_BPS', 100, 0, 1000),
  gasIntervalSec: num('GAS_INTERVAL_SEC', 60, 5, 3600),
  gasBpsPerLevel: num('GAS_BPS_PER_LEVEL', 5, 0, 1000),
  /** Share of scam devs (fate.ts). Tests set RUG_CHANCE=0. */
  rugChance: num('RUG_CHANCE', 0.95, 0, 1),
  deadMarketCap: num('DEAD_MARKET_CAP', 5_000, 0, 1e9),
  bundleMinSgam: num('BUNDLE_MIN_SGAM', 50, 1, 1e9),
};

if (!config.jwtSecret || config.jwtSecret.length < 24) {
  if (config.isProd) throw new Error('JWT_SECRET must be set (≥24 chars) in production');
  config.jwtSecret = 'dev-insecure-secret-change-me-000000';
}
