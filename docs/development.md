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
DDEV sets these in `.ddev/config.yaml`. Outside DDEV, copy `.env.example` to `.env`.

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | – | PostgreSQL connection string |
| `JWT_SECRET` | dev value | Session signing secret: **required, ≥24 random characters in production** |
| `PORT` | 4000 | Server port |
| `TRUST_PROXY` | – | `1` behind a reverse proxy (DDEV router, nginx) |
| `ROUND_SEC` | 900 | Round length (20 s … 24 h) |
| `BREAK_SEC` | 20 | Results break between rounds |
| `BOT_COUNT` | 24 | AI traders per round |
| `BOT_DIFFICULTY` | NORMAL | EASY / NORMAL / HARD |
| `AUTH_RATE_BURST` / `AUTH_RATE_PER_SEC` | 20 / 1 (prod) | Sign-in rate limit per IP |
| `TEST_HOOKS` | – | `1` mounts `/api/test/*` (ignored in production) |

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
