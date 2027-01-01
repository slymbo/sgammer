# Architecture

```
sgammer/
├── shared/                 Code used by BOTH server and client (pure TypeScript, no I/O)
│   ├── units.ts            Fixed-point amounts (bigint, 6 decimals)
│   ├── curve.ts            Bonding-curve maths: quotes, invariants, helpers
│   ├── candles.ts          OHLCV aggregation from the trade log
│   ├── types.ts            Wire protocol types (RoundSnapshot, RoundTick, TradeBatch, MyState, …)
│   ├── format.ts           Display formatting (0.0₄279 prices, compact numbers)
│   ├── headlines.ts        News templates with a {coin} placeholder
│   └── achievements.ts     Achievement catalogue + level formula
├── server/
│   ├── index.ts            Express + Socket.IO bootstrap, GameLoop boot, graceful shutdown
│   ├── config.ts           Environment + the rules of the one game (round length, 10 SGAM rule, relief, gas)
│   ├── db.ts               Prisma client (pg driver adapter)
│   ├── auth/siws.ts        Sign-In With Solana: challenge, signature verify, JWT session, new-user grant
│   ├── http/routes.ts      REST API (auth, wallet relief, profile, rankings, round history, candles)
│   ├── http/testHooks.ts   Test-only endpoints (TEST_HOOKS=1, never in production)
│   ├── socket.ts           Socket.IO gateway: auth (`auth.token`), zod validation, rate limits
│   ├── rateLimit.ts        Token buckets
│   ├── engine/             THE MARKET (no game rules here)
│   │   ├── market.ts       Authoritative curve state, atomic buy/sell, pro-rata settlement, trade log, indicators
│   │   └── wallet.ts       Wallet accounting (cost basis, realized P&L, redemption)
│   └── game/               GAME RULES built on top of the engine
│       ├── loop.ts         GameLoop: the endless 15-minute round cycle, joining, curve depth per round
│       ├── match.ts        One round: trades, gas, elimination, events, batching/broadcast, the bell
│       ├── coinName.ts     Random coin name + ticker for each round
│       ├── participant.ts  Seat model (HUMAN / AGENT / BOT / NPC whale)
│       ├── views.ts        What each viewer may see (hidden roles enforced here)
│       ├── roles.ts        Hidden role for each joiner
│       ├── abilities.ts    Ability rules (costs, cooldowns, limits)
│       ├── abilityActions.ts Ability effects
│       ├── events.ts       Market event rules + director
│       ├── fate.ts         The dev reacts to the market: GREED / CRASH / STALL → bundle dump + liquidity pull
│       ├── ai/bots.ts      AI personalities
│       ├── progression.ts  Balances written back, XP, achievements, stats → DB
│       └── persistence.ts  Write-behind queue to PostgreSQL
├── client/src/             React 19 + Vite + Tailwind 4 SPA
│   ├── i18n/               11 languages (en is the typed source of truth)
│   ├── state/game.ts       The game hook: snapshot + live deltas
│   └── components/, pages/
├── prisma/schema.prisma    Database schema
├── tests/                  Vitest: curve, market, full-round simulations, curve depth, i18n integrity
├── scripts/                simulate, e2e, multiplayer-test, load-test, agent (+ lib/)
└── .ddev/                  Local environment
```

## Layering
`shared/curve.ts` (maths) → `server/engine` (one market, atomic trades) → `server/game` (rules, roles, AI,
events, the round loop) → `server/socket.ts` / `http` (transport) → `client` (display only).
Lower layers never import higher ones. The client imports only `shared`.

## One global game
`GameLoop` (`server/game/loop.ts`) owns exactly one live `Match` (= one round) at a time:

```
boot ─► startRound ─► LIVE (15 min) ─► bell: settle + results ─► save to DB ─► break (20 s) ─► startRound …
```

- `startRound` mints a random coin (`mintCoin`, never a recent ticker), sizes its curve (`curveForRound`),
  creates the DB row, opens the market and emits `round:new` to everyone watching.
- Players join at any time with their whole persistent balance (`join` reads `User.balance`).
- At the bell `Match.end()` settles the curve pro-rata, ranks everyone, computes XP and emits `round:ended`.
  `handleEnded` awaits `saveRoundResults` (balances written back) **before** the next round opens, so a
  player's next entry always sees their settled balance.
- On boot, any round left `LIVE`/`STARTING` by a crash is marked `ABORTED`: balances are only written at the
  bell, so a voided round never touches anybody's money.

## Server authority & atomicity
- A round's market lives in memory in one Node process. **Every mutation runs synchronously** inside one
  event-loop turn: validate → quote → mutate curve → mutate wallet → record trade. No `await` in between, so two
  requests can never interleave. That rules out double-spending and stale prices without locks.
- The client sends only *intent*: side, amount, `minOut` (its slippage limit) and a `clientId`. The server
  computes the price. If the curve moved past `minOut`, the trade is rejected and nothing changes.
- `clientId` gives idempotency: a retried request returns the original answer and does not trade again.
- Human, agent, bot, NPC, forced (gas) and rug trades all go through `Match.execTrade` → `Market.buy/sell`.

## Data flow
1. The client connects with its session token (`auth.token`; browsers and agents alike) → `socket.ts` authenticates, joins `u:<user>`.
2. `game:view` returns a `RoundSnapshot` (market, top-50 ranking, candles, recent trades, feed, chat, own state).
   `game:join` seats the player and attaches them to the game room and their private room `p:<participant>`.
3. Deltas: `round:trades` (batched every 250 ms), `round:tick` (1 Hz, identical for everyone), `round:me`
   (private, when changed + every 3 s), `round:feed`, `round:chat`, `round:alert`, `round:ended`, `round:new`.
4. Persistence is write-behind: seats, trades, events, chat and snapshots are queued and flushed to PostgreSQL
   every second, in order. At the bell, results, wallets, candles, balances and progression are written in one
   transaction (bulk `UPDATE … FROM (VALUES …)` in chunks of 500).

## The server never sends prose
Feed items are `{kind, key, params}`, alerts are `{kind, params}`, errors are codes (`INSUFFICIENT_SGAM`), and
ability reasons are `{code, n}`. The client renders them in the player's language (see [i18n.md](i18n.md)).

## Hidden information
`server/game/views.ts` builds every outgoing player row. Roles are visible only to their owner, to fellow
scammers, after exposure, or after the bell. Rug-pull trades look like ordinary sells while the round is live.
Private state (role, abilities, investigations, wallet) goes only to `p:<participant>`.

## Security summary
- Sign-In With Solana (one-time nonce, ed25519 verify, atomic nonce consumption) → a JWT in the response body.
  **No cookies**: the browser keeps it in localStorage and sends `Authorization: Bearer` / `auth.token`.
- No third-party scripts, fonts or CDNs (fonts are bundled), which matters because the token is in localStorage.
- The round seed (which determines the secret rug time) is never sent before the round ends.
- zod validation on every socket payload, strict regexes on amounts, JSON body limit 16 KB, socket message limit 16 KB.
- Token-bucket rate limits: trades (burst 8, 4/s), chat, actions, HTTP per IP, sign-in per IP.
- Persistent balances change only at the bell (delta of the round, inside a guarded transaction) or through
  the refill to 10,000 under 10 SGAM (`game/refill.ts`: bell, join, relief endpoint; one conditional update).
  Nothing else writes `User.balance`.
- Chat is stripped of control characters and React escapes all output.
- See [authentication.md](authentication.md) and [multiplayer.md](multiplayer.md).
