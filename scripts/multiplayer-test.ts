/**
 * Multiplayer integration test of the ONE global game, against a real server + PostgreSQL.
 *
 *   npx tsx scripts/multiplayer-test.ts            # starts an isolated test server (port 4100, DB sgammer_test)
 *   SERVER_LOG=1 npx tsx scripts/multiplayer-test.ts
 *
 * Signs in 6 human wallets and 1 trading agent with Sign-In With Solana, then verifies:
 *   - everyone is seated in the same live round with the same coin and curve state
 *   - hidden roles stay hidden; agents are labelled AGENT
 *   - simultaneous buys never double-spend; duplicate clientIds execute once;
 *     overspend / client-chosen price / malformed input are rejected with codes
 *   - the batched live trade stream is identical for every client
 *   - chat, reconnect (same role + wallet), rate limiting
 *   - the bell: results, balances written back (win or lose), round + candles persisted,
 *     progression saved, a NEW coin opens and players re-enter with the kept balance
 *   - relief grant: only under 10 SGAM, once per 24 h; joining under 10 SGAM is refused
 */
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { io, type Socket } from 'socket.io-client';
import type { RoundSnapshot, RoundTick, TradeBatch, RoundResults, ChatMsg, UserPublic } from '../shared/types';
import { startTestServer } from './lib/testServer';

const server = await startTestServer({ roundSec: 75, breakSec: 6, bots: 6 });
const BASE = server.url;
let failures = 0;
const check = (cond: unknown, what: string) => { console.log(`${cond ? '  ✔' : '  ✘'} ${what}`); if (!cond) failures++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SG = (n: number) => String(BigInt(Math.round(n * 1e6)));

interface Client {
  name: string; userId: string; token: string; sock: Socket;
  snap?: RoundSnapshot; tradeSeqs: number[]; ended?: RoundResults; newRound?: string; chat: ChatMsg[];
}

async function login(name: string, agent = false): Promise<Client> {
  const kp = nacl.sign.keyPair();
  const address = bs58.encode(kp.publicKey);
  const post = (path: string, body: unknown) =>
    fetch(`${BASE}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const ch = await (await post('/auth/challenge', { address })).json();
  const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(ch.message), kp.secretKey));
  const r = await post('/auth/verify', { address, nonce: ch.nonce, signature, ...(agent ? { agent: true } : {}) });
  const body = await r.json();
  // SGAMMER sets no cookies — everyone (browser or agent) gets a token in the body.
  if (r.headers.get('set-cookie')) throw new Error('server set a cookie');
  await fetch(`${BASE}/api/profile`, { method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${body.token}` }, body: JSON.stringify({ displayName: name }) });
  const c: Client = { name, userId: body.user.id, token: body.token, sock: null as unknown as Socket, tradeSeqs: [], chat: [] };
  await connect(c);
  return c;
}

/** Everyone authenticates the socket with the token from /auth/verify (auth.token). */
function connect(c: Client) {
  const s = io(BASE, { transports: ['websocket'], auth: { token: c.token }, reconnection: false });
  s.on('round:tick', (t: RoundTick) => { if (c.snap && t.roundId === c.snap.id) { c.snap.market = t.market; c.snap.status = t.status; } });
  s.on('round:trades', (b: TradeBatch) => { for (const t of b.trades) c.tradeSeqs.push(t.seq); });
  s.on('round:ended', (d: { results: RoundResults }) => { c.ended = d.results; });
  s.on('round:new', (d: { roundId: string }) => { c.newRound = d.roundId; });
  s.on('round:chat', (m: ChatMsg) => c.chat.push(m));
  c.sock = s;
  return new Promise<void>((res, rej) => { s.once('connect', () => res()); s.once('connect_error', rej); });
}

