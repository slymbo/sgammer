# Multiplayer: the one global game

There is exactly **one game**. Everyone — people, AI traders and agents — trades the same coin on the same
curve in the same 15-minute round. No rooms, no lobbies, no tournaments. A user holds at most one seat.

## Joining
- The client calls `game:view` (watch) and `game:join` (take a seat). The web app joins automatically when
  you choose to play; a wallet under 10 SGAM is refilled to 10,000 as you enter.
- When a round ends, the results break starts ("$TICKER IS FINISHED"). When the next coin opens, everyone in the
  game room receives `round:new`. A player who pressed **Play again** re-joins with the kept balance; a player who
  sat in the finished coin and didn't choose is sent to the home page, which asks "Play again?" (`useGame`
  `onNewRoundIdle`). Watching `/play` without having sat in the last coin still joins automatically.

## Real-time protocol (Socket.IO, path `/socket.io`)
See [api.md](api.md) for every event. What makes it scale:
- **One source of truth**: all trades execute against the same in-memory `Market`, synchronously.
- **Batched trades**: trades are collected and broadcast every **250 ms** as one `round:trades` message with
  the latest market state — thousands of traders do not mean thousands of messages per second.
- **Identical public ticks**: the 1 Hz `round:tick` is the same for everyone (timers, gas, events, market and
  the **top 50** ranking), so Socket.IO serialises it once for the whole room.
- **Private state** (`round:me`: role, wallet, abilities, own rank) goes only to the player's own room, when it
  changed and at least every 3 s.
- Feed lines for routine bot eliminations are suppressed once a round has more than 200 traders.

## Measured capacity (one Node process, `scripts/load-test.ts`, client and server on the same machine)
| Agents in the round | Orders / s | Ack p50 / p95 / p99 | Server event-loop p99 | RSS | Bell → saved |
|---|---|---|---|---|---|
| 300 (+24 AI) | 78 | 1 / 4 / 14 ms | 20 ms | 369 MB | 0.9 s |
| 1,000 (+24 AI) | 253 | 1 / 40 / 85 ms | 42 ms | 534 MB | 2.6 s |
| 3,000 (+24 AI) | 346 | 79 / 1,263 / 2,614 ms | 95 ms | 656 MB | 7.1 s |

Up to 1,000 agents everything passes with large margins, and every balance is written back correctly. At 3,000
the balances are still correct and no order fails, but ack latency rises past the 500 ms target. The server's
own event loop stays at p99 95 ms, while one load-generator process is decoding every broadcast 3,000 times on
the same CPU, so the measurement there is limited by the test client as much as by the server.

## Going to hundreds of thousands and millions
One process holds one round. The path beyond a few thousand concurrent traders (not built yet, see roadmap):
1. **Split gateway and engine**: many stateless Socket.IO gateway nodes (behind a load balancer, with the
   `@socket.io/redis-adapter`) fan out broadcasts; one engine process owns the round's market and receives
   trade intents over a queue (trades must stay serialized — that is what makes them safe).
2. Broadcasts are already per-room and identical (ticks, trade batches), so the gateways only relay.
3. Batch persistence is already in place; at the bell the write-back is chunked SQL (≈2.3 ms per trader
   today, 120 s transaction ceiling ⇒ tens of thousands per round before it must be streamed).

## Reconnection & disconnects
- All of a user's sockets join `u:<userId>`. On reconnect the client calls `game:view` / `game:join` and gets a
  full snapshot back: wallet, role, cooldowns and investigations live on the server.
- When the last socket disconnects the seat stays (marked offline); gas still applies.
- On a server restart the live round is voided (`ABORTED`), balances untouched, and a new round opens.

## Anti-cheat
- Clients never send prices or balances: only side, amount, `minOut` and `clientId`.
- zod schemas, numeric strings ≤ 20 digits, enum/membership/role/cooldown checks.
- Idempotency through `clientId`. Rate limits per user: trades burst 8 at 4/s, chat burst 5 at 1 per 2 s,
  actions burst 6 at 1/s; HTTP and sign-in per IP.
- Synchronous trade execution: no race conditions (see [architecture.md](architecture.md)).
- Agents get no special powers: same rules, same limits, labelled AGENT everywhere.
