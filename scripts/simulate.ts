/**
 * Headless balance simulation of the global game: runs complete rounds with AI traders
 * (plus one idle human seat that only holds SGAM) and prints what happened.
 *
 *   npm run sim -- [rounds=5] [bots=24] [difficulty=NORMAL] [roundSec=900] [rugChance=0.95]
 *
 * Uses the real Match / Market / bots / events / gas / settlement. The clock is fake
 * (`autoTick: false` + a patched `Date.now`), so a 15-minute round takes about a second.
 * After every simulated second it checks the money invariant: SGAM in wallets + curve
 * reserve + fees + burned must equal the SGAM brought in. Exit code 1 if it ever breaks.
 */
export {};
process.env.DATABASE_URL ??= 'postgresql://sim:sim@127.0.0.1:1/sim';
const { Match } = await import('../server/game/match');
const { NullPersistence } = await import('../server/game/persistence');
const { curveForRound } = await import('../server/game/loop');
const { mintCoin } = await import('../server/game/coinName');
const { Rng } = await import('../server/game/rng');
const { units } = await import('../shared/units');
const { fmtPrice } = await import('../shared/format');
type GameRules = import('../shared/types').GameRules;

const rounds = Number(process.argv[2] ?? 5);
const bots = Number(process.argv[3] ?? 24);
const difficulty = (process.argv[4] ?? 'NORMAL') as 'EASY' | 'NORMAL' | 'HARD';
const roundSec = Number(process.argv[5] ?? 900);
const rugChance = Number(process.argv[6] ?? 0.95);

const RULES: GameRules = {
  roundSec, breakSec: 20, minBalance: 10, startingBalance: 10_000, reliefAmount: 10_000,
  maxSupply: '1000000000', feeBps: 100, gasIntervalSec: 60, gasBpsPerLevel: 5,
  rugChance, deadMarketCap: 5_000, bundleMinSgam: 50,
};
const TICK_MS = 250;

let now = Date.UTC(2027, 0, 1);
Date.now = () => now;

let broken = false;
let rugged = 0;
let lastLiquidity = 0n;
const recent: string[] = [];

