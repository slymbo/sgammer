/**
 * Translation integrity.
 *
 * The typecheck already guarantees every locale has every key. These tests catch what the
 * type system cannot: a translator dropping or renaming a `{placeholder}`, an empty string,
 * and the server emitting an error code or feed key the client has no text for.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en } from '../client/src/i18n/locales/en';
import { zh } from '../client/src/i18n/locales/zh';
import { hi } from '../client/src/i18n/locales/hi';
import { es } from '../client/src/i18n/locales/es';
import { ar } from '../client/src/i18n/locales/ar';
import { fr } from '../client/src/i18n/locales/fr';
import { bn } from '../client/src/i18n/locales/bn';
import { pt } from '../client/src/i18n/locales/pt';
import { ru } from '../client/src/i18n/locales/ru';
import { ur } from '../client/src/i18n/locales/ur';
import { de } from '../client/src/i18n/locales/de';

const LOCALES = { zh, hi, es, ar, fr, bn, pt, ru, ur, de } as Record<string, Record<string, string>>;
const EN = en as Record<string, string>;

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (name === 'generated' || name === 'testHooks.ts') return []; // test-only endpoints never reach players
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return p.endsWith('.ts') ? [p] : [];
  });
}
const serverSource = sourceFiles(join(__dirname, '..', 'server')).map((f) => readFileSync(f, 'utf8')).join('\n');

describe('locales', () => {
  for (const [code, dict] of Object.entries(LOCALES)) {
    it(`${code}: same keys and placeholders as English, no empty strings`, () => {
      expect(Object.keys(dict).sort()).toEqual(Object.keys(EN).sort());
      for (const key of Object.keys(EN)) {
        expect(dict[key].trim(), `${code} ${key} is empty`).not.toBe('');
        expect(placeholders(dict[key]), `${code} ${key}`).toEqual(placeholders(EN[key]));
      }
    });
  }

  it('German uses "Kaufen" on the buy button (checked by the e2e test)', () => {
    expect(de['trade.buy']).toBe('Kaufen');
  });
});

describe('server ↔ client strings', () => {
  it('every error code the server returns has an English message', () => {
    const codes = new Set([...serverSource.matchAll(/error: '([A-Z_]+)'/g)].map((m) => m[1]));
    expect(codes.size).toBeGreaterThan(10);
    for (const c of codes) expect(EN[`err.${c}`], `err.${c}`).toBeTruthy();
  });

  it('every feed key the server pushes has a title and body', () => {
    const TONES = new Set(['info', 'good', 'bad', 'warn']);
    const keys = new Set<string>();
    for (const line of serverSource.split('\n').filter((l) => l.includes('pushFeed('))) {
      for (const m of line.matchAll(/'([a-z][a-zA-Z]+)'/g)) if (!TONES.has(m[1])) keys.add(m[1]);
    }
    expect(keys.size).toBeGreaterThan(10);
    for (const k of keys) {
      expect(EN[`feed.${k}.title`], `feed.${k}.title`).toBeTruthy();
      expect(EN[`feed.${k}.body`], `feed.${k}.body`).toBeTruthy();
    }
  });
});

describe('rule numbers in texts come from the server rules', () => {
  it('no text shows a raw rule placeholder, and a changed rule shows up in the texts', async () => {
    const { translate, setRuleParams } = await import('../client/src/i18n');
    const RULE_KEYS = ['minutes', 'start', 'refill', 'min', 'dead', 'fee', 'gas'];
    for (const key of Object.keys(EN)) {
      const out = translate('en', key);
      for (const p of RULE_KEYS) expect(out.includes(`{${p}}`), `${key} still shows {${p}}`).toBe(false);
    }
    setRuleParams({ roundSec: 600, breakSec: 20, minBalance: 5, startingBalance: 20_000, reliefAmount: 15_000, maxSupply: '1000000000', feeBps: 50, gasIntervalSec: 60, gasBpsPerLevel: 2, rugChance: 0.9, deadMarketCap: 1_000, bundleMinSgam: 50 });
    expect(translate('en', 'landing.f1.title')).toBe('A new coin every 10 minutes');
    expect(translate('en', 'res.refill')).toBe('You fell under 5 SGAM — you get a fresh 15,000 SGAM for the next coin.');
    expect(translate('de', 'res.refill')).toContain('15.000 SGAM');
    expect(translate('en', 'rules.curve.body')).toContain('0.5% fee each way');
  });
});
