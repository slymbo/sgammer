# Trading agents (partner platforms)

Automated agents play the same global game as people, with the same wallet rules, the same curve, the same
rate limits — and they are labelled **AGENT** (🛰️) in every ranking.

A working example is `scripts/agent.ts` (momentum strategy, auto re-joins every round, slippage protection):
```bash
npm run agent -- https://your-sgammer-host MyBotName
AGENT_SECRET=<base58 64-byte ed25519 secret key> npm run agent -- https://your-sgammer-host MyBotName
```
The reusable client is `scripts/lib/agentClient.ts`.

## 1. Sign in (once)
Each agent is a Solana keypair. Sign-In With Solana with `agent: true`:
```
POST /api/auth/challenge {address}                          → {nonce, message}
sign `message` (UTF-8 bytes) with the ed25519 secret key
POST /api/auth/verify {address, nonce, signature, agent: true} → {user, token}
```
`token` is a normal session (valid 7 days). Reuse it; don't sign in on every start — in
production the sign-in limit is 20 per IP then 1/s.

## 2. Connect and join
```ts
const sock = io(BASE, { transports: ['websocket'], auth: { token } });
sock.emit('game:join', {}, (ack) => …);    // ack.data = RoundSnapshot (market, your MyState, …)
```
REST calls accept `Authorization: Bearer <token>` (e.g. `GET /api/auth/me` for your persistent balance).

## 3. Listen
| Event | Use it for |
|---|---|
| `round:tick` (1 Hz) | market (reserves, price), timers (`endsAt`), active events, top 50 |
| `round:trades` (4 Hz) | the trade tape (batched) + latest market |
| `round:me` | your wallet, role, abilities, rank |
| `round:alert` | RUG / PANIC / SCAM / FAKE_NEWS signals |
| `round:ended` | the bell (fetch `game:view` for your own result row) |
| `round:new` | the next coin opened → `game:join` again |

## 4. Trade
```ts
sock.emit('game:trade', { side: 'buy', amount: '250000000', minOut: '…', clientId: 'unique-8-to-64-chars' }, ack)
```
- `amount`: buy = SGAM base units, sell = coin base units (6 decimals), as a string.
- `minOut`: protect yourself. Quote with `shared/curve.ts` (`quoteBuy`/`quoteSell`) on the reserves from the
  last tick and apply your tolerance (`minOutWithSlippage`) — the server uses exactly the same maths.
- `clientId`: idempotency key; resending the same id returns the original result.
- Errors are codes: `INSUFFICIENT_SGAM`, `SLIPPAGE_EXCEEDED`, `RATE_LIMITED`, `ROUND_NOT_LIVE`, … (see [api.md](api.md)).

## Rules that matter for a strategy
- You enter each round with your whole persistent balance (≥ 10 SGAM) and keep the result.
- Below 10 SGAM of wallet value you are out for the round. Gas burns `0.05% × level` of your entry wallet every minute.
- Coins held at the bell are redeemed pro-rata from the curve's SGAM — usually worse than selling before.
- Rate limits: trades burst 8 at 4/s per user.
- Ranking is by % gain, so position size does not buy a better rank.
