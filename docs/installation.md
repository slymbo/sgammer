# Installation

Three ways to run SGAMMER. All of them serve the same game: one global round, a new coin every 15 minutes.

| Way | For | Needs |
|---|---|---|
| [A. Local with DDEV](#a-local-with-ddev-recommended) | development on your computer | Docker + DDEV |
| [B. Local without DDEV](#b-local-without-ddev) | development without Docker | Node.js 24 + PostgreSQL 16 |
| [C. On a server](#c-on-a-server-production) | a public game | a Linux server (Ubuntu 24.04 used below), a domain |

Players sign in with a Solana wallet (Phantom, Solflare or Backpack in the browser; Phantom or Solflare on
phones). The wallet is used **only to sign in**; SGAM is virtual and nothing is ever paid in or out.

---

## A. Local with DDEV (recommended)

1. Install [Docker](https://docs.docker.com/get-docker/) and [DDEV](https://ddev.readthedocs.io/en/stable/users/install/ddev-installation/) (v1.25+).
2. Get the code and start it:
   ```bash
   git clone https://github.com/slymbo/sgammer.git
   cd sgammer
   ddev start        # first run: containers, npm install, database schema — takes a few minutes
   ddev launch       # opens https://sgammer.ddev.site
   ```
3. Sign in with a wallet extension, press **Play**. The game is already running with AI traders.

Useful: `ddev logs -f` (server output), `ddev exec npm test` (tests), `ddev stop`. DDEV provides Node 24 and
PostgreSQL 16, so nothing else goes on your computer. Details: [development.md](development.md).

## B. Local without DDEV

1. Install **Node.js 24** and **PostgreSQL 16**, and create a database:
   ```bash
   sudo -u postgres psql -c "CREATE USER sgammer WITH PASSWORD 'sgammer';"
   sudo -u postgres psql -c "CREATE DATABASE sgammer OWNER sgammer;"
   ```
2. Get the code and configure it:
   ```bash
   git clone https://github.com/slymbo/sgammer.git
   cd sgammer
   cp .env.example .env
   # edit .env: DATABASE_URL="postgresql://sgammer:sgammer@localhost:5432/sgammer?schema=public"
   npm ci
   npx prisma generate
   npx prisma db push
   npm run dev
   ```
3. Open http://localhost:5173 (Vite; it forwards `/api` and `/socket.io` to the server on port 4000).

Note: wallet extensions sign in on `localhost`; phone wallets need a public `https://` address (use way C).

## C. On a server (production)

One Node.js process serves everything: the API, the WebSockets, the built website and the live round. Run **one**
instance (the game state lives in that process). The example uses Ubuntu 24.04, nginx and a domain
`game.example.com` that points to the server.

### 1. Packages
```bash
sudo apt update && sudo apt install -y git nginx postgresql certbot python3-certbot-nginx
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash - && sudo apt install -y nodejs
```

### 2. Database
```bash
sudo -u postgres psql -c "CREATE USER sgammer WITH PASSWORD 'CHOOSE-A-STRONG-PASSWORD';"
sudo -u postgres psql -c "CREATE DATABASE sgammer OWNER sgammer;"
```

### 3. Code, configuration, build
```bash
sudo useradd --system --create-home --shell /bin/bash sgammer
sudo -iu sgammer
git clone https://github.com/slymbo/sgammer.git app && cd app
git checkout main
cp .env.example .env
```
Edit `/home/sgammer/app/.env`:
```ini
DATABASE_URL="postgresql://sgammer:CHOOSE-A-STRONG-PASSWORD@localhost:5432/sgammer?schema=public"
JWT_SECRET="paste the output of: openssl rand -hex 32"
PORT=4000
TRUST_PROXY=1
```
Then:
```bash
npm ci
npx prisma generate
npx prisma db push
npm run build          # the website goes into dist/, served by the Node process
npm run typecheck && npm test   # optional: check the build
exit
```

### 4. Keep it running (systemd)
`/etc/systemd/system/sgammer.service`:
```ini
[Unit]
Description=SGAMMER
After=network.target postgresql.service

[Service]
User=sgammer
WorkingDirectory=/home/sgammer/app
EnvironmentFile=/home/sgammer/app/.env
Environment=NODE_ENV=production
ExecStart=/usr/bin/npm start
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```
```bash
sudo systemctl daemon-reload && sudo systemctl enable --now sgammer
sudo journalctl -u sgammer -f      # logs
```
The server refuses to start in production without a `JWT_SECRET` of at least 24 characters.

### 5. nginx + HTTPS
`/etc/nginx/sites-available/sgammer`:
```nginx
server {
  server_name game.example.com;
  location / {
    proxy_pass http://127.0.0.1:4000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;      # WebSockets (Socket.IO)
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 120s;
  }
}
```
```bash
sudo ln -s /etc/nginx/sites-available/sgammer /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d game.example.com      # free HTTPS certificate, renews itself
```
Open https://game.example.com — done. HTTPS is required for phone wallets.

### 6. Updating
```bash
sudo -iu sgammer
cd app && git pull && npm ci && npx prisma generate && npx prisma db push && npm run build
exit
sudo systemctl restart sgammer
```
A restart voids the live round (nobody's saved balance changes; balances only change at the bell) and a new
coin starts right away. `prisma db push` refuses changes that would delete data — read its message before
forcing anything.

### Settings and automatic deployment
All settings are environment variables (round length, AI traders, rate limits…): see the table in
[development.md](development.md#environment). To deploy automatically on every push to `staging` / `main` with
the settings stored as GitHub variables and secrets, see [deployment.md](deployment.md).

## Git branches

| Branch | Purpose |
|---|---|
| `dev` | day-to-day work; merge features here |
| `staging` | a test server runs this; merge `dev` into it to try a release |
| `main` | production; merge `staging` into it when the release is good |

```bash
git checkout dev && git pull          # work, commit
git checkout staging && git merge dev # deploy staging, test
git checkout main && git merge staging # deploy production
```

## License
Free for noncommercial use under the [PolyForm Noncommercial License 1.0.0](../LICENSE.md). You must keep the
`Required Notice: Copyright 2027 Slymbo` line in every copy and may not remove the author's name. Commercial use
needs a separate license from the author.
