# Database

PostgreSQL 16 through Prisma 7 (`prisma/schema.prisma`, client generated into `server/generated/prisma`,
node-postgres driver adapter). Money columns are `BIGINT` base units (6 decimals).

| Model | Purpose | Key indexes |
|---|---|---|
| `User` | Wallet identity (`walletAddress` unique), name, colour, **`avatar`** (profile tree id from `shared/avatars.ts`), XP, level, **`balance`** (persistent SGAM, default 10,000), `isAgent`, `reliefAt` | xp, balance |
| `AuthNonce` | One-time sign-in challenges (5 min TTL, consumed once) | address, expiresAt |
| `PlayerStats` | Lifetime stats (1:1 user) | wins, totalProfit |
| `Achievement` | Unlocked achievements | unique(userId, code) |
| `Match` | **One round**: `number` (unique, increasing), status `STARTING/LIVE/ENDED/ABORTED`, coin name + symbol, curve config, seed, initial/final price, market cap, volume, **settled reserve**, player count, winner, **`rugged`** (dev pulled the liquidity), **`ruggedBy`** (that dev's name — loaded at boot as the known ruggers shown in red) | status, createdAt |
| `MatchParticipant` | A seat: `kind` (HUMAN/AGENT/BOT), personality (or `NPC_WHALE` / `NPC_BUNDLER` / `NPC_DEV` for market actors), role, status, rank, exposure, XP | unique(matchId,userId), userId, (matchId,rank) |
| `Wallet` | Per-seat round wallet: starting SGAM, SGAM, coin, cost basis, P&L, invested, gas, fees, final value | |
| `Trade` | **Append-only trade log**: seq, side, kind, SGAM, coin, fee, price before/after, realized P&L | unique(matchId,seq), (matchId,ts), participantId |
| `Candle` | 1 s and 15 s candles written at the bell (convenience; rebuildable from `Trade`) | pk(matchId,interval,time) |
| `MarketSnapshot` | Curve reserves every 10 s | (matchId,ts) |
| `MatchEvent` | Events, news (with REAL/FAKE), abilities, eliminations | (matchId,ts) |
| `ChatMessage` | Chat log | (matchId,ts) |

(The table names keep the historical `Match` name; in the game a match *is* a round.)

Deleting an account (`DELETE /api/profile`) removes the `User` (cascading to stats and achievements), its chat
messages and sign-in challenges, and anonymises its seats (`userId` null, name `—`) so finished rounds keep a
consistent trade log. Added column `Match.rugged` with a plain `prisma db push` (additive, no data loss).

## When things are written
- **Round row**: when the round opens (status `LIVE`).
- **Seats + wallets**: queued when a bot is created or a player joins, and always flushed in the **same
  transaction before** that seat's first trade (so a trade row never references a missing seat).
- **Trades, events, chat, snapshots**: write-behind queue flushed every second, in order. A failed flush is
  re-queued at the front.
- **The bell** (`saveRoundResults`): one interactive transaction, guarded by `status = 'LIVE'` (so it can only
  run once): round row → participants and wallets (bulk `UPDATE … FROM (VALUES …)`, 500 rows per statement,
  explicit SQL casts) → candles → per user `balance += final − entry`, XP, level, stats, achievements.
- **Refill**: one conditional `updateMany` (`balance < 10 SGAM` → `balance = 10,000`, `reliefAt = now`), in the bell transaction, on join and via `/wallet/relief`.
- An aborted round writes nothing to balances.

## Consistency
During play the authority is the in-memory market (see [architecture.md](architecture.md)). The DB is an
append-only record of it: replaying `Trade` rows in `seq` order reproduces every price, and
`/api/rounds/:id/candles` rebuilds any interval from them. `scripts/multiplayer-test.ts` checks that the rebuilt
candles end exactly at the final price, that every trade is stored, and that every balance equals entry + P&L.

Schema changes: edit the schema, then `npx prisma db push` (dev). For production, switch to `prisma migrate`.
Prisma refuses destructive pushes (`--accept-data-loss`) when run by an AI agent unless the owner consents.
