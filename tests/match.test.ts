/**
 * Round simulations with fake timers: real Match, real bots, real events, real gas and the
 * real end-of-round settlement — no database (NullPersistence) and no sockets (recording hooks).
 * These verify the economic invariants hold across an entire round of the global game.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Match, TOP_N } from '../server/game/match';
import * as views from '../server/game/views';
import { NullPersistence } from '../server/game/persistence';
import { useAbility } from '../server/game/abilityActions';
import { mintCoin } from '../server/game/coinName';
import { Rng } from '../server/game/rng';
import type { GameRules } from '../shared/types';
import { units } from '../shared/units';

interface Sent { to: string | 'all'; event: string; data: any }

const RULES: GameRules = {
  roundSec: 300, breakSec: 5, minBalance: 10, startingBalance: 10_000, reliefAmount: 10_000,
  maxSupply: '1000000000', feeBps: 100, gasIntervalSec: 60, gasBpsPerLevel: 5,
  // 0 = the coin always survives, so the round tests are deterministic; rugs have their own tests.
  rugChance: 0, deadMarketCap: 5_000, bundleMinSgam: 50,
};

function makeRound(o: { bots?: number; humans?: number; seed?: number; rules?: Partial<GameRules>; balance?: number } = {}) {
  const sent: Sent[] = [];
  let ended = false;
  const m = new Match({
    id: 'r1', number: 1, coin: { name: 'Turbo Frog', symbol: 'TFROG' }, rules: { ...RULES, ...o.rules },
    botCount: o.bots ?? 7, difficulty: 'NORMAL', seed: o.seed ?? 1234, persistence: new NullPersistence(),
    hooks: {
      emitAll: (event, data) => sent.push({ to: 'all', event, data }),
      emitTo: (to, event, data) => sent.push({ to, event, data }),
      onEnded: () => { ended = true; },
    },
  });
  m.open();
  for (let i = 0; i < (o.humans ?? 1); i++) join(m, `u${i}`, o.balance ?? 10_000);
  return { m, sent, isEnded: () => ended };
}

function join(m: Match, userId: string, balance: number, isAgent = false) {
  const r = m.addHuman({ userId, name: userId, color: '#fff', level: 1, walletAddress: `Addr${userId}`, isAgent, balance: units(balance) });
  if (r.ok) m.setConnected(userId, true);
  return r;
}

/** Total SGAM that exists: wallets + curve reserve + fees + burned. Must equal what was brought in. */
function sgamAccounted(m: Match) {
  let wallets = 0n;
  for (const p of m.participants.values()) wallets += p.wallet.sgam;
  return wallets + m.market.state.realSgam + m.market.state.feesCollected + m.gasBurned + m.abilityBurned;
}
function sgamBroughtIn(m: Match) {
  let s = 0n;
  for (const p of m.participants.values()) s += p.wallet.startingSgam;
  return s;
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2027-01-01T00:00:00Z')); });
afterEach(() => { vi.useRealTimers(); });

describe('a full round of the global game', () => {
  it('runs to the bell with consistent accounting, events, gas, settlement and results', async () => {
    const { m, isEnded, sent } = makeRound({ bots: 12 });
    const human = m.byUser('u0')!;
    expect(m.status).toBe('LIVE');
    expect(m.competitors.length).toBe(13);
    expect(m.competitors.some((p) => p.role === 'SCAMMER')).toBe(true);
    expect(sgamAccounted(m)).toBe(sgamBroughtIn(m));

    for (let sec = 0; sec < 310 && m.status === 'LIVE'; sec++) {
      if (sec === 5) expect(m.playerTrade('u0', { side: 'buy', amount: units(2000).toString(), minOut: '0', clientId: 'buy-0001' }).ok).toBe(true);
      if (sec === 90 && human.wallet.coin > 0n) expect(m.playerTrade('u0', { side: 'sell', amount: (human.wallet.coin / 2n).toString(), minOut: '0', clientId: 'sell-0001' }).ok).toBe(true);
      // a late joiner enters mid-round with their own balance
      if (sec === 120) expect(join(m, 'late', 500).ok).toBe(true);
      await vi.advanceTimersByTimeAsync(1000);
      expect(sgamAccounted(m)).toBe(sgamBroughtIn(m));
      let held = 0n;
      for (const p of m.participants.values()) {
        expect(p.wallet.sgam >= 0n && p.wallet.coin >= 0n).toBe(true);
        held += p.wallet.coin;
      }
      expect(held).toBe(m.market.circulating);
    }
    expect(isEnded()).toBe(true);
    expect(m.status).toBe('ENDED');

    // Price path is continuous: every trade starts where the previous one ended
    const ts = m.market.trades;
    expect(ts.length).toBeGreaterThan(50);
    for (let i = 1; i < ts.length; i++) expect(ts[i].priceBefore).toBe(ts[i - 1].priceAfter);
    const tradedPersonalities = new Set(ts.map((t) => m.participants.get(t.actorId)!.personality).filter(Boolean));
    expect(tradedPersonalities.size).toBeGreaterThanOrEqual(4);
    expect(m.feed.some((f) => f.kind === 'EVENT' || f.kind === 'NEWS')).toBe(true);
    expect(m.feed.filter((f) => f.kind === 'GAS').length).toBeGreaterThanOrEqual(4); // once a minute

    // Settlement: nobody holds the coin any more, the curve paid out at most what it held, SGAM conserved
    for (const p of m.participants.values()) expect(p.wallet.coin).toBe(0n);
    expect(m.market.state.realSgam >= 0n).toBe(true);
    expect(m.market.state.realSgam < BigInt(m.participants.size)).toBe(true); // only rounding dust remains
    expect(sgamAccounted(m)).toBe(sgamBroughtIn(m));

    // Results: ranked by % gain, everyone exactly once, own row and XP
    const r = m.results!;
    expect(r.coin.symbol).toBe('TFROG');
    expect(r.players).toBe(14);
    expect(r.rankings.map((x) => x.rank)).toEqual(r.rankings.map((_, i) => i + 1));
    for (let i = 1; i < r.rankings.length; i++) expect(r.rankings[i - 1].pnlPct).toBeGreaterThanOrEqual(r.rankings[i].pnlPct);
    const mine = m.myResult(human)!;
    expect(mine.xpGained).toBeGreaterThan(0);
    expect(mine.achievements).toContain('FIRST_MATCH');
    expect(BigInt(mine.finalValue)).toBe(human.wallet.sgam); // after the bell a wallet is pure SGAM
    expect(BigInt(mine.pnl)).toBe(human.wallet.sgam - units(10_000));
    expect(sent.some((x) => x.event === 'round:ended')).toBe(true);

    // Market closed after the bell; nobody can join a finished round
    expect(m.playerTrade('u0', { side: 'buy', amount: units(10).toString(), minOut: '0', clientId: 'late-0001' }).ok).toBe(false);
    expect(join(m, 'after', 1000)).toEqual({ ok: false, error: 'ROUND_NOT_LIVE' });
    m.dispose();
  });

  it('is deterministic for the same seed', async () => {
    const run = async () => {
      vi.setSystemTime(new Date('2027-01-01T00:00:00Z'));
      const { m } = makeRound({ seed: 999, rules: { roundSec: 120 } });
      await vi.advanceTimersByTimeAsync(125_000);
      const out = { trades: m.market.trades.length, price: m.market.price };
      m.dispose();
      return out;
    };
    expect(await run()).toEqual(await run());
  });

  it('batches trades: far fewer broadcasts than trades, none lost', async () => {
    const { m, sent } = makeRound({ bots: 40 });
    await vi.advanceTimersByTimeAsync(60_000);
    const batches = sent.filter((x) => x.event === 'round:trades');
    const broadcast = batches.reduce((a, b) => a + b.data.trades.length, 0);
    expect(broadcast).toBe(m.market.trades.length);
    expect(batches.length).toBeLessThan(m.market.trades.length);
    m.dispose();
  });
});

describe('settlement', () => {
  it('redeems every holder pro-rata from the real reserve', () => {
    const { m } = makeRound({ bots: 0, humans: 3 });
    const [a, b, c] = ['u0', 'u1', 'u2'].map((u) => m.byUser(u)!);
    m.playerTrade('u0', { side: 'buy', amount: units(3000).toString(), minOut: '0', clientId: 'a-buy-001' });
    m.playerTrade('u1', { side: 'buy', amount: units(1000).toString(), minOut: '0', clientId: 'b-buy-001' });
    // the launch bundle holds coin too and is redeemed like everyone else
    const everyone = [...m.participants.values()];
    const before = new Map(everyone.map((p) => [p.id, { sgam: p.wallet.sgam, coin: p.wallet.coin }]));
    const holders = everyone.filter((p) => p.wallet.coin > 0n);
    const ca = a.wallet.coin, cb = b.wallet.coin;
    const reserve = m.market.state.realSgam;
    m.end();
    const paid = (p: typeof a) => p.wallet.sgam - before.get(p.id)!.sgam;
    const total = holders.reduce((x, p) => x + paid(p), 0n);
    expect(paid(c)).toBe(0n); // held nothing, gets nothing
    expect(total <= reserve).toBe(true);
    expect(reserve - total < BigInt(holders.length)).toBe(true);
    expect(Number(paid(a)) / Number(paid(b))).toBeCloseTo(Number(ca) / Number(cb), 6);
    // the earlier buyer bought cheaper, so per SGAM invested they do better than the later buyer
    expect(Number(a.wallet.realizedPnl) / 3000 > Number(b.wallet.realizedPnl) / 1000).toBe(true);
    expect(m.results!.settlement.holders).toBe(holders.length);
    m.dispose();
  });
});

describe('joining, balances and elimination', () => {
  it('needs at least 10 SGAM to join; brings the whole balance; agents are labelled', () => {
    const { m } = makeRound({ humans: 0 });
    expect(join(m, 'poor', 9.99)).toMatchObject({ ok: false, error: 'BALANCE_TOO_LOW' });
    expect(join(m, 'rich', 250_000).ok).toBe(true);
    expect(m.byUser('rich')!.wallet.sgam).toBe(units(250_000));
    expect(join(m, 'bot-from-platform', 50, true).ok).toBe(true);
    expect(m.byUser('bot-from-platform')!.kind).toBe('AGENT');
    expect(m.counts()).toMatchObject({ humans: 1, agents: 1, bots: 7 });
    expect(join(m, 'rich', 1).ok).toBe(true); // joining twice is a no-op
    expect(m.byUser('rich')!.wallet.sgam).toBe(units(250_000));
    m.dispose();
  });

  it('a wallet that falls under 10 SGAM is REKT and can no longer trade', async () => {
    const { m } = makeRound({ bots: 0, humans: 1, balance: 10.1 });
    const p = m.byUser('u0')!;
    m.playerTrade('u0', { side: 'buy', amount: units(10.1).toString(), minOut: '0', clientId: 'all-in-01' });
    m.playerTrade('u0', { side: 'sell', amount: p.wallet.coin.toString(), minOut: '0', clientId: 'all-out-1' });
    expect(m.valueOf(p) < units(10)).toBe(true); // 2% fees took it under the line
    await vi.advanceTimersByTimeAsync(1500);
    expect(p.status).toBe('ELIMINATED');
    expect(m.playerTrade('u0', { side: 'buy', amount: '1000000', minOut: '0', clientId: 'rekt-0001' })).toEqual({ ok: false, error: 'ELIMINATED' });
    m.dispose();
  });

  it('gas is 0.05% × level of the wallet brought in, every minute', async () => {
    const { m } = makeRound({ bots: 0, humans: 0 });
    join(m, 'g', 100_000);
    const p = m.byUser('g')!;
    await vi.advanceTimersByTimeAsync(60_500);
    expect(p.wallet.gasPaid).toBe(units(50)); // level 1: 0.05% of 100k
    await vi.advanceTimersByTimeAsync(60_000);
    expect(p.wallet.gasPaid).toBe(units(150)); // + level 2: 0.10%
    m.dispose();
  });

  it('ranks by % gain; the public tick carries only the top of a large field', async () => {
    const { m, sent } = makeRound({ bots: 60, humans: 0 });
    join(m, 'small', 20);
    join(m, 'big', 1_000_000);
    await vi.advanceTimersByTimeAsync(3000);
    const tick = sent.filter((x) => x.event === 'round:tick').at(-1)!.data;
    expect(tick.players.length).toBe(TOP_N);
    expect(tick.counts.players).toBe(62);
    const ranks = tick.players.map((p: any) => p.rank);
    expect(ranks).toEqual(ranks.map((_: number, i: number) => i + 1));
    const me = m.snapshotFor(m.byUser('small')!.id).me!;
    expect(me.rank).toBeGreaterThanOrEqual(1);
    expect(me.rank).toBeLessThanOrEqual(62);
    m.dispose();
  });
});

describe('roles and abilities', () => {
  it('public data never carries an unexposed role; roles are revealed after the round', () => {
    const { m } = makeRound({ humans: 5 });
    const [s, t] = [m.byUser('u0')!, m.byUser('u1')!];
    s.role = 'SCAMMER'; t.role = 'TRADER';
    m.recomputeRanking();
    for (const pl of m.tickData().players) expect(pl.role).toBeNull();
    expect(m.snapshotFor(t.id).me!.role).toBe('TRADER');
    const aiScammer = m.competitors.find((p) => p.isBot && p.role === 'SCAMMER')!;
    expect(m.snapshotFor(s.id).me!.fellowScammers.map((x) => x.id)).toContain(aiScammer.id);
    expect(m.snapshotFor(t.id).me!.fellowScammers).toEqual([]);
    m.end();
    expect(m.tickData().players.every((p) => p.role !== null)).toBe(true);
    m.dispose();
  });

  it('roles are dealt on join: about 1 in 6 scammers and detectives', () => {
    const { m } = makeRound({ humans: 0, bots: 0 });
    for (let i = 0; i < 600; i++) join(m, `j${i}`, 100);
    const n = (r: string) => m.users.filter((p) => p.role === r).length;
    expect(n('SCAMMER')).toBeGreaterThanOrEqual(99);
    expect(n('SCAMMER')).toBeLessThanOrEqual(101);
    expect(n('DETECTIVE')).toBeGreaterThanOrEqual(99);
    expect(n('DETECTIVE')).toBeLessThanOrEqual(101);
    m.dispose();
  });

  it('accusations: correct exposes, pays bounty and flashes a SCAM signal; wrong pays bond; SGAM conserved', async () => {
    const { m, sent } = makeRound({ humans: 3 });
    const [scammer, trader, other] = ['u0', 'u1', 'u2'].map((u) => m.byUser(u)!);
    scammer.role = 'SCAMMER'; trader.role = 'TRADER'; other.role = 'TRADER';
    const brought = sgamBroughtIn(m);

    const tSgam = trader.wallet.sgam, oSgam = other.wallet.sgam;
    const wrong = useAbility(m, trader, 'ACCUSE', other.id) as any;
    expect(wrong.ok).toBe(true);
    expect(wrong.data.correct).toBe(false);
    const bond = tSgam - trader.wallet.sgam;
    expect(bond).toBe((units(10_000) * 500n) / 10_000n);
    expect(other.wallet.sgam - oSgam).toBe(bond);
    expect(useAbility(m, trader, 'ACCUSE', scammer.id)).toMatchObject({ ok: false, error: 'ABILITY_UNAVAILABLE', params: { reason: 'cooldown' } });

    await vi.advanceTimersByTimeAsync(61_000);
    const sSgam = scammer.wallet.sgam;
    const right = useAbility(m, trader, 'ACCUSE', scammer.id) as any;
    expect(right.ok).toBe(true);
    expect(right.data.correct).toBe(true);
    expect(scammer.exposed).toBe(true);
    expect(scammer.wallet.sgam).toBe(sSgam - sSgam / 4n);
    expect(useAbility(m, scammer, 'SHILL_RAID').ok).toBe(false);
    expect(sgamAccounted(m)).toBe(brought);
    expect(sent.some((x) => x.event === 'round:alert' && x.data.kind === 'SCAM')).toBe(true);
    m.dispose();
  });

  it('fake news uses the round ticker, can be fact-checked; investigate flags recent manipulation', () => {
    const { m, sent } = makeRound({ humans: 3 });
    const [scammer, det, trader] = ['u0', 'u1', 'u2'].map((u) => m.byUser(u)!);
    scammer.role = 'SCAMMER'; det.role = 'DETECTIVE'; trader.role = 'TRADER';
    expect(useAbility(m, scammer, 'FAKE_NEWS', 'bullish:0').ok).toBe(true);
    expect(scammer.wallet.sgam).toBe(units(10_000 - 100));
    const news = [...m.news.values()].find((n) => n.fake)!;
    expect(news.headline).toContain('$TFROG');
    expect(useAbility(m, det, 'FACT_CHECK', news.id)).toEqual({ ok: true, data: { verdict: 'FAKE' } });
    expect(m.feed.find((f) => f.id === news.feedId)!.factCheck).toBe('FAKE');
    expect(sent.some((x) => x.event === 'round:alert' && x.data.kind === 'FAKE_NEWS')).toBe(true);
    const inv = useAbility(m, det, 'INVESTIGATE', scammer.id) as any;
    expect(inv.ok).toBe(true);
    expect(inv.data.verdict).toBe('SUSPICIOUS');
    expect(inv.data.details.some((d: any) => d.key === 'usedTools')).toBe(true);
    expect(useAbility(m, trader, 'INVESTIGATE', scammer.id).ok).toBe(false);
    m.dispose();
  });

  it('rug pull: locked early, needs ≥3% supply, dumps fee-free once, flashes a RUG signal, market stays open', async () => {
    const { m, sent } = makeRound({ humans: 2 });
    const s = m.byUser('u0')!;
    s.role = 'SCAMMER';
    expect(m.playerTrade('u0', { side: 'buy', amount: units(8000).toString(), minOut: '0', clientId: 'acc-00001' }).ok).toBe(true);
    expect(useAbility(m, s, 'RUG_PULL').ok).toBe(false); // < 30% of the round
    await vi.advanceTimersByTimeAsync(95_000);
    expect(s.wallet.coin).toBeGreaterThan(0n);
    const fees = m.market.state.feesCollected;
    expect(useAbility(m, s, 'RUG_PULL').ok).toBe(true);
    expect(s.wallet.coin).toBe(0n);
    expect(m.market.state.feesCollected).toBe(fees);
    expect(useAbility(m, s, 'RUG_PULL').ok).toBe(false);
    expect(sent.some((x) => x.event === 'round:alert' && x.data.kind === 'RUG')).toBe(true);
    // the signal never blocks anyone: the other player can trade straight away
    expect(m.playerTrade('u1', { side: 'buy', amount: units(100).toString(), minOut: '0', clientId: 'after-rug' }).ok).toBe(true);
    const last = m.snapshotFor(null).trades.find((t) => t.actorId === s.id && t.side === 'sell')!;
    expect(last.kind).toBe('MANUAL'); // disguised while live
    m.dispose();
  });

  it('scammer chat channel is private; control characters are stripped', () => {
    const { m, sent } = makeRound({ humans: 2 });
    const [s, t] = [m.byUser('u0')!, m.byUser('u1')!];
    s.role = 'SCAMMER'; t.role = 'TRADER';
    expect(m.sendChat('u1', 'hi', 'SCAMMERS').ok).toBe(false);
    expect(m.sendChat('u0', 'dump at 2:00', 'SCAMMERS').ok).toBe(true);
    expect(sent.filter((x) => x.event === 'round:chat' && x.data.text === 'dump at 2:00').every((x) => x.to === s.id)).toBe(true);
    expect(m.sendChat('u1', '<script>\u0007x', 'ALL').ok).toBe(true);
    expect(m.chat.at(-1)!.text).toBe('<script>x');
    m.dispose();
  });
});

describe('trade validation (server authority)', () => {
  it('rejects malformed, oversized and duplicate requests', () => {
    const { m } = makeRound({ bots: 0 });
    const p = m.byUser('u0')!;
    expect(m.playerTrade('u0', { side: 'buy', amount: '-5', minOut: '0', clientId: 'aaaa0001' }).ok).toBe(false);
    expect(m.playerTrade('u0', { side: 'buy', amount: '1e9', minOut: '0', clientId: 'aaaa0002' }).ok).toBe(false);
    expect(m.playerTrade('u0', { side: 'buy', amount: units(10_001).toString(), minOut: '0', clientId: 'aaaa0003' })).toEqual({ ok: false, error: 'INSUFFICIENT_SGAM' });
    expect(m.playerTrade('u0', { side: 'sell', amount: '1', minOut: '0', clientId: 'aaaa0004' })).toEqual({ ok: false, error: 'INSUFFICIENT_COIN' });
    expect(m.playerTrade('ghost', { side: 'buy', amount: '1000000', minOut: '0', clientId: 'aaaa0005' })).toEqual({ ok: false, error: 'NOT_IN_ROUND' });
    const r1 = m.playerTrade('u0', { side: 'buy', amount: units(1000).toString(), minOut: '0', clientId: 'dup-0001' });
    const r2 = m.playerTrade('u0', { side: 'buy', amount: units(1000).toString(), minOut: '0', clientId: 'dup-0001' });
    expect(r1).toEqual(r2);
    expect(m.market.trades.filter((t) => t.actorId === p.id).length).toBe(1);
    expect(p.wallet.sgam).toBe(units(9000));
    const q = m.market.quoteBuy(units(500));
    if (!q.ok) throw new Error();
    expect(m.playerTrade('u0', { side: 'buy', amount: units(500).toString(), minOut: (q.quote.amountOut + 1n).toString(), clientId: 'slip-001' }))
      .toEqual({ ok: false, error: 'SLIPPAGE_EXCEEDED' });
    expect(p.wallet.sgam).toBe(units(9000));
    m.dispose();
  });

  it('max supply is 1 billion: nobody can buy past the curve', () => {
    const { m } = makeRound({ bots: 0, humans: 0 });
    join(m, 'whale', 100_000_000);
    const r = m.playerTrade('whale', { side: 'buy', amount: units(100_000_000).toString(), minOut: '0', clientId: 'too-much1' });
    expect(r).toEqual({ ok: false, error: 'INSUFFICIENT_LIQUIDITY' });
    expect(m.market.circulating <= units(1_000_000_000)).toBe(true);
    m.dispose();
  });
});

describe('coin minting', () => {
  it('mints a random name and ticker per round, never SGAM, avoiding recent tickers', () => {
    const rng = new Rng(7);
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const c = mintCoin(rng, [...seen].slice(-10));
      expect(c.symbol).toMatch(/^[A-Z]{3,6}$/);
      expect(c.symbol).not.toBe('SGAM');
      expect(c.name.split(' ').length).toBe(2);
      seen.add(c.symbol);
    }
    expect(seen.size).toBeGreaterThan(30);
  });
});

