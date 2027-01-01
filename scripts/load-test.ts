/**
 * Load test: hundreds/thousands of trading agents in the one global round.
 *
 *   npx tsx scripts/load-test.ts [agents=500] [tradeSeconds=45]
 *
 * Starts an isolated test server (24 AI bots), signs in N agent wallets (SIWS, `agent: true`),
 * connects them all over WebSocket, joins them to the live round, lets every agent place a
 * random buy/sell every 2–6 s, then rings the bell and checks every balance was written back.
 *
 * Reports: sign-in / join throughput, trade ack latency (p50/p95/p99), rejected-trade codes,
 * 1 Hz tick regularity seen by clients, curve consistency across clients, server memory,
 * CPU and event-loop delay, and how long the bell (settlement + DB write-back) took.
 */
import { startTestServer } from './lib/testServer';
import { signInAgent, connectAgent, join, view, trade, type Agent } from './lib/agentClient';
import type { RoundTick, RoundResults, UserPublic } from '../shared/types';

const N = Number(process.argv[2] ?? 500);
const TRADE_SEC = Number(process.argv[3] ?? 45);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : NaN; };
const ms = (x: number) => `${x.toFixed(0)} ms`;

/** Run `fn` over items with at most `limit` in flight. */
async function pool<T, R>(items: T[], limit: number, fn: (t: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

const server = await startTestServer({ roundSec: 600, breakSec: 60, bots: 24, env: { AUTH_RATE_BURST: '100000', AUTH_RATE_PER_SEC: '100000' } });
const BASE = server.url;
const metrics = async (reset = false) => (await fetch(`${BASE}/api/test/metrics${reset ? '?reset=1' : ''}`)).json();
let failures = 0;
const check = (cond: unknown, what: string) => { console.log(`${cond ? '  ✔' : '  ✘'} ${what}`); if (!cond) failures++; };

try {
  console.log(`Load test: ${N} agents, ${TRADE_SEC}s of trading\n`);
  const m0 = await metrics(true);

  let t = performance.now();
  const sessions = await pool(Array.from({ length: N }, (_, i) => i), 64, (i) => signInAgent(BASE, `Agent-${String(i).padStart(4, '0')}`));
  const signInS = (performance.now() - t) / 1000;
  console.log(`1. signed in ${N} agent wallets in ${signInS.toFixed(1)} s (${(N / signInS).toFixed(0)}/s)`);

  t = performance.now();
  const agents: Agent[] = await pool(sessions, 128, (s) => connectAgent(BASE, s));
  console.log(`2. ${agents.length} WebSocket connections in ${((performance.now() - t) / 1000).toFixed(1)} s`);

  t = performance.now();
  const joinLat: number[] = [];
  const joins = await pool(agents, 128, async (a) => { const t0 = performance.now(); const r = await join(a); joinLat.push(performance.now() - t0); return r; });
  const joined = joins.filter((j) => j.ok).length;
  console.log(`3. ${joined}/${N} joined the live round in ${((performance.now() - t) / 1000).toFixed(1)} s (join p95 ${ms(pct(joinLat, 95))})`);
  check(joined === N, 'every agent got a seat');
  const roundId = joins.find((j) => j.ok)!.data!.id;

  // tick regularity on a sample of clients
  const tickGaps: number[] = [];
  for (const a of agents.slice(0, 25)) {
    let last = 0;
    a.sock.on('round:tick', () => { const now = performance.now(); if (last) tickGaps.push(now - last); last = now; });
  }
  let batches = 0;
  agents[0].sock.on('round:trades', () => batches++);

  console.log(`4. trading for ${TRADE_SEC}s…`);
  await metrics(true);
  const lat: number[] = [];
  const codes = new Map<string, number>();
  let ok = 0;
  const stopAt = Date.now() + TRADE_SEC * 1000;
  await Promise.all(agents.map(async (a, i) => {
    await sleep((i * 37) % 3000);
    let coin = 0n;
    while (Date.now() < stopAt) {
      const sell = coin > 0n && Math.random() < 0.45;
      const amount = sell ? coin / 2n : BigInt(Math.floor(50 + Math.random() * 450)) * 1_000_000n;
      const t0 = performance.now();
      const r = await trade(a, sell ? 'sell' : 'buy', amount);
      lat.push(performance.now() - t0);
      if (r.ok) { ok++; const d = r.data as { amountOut: string }; coin += sell ? -amount : BigInt(d.amountOut); }
      else codes.set(r.error, (codes.get(r.error) ?? 0) + 1);
      await sleep(2000 + Math.random() * 4000);
    }
  }));
  const mTrade = await metrics();
  const sent = lat.length;
  console.log(`   ${sent} orders sent, ${ok} executed (${(ok / TRADE_SEC).toFixed(0)} trades/s from agents, plus the 24 AI bots)`);
  console.log(`   ack latency p50 ${ms(pct(lat, 50))} · p95 ${ms(pct(lat, 95))} · p99 ${ms(pct(lat, 99))} · max ${ms(Math.max(...lat))}`);
  if (codes.size) console.log('   rejected:', Object.fromEntries(codes));
  console.log(`   ticks seen by clients: gap p50 ${ms(pct(tickGaps, 50))} · p99 ${ms(pct(tickGaps, 99))} · trade batches ${batches} (${(batches / TRADE_SEC).toFixed(1)}/s)`);
  console.log(`   server: ${mTrade.players} players · RSS ${mTrade.rssMb} MB · heap ${mTrade.heapMb} MB · CPU ${((mTrade.cpuMs - m0.cpuMs) / 1000).toFixed(1)} s since start · event-loop delay p50 ${mTrade.loopDelayMs.p50} ms / p99 ${mTrade.loopDelayMs.p99} ms / max ${mTrade.loopDelayMs.max} ms`);
  check(pct(lat, 95) < 500, 'trade ack p95 under 500 ms');
  check(!codes.has('TIMEOUT') && !codes.has('SERVER_ERROR'), 'no timeouts or server errors');

  await sleep(1500);
  const sample = await Promise.all(agents.filter((_, i) => i % Math.ceil(N / 10) === 0).map((a) => view(a)));
  check(new Set(sample.map((s) => s.ok && `${s.data!.market.virtualSgam}/${s.data!.market.virtualCoin}`)).size === 1, 'sampled clients all see the identical curve state');

  console.log('5. the bell');
  const ended = new Set<string>();
  let results: RoundResults | null = null;
  for (const a of agents) a.sock.once('round:ended', (d: { results: RoundResults }) => { ended.add(a.userId); results = d.results; });
  t = performance.now();
  await fetch(`${BASE}/api/test/end`, { method: 'POST' });
  while (ended.size < N && performance.now() - t < 30_000) await sleep(50);
  console.log(`   results delivered to ${ended.size}/${N} agents in ${ms(performance.now() - t)}`);
  const auth = { authorization: `Bearer ${agents[0].token}` };
  while (performance.now() - t < 120_000) {
    const r = await (await fetch(`${BASE}/api/rounds/${roundId}`, { headers: auth })).json();
    if (r.round?.status === 'ENDED') break;
    await sleep(200);
  }
  console.log(`   round saved (settlement + ${N + 24} balances, seats, wallets) ${ms(performance.now() - t)} after the bell`);
  check(results !== null && (results as RoundResults).players === N + 24, `results rank all ${N + 24} traders`);

  // spot-check balances: kept = entry (10,000) + round P&L
  let good = 0;
  const checkIdx = agents.filter((_, i) => i % Math.ceil(N / 40) === 0);
  for (const a of checkIdx) {
    const v = await view(a);
    const u: UserPublic = (await (await fetch(`${BASE}/api/auth/me`, { headers: { authorization: `Bearer ${a.token}` } })).json()).user;
    const mine = v.ok ? v.data!.results?.mine : null;
    if (mine && BigInt(u.balance) === 10_000_000_000n + BigInt(mine.pnl)) good++;
  }
  check(good === checkIdx.length, `balances written back correctly (${good}/${checkIdx.length} sampled agents)`);
} catch (e) {
  failures++;
  console.error('✘ load test crashed:', e);
} finally {
  await server.stop();
}
console.log(failures ? `\n${failures} check(s) FAILED` : '\nLOAD TEST PASSED');
process.exit(failures ? 1 : 0);
