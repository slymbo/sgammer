/** Devs come back round after round; known ruggers are the tell players learn to read (devs.ts). */
import { describe, it, expect } from 'vitest';
import { pickDev, allDevNames, DEV_NAME_COUNT } from '../server/game/devs';
import { Rng } from '../server/game/rng';
import { isClean } from '../shared/moderation';

describe('coin devs', () => {
  it('every dev name is clean and unique', () => {
    const names = allDevNames();
    expect(new Set(names).size).toBe(DEV_NAME_COUNT);
    for (const n of names) expect(isClean(n), n).toBe(true);
  });

  it('with no known ruggers every dev is new', () => {
    for (let i = 1; i <= 200; i++) expect(allDevNames()).toContain(pickDev(new Rng(i), true, new Map()));
  });

  it('a rug coin is usually launched by a known rugger, a surviving coin usually by a new name', () => {
    const ruggers = new Map([['LaunchLeo', 3], ['MoonNina', 1], ['GemKai', 2]]);
    const N = 4000;
    let rugReuse = 0, safeReuse = 0;
    for (let i = 1; i <= N; i++) {
      if (ruggers.has(pickDev(new Rng(i), true, ruggers))) rugReuse++;
      if (ruggers.has(pickDev(new Rng(i + N), false, ruggers))) safeReuse++;
    }
    expect(rugReuse / N).toBeGreaterThan(0.66);
    expect(rugReuse / N).toBeLessThan(0.74);
    expect(safeReuse / N).toBeGreaterThan(0.12);
    expect(safeReuse / N).toBeLessThan(0.18);
  });

  it('a new dev is never a known rugger, even when every name has rugged', () => {
    const all = new Map(allDevNames().map((n) => [n, 1]));
    for (let i = 1; i <= 50; i++) {
      const name = pickDev(new Rng(i), false, all);
      if (!all.has(name)) expect(isClean(name)).toBe(true);
    }
  });

  it('the same seed picks the same dev', () => {
    const r = new Map([['AlphaZoe', 1], ['TurboIvan', 4]]);
    expect(pickDev(new Rng(77), true, r)).toBe(pickDev(new Rng(77), true, r));
  });
});