describe('coin fate: the dev reacts to the market', () => {
  const view = (o: Partial<import('../server/game/fate').MarketView>) => ({
    now: 200_000, marketCap: 400_000, launchMarketCap: 240_000, hypeMarketCap: 420_000, price: 1, peakPrice: 1, sinceHighMs: 0, netFlow10s: 100, ...o,
  });
  const plan = (o: Partial<import('../server/game/fate').DevPlan> = {}) => ({
    scammer: true, greed: 1.2, crash: 0.2, patienceMs: 120_000, bundleGreed: null, minAt: 60_000, lastAt: 870_000, leadMs: 8_000, falseAlarmAt: null, ...o,
  });

  it('a scam dev pulls for GREED (new high), CRASH (price down + buyers gone) or STALL (no new high), and waits otherwise', async () => {
    const { devDecision } = await import('../server/game/fate');
    expect(devDecision(plan(), view({}))).toBeNull();                                  // people keep buying → wait
    expect(devDecision(plan(), view({ marketCap: 505_000 }))).toBe('GREED');            // 505k ≥ 420k × 1.2
    expect(devDecision(plan(), view({ price: 0.78, netFlow10s: -50 }))).toBe('CRASH');  // −22% and net selling
    expect(devDecision(plan(), view({ price: 0.78, netFlow10s: 50 }))).toBeNull();      // dip, but buyers are still there
    expect(devDecision(plan(), view({ sinceHighMs: 121_000 }))).toBe('STALL');
  });

  it('an honest dev never pulls; nobody pulls too early or in the last stretch', async () => {
    const { devDecision } = await import('../server/game/fate');
    expect(devDecision(plan({ scammer: false }), view({ marketCap: 9e9, price: 0.1, netFlow10s: -1e6, sinceHighMs: 1e9 }))).toBeNull();
    expect(devDecision(plan(), view({ now: 30_000, marketCap: 9e9 }))).toBeNull();
    expect(devDecision(plan(), view({ now: 880_000, marketCap: 9e9 }))).toBeNull();
  });

  it('plans: about rugChance of devs are scammers, every plan fits inside the round', async () => {
    const { drawPlan } = await import('../server/game/fate');
    let scam = 0;
    const N = 4000, start = 1_000_000, ms = 900_000;
    for (let i = 0; i < N; i++) {
      const p = drawPlan(new Rng(i + 1), start, ms, 0.95);
      if (p.scammer) scam++;
      expect(p.minAt > start && p.lastAt < start + ms && p.leadMs <= ms * 0.05).toBe(true);
    }
    expect(scam / N).toBeGreaterThan(0.93);
    expect(scam / N).toBeLessThan(0.97);
  });

  it('a rug coin: bundle buys together, signal, bundle sells together, dev pulls, round ends under 5k market cap', async () => {
    const { m, sent } = makeRound({ bots: 8, humans: 2, rules: { rugChance: 1 } });
    const bundle = [...m.participants.values()].filter((p) => p.npcRole === 'BUNDLER');
    expect(bundle.length).toBeGreaterThanOrEqual(4);
    // all bundle buys happened in the same instant, at the open
    const buys = m.market.trades.filter((t) => t.kind === 'BUNDLE' && t.side === 'buy');
    expect(buys.length).toBe(bundle.length);
    expect(new Set(buys.map((t) => t.ts)).size).toBe(1);

    const holder = m.byUser('u0')!, seller = m.byUser('u1')!;
    m.playerTrade('u0', { side: 'buy', amount: units(3000).toString(), minOut: '0', clientId: 'hold-0001' });
    m.playerTrade('u1', { side: 'buy', amount: units(3000).toString(), minOut: '0', clientId: 'sell-0001' });
    let soldOnSignal = false;
    for (let sec = 0; sec < 400 && m.status === 'LIVE'; sec++) {
      await vi.advanceTimersByTimeAsync(1000);
      // u1 reacts to the rug-risk signal and sells — trading is never blocked by a signal
      if (!soldOnSignal && sent.some((x) => x.event === 'round:alert' && x.data.kind === 'RUG_RISK') && m.status === 'LIVE') {
        expect(m.playerTrade('u1', { side: 'sell', amount: seller.wallet.coin.toString(), minOut: '0', clientId: 'sell-0002' }).ok).toBe(true);
        soldOnSignal = true;
      }
      expect(sgamAccounted(m)).toBe(sgamBroughtIn(m));
    }
    expect(m.status).toBe('ENDED');
    expect(m.results!.endReason).toBe('RUGGED');
    expect(m.results!.stats.durationMs).toBeLessThan(RULES.roundSec * 1000);
    expect(BigInt(m.results!.finalMarketCap) < units(RULES.deadMarketCap)).toBe(true);
    // the bundle sold in one instant, then the dev pulled everything the curve held
    const sells = m.market.trades.filter((t) => t.kind === 'BUNDLE' && t.side === 'sell');
    expect(new Set(sells.map((t) => t.ts)).size).toBe(1);
    const pull = m.market.trades.find((t) => t.kind === 'PULL')!;
    expect(pull.sgam > 0n).toBe(true);
    expect(m.market.state.realSgam).toBe(0n);
    expect(sent.some((x) => x.event === 'round:alert' && x.data.kind === 'RUGGED')).toBe(true);
    // the results and the RUGGED signal name the dev who pulled (shown in red in later rounds)
    const dev = [...m.participants.values()].find((p) => p.npcRole === 'DEV')!;
    expect(pull.actorId).toBe(dev.id);
    expect(m.results!.ruggedBy).toBe(dev.name);
    expect(m.dev?.name).toBe(dev.name);
    expect(sent.find((x) => x.event === 'round:alert' && x.data.kind === 'RUGGED')!.data.params.dev).toBe(dev.name);
    // the holder's coin is worth nothing; the seller kept what they sold for
    expect(soldOnSignal).toBe(true);
    expect(holder.wallet.coin).toBe(0n);
    expect(holder.wallet.sgam).toBe(units(7000) - holder.wallet.gasPaid); // redeemed 0 for the coin
    expect(seller.wallet.sgam > units(7000)).toBe(true);
    m.dispose();
  });

  it('a surviving coin runs the full round and ends at the bell above 5k', async () => {
    const { m } = makeRound({ bots: 8, rules: { rugChance: 0 } });
    for (let sec = 0; sec < 320 && m.status === 'LIVE'; sec++) await vi.advanceTimersByTimeAsync(1000);
    expect(m.results!.endReason).toBe('BELL');
    expect(m.results!.stats.durationMs).toBeGreaterThanOrEqual(RULES.roundSec * 1000);
    expect(BigInt(m.results!.finalMarketCap) >= units(RULES.deadMarketCap)).toBe(true);
    expect(m.market.trades.some((t) => t.kind === 'PULL')).toBe(false);
    expect(m.results!.ruggedBy).toBeNull();
    m.dispose();
  });

  it('after the pull the market is closed', () => {
    const { m } = makeRound({ bots: 0, rules: { rugChance: 1 } });
    m.fate = { rug: true, reason: 'FORCED', rugAt: Date.now(), bundleSellAt: Date.now(), warnAt: null };
    m.tick(Date.now() + 1);
    expect(m.status).toBe('ENDED');
    expect(m.market.price).toBe(0);
    expect(m.playerTrade('u0', { side: 'buy', amount: units(10).toString(), minOut: '0', clientId: 'late-0001' }).ok).toBe(false);
    m.dispose();
  });
});