for (let r = 0; r < rounds; r++) {
  const coin = mintCoin(new Rng(7000 + r), recent);
  recent.push(coin.symbol);
  const m = new Match({
    id: `sim${r}`, number: r + 1, coin, rules: RULES, botCount: bots, difficulty, seed: 1000 + r,
    curve: curveForRound(lastLiquidity, bots, RULES.startingBalance),
    persistence: new NullPersistence(), autoTick: false,
    hooks: { emitAll() {}, emitTo() {}, onEnded() {} },
  });
  m.open();
  m.addHuman({ userId: 'idle', name: 'IdleHolder', color: '#fff', level: 1, walletAddress: 'x', isAgent: false, balance: units(10_000) });

  // Every participant counts — including the outside "whale" NPCs that bring their own SGAM.
  const everyone = () => [...m.participants.values()];
  const broughtIn = () => everyone().reduce((a, p) => a + p.wallet.startingSgam, 0n);
  const accounted = () => everyone().reduce((a, p) => a + p.wallet.sgam, 0n)
    + m.market.state.realSgam + m.market.state.feesCollected + m.gasBurned + m.abilityBurned;

  const t0 = performance.now();
  for (let step = 0; m.status === 'LIVE' && step < (roundSec + 5) * 1000 / TICK_MS; step++) {
    now += TICK_MS;
    m.tick(now);
    if (step % 4 === 0 && accounted() !== broughtIn()) {
      broken = true;
      console.error(`✘ money invariant broken in round ${r + 1} at ${step * TICK_MS / 1000}s: ${accounted()} ≠ ${broughtIn()}`);
      break;
    }
  }
  const ms = performance.now() - t0;
  const res = m.results;
  if (!res) { console.error(`✘ round ${r + 1} never reached the bell`); broken = true; m.dispose(); continue; }
  lastLiquidity = m.competitors.reduce((a, p) => a + p.wallet.startingSgam, 0n);

  const byType = new Map<string, number>();
  for (const t of m.market.trades) {
    const p = m.participants.get(t.actorId);
    const k = p?.personality ?? p?.kind ?? '?';
    byType.set(k, (byType.get(k) ?? 0) + 1);
  }
  const events = m.feed.filter((f) => f.kind === 'EVENT' || f.kind === 'NEWS').map((f) => f.key);
  const alive = res.rankings.filter((x) => x.status === 'ALIVE').length;

  console.log(`\n═══ Round ${r + 1} ${coin.name} ($${coin.symbol}) · ${difficulty} · ${bots} bots · simulated in ${ms.toFixed(0)} ms`);
  console.log(`  depth ${(Number(m.curve.initialVirtualSgam) / 1e6).toLocaleString('en-US')} SGAM · ${res.stats.totalTrades} trades · volume ${(Number(res.stats.totalVolume) / 1e6).toFixed(0)} SGAM`);
  console.log(`  price ${fmtPrice(m.market.initialPrice)} → ${fmtPrice(res.stats.finalPrice)} (peak ${fmtPrice(res.stats.peakPrice)}, low ${fmtPrice(res.stats.lowPrice)}) · rugs ${res.stats.rugPulls} · exposed ${res.stats.scammersExposed}`);
  const fate = m.fate!;
  const npc = (role: string) => m.market.trades.filter((t) => m.participants.get(t.actorId)?.npcRole === role);
  if (res.endReason === 'RUGGED') rugged++;
  if (process.env.SIM_CURVE) {
    const per: number[] = [];
    for (const t of m.market.trades) per[Math.floor((t.ts - m.startedAt!) / 60_000)] = t.priceAfter;
    console.log('  price/launch per minute:', per.map((x) => (x / m.market.initialPrice).toFixed(2)).join(' '));
  }
  console.log(`  ${res.endReason === 'RUGGED' ? '☠ RUGGED' : '✔ SURVIVED'} after ${(res.stats.durationMs / 1000).toFixed(0)}s · final market cap ${(Number(res.finalMarketCap) / 1e6).toFixed(0)} SGAM · bundle trades ${npc('BUNDLER').length} · dev pulled ${(Number(npc('DEV')[0]?.sgam ?? 0n) / 1e6).toFixed(0)} SGAM · dev ${fate.plan?.scammer ? 'scam' : 'honest'} · ${fate.rug ? `pulled for ${fate.reason} at ${((fate.rugAt! - m.startedAt!) / 1000).toFixed(0)}s` : 'no pull'} · peak ×${(res.stats.peakPrice / m.market.initialPrice).toFixed(2)}`);
  if (res.endReason === 'RUGGED' ? Number(res.finalMarketCap) >= RULES.deadMarketCap * 1e6 : res.stats.durationMs < roundSec * 1000) {
    broken = true; console.error('✘ end reason does not match the market');
  }
  console.log(`  settlement: ${(Number(res.settlement.reserve) / 1e6).toFixed(0)} SGAM to ${res.settlement.holders} holders · alive ${alive}/${res.players}`);
  console.log('  trades by type:', Object.fromEntries(byType));
  console.log(`  events (${events.length}):`, [...new Set(events)].join(', '));
  for (const row of res.rankings.slice(0, 8)) {
    console.log(`  #${String(row.rank).padStart(2)} ${row.name.padEnd(16)} ${(row.personality ?? row.kind).padEnd(13)} ${row.role.padEnd(9)} ${row.status.padEnd(10)} ${(Number(row.finalValue) / 1e6).toFixed(0).padStart(7)} SGAM  ${(row.pnlPct * 100).toFixed(1).padStart(6)}%  trades ${row.trades}`);
  }
  m.dispose();
}

console.log(`\n${rugged}/${rounds} coins rugged (rugChance ${rugChance})`);
console.log(broken ? '\n✘ SIMULATION FOUND PROBLEMS' : '\n✔ money invariant held every simulated second of every round');
process.exit(broken ? 1 : 0);
