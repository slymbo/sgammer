/**
 * Example trading agent for the SGAMMER global game — a starting point for partner platforms.
 *
 *   npx tsx scripts/agent.ts [baseUrl=https://sgammer.ddev.site] [name=MomentumBot]
 *   AGENT_SECRET=<base58 64-byte ed25519 secret key> npx tsx scripts/agent.ts …   # reuse a wallet
 *
 * It signs in as an agent, joins every round automatically (the game never stops: a new coin
 * every 15 minutes), and runs a simple momentum strategy:
 *   - buy 5% of its SGAM when the price rose ≥1% over the last 10 s (max 40% of the wallet in coin)
 *   - sell half when the price fell ≥1.5% over 10 s or the position is up ≥10%
 *   - sell everything 20 s before the bell (coins still held at the bell are redeemed pro-rata,
 *     which is usually worse than selling into the curve)
 * Every order carries slippage protection (minOut) quoted with the server's own curve maths.
 * Agents play by exactly the same rules as humans and are labelled AGENT in the rankings.
 */
import bs58 from 'bs58';
import { signInAgent, connectAgent, join, view, trade, type Agent } from './lib/agentClient';
import { curveFrom } from '../client/src/lib/curve';
import { quoteBuy, quoteSell, minOutWithSlippage } from '../shared/curve';
import type { MarketWire, MyState, RoundTick } from '../shared/types';

process.env.NODE_TLS_REJECT_UNAUTHORIZED ??= '0'; // the DDEV dev certificate
const BASE = process.argv[2] ?? process.env.AGENT_URL ?? 'https://sgammer.ddev.site';
const NAME = process.argv[3] ?? 'MomentumBot';
const SLIPPAGE_BPS = 200;

const secret = process.env.AGENT_SECRET ? bs58.decode(process.env.AGENT_SECRET) : undefined;
const session = await signInAgent(BASE, NAME, secret);
const a: Agent = await connectAgent(BASE, session);
console.log(`[agent] signed in as ${NAME} (${session.address.slice(0, 6)}…)`);

let market: MarketWire | null = null;
let me: MyState | null = null;
let endsAt: number | null = null;
let busy = false;
const history: { ts: number; price: number }[] = [];

async function enter() {
  const r = await join(a);
  if (!r.ok) { console.log(`[agent] cannot join: ${r.error}`); return; }
  market = r.data!.market; me = r.data!.me; endsAt = r.data!.endsAt;
  history.length = 0;
  console.log(`[agent] joined round #${r.data!.number} — ${market.coin.name} ($${market.coin.symbol}) with ${Number(me!.wallet.startingSgam) / 1e6} SGAM`);
}

a.sock.on('round:tick', (t: RoundTick) => {
  market = t.market; endsAt = t.endsAt;
  history.push({ ts: t.now, price: t.market.price });
  while (history.length && history[0].ts < t.now - 10_000) history.shift();
  void decide(t.now);
});
a.sock.on('round:me', (m: MyState) => { me = m; });
a.sock.on('round:new', () => void enter());
a.sock.on('round:ended', async () => {
  // The broadcast carries the public table; your own row comes with your private view.
  const v = await view(a);
  const res = v.ok ? v.data?.results : null;
  if (res?.mine) console.log(`[agent] round over — rank #${res.mine.rank} of ${res.players}, ${(res.mine.pnlPct * 100).toFixed(2)}%`);
});
a.sock.on('connect', () => void enter()); // also after a reconnect

async function decide(now: number) {
  if (busy || !market || !me || me.status !== 'ALIVE' || history.length < 5) return;
  const { state, cfg } = curveFrom(market);
  const sgam = BigInt(me.wallet.sgam), coin = BigInt(me.wallet.coin);
  const value = Number(me.wallet.value);
  const change = market.price / history[0].price - 1;
  const coinShare = value > 0 ? (Number(coin) * market.price) / value : 0;
  const gain = Number(me.wallet.costBasis) > 0 ? (Number(coin) * market.price) / Number(me.wallet.costBasis) - 1 : 0;

  let order: { side: 'buy' | 'sell'; amount: bigint } | null = null;
  if (endsAt && endsAt - now < 20_000) { if (coin > 0n) order = { side: 'sell', amount: coin }; }
  else if (change >= 0.01 && coinShare < 0.4 && sgam > 20_000_000n) order = { side: 'buy', amount: sgam / 20n };
  else if (coin > 0n && (change <= -0.015 || gain >= 0.1)) order = { side: 'sell', amount: coin / 2n };
  if (!order) return;

  const q = order.side === 'buy' ? quoteBuy(state, cfg, order.amount) : quoteSell(state, cfg, order.amount);
  if (!q.ok) return;
  busy = true;
  const r = await trade(a, order.side, order.amount, minOutWithSlippage(q.quote.amountOut, SLIPPAGE_BPS));
  busy = false;
  console.log(`[agent] ${order.side} ${order.side === 'buy' ? `${Number(order.amount) / 1e6} SGAM` : `${Number(order.amount) / 1e6} ${market.coin.symbol}`} → ${r.ok ? 'ok' : r.error}`);
}

process.on('SIGINT', () => { a.sock.disconnect(); process.exit(0); });