describe('player bundles and rugs', () => {
  const clientId = () => `c-${Math.random().toString(36).slice(2, 12)}`;

  it('a bundle buys over 3–5 anonymous wallets in one instant; the tape never shows who', () => {
    const { m, sent } = makeRound({ bots: 0, humans: 1, rules: { rugChance: 0 } });
    const p = m.byUser('u0')!;
    const r = m.playerBundle('u0', { amount: units(2000).toString(), minOut: '0', clientId: clientId() });
    expect(r.ok).toBe(true);
    const trades = m.market.trades.filter((t) => t.actorId === p.id);
    expect(trades.length).toBeGreaterThanOrEqual(3);
    expect(trades.length).toBeLessThanOrEqual(5);
    expect(new Set(trades.map((t) => t.ts)).size).toBe(1);
    expect(p.wallet.sgam).toBe(units(8000));
    expect(p.bundle!.coin).toBe(p.wallet.coin);
    // public: anonymous wallets, not the player's id or name; the bundle hides from the public supply share
    const wire = trades.map((t) => views.tradeWire(m, t));
    for (const w of wire) { expect(w.actorId).not.toBe(p.id); expect(w.actorName).not.toBe(p.name); expect(w.kind).toBe('BUNDLE'); }
    expect(views.playerPublic(m, p).supplyShare).toBe(0);
    // the owner sees their own bundle trades
    expect(p.trades.every((t) => t.actorId === p.id && t.actorName.startsWith('📦'))).toBe(true);
    expect(views.myState(m, p).bundle?.wallets).toBe(trades.length);
    // once per coin, minimum size, slippage protection
    expect(m.playerBundle('u0', { amount: units(100).toString(), minOut: '0', clientId: clientId() })).toMatchObject({ ok: false, error: 'ALREADY_BUNDLED' });
    join(m, 'u9', 10_000);
    expect(m.playerBundle('u9', { amount: units(10).toString(), minOut: '0', clientId: clientId() })).toMatchObject({ ok: false, error: 'BUNDLE_TOO_SMALL' });
    expect(m.playerBundle('u9', { amount: units(100).toString(), minOut: units(1e12).toString(), clientId: clientId() })).toMatchObject({ ok: false, error: 'SLIPPAGE_EXCEEDED' });
    expect(sgamAccounted(m)).toBe(sgamBroughtIn(m));
    void sent;
    m.dispose();
  });

  it('a rug dumps the whole bundle at once; with an honest dev the coin lives on', () => {
    const { m } = makeRound({ bots: 0, humans: 1, rules: { rugChance: 0 } });
    const p = m.byUser('u0')!;
    m.playerBundle('u0', { amount: units(5000).toString(), minOut: '0', clientId: clientId() });
    const before = m.market.price;
    const r = m.playerRug('u0', { clientId: clientId() });
    expect(r.ok).toBe(true);
    expect(p.wallet.coin).toBe(0n);
    expect(p.bundle!.dumped).toBe(true);
    expect(m.market.price < before).toBe(true);
    expect(m.playerRug('u0', { clientId: clientId() })).toMatchObject({ ok: false, error: 'NO_BUNDLE' });
    m.tick(Date.now() + 1000);
    expect(m.status).toBe('LIVE'); // honest dev: a dump alone never kills the coin
    expect(sgamAccounted(m)).toBe(sgamBroughtIn(m));
    m.dispose();
  });

  it('a dump that is big for the market cap makes a scam dev pull → the player rugged the coin', async () => {
    const { m, sent } = makeRound({ bots: 0, humans: 2, balance: 200_000, rules: { rugChance: 1 } });
    Object.assign(m.fate!.plan!, { greed: 100, patienceMs: 1e9, crash: 0.15, bundleGreed: null });
    await vi.advanceTimersByTimeAsync(50_000); // the dev watches after min(60 s, 15%) = 45 s
    expect(m.playerBundle('u0', { amount: units(150_000).toString(), minOut: '0', clientId: clientId() }).ok).toBe(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(m.fate!.rug).toBe(false);          // pumping makes a new high, no reason to pull yet
    expect(m.playerRug('u0', { clientId: clientId() }).ok).toBe(true);
    for (let s = 0; s < 40 && m.status === 'LIVE'; s++) await vi.advanceTimersByTimeAsync(1000);
    expect(m.fate!.reason).toBe('CRASH');
    expect(m.status).toBe('ENDED');
    expect(m.results!.endReason).toBe('RUGGED');
    expect(m.results!.ruggedBy).toBe('u0');   // the player, not the dev, gets the blame
    expect(sent.find((x) => x.event === 'round:alert' && x.data.kind === 'RUGGED')!.data.params.dev).toBe('u0');
    expect(sgamAccounted(m)).toBe(sgamBroughtIn(m));
    m.dispose();
  });

  it('a small dump on a big market does not kill the coin', async () => {
    const { m } = makeRound({ bots: 0, humans: 2, balance: 200_000, rules: { rugChance: 1 } });
    Object.assign(m.fate!.plan!, { greed: 100, patienceMs: 1e9, crash: 0.15, bundleGreed: null });
    m.playerTrade('u1', { side: 'buy', amount: units(150_000).toString(), minOut: '0', clientId: clientId() });
    await vi.advanceTimersByTimeAsync(50_000);
    m.playerBundle('u0', { amount: units(200).toString(), minOut: '0', clientId: clientId() });
    m.playerRug('u0', { clientId: clientId() });
    for (let s = 0; s < 20; s++) await vi.advanceTimersByTimeAsync(1000);
    expect(m.fate!.rug).toBe(false);
    expect(m.status).toBe('LIVE');
    m.dispose();
  });
});
