# API

Amounts are decimal strings of base units (6 decimals): `"2500000000"` = 2,500 SGAM.
Errors are **codes** (e.g. `INSUFFICIENT_SGAM`), optionally with `params`; the client translates them as `err.<CODE>`.
Authentication: `Authorization: Bearer <token>` on REST and Socket.IO `auth.token` — browsers and agents alike. No cookies.

## REST (`server/http/routes.ts`), prefix `/api`
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/health` | – | Liveness |
| GET | `/game` | – | Public summary of the live round (number, coin, traders, timer) |
| POST | `/auth/challenge` | – | `{address}` → `{nonce, message}` to sign |
| POST | `/auth/verify` | – | `{address, nonce, signature(base58), agent?}` → `{user, token}` |
| POST | `/auth/logout` | – | No-op kept for old clients (sessions are client-held tokens) |
| DELETE | `/profile` | ✓ | Delete my account (409 `IN_ROUND` until the current round is saved) |
| GET | `/auth/me` | – | `{user, playing}` or `{user: null}` |
| POST | `/wallet/relief` | ✔ | Refill: balance < 10 SGAM → set to 10,000 (no cooldown; also automatic at the bell and on join); else 409 `RELIEF_NOT_NEEDED` |
| PATCH | `/profile` | ✔ | `{displayName?, avatarColor?}` |
| GET | `/profile/:id` | ✔ | User, stats, achievements, wealth rank, recent rounds |
| GET | `/leaderboard?sort=wealth\|xp\|wins\|profit` | ✔ | Top 100, `total`, `myRank` |
| GET | `/rounds` | ✔ | Recently finished rounds (with `rugged`) |
| GET | `/rounds/:id` | ✔ | Round + participants (roles, `seed` and `rugged` only after the end — the seed would reveal the rug time) |
| GET | `/rounds/:id/candles?interval=1\|5\|15\|60\|300` | ✔ | Candles **rebuilt from the persisted trade log** |
| GET | `/rounds/:id/trades` | ✔ | Full trade log of a finished round |

Test-only (`TEST_HOOKS=1` and not production, `server/http/testHooks.ts`): `POST /test/event {type}`,
`POST /test/end`, `POST /test/rug {inMs}` (rug-risk signal now, bundle dump + pull after `inMs`), `POST /test/balance {balance}` (own balance, between rounds), `GET /test/metrics`.

## Socket.IO
Client → server events take a payload and an ack `(res: {ok:true,data} | {ok:false,error,params?})`.

| Event | Payload | Result |
|---|---|---|
| `game:view` | – | `RoundSnapshot` (seated or not) |
| `game:join` | – | `RoundSnapshot` with your `me` (needs ≥ 10 SGAM) |
| `game:trade` | `{side, amount, minOut, clientId}` | `{trade, amountOut, avgPrice, priceImpact}` |
| `game:bundle` | `{amount, minOut, clientId}` | `{wallets, coin}` — once per coin, ≥ 50 SGAM; errors `ALREADY_BUNDLED`, `BUNDLE_TOO_SMALL`, `SLIPPAGE_EXCEEDED` |
| `game:rug` | `{clientId}` | `{sgam}` — dumps the whole bundle at once; error `NO_BUNDLE` |
| `game:ability` | `{id, arg?}` | ability-specific data (e.g. investigation verdict) |
| `game:chat` | `{text, scope: 'ALL'\|'SCAMMERS'}` | |

Server → client:
| Event | Payload |
|---|---|
| `round:new` | `{roundId}` — a new coin opened; join it |
| `round:tick` | `RoundTick` (1 Hz, identical for everyone: timers, gas, counts, top 50, market, events) |
| `round:trades` | `TradeBatch` `{roundId, trades, market}` every 250 ms |
| `round:me` | `MyState` (private: role, wallet, rank, abilities, investigations, objectives) |
| `round:feed` | `FeedItem {kind, key, params, tone}` (new or updated, e.g. fact-check verdict) |
| `round:chat` | `ChatMsg` |
| `round:alert` | `AlertSignal {kind: RUG\|PANIC\|SCAM\|FAKE_NEWS, ts, params}` |
| `round:ended` | `{roundId, results: RoundResults}` |

Error codes: `ROUND_NOT_LIVE`, `BALANCE_TOO_LOW`, `NOT_IN_ROUND`, `MARKET_CLOSED`, `ELIMINATED`,
`INVALID_REQUEST`, `INVALID_AMOUNT`, `AMOUNT_TOO_SMALL`, `INSUFFICIENT_LIQUIDITY`, `INSUFFICIENT_SGAM`,
`INSUFFICIENT_COIN`, `SLIPPAGE_EXCEEDED`, `RATE_LIMITED`, `SERVER_ERROR`, `ABILITY_UNAVAILABLE` (params
`{reason, n}`), `NOTHING_TO_DUMP`, `PICK_ANOTHER_PLAYER`, `UNKNOWN_HEADLINE`, `ALREADY_CHECKED`, `TARGET_OUT`,
`ALREADY_EXPOSED`, `ALREADY_ACCUSED`, `BOND_TOO_LOW`, `EMPTY_MESSAGE`, `SCAMMERS_ONLY`, `ROUND_ABORTED`,
`UNAUTHENTICATED`. Every one has a translation (enforced by `tests/i18n.test.ts`).

Types live in `shared/types.ts`.

### Devs and known ruggers
`RoundSnapshot.dev` = `{name, rugs}` (the coin's dev and how many coins that name rugged before) and
`RoundSnapshot.ruggers` = `{name: coinsRugged}` for every known rugger. `RoundResults.ruggedBy` names the dev who
pulled the liquidity (null when the coin survived); the `RUGGED` alert and the `rugged` / `endRugged` feed items carry
it as `params.dev`. `GET /api/rounds` includes `ruggedBy`; `/api/rounds/:id` hides it until the round has ended.

### Profile picture
`PATCH /api/profile` accepts `avatar` (one of the tree ids in `shared/avatars.ts`; anything else → 400). `UserPublic.avatar` and `PlayerPublic.avatar` (signed-in players only; null for AI traders) carry it.

### Bundles on the wire
Bundle trades on the public tape have `kind: 'BUNDLE'`, `actorName` = the anonymous wallet and `actorId` =
`alias:<wallet>` — never the player. The owner's own copy (`MyState.trades`) keeps their id and shows `📦 <wallet>`.
`MyState.bundle` = `{wallets, coin, value, dumped}` or null.
