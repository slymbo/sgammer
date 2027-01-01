# Testing

| Layer | Command | What it proves |
|---|---|---|
| Unit: curve | `npm test` (`tests/curve.test.ts`) | Formulas, fees, rounding direction, price impact, liquidity limits, fuzzed invariants, coin conservation |
| Unit: market/wallet | `npm test` (`tests/market.test.ts`) | No overspend/oversell, slippage vs a front-runner, closed market, average-cost P&L, forced sells, candles from trades |
| Rounds | `npm test` (`tests/match.test.ts`) | Full rounds with real bots/events/gas in fake time: SGAM conservation every second, pro-rata settlement, results, late join, determinism, batching; 10 SGAM join/REKT rule, gas formula, top-N ranking, agents, hidden roles and ratio, accusations + SCAM signal, fake news / fact-check / investigate, rug pull (fee-free, RUG signal, market stays open), private scammer chat, validation codes, max supply, coin minting |
| Curve depth | `npm test` (`tests/curveDepth.test.ts`) | Depth per round (minimum, bots, previous liquidity), 1B max supply kept, small price impact, deep curves absorb more |
| Rugs & bundles | `npm test` (`tests/match.test.ts`, "coin fate") | the dev's GREED / CRASH / STALL rules, honest devs never pull, ≈95% scam devs over 4,000 plans that fit the round; player bundles (anonymous on the tape, once per coin, min size, slippage), a small dump with an honest dev keeps the coin alive, a big dump makes a scam dev pull and the player is the rugger, a small dump on a big market does not; a rug round: bundle buys in one instant, RUG RISK, a player sells during the signal, bundle sells in one instant, pull, end under 5k with SGAM conserved every second, holder redeems 0; a surviving coin reaches the bell above 5k; market closed after the pull |
| Phone wallets | `npm test` (`tests/walletLink.test.ts`) | Phantom universal-link flow against a simulated Phantom: connect links, encrypted answers, sign request carries our challenge, signature verifies; cancelled / forged / replayed answers fail; new tab hands the answer back and closes; reused tab never closes |
| Translations | `npm test` (`tests/i18n.test.ts`) | All 10 locales: same keys and placeholders as English, no empty strings; every server error code and feed key has text |
| Settings | `npm test` (`tests/config.test.ts`) | Defaults, every environment variable is read, out-of-range values are clamped, the fee setting reaches the curve; texts show the configured numbers (`i18n.test.ts`) |
| Balance | `npm run sim` | AI-only 15-minute rounds; SGAM conservation checked every simulated second |
| Browser E2E | `npm run test:e2e` | Real UI in headless Chrome: landing shows the live round → wallet sign-in → home page → Play → seated with 10,000 SGAM → random ticker → buy → chart labelled market cap → **📦 bundle** (3–5 anonymous wallets on the tape) → **rug** (dumped at once; honest dev → coin lives on) → buy (SGAM drops exactly) → **instant P&L** under buy/sell → forced PANIC **signal flashes while the layout does not move** and a sell executes during it → chat → German / Arabic (RTL) / Chinese / English → mobile 390 px without overflow → the bell: results, balance kept = final wallet, break screen says **IS FINISHED**, Play again waits for the **new coin** and re-joins with the kept balance → a forced **rug**: RUG RISK signal, early end, a **MAX** buy of the whole wallet → results say RUGGED, promise a fresh 10,000 SGAM and the home page shows 10,000, and **"Got rugged by NAME"** with the dev's name in red → no choice → back on the home page asking **Play again?** → Play → seated → global ranking, profile, rules in Spanish, mobile ranking → **privacy/terms** pages (no cookies set, no contact address), delete-account option → iPhone without a wallet: Phantom/Solflare connect links opening in the same window. Screenshots in `screenshots/` |
| Multiplayer | `npm run test:multiplayer` | 6 wallets + 1 agent: same round and curve for all, hidden roles, agent labelled AGENT, simultaneous buys, duplicate clientId, overspend / client price / malformed rejected with codes, identical batched trade stream, chat, reconnect, rate limits, refill rules (enter with 5 SGAM → 10,000; set to exactly 10,000; no cooldown), the bell (results, every balance = entry + P&L, round + all seats persisted, candles rebuilt from DB end at the final price, every trade stored, progression, wealth ranking), next coin + re-entry with kept balance, a forced **rug round** over sockets (bundle at the open, RUG RISK first, selling during the signal works, BUNDLE + RUGGED signals, early end under 5k, PULL on the tape at price 0, holder redeems nothing, history flag), **no Set-Cookie**, account deletion refused in-round and allowed after the save |
| Load | `npm run test:load -- 1000 45` | N agents sign in, connect, join, trade randomly; ack latency, tick regularity, curve consistency, server memory/CPU/event-loop delay, bell duration, balances written back |

The e2e, multiplayer and load tests start their own isolated server (port 4100, database `sgammer_test`) with
`TEST_HOOKS=1`, so they can force an event or ring the bell instead of waiting 15 minutes.

## Latest results (2027-01-01, v2.1)
| Check | Result |
|---|---|
| `npm test` | **69/69 passed** (6 files) |
| `npm run typecheck` | clean |
| `npm run sim -- 60 24` | 57/60 coins rugged; money invariant held every simulated second |
| `npm run test:e2e` | **all checks passed**, 0 browser errors |
| `npm run test:multiplayer` | **all checks passed** |

Test servers run with `RUG_CHANCE=0` so rounds are deterministic; rugs are forced with `POST /api/test/rug`.

## Earlier results (2026-12-31)
| Check | Result |
|---|---|
| `npm test` | **61/61 passed** (5 files) |
| `npm run typecheck` | clean (server, client, shared, tests, scripts) |
| `npm run sim -- 3 24` | money invariant held every simulated second of every round |
| `npm run test:e2e` | **all checks passed**, 0 browser errors |
| `npm run test:multiplayer` | **all checks passed** |
| `npm run test:load -- 300 30` | passed — ack p95 4 ms |
| `npm run test:load -- 1000 45` | passed — 11,407 orders, ack p95 40 ms / p99 85 ms, results to 1,000 agents in 279 ms, saved 2.6 s after the bell |
| `npm run test:load -- 3000 30` | balances, consistency, no errors ✔ — ack p95 1.26 s ✘ (target 500 ms; load generator on the same machine, see [multiplayer.md](multiplayer.md)) |

Bugs these tests caught and that are fixed: bell write-back failed on a missing SQL boolean cast (balances were
not saved), round participants list dropped humans (`NOT` on a NULL column), `/auth/me` ignored agent tokens,
volume label overlapping the price axis, RTL ticker/input layout, mobile ranking overlapping the tabs, Tailwind
utilities overridden by unlayered component CSS.
