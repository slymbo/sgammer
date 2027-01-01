# Development

## Requirements
- [DDEV](https://ddev.com) (v1.25+) and Docker. Nothing else needs to be installed on the host:
  DDEV provides Node.js 24 and PostgreSQL 16.
- A Solana wallet browser extension to sign in: [Phantom](https://phantom.com), [Solflare](https://solflare.com)
  or [Backpack](https://backpack.app).
- For the browser test only: Google Chrome at `/usr/bin/google-chrome` on the host.

## Run it
```bash
ddev start          # first time: builds containers, installs npm packages, creates the DB schema
ddev launch         # opens https://sgammer.ddev.site
ddev logs -f        # server + client output
ddev stop
```

What `ddev start` does (see `.ddev/config.yaml`):
1. Starts the web container (Node 24) and a PostgreSQL 16 container (`db`, user/pass/db `db`).
2. Runs one daemon: `npm ci` if needed → `prisma generate` → `prisma db push` → `npm run dev`.
3. `npm run dev` runs the API/WebSocket server on port 4000 (`tsx watch`, restarts on change) and Vite on 5173
   (hot reload). Vite proxies `/api` and `/socket.io` to the server.
4. The DDEV router exposes Vite at https://sgammer.ddev.site.

As soon as the server starts, the global game runs: round #1 opens with the AI traders, a new coin every
15 minutes. Sign in, press Play on the home page (`/`) and you are seated in the live coin (`/play`).

## Commands
Run inside the container with `ddev exec <cmd>`, or on the host if Node 24 is installed.

| Command | What it does |
|---|---|
| `npm test` | Unit, full-round simulation, curve-depth and i18n tests (Vitest) |
| `npm run typecheck` | TypeScript check of server, client, shared code, tests and scripts |
| `npm run sim -- 5 24 NORMAL` | Headless balance simulation of 15-minute rounds (fake clock, money invariant checked) |
| `npm run test:e2e` | Browser end-to-end test with screenshots (desktop + mobile, 4 languages) |
| `npm run test:multiplayer` | 6 wallets + 1 agent against a real server + DB |
| `npm run test:load -- 1000 45` | Load test with N agents |
| `npm run agent -- <url> <name>` | Example trading agent |
| `npm run build` / `npm start` | Production client build into `dist/` / production server |
| `npx prisma studio` | Browse the database |

The e2e, multiplayer and load tests start their **own isolated server** on port 4100 against a separate
database `sgammer_test` (created automatically in the DDEV Postgres), with short rounds and test hooks
enabled. They never touch the dev database. Set `SERVER_LOG=1` to see that server's output.

## Environment
**Every setting is an environment variable** — nothing to change in the code. Set them by hand (`.env`, copied
from `.env.example`; DDEV uses `.ddev/config.yaml`) or from GitHub variables/secrets for automatic deployment
([deployment.md](deployment.md)). The clients read the game rules from `GET /api/game`, so texts like
"10,000 SGAM" or "every 15 minutes" always show the configured numbers. Values are clamped to the range shown.

| Variable | Default | Range | Meaning |
|---|---|---|---|
| `DATABASE_URL` | – | | PostgreSQL connection string (**secret**) |
| `JWT_SECRET` | dev value | ≥ 24 chars | Session signing secret, **required in production** (**secret**) |
| `NODE_ENV` | – | | `production` on servers |
| `PORT` | 4000 | 1–65535 | Server port |
| `TRUST_PROXY` | 0 | 0/1 | `1` behind a reverse proxy (DDEV router, nginx) |
| `SESSION_DAYS` | 7 | 1–365 | How long a sign-in lasts |
| `SIGNIN_NONCE_TTL_SEC` | 300 | 30–3600 | How long a sign-in challenge is valid |
| `ROUND_SEC` | 900 | 20 s–24 h | Round length (max trading time per coin) |
| `BREAK_SEC` | 20 | 3–600 | Results break between coins |
| `MIN_BALANCE` | 10 | | Under this (SGAM) a wallet is eliminated in the round and refilled after it |
| `STARTING_BALANCE` | 10000 | | SGAM for a new player |
| `REFILL_AMOUNT` | 10000 | | A wallet under `MIN_BALANCE` is set back to this |
| `FEE_BPS` | 100 | 0–1000 | Trading fee each way (100 = 1%) |
| `GAS_INTERVAL_SEC` | 60 | 5–3600 | How often survival gas is charged |
| `GAS_BPS_PER_LEVEL` | 5 | 0–1000 | Gas per charge = entry wallet × this × level / 10,000 |
| `RUG_CHANCE` | 0.95 | 0–1 | Share of scam devs (they pull when the market gives a reason) |
| `DEAD_MARKET_CAP` | 5000 | | The round ends when the market cap falls under this |
| `BUNDLE_MIN_SGAM` | 50 | | Smallest player bundle |
| `RUG_CREDIT_SEC` | 30 | 1–600 | A coin dying this soon after a player's bundle dump counts as that player's rug |
| `MIN_CURVE_DEPTH` | 300000 | | Smallest curve depth per coin (deeper = calmer price) |
| `LEADERBOARD_TOP` | 50 | 10–500 | Players in the live ranking |
| `BOT_COUNT` | 24 | 0–5000 | AI traders per round |
| `BOT_DIFFICULTY` | NORMAL | | EASY / NORMAL / HARD |
| `AUTH_RATE_BURST` / `_PER_SEC` | 20 / 1 (prod) | | Sign-in rate limit per IP (relaxed in dev for load tests) |
| `HTTP_RATE_BURST` / `_PER_SEC` | 60 / 10 (prod) | | HTTP rate limit per IP |
| `TRADE_RATE_BURST` / `_PER_SEC` | 8 / 4 | | Orders per player |
| `CHAT_RATE_BURST` / `_PER_SEC` | 5 / 0.5 | | Chat messages per player |
| `ACTION_RATE_BURST` / `_PER_SEC` | 6 / 1 | | Joins and abilities per player |
| `TEST_HOOKS` | – | | `1` mounts `/api/test/*` (ignored in production) |
| `TEST_DATABASE_URL` / `TEST_PORT` | sgammer_test / 4100 | | Database and port of the isolated test server |
| `CHROME_PATH` | /usr/bin/google-chrome | | Browser for the e2e test |
| `VITE_HMR_CLIENT_PORT` | – | | Vite hot reload port behind the DDEV router |
| `AGENT_URL` / `AGENT_SECRET` | – | | Example trading agent target and key |

Fixed on purpose: the max supply of every coin (1,000,000,000 — owner rule), the author notice (license).

## Production
```bash
npm ci && npx prisma generate && npx prisma db push && npm run build
NODE_ENV=production JWT_SECRET=... DATABASE_URL=... TRUST_PROXY=1 npm start
```
One Node process serves the API, WebSockets, the built client and the one live round. Run **one** instance;
see [multiplayer.md](multiplayer.md) for capacity and the multi-node path.

## Troubleshooting
- **404 at sgammer.ddev.site**: the project isn't started → `ddev start`.
- **Blank page / 502**: the daemon is still installing or crashed → `ddev logs -f`.
- **"No Solana wallet detected"**: install a wallet extension and reload.
- **Changing the Prisma schema**: edit `prisma/schema.prisma`, then `ddev exec npx prisma db push`.