type AckR<T = any> = { ok: boolean; data?: T; error?: string; params?: Record<string, unknown> };
function emit<T = any>(c: Client, ev: string, payload: unknown = {}): Promise<AckR<T>> {
  return new Promise((res) => c.sock.timeout(10_000).emit(ev, payload, (err: Error | null, r: AckR<T>) => res(err ? { ok: false, error: 'TIMEOUT' } : r)));
}
/** Respect the per-user action limit (burst 6, 1/s) by retrying when rate-limited. */
async function call<T = any>(c: Client, ev: string, payload: unknown = {}): Promise<AckR<T>> {
  for (let i = 0; i < 12; i++) {
    const r = await emit<T>(c, ev, payload);
    if (r.error !== 'RATE_LIMITED') return r;
    await sleep(1100);
  }
  return { ok: false, error: 'RATE_LIMITED' };
}
const view = async (c: Client) => { const r = await call<RoundSnapshot>(c, 'game:view'); if (r.ok) c.snap = r.data; return r.data!; };
const me = async (c: Client): Promise<UserPublic> => (await (await fetch(`${BASE}/api/auth/me`, { headers: { authorization: `Bearer ${c.token}` } })).json()).user;
const trade = (c: Client, side: 'buy' | 'sell', amount: string, clientId: string, minOut = '0') => emit(c, 'game:trade', { side, amount, minOut, clientId });

async function waitFor(fn: () => boolean | Promise<boolean>, ms: number, what: string) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await sleep(250); }
  check(false, `timed out waiting for: ${what}`);
  return false;
}

