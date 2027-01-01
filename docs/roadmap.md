# Roadmap & status

Last updated: 2027-01-01. ✅ = implemented and verified by tests or the browser run. 🟡 = works, could go further. ⬜ = not started.

## v2.1: rugs, bundles, privacy ✅ (owner request, 2027-01-01)
- ✅ Most coins are rugged (dev pulls the liquidity → market cap under 5,000 SGAM → round ends at once); honest-dev coins run the full 15 minutes (`fate.ts`, timing now market-driven, see below)
- ✅ Launch bundles: 4–8 insider wallets buy in the same instant at the open and sell in the same instant later (📦)
- ✅ RUG RISK / BUNDLE / RUGGED signals (flash only, trading never blocked); results and round history show RUGGED / SURVIVED
- ✅ Buys and sells drawn inside the chart as circles with a translated B/S letter (`tradeBubbles.ts`)
- ✅ Privacy and Terms pages in 11 languages, no contact address; self-service account deletion
- ✅ No cookies (session token in localStorage), no third-party fonts (bundled), live seed hidden
- ✅ Phone sign-in with Phantom/Solflare universal links in the same window, back to the same tab (as in KIERO)
- ✅ Clean language: no adult words or swearing in any name or chat (`shared/moderation.ts`)
- ✅ No brand names in the game (only the sign-in wallet names); FOMO event → "BUYING FRENZY"
- ✅ Every setting is an environment variable (game rules, limits, timings); texts show the configured numbers; GitHub Actions deploy with variables/secrets (`deploy.yml`, docs/deployment.md)
- ✅ Docker deploy like the other projects: tests only on `dev`; `staging` → `/staging/` (password) and `main` → production run the same image; domain only in a GitHub secret (docs/deployment.md)
- ✅ Logo icon (rising chart line) next to the SGAMMER wordmark in the app; icon only in the header on phones
- ✅ Rugs depend on the market: the dev pulls for GREED / CRASH / STALL instead of at a random time (`fate.ts`)
- ✅ Player bundles (3–5 anonymous wallets) and rugs (dump them at once); a dump big for the market cap makes the dev pull → "rugged by" the player
- ✅ Chart shows market cap (same numbers as the top bar)
- ✅ Refill: under 10 SGAM → a fresh 10,000 SGAM, automatic, no cooldown (`refill.ts`); SGAM explained as 1 SGAM = 1 virtual dollar
- ✅ MAX buy fixed (amount was rounded up past the wallet; now truncated and re-read at submit)
- ✅ Round profile picture: choose a tree (12 built in) on your colour; your SGAM shown beside it in every header (`Avatar.tsx`, `UserChip.tsx`)
- ✅ "Got rugged by NAME": the dev is named everywhere and known ruggers show in red ☠ with a count in later rounds (`devs.ts`, `TraderName`)
- ✅ Finished coin: break screen "$TICKER IS FINISHED" → Play again / Home; no choice → home page asks "Play again?" (`/` home, `/play` game)

## v2: the one global game ✅ (owner request, 2026-12-31)
- ✅ One endless game: 15-minute rounds + 20 s results break, join any time (`GameLoop`)
- ✅ A new randomly named coin every round, max supply always 1,000,000,000, traded against SGAM
- ✅ SGAM is the stable coin; GAM removed everywhere
- ✅ Persistent wallets: 10,000 SGAM once at sign-up, win or lose you keep it; relief 1,000 SGAM / 24 h under 10 SGAM
- ✅ 10 SGAM rule: needed to join, REKT below it during a round
- ✅ Pro-rata settlement at the bell; balance written back as the round delta in one guarded transaction
- ✅ Ranking by % gain (top 50 live + own rank), global wealth / XP / wins / profit ranking
- ✅ Instant P&L under buy/sell (exact sell-all quote, open P&L SGAM and %, entry, now, round P&L, gas)
- ✅ Rug / panic / scam / fake-news signals flash without moving or blocking anything
- ✅ 11 languages (10 most spoken + German), RTL for Arabic and Urdu, server sends keys not prose
- ✅ Agents from partner platforms: `agent: true` sign-in, bearer token, AGENT label, example agent, docs
- ✅ Scale for one process: batched trades (4 Hz), identical 1 Hz ticks, top-N, chunked bulk write-back; 1,000 agents verified
- ✅ Curve depth scales with the money in the room

## Foundation, trading, AI, deception ✅ (v1, carried over)
- ✅ Constant-product bonding curve, bigint maths, rounding against the trader, fuzz-tested invariants
- ✅ Atomic buy/sell, slippage, price impact, fees, idempotency, rate limits, zod validation
- ✅ Terminal UI: candlesticks + volume from real trades (1s–5m), markers, live tape, activity feed, chat
- ✅ Six AI personalities, three difficulties, AI scammer state machine, event director, outside-whale NPC
- ✅ Hidden roles, fake news, coordinated pump, rug pull, investigate, fact-check, bond-backed call-outs, objectives
- ✅ Sign-In With Solana, JWT sessions (cookie-free since v2.1), DDEV, PostgreSQL + Prisma 7, XP / levels / 12 achievements
- ✅ Responsive desktop + mobile (390 px), code-split pages, sound effects with mute

## Next
- ⬜ Multi-node for hundreds of thousands → millions: stateless Socket.IO gateways with the Redis adapter, one
  engine process per round fed by a trade-intent queue (see [multiplayer.md](multiplayer.md))
- ⬜ Stream the bell write-back for > ~50,000 seats per round (today: one transaction, ≈2.3 ms per seat)
- ⬜ Agent API keys / per-platform quotas (today agents authenticate with a wallet signature like humans)
- 🟡 Translate the in-game news headlines (kept in English by design today)
- ⬜ Spectator mode and replays (the data is stored: trades + snapshots)
- ⬜ `prisma migrate` migrations for production deployments
- ⬜ PostgreSQL 17/18 in DDEV (needs a DB recreate; owner not asked yet)

## Verification log
| Date | Check | Result |
|---|---|---|
| 2027-01-01 | `npm test` | 69/69 passed |
| 2027-01-01 | `npm run sim -- 60 24` | 57/60 coins rugged, money invariant held |
| 2027-01-01 | `npm run test:multiplayer` | all passed incl. rug round, account deletion |
| 2027-01-01 | `npm run test:e2e` | all passed incl. rug, privacy, phone wallet links; 0 browser errors |
| 2026-12-31 | `npm test` | 61/61 passed |
| 2026-12-31 | `npm run typecheck` | clean |
| 2026-12-31 | `npm run sim -- 3 24` | money invariant held |
| 2026-12-31 | `npm run test:e2e` (desktop + mobile, en/de/ar/zh/es) | all passed, 0 browser errors |
| 2026-12-31 | `npm run test:multiplayer` | all passed |
| 2026-12-31 | `npm run test:load` 300 / 1,000 / 3,000 agents | passed / passed / latency over target at 3,000 (see testing.md) |
