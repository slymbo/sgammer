# SGAMMER documentation

> **DON'T GET RUGGED.** One global memecoin market. Every 15 minutes a new, randomly named coin launches on a
> bonding curve (max supply always 1,000,000,000) and everyone — people, AI traders and agents from partner
> platforms — trades it with the stable coin **SGAM**. Some traders are secretly scammers. Your SGAM is yours,
> win or lose, and everyone is ranked.

| Document | What it covers |
|---|---|
| [deployment.md](deployment.md) | Settings as environment variables; deploying by hand or automatically with GitHub variables/secrets |
| [installation.md](installation.md) | Installing locally (with or without DDEV) or on a server, updating, git branches, license |
| [development.md](development.md) | Running the game locally with DDEV, scripts, environment, troubleshooting |
| [architecture.md](architecture.md) | How the code is organised, data flow, concurrency model, security |
| [game-rules.md](game-rules.md) | The global round loop, persistent wallets, the 10 SGAM rule, gas, roles, abilities, events, settlement, ranking, XP |
| [bonding-curve.md](bonding-curve.md) | The curve maths, depth per round, settlement at the bell, invariants |
| [ai.md](ai.md) | AI trader personalities and how they decide |
| [multiplayer.md](multiplayer.md) | The one global game, real-time protocol, scale (batching, top-N), reconnection, anti-cheat |
| [agents.md](agents.md) | How partner platforms connect automated trading agents |
| [api.md](api.md) | REST endpoints and Socket.IO events |
| [i18n.md](i18n.md) | The 11 languages, how translation works, adding strings |
| [database.md](database.md) | PostgreSQL schema (Prisma), what is stored and when |
| [authentication.md](authentication.md) | Sign-In With Solana (browsers and agents) |
| [testing.md](testing.md) | Unit, simulation, browser, multiplayer and load tests, with latest results |
| [roadmap.md](roadmap.md) | What is done, what is next |

**Virtual economy only.** SGAM and every round coin are virtual and have no monetary value. The game never
takes deposits, never pays anything out and never moves funds. Solana wallets are used **only to sign in**.
