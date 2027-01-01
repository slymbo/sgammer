# Privacy and data protection

Public pages: **`/privacy`** and **`/terms`** (`client/src/pages/Legal.tsx`), linked from every footer and the
landing page, translated into all 11 languages (`privacy.*`, `terms.*` keys). They are reachable signed in or out.
They describe what the code actually does — **update them whenever data handling changes**, and bump
`LEGAL_UPDATED` in `Legal.tsx`.

By the owner's decision there is **no contact address** on these pages. Everything a player may want to do with
their data they can do themselves: **Delete my account** on their own profile page (`DELETE /api/profile`).

## Not used
- **Cookies** — none. The session token is in localStorage (`client/src/lib/session.ts`). Verified by e2e
  ("no cookies were set") and the multiplayer test (the server must not send `Set-Cookie`).
- Analytics, telemetry, advertising, tracking pixels.
- Third-party scripts, fonts or CDNs. Fonts are bundled from `@fontsource-variable/*` (previously Google Fonts,
  which revealed every visitor's IP to Google — removed).
- Request logs with IPs or user actions. IPs live only in the in-memory rate limiter.

## Data inventory

| Data | Where | Retention | Visible to |
|---|---|---|---|
| Public wallet address | `User.walletAddress` | until the account is deleted | everyone (profile, rankings) |
| Display name, colour, profile tree | `User` | until deleted | everyone |
| Virtual SGAM balance, XP, level, stats, achievements | `User`, `PlayerStats`, `Achievement` | until deleted | everyone |
| Rounds played: seat, wallet, trades | `MatchParticipant`, `Wallet`, `Trade` | kept; anonymised on deletion | everyone (round history, charts) |
| Round-chat messages | `ChatMessage` | deleted with the account | players in that round |
| Sign-in challenge | `AuthNonce` | 5 min validity, purged within ~1 h, deleted with the account | nobody |
| Session token | browser localStorage `sgammer.session` | 7 days or sign-out | the player |
| Language, sound, slippage | localStorage (`sgammer:lang`, `sgammer:muted`, `sgammer:slip`) | until cleared | the player |
| Phone wallet exchange (X25519 key pair, nonce, address) | localStorage `sgammer.walletLink` / `sgammer.walletAnswer` | ≤ 10 min | the player; the wallet app gets the public key and the text to sign |
| IP address | server memory (rate limiter) | seconds to minutes | nobody |

## Outside addresses in the client
Only the wallets: Phantom/Solflare connect links (`walletLink.ts`) and the install pages (`wallet.ts`). Nothing is
loaded from them; they are plain links.

## Before a public launch the operator should
- Have the pages reviewed for the jurisdictions served (GDPR as a baseline). The owner chose not to publish a
  contact; some laws require an identifiable operator.
- Configure the reverse proxy / host not to log IPs, or mention its logs (the page already says the hosting
  network may keep technical logs).