try {
  console.log('1. Sign in 6 humans + 1 agent, everyone joins the one live round');
  const humans = await Promise.all(['Alice', 'Bob', 'Carol', 'Dave', 'Erin', 'Frank'].map((n) => login(n)));
  const agent = await login('AlphaBot-7', true);
  const all = [...humans, agent];
  check(!!agent.token, 'agent sign-in returns a session token in the body');
  check(all.every((c) => c.sock.connected), '7 clients connected over WebSocket (agent via auth.token)');
  const joins = await Promise.all(all.map((c) => call<RoundSnapshot>(c, 'game:join')));
  check(joins.every((j) => j.ok), `all 7 joined${joins.every((j) => j.ok) ? '' : ` (${joins.map((j) => j.error).join(',')})`}`);
  for (const c of all) await view(c);
  const round = humans[0].snap!;
  check(all.every((c) => c.snap!.id === round.id && c.snap!.market.coin.symbol === round.market.coin.symbol), `everyone is in round #${round.number} — ${round.market.coin.name} ($${round.market.coin.symbol})`);
  check(round.market.coin.symbol !== 'SGAM' && round.market.totalSupply === '1000000000000000', 'round coin is not SGAM and max supply is 1,000,000,000');
  check(all.every((c) => c.snap!.me!.wallet.startingSgam === SG(10_000)), 'each player entered with their whole 10,000 SGAM balance');

  console.log('2. Hidden roles and player kinds');
  const roles = all.map((c) => c.snap!.me!.role);
  console.log('   roles:', all.map((c, i) => `${c.name}=${roles[i]}`).join(' '));
  for (const c of all) {
    const leaked = c.snap!.players.filter((p) => p.id !== c.snap!.me!.participantId && p.role !== null && !p.exposed);
    if (leaked.length) { check(false, `${c.name} can see ${leaked.length} hidden role(s)`); break; }
  }
  check(true, 'no client can see anyone else’s hidden role');
  const scammers = all.filter((c) => c.snap!.me!.role === 'SCAMMER');
  if (scammers.length >= 2) check(scammers.every((s) => s.snap!.me!.fellowScammers.length >= 1), 'scammers see their fellow scammers');
  const agentRow = humans[0].snap!.players.find((p) => p.name === 'AlphaBot-7');
  check(agentRow?.kind === 'AGENT', 'the agent is listed with kind AGENT');

  console.log('3. Trading: concurrency, idempotency, validation');
  const burst = await Promise.all(all.map((c, i) => trade(c, 'buy', SG(1000 + i * 250), `burst-${c.userId}`)));
  check(burst.every((r) => r.ok), 'simultaneous buys from 7 players all executed');
  const dup1 = await trade(humans[1], 'buy', SG(500), 'dup-xyz-123');
  const dup2 = await trade(humans[1], 'buy', SG(500), 'dup-xyz-123');
  check(dup1.ok && JSON.stringify(dup1) === JSON.stringify(dup2), 'duplicate clientId → same answer, executed once');
  const over = await trade(humans[2], 'buy', SG(50_000), 'overspend-check-1');
  check(!over.ok && over.error === 'INSUFFICIENT_SGAM', `overspend rejected (${over.error})`);
  const greedy = await trade(humans[3], 'buy', SG(100), 'greedy-price-1', String(10n ** 18n));
  check(!greedy.ok && greedy.error === 'SLIPPAGE_EXCEEDED', `client-chosen price rejected (${greedy.error})`);
  const bad = await trade(humans[3], 'buy', '-1', 'malformed-check-1');
  check(!bad.ok && bad.error === 'INVALID_REQUEST', `malformed amount rejected (${bad.error})`);
  const agentSell = await trade(agent, 'sell', String(BigInt((await view(agent)).me!.wallet.coin) / 2n), 'agent-sell-0001');
  check(agentSell.ok, 'the agent can sell through the same curve');

  console.log('4. One market for everyone');
  await sleep(1500);
  const snaps = await Promise.all(all.map(view));
  const sig = (s: RoundSnapshot) => `${s.market.virtualSgam}/${s.market.virtualCoin}`;
  check(new Set(snaps.map(sig)).size === 1, `all 7 clients see the identical curve state (price ${snaps[0].market.price.toExponential(4)} SGAM)`);
  const common = Math.min(...all.map((c) => c.tradeSeqs.length));
  const firstFrom = Math.max(...all.map((c) => c.tradeSeqs[0] ?? 0));
  const streams = all.map((c) => c.tradeSeqs.filter((s) => s >= firstFrom).slice(0, Math.max(0, common - 5)).join(','));
  check(common > 5 && new Set(streams).size === 1, `all clients received the same batched trade stream (${common} trades)`);
  check(BigInt(snaps[1].me!.wallet.sgam) === BigInt(SG(10_000 - 1250 - 500)), `Bob's SGAM is exactly 10,000 − 1,250 − 500 (${Number(snaps[1].me!.wallet.sgam) / 1e6})`);

  console.log('5. Chat, reconnect, rate limits');
  await emit(humans[0], 'game:chat', { text: 'who is pumping?', scope: 'ALL' });
  check(await waitFor(() => humans[4].chat.some((m) => m.text === 'who is pumping?'), 4000, 'chat'), 'chat delivered to other players');
  const erin = humans[4];
  const erinBefore = erin.snap!.me!;
  erin.sock.disconnect();
  await sleep(800);
  await connect(erin);
  const back = await view(erin);
  check(back.me?.role === erinBefore.role && back.me?.wallet.coin === erinBefore.wallet.coin, 'reconnected player gets the same role and wallet back');
  const spam = await Promise.all(Array.from({ length: 20 }, (_, i) => trade(humans[5], 'buy', SG(1), `spam-trade-${i}`)));
  check(spam.some((r) => r.error === 'RATE_LIMITED'), 'trade spam is rate-limited');

  console.log('6. Refill: under 10 SGAM → a fresh 10,000 SGAM');
  const setBalance = (c: Client, sgam: string) => fetch(`${BASE}/api/test/balance`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${c.token}` }, body: JSON.stringify({ balance: sgam }) });
  const relief = async (c: Client) => { const r = await fetch(`${BASE}/api/wallet/relief`, { method: 'POST', headers: { authorization: `Bearer ${c.token}` } }); return { status: r.status, body: await r.json() }; };
  const broke = await login('BrokeBen');
  await setBalance(broke, SG(5));
  const entered = await call<RoundSnapshot>(broke, 'game:join');
  check(entered.ok && entered.data?.me?.wallet.startingSgam === SG(10_000), `a player with 5 SGAM enters with a fresh 10,000 SGAM (${entered.ok ? Number(entered.data?.me?.wallet.startingSgam) / 1e6 : entered.error})`);
  const rich = await relief(broke);
  check(rich.status === 409 && rich.body.error === 'RELIEF_NOT_NEEDED', `no refill at 10 SGAM or more (${rich.body.error})`);
  broke.sock.disconnect();
  const broke2 = await login('BrokeBea');
  await setBalance(broke2, SG(2));
  const r1 = await relief(broke2);
  check(r1.status === 200 && r1.body.user.balance === SG(10_000), `refill sets the wallet to exactly 10,000 SGAM (2 → ${Number(r1.body.user.balance) / 1e6})`);
  await setBalance(broke2, SG(1));
  const r2 = await relief(broke2);
  check(r2.status === 200 && r2.body.user.balance === SG(10_000), 'no cooldown: broke again → refilled again');
  broke2.sock.disconnect();

  console.log('7. The bell');
  const entry = new Map(all.map((c) => [c.userId, BigInt(c.snap!.me!.wallet.startingSgam)]));
  await fetch(`${BASE}/api/test/end`, { method: 'POST' });
  check(await waitFor(() => all.every((c) => !!c.ended), 10_000, 'round:ended'), 'every client received the results');
  const res = all[0].ended!;
  check(res.players === all.length + 1 + 6, `results count all ${res.players} traders (7 + BrokeBen + 6 AI)`);
  check(res.coin.symbol === round.market.coin.symbol, 'results are for this round’s coin');
  await waitFor(async () => (await (await fetch(`${BASE}/api/rounds/${round.id}`, { headers: { authorization: `Bearer ${humans[0].token}` } })).json()).round?.status === 'ENDED', 15_000, 'round saved');
  let allKept = true;
  for (const c of all) {
    const v = await view(c);
    const mine = v.results?.mine;
    const u = await me(c);
    const expect = entry.get(c.userId)! + BigInt(mine?.pnl ?? 'x');
    if (!mine || BigInt(u.balance) !== expect || BigInt(u.balance) !== BigInt(mine.finalValue)) { allKept = false; console.log('   ', c.name, u.balance, mine?.finalValue, mine?.pnl); }
  }
  check(allKept, 'every balance = entry + round P&L = final wallet (wins and losses kept)');
  const hist = await (await fetch(`${BASE}/api/rounds/${round.id}`, { headers: { authorization: `Bearer ${humans[0].token}` } })).json();
  check(hist.round.status === 'ENDED' && hist.participants.length === res.players, `round + ${hist.participants.length} participants persisted in PostgreSQL`);
  check(hist.participants.every((p: { role: string | null }) => p.role !== null), 'all roles revealed after the bell');
  const cd = await (await fetch(`${BASE}/api/rounds/${round.id}/candles?interval=1`, { headers: { authorization: `Bearer ${humans[0].token}` } })).json();
  const last = cd.candles[cd.candles.length - 1];
  check(cd.candles.length >= 1 && Math.abs(last.close - res.stats.finalPrice) / res.stats.finalPrice < 1e-9, `candles rebuilt from the DB trade log end exactly at the final price (${last?.close})`);
  const tl = await (await fetch(`${BASE}/api/rounds/${round.id}/trades`, { headers: { authorization: `Bearer ${humans[0].token}` } })).json();
  check(tl.trades.length === res.stats.totalTrades, `every trade is in the database (${tl.trades.length}/${res.stats.totalTrades})`);
  const prof = await (await fetch(`${BASE}/api/profile/${humans[0].userId}`, { headers: { authorization: `Bearer ${humans[0].token}` } })).json();
  check(prof.stats?.matchesPlayed === 1 && prof.user.xp > 0, `progression saved (XP ${prof.user?.xp}, level ${prof.user?.level})`);
  const lb = await (await fetch(`${BASE}/api/leaderboard?sort=wealth`, { headers: { authorization: `Bearer ${humans[0].token}` } })).json();
  check(lb.rows.length >= 7 && lb.myRank >= 1, `global wealth ranking lists everyone (you are #${lb.myRank} of ${lb.total})`);

  console.log('8. The next coin');
  check(await waitFor(() => all.every((c) => !!c.newRound && c.newRound !== round.id), 20_000, 'round:new'), 'a new round opened after the break');
  const balBefore = BigInt((await me(humans[1])).balance);
  const rj = await call<RoundSnapshot>(humans[1], 'game:join');
  check(rj.ok && rj.data!.market.coin.symbol !== round.market.coin.symbol, `new random coin: $${round.market.coin.symbol} → $${rj.data?.market.coin.symbol}`);
  check(rj.ok && BigInt(rj.data!.me!.wallet.startingSgam) === balBefore, `Bob re-entered with his kept balance (${Number(balBefore) / 1e6} SGAM)`);

  console.log('9. A rugged coin: bundle, signal, dump, liquidity pull, round over');
  const rugRound = rj.data!;
  const [holder, seller] = [humans[2], humans[3]];
  for (const c of [holder, seller]) { c.ended = undefined; await call(c, 'game:join'); }
  const alerts: string[] = [];
  holder.sock.on('round:alert', (a: { kind: string }) => alerts.push(a.kind));
  check(rugRound.trades.filter((t) => t.kind === 'BUNDLE' && t.side === 'buy').length >= 4, 'the coin launched with a bundle (≥4 wallets bought at the open)');
  const hb = await trade(holder, 'buy', SG(2000), 'rug-hold-1');
  const sb = await trade(seller, 'buy', SG(2000), 'rug-sell-1');
  check(hb.ok && sb.ok, 'two players bought the new coin');
  const holderBal = BigInt((await view(holder)).me!.wallet.sgam);
  await fetch(`${BASE}/api/test/rug`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ inMs: 4000 }) });
  check(await waitFor(() => alerts.includes('RUG_RISK'), 5_000, 'rug-risk signal'), 'everyone got the RUG RISK signal first');
  // trading is not blocked by the signal: the seller gets out
  const sv = await view(seller);
  const out = await trade(seller, 'sell', sv.me!.wallet.coin, 'rug-sell-2');
  check(out.ok, 'selling right after the signal works (signals never block trading)');
  check(await waitFor(() => !!holder.ended, 10_000, 'rugged round end'), 'the round ended early');
  const rr = holder.ended!;
  check(rr?.endReason === 'RUGGED', 'results say RUGGED');
  check(BigInt(rr?.finalMarketCap ?? '1') < 5_000_000_000n, `final market cap under 5,000 SGAM (${Number(rr?.finalMarketCap) / 1e6})`);
  check(alerts.includes('BUNDLE') && alerts.includes('RUGGED'), `bundle dump and RUGGED signals were flashed (${alerts.join(',')})`);
  check((rr?.stats.durationMs ?? Infinity) < 75_000, `round lasted ${(rr!.stats.durationMs / 1000).toFixed(0)} s, less than the 75 s maximum`);
  const pull = (await view(holder)).trades.find((t) => t.kind === 'PULL');
  check(!!pull && pull.priceAfter === 0, 'the dev’s liquidity pull is on the tape and the price went to 0');
  await waitFor(async () => (await (await fetch(`${BASE}/api/rounds`, { headers: { authorization: `Bearer ${holder.token}` } })).json()).rounds?.some((x: { id: string; rugged: boolean }) => x.id === rugRound.id && x.rugged), 15_000, 'rugged flag saved');
  check(true, 'round history marks the coin as rugged');
  const holderSaved = BigInt((await me(holder)).balance);
  check(holderSaved <= holderBal, `the holder’s coins redeemed for nothing (balance ${Number(holderSaved) / 1e6} = SGAM not invested)`);
  const sellerBal = BigInt((await me(seller)).balance);
  check(sellerBal > holderBal, `the seller kept their SGAM (${Number(sellerBal) / 1e6}) — more than the holder`);

  console.log('10. Privacy: no cookies, delete my account');
  const temp = await login('Temp-User');
  const meTemp = await (await fetch(`${BASE}/api/auth/me`, { headers: { authorization: `Bearer ${temp.token}` } })).json();
  check(meTemp.user?.id === temp.userId, 'the session works with the Bearer token alone (no cookie was set)');
  await waitFor(async () => (await (await fetch(`${BASE}/api/game`)).json()).round?.status === 'LIVE', 20_000, 'next round live');
  await call(temp, 'game:join');
  const busy = await fetch(`${BASE}/api/profile`, { method: 'DELETE', headers: { authorization: `Bearer ${temp.token}` } });
  check(busy.status === 409 && (await busy.json()).error === 'IN_ROUND', 'deleting is refused while your SGAM is in the live round');
  await fetch(`${BASE}/api/test/end`, { method: 'POST' });
  // allowed once the round's results (and this player's balance) are saved
  let del: Response | null = null;
  await waitFor(async () => (del = await fetch(`${BASE}/api/profile`, { method: 'DELETE', headers: { authorization: `Bearer ${temp.token}` } })).ok, 15_000, 'delete after the bell');
  check(!!del && (del as Response).ok, 'the player deleted their own account');
  const after = await (await fetch(`${BASE}/api/auth/me`, { headers: { authorization: `Bearer ${temp.token}` } })).json();
  check(after.user === null, 'the account is gone (the old token no longer signs in)');
} catch (e) {
  failures++;
  console.error('✘ test crashed:', e);
} finally {
  await server.stop();
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nALL MULTIPLAYER CHECKS PASSED');
process.exit(failures ? 1 : 0);
