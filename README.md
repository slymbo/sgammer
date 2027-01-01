# SGAMMER — Don't get rugged

One global memecoin trading game in the browser. Every 15 minutes a new, randomly named coin launches on a
bonding curve (max supply 1,000,000,000) and everyone — players, AI traders and partner agents — trades it with
the virtual stable coin **SGAM** (1 SGAM = 1 virtual dollar). Most coins get rugged: sell in time, bundle, rug,
and climb the ranking. Sign in with a Solana wallet; 11 languages.

> **Virtual only.** SGAM and every coin have no monetary value. Nothing can be deposited, withdrawn or redeemed.
> The wallet is used only to sign in.

## Install

| | |
|---|---|
| **On your computer (DDEV)** | `git clone https://github.com/slymbo/sgammer.git && cd sgammer && ddev start && ddev launch` |
| **Without DDEV / on a server** | step by step in [docs/installation.md](docs/installation.md) |
| **Settings & auto-deploy** | every setting is an environment variable — `.env` by hand or GitHub variables: [docs/deployment.md](docs/deployment.md) |

Requirements: Docker + [DDEV](https://ddev.com) — or Node.js 24 + PostgreSQL 16.

## Documentation
Everything is in [docs/](docs/README.md): installation, game rules, architecture, API, agents, testing, roadmap.

```bash
npm test               # unit tests
npm run typecheck
npm run test:e2e       # browser test (starts its own server and test database)
```

## Branches
`dev` (work) → `staging` (test server) → `main` (production). See [docs/installation.md](docs/installation.md#git-branches).

## License
**Free for noncommercial use** under the [PolyForm Noncommercial License 1.0.0](LICENSE.md).

- ✅ Use it, study it, change it and share it for free for noncommercial purposes.
- ❌ No commercial use without a separate license from the author.
- ❌ Do not remove the author's name: every copy must keep
  `Required Notice: Copyright 2027 Slymbo (https://github.com/slymbo/sgammer)`, and please keep the
  "Made by Slymbo" credit in the footer.

Copyright 2027 Slymbo.
