/** Every setting comes from an environment variable (docs/development.md#environment). */
import { describe, it, expect, vi, afterEach } from 'vitest';

const load = async (env: Record<string, string>) => {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return import('../server/config');
};
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe('config from environment variables', () => {
  it('uses the standard rules when nothing is set', async () => {
    const { rules, config } = await load({});
    expect(rules).toMatchObject({ roundSec: 900, breakSec: 20, minBalance: 10, startingBalance: 10_000, reliefAmount: 10_000, feeBps: 100, gasIntervalSec: 60, gasBpsPerLevel: 5, rugChance: 0.95, deadMarketCap: 5_000, bundleMinSgam: 50 });
    expect(config).toMatchObject({ sessionDays: 7, minCurveDepth: 300_000, rugCreditMs: 30_000, leaderboardTop: 50, tradeBurst: 8 });
  });

  it('reads every game rule and server setting from its variable', async () => {
    const { rules, config } = await load({
      ROUND_SEC: '600', BREAK_SEC: '30', MIN_BALANCE: '5', STARTING_BALANCE: '20000', REFILL_AMOUNT: '15000', FEE_BPS: '50',
      GAS_INTERVAL_SEC: '30', GAS_BPS_PER_LEVEL: '2', RUG_CHANCE: '0.8', DEAD_MARKET_CAP: '1000', BUNDLE_MIN_SGAM: '100',
      SESSION_DAYS: '3', SIGNIN_NONCE_TTL_SEC: '120', MIN_CURVE_DEPTH: '500000', RUG_CREDIT_SEC: '20', LEADERBOARD_TOP: '100',
      TRADE_RATE_BURST: '10', TRADE_RATE_PER_SEC: '5', PORT: '5000', BOT_COUNT: '10', BOT_DIFFICULTY: 'HARD',
    });
    expect(rules).toMatchObject({ roundSec: 600, breakSec: 30, minBalance: 5, startingBalance: 20_000, reliefAmount: 15_000, feeBps: 50, gasIntervalSec: 30, gasBpsPerLevel: 2, rugChance: 0.8, deadMarketCap: 1_000, bundleMinSgam: 100 });
    expect(config).toMatchObject({ sessionDays: 3, nonceTtlMs: 120_000, minCurveDepth: 500_000, rugCreditMs: 20_000, leaderboardTop: 100, tradeBurst: 10, tradePerSec: 5, port: 5000, botCount: 10, difficulty: 'HARD' });
  });

  it('clamps unsafe values and ignores garbage', async () => {
    const { rules } = await load({ ROUND_SEC: '1', RUG_CHANCE: '7', FEE_BPS: 'abc' });
    expect(rules.roundSec).toBe(20);
    expect(rules.rugChance).toBe(1);
    expect(rules.feeBps).toBe(100);
  });

  it('the curve uses the configured fee', async () => {
    const { curveForRound } = await import('../server/game/loop');
    expect(curveForRound(0n, 0, 10_000, 50).feeBps).toBe(50);
  });

  it('every game setting can be deployed from GitHub variables (deploy/settings.list)', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync('server/config.ts', 'utf8');
    const names = [...source.matchAll(/num\('([A-Z_]+)'/g)].map((m) => m[1]).concat('BOT_DIFFICULTY');
    const listed = readFileSync('deploy/settings.list', 'utf8').split('\n').filter((l) => l && !l.startsWith('#'));
    // PORT belongs to the container, not to a deploy variable.
    expect(listed.sort()).toEqual(names.filter((n) => n !== 'PORT').sort());
  });

  it('BASE_PATH: a folder like /staging, anything else is ignored', async () => {
    expect((await load({ BASE_PATH: '/staging' })).config.basePath).toBe('/staging');
    expect((await load({ BASE_PATH: '/x"><script>' })).config.basePath).toBe('');
    expect((await load({})).config.basePath).toBe('');
  });
});
