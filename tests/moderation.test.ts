/** Clean language: no adult words, slurs or swearing in anything SGAMMER generates or shows. */
import { describe, it, expect } from 'vitest';
import { isClean, maskText } from '../shared/moderation';
import { BOT_NAMES } from '../server/game/ai/bots';
import { mintCoin } from '../server/game/coinName';
import { fakeShortAddress } from '../server/game/fate';
import { allDevNames } from '../server/game/devs';
import { defaultName } from '../server/auth/siws';
import { Rng } from '../server/game/rng';
import { SCAM_HEADLINES, SYSTEM_REAL_NEWS } from '../shared/headlines';
import { en } from '../client/src/i18n/locales/en';

describe('clean-language filter', () => {
  it('catches rude words, also hidden in camelCase, leetspeak, dots and other languages', () => {
    for (const w of ['MobyDick', 'D1ck', 'F.U.C.K', 'RAPE', 'CUNICO', 'shithead', 'Big Ass', 'sexy', 'Scheisse', 'putain', 'хуй', 'Bitch']) {
      expect(isClean(w), w).toBe(false);
    }
  });
  it('leaves ordinary words alone', () => {
    for (const w of ['class', 'Bass', 'analyst', 'grapes', 'torpedo', 'economy', 'Sussex', 'document', 'cucumber', 'Title', 'TissueHands', 'ChartChad']) {
      expect(isClean(w), w).toBe(true);
    }
  });
  it('masks rude words in chat and keeps the rest', () => {
    expect(maskText('gm shithead, nice bass')).toBe('gm ★★★★★★, nice bass');
  });
});

describe('everything the game generates is clean', () => {
  it('every AI trader name', () => {
    for (const names of Object.values(BOT_NAMES)) for (const n of names) expect(isClean(n), n).toBe(true);
  });
  it('thousands of minted coins: names and tickers', () => {
    for (let i = 0; i < 5000; i++) {
      const c = mintCoin(new Rng(i + 1));
      expect(isClean(c.name) && isClean(c.symbol), `${c.name} $${c.symbol}`).toBe(true);
    }
  });
  it('bundle / dev wallet names and default player names', () => {
    const rng = new Rng(42);
    for (let i = 0; i < 5000; i++) expect(isClean(fakeShortAddress(rng))).toBe(true);
    expect(defaultName('Dick1111111111111111111111111111111111Fuck')).toMatch(/^Trader \d+$/);
    expect(defaultName('7KZh11111111111111111111111111111111118J3o')).toBe('7KZh…8J3o');
  });
  it('headlines and every English UI string', () => {
    for (const h of [...SCAM_HEADLINES.bullish, ...SCAM_HEADLINES.bearish, ...SYSTEM_REAL_NEWS.bullish, ...SYSTEM_REAL_NEWS.bearish]) {
      expect(isClean(h), h).toBe(true);
    }
    for (const [k, v] of Object.entries(en)) expect(isClean(v), k).toBe(true);
  });
});

/**
 * No brand names in game content (owner rule). Only the wallets a player signs in with may be named,
 * and only where signing in is explained.
 */
describe('no brand names', () => {
  const BRANDS = ['fomo', 'telegram', 'twitter', 'elon', 'binance', 'coinbase', 'safemoon', 'orca', 'pepe', 'doge', 'shiba', 'bitcoin',
    'ethereum', 'tiktok', 'discord', 'reddit', 'youtube', 'pump.fun', 'pumpfun', 'tradingview', 'metamask', '.eth', '.sol', 'solana', 'phantom', 'solflare', 'backpack'];
  const WALLET_KEYS = new Set(['landing.signIn', 'landing.noWallet', 'privacy.wallet.p', 'privacy.wallets.p']);
  const hit = (text: string) => BRANDS.find((b) => new RegExp(`(^|[^a-z])${b.replace('.', '\\.')}`, 'i').test(text));
  it('AI trader names, coin names and headlines', () => {
    for (const names of Object.values(BOT_NAMES)) for (const n of names) expect(hit(n), n).toBeUndefined();
    for (const n of allDevNames()) expect(hit(n), n).toBeUndefined();
    for (let i = 0; i < 2000; i++) { const c = mintCoin(new Rng(i + 1)); expect(hit(c.name), c.name).toBeUndefined(); }
    for (const h of [...SCAM_HEADLINES.bullish, ...SCAM_HEADLINES.bearish, ...SYSTEM_REAL_NEWS.bullish, ...SYSTEM_REAL_NEWS.bearish]) expect(hit(h), h).toBeUndefined();
  });
  it('every English UI string (wallet names only where sign-in is explained)', () => {
    for (const [k, v] of Object.entries(en)) if (!WALLET_KEYS.has(k)) expect(hit(v), `${k}: ${v}`).toBeUndefined();
  });
});
