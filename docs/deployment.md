# Deployment

Every setting is an environment variable (full list: [development.md](development.md#environment), template:
`.env.example`). Two ways to run SGAMMER on a server:

| | Automatic (recommended) | Manual |
|---|---|---|
| How | push to `staging` / `main`: GitHub Actions deploys Docker containers | Node + PostgreSQL + systemd ([installation.md](installation.md#c-on-a-server-production)) |
| Settings | GitHub secrets and variables | `.env` on the server |

## Branches
| Branch | What happens | Address |
|---|---|---|
| `dev` | **Tests only** (`.github/workflows/ci.yml`): typecheck, unit, browser and multiplayer tests | — |
| `staging` | Deploy — only code that already passed the tests on `dev` | `https://<domain>/staging/` (password, hidden from search engines) |
| `main` | Deploy — the same image staging ran (no rebuild) | `https://<domain>/` |

Work on `dev`, wait for the green Tests run, merge `dev` → `staging`, check it, then merge `staging` → `main`.
A deploy refuses code that did not pass on `dev` (`.github/scripts/already-tested.sh`, same files byte for byte).

## How an automatic deploy works
`.github/workflows/deploy.yml`:
1. **Tested on dev?** — refuses untested code.
2. **Image** — builds the Docker image (`Dockerfile`), starts it with a database to check it answers (also in a
   folder), publishes it to `ghcr.io/<owner>/sgammer`. If the same code was already built (staging before main),
   the image is reused, so production runs exactly what staging ran.
3. **Deploy** — copies `deploy/` to the server over SSH and runs `deploy/server/deploy.sh`.

On the server (`/opt/apps/sgammer`):

| Folder | What runs |
|---|---|
| `proxy/` | the domain (`.env`); SGAMMER's own Caddy only when no other proxy holds port 443 ([Sharing a server](#sharing-a-server)) — the site (`/` → production, `/staging/` → staging, passwords) is `deploy/proxy/site.caddy` |
| `staging/` | the app + its own PostgreSQL (`deploy/compose.yml`) |
| `production/` | the app + its own PostgreSQL |

Each environment folder has `.env` (made by the first deploy: database password, session secret, image — keep
it) and `settings.env` (game settings from GitHub variables). The staging app knows it lives in `/staging`
(`BASE_PATH`) and writes that into its pages, so the same image runs in both places. A deploy restarts the game:
the live round is void (balances are only saved at the bell) and a new coin starts.

## Server setup
Once, on an Ubuntu server, as root:
```bash
ssh-keygen -t ed25519 -f sgammer_deploy -N ''                  # on your computer: the deploy key
sudo bash deploy/server/setup.sh "$(cat sgammer_deploy.pub)"   # on the server
```
`setup.sh` installs Docker, creates the user `deploy`, the folders `/opt/apps/sgammer/{proxy,staging,production}`
and opens the firewall (SSH, 80, 443). Then point the domain's DNS (A record) at the server.

## GitHub
**Secrets** (Settings → Secrets and variables → Actions → Secrets):

| Secret | Value |
|---|---|
| `SGAMMER_DOMAIN` | the domain — kept only here, masked in the logs, never in the repository |
| `DEPLOY_HOST` | the server's IP address |
| `DEPLOY_SSH_KEY` | the private key (`cat sgammer_deploy`, all lines) |
| `DEPLOY_KNOWN_HOSTS` | `ssh-keyscan <server IP>` (all lines) |
| `STAGING_BASIC_AUTH` | `user:password` for `/staging/` |
| `PRODUCTION_BASIC_AUTH` | optional, a password for the live site |
| `DEPLOY_USER` / `DEPLOY_PORT` | optional, default `deploy` / `22` |

**Environments** (Settings → Environments): create `staging` and `production` (optionally "Required reviewers" on
production). Their **variables** are the game settings, all optional — e.g. `ROUND_SEC=300` on staging. Only
names in `deploy/settings.list` are used; anything else is ignored, so a variable can never replace the database,
the secrets or the port. Setting variables replace `settings.env` on every deploy.

## Sharing a server
Only one program can own ports 80 and 443. The deploy looks at who holds port 443:
- **Nobody** → SGAMMER starts its own Caddy (`/opt/apps/sgammer/proxy`).
- **Another project's Caddy in Docker** → SGAMMER uses it: it writes `sgammer.caddy` (from
  `deploy/proxy/site.caddy`, with the domain filled in) and the passwords (`sgammer/*.auth`) into that proxy's
  `sites` folder, joins that proxy's Docker network and reloads it. The other proxy must import
  `/etc/caddy/sites/*.caddy` from a folder the deploy user can write (a one-time change in that project). If the
  proxy refuses the new config, the previous one is put back at once, so the shared proxy never stays broken.
- **A program outside Docker** (Apache, nginx …) → the deploy stops with a clear message and changes nothing.

## Safety
- The domain, keys and passwords are GitHub secrets, passed to the server over standard input (never on a command
  line) and masked in the logs. The database password and session secret are made on the server and never leave it.
- The containers run read-only, without Linux capabilities; the database is on a private network only.
- `prisma db push` runs when the app starts and refuses schema changes that would delete data.
- The browser sends its session in the `X-Session` header, so the staging password (HTTP basic auth) and the
  sign-in never share the `Authorization` header. Staging answers with `X-Robots-Tag: noindex`; `/api/health`
  stays outside the password for the deploy check.
