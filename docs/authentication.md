# Authentication: Sign-In With Solana

Players log in with a Solana wallet (Phantom, Solflare, Backpack). The wallet is **identity only**: the game
never asks for a transaction and never moves funds. All balances are virtual.

## Flow
1. Client: `provider.connect()` gives the public key.
2. `POST /api/auth/challenge {address}`: the server validates the address (base58, 32 bytes), creates a random
   128-bit nonce, and stores the exact message (5-minute expiry):
   ```
   sgammer.ddev.site wants you to sign in with your Solana account:
   <address>

   Sign in to SGAMMER. This signature only proves you own this wallet. It is NOT a transaction, …

   URI: https://sgammer.ddev.site
   Version: 1
   Chain ID: mainnet
   Nonce: <nonce>
   Issued At: <iso>
   Expiration Time: <iso>
   ```
3. Client: `provider.signMessage(bytes)` (text signing only).
4. `POST /api/auth/verify {address, nonce, signature}`: the server checks that the nonce exists, belongs to
   this address, is unused and unexpired; verifies the **ed25519 signature** over the stored message (tweetnacl);
   then **consumes the nonce atomically** (`UPDATE … WHERE usedAt IS NULL`, so concurrent replays fail). It
   upserts the user and returns `{user, token}`.
5. Session: HS256 JWT (7 days). **SGAMMER sets no cookies.** The browser keeps the token in localStorage
   (`sgammer.session`, `client/src/lib/session.ts`) and sends it as `Authorization: Bearer` on REST and as
   Socket.IO `auth.token`. Signing out forgets the token; other tabs follow through the `storage` event.

New users get a display name like `7KZh…8J3o` (rename on the profile) and **10,000 SGAM once** — their
persistent wallet.

## Phones
A phone browser has no wallet extension. Inside a wallet app's own browser (Phantom, Solflare) the normal
flow works. In Safari/Chrome the landing page shows **Connect Phantom / Connect Solflare** as their official
universal links, opened in the **same window** (same approach as the KIERO project; `client/src/lib/walletLink.ts`):

1. On load the page makes a one-time X25519 key pair (localStorage `sgammer.walletLink`, 10 minutes at most) and
   builds `https://phantom.com/ul/v1/connect` / `https://solflare.com/ul/v1/connect` with `app_url`,
   `dapp_encryption_public_key`, `redirect_link=/?wallet-return=connect-<wallet>` and `cluster=mainnet-beta`.
   Links exist before the tap — phones only open apps for a link tapped directly.
2. The wallet answers with its key, `nonce` and `data` (address + session, NaCl box for our key). The page
   removes the answer from the address bar, fetches the challenge for that address and shows a bottom sheet
   with **Sign in with Phantom** → `…/ul/v1/signMessage` (encrypted payload: challenge, session, `display: utf8`).
3. The signed answer is decrypted and sent to `/api/auth/verify` like any other sign-in.

**Back to the same tab:** wallets usually reopen the site in a new tab. A tab with no history and a sign-in in
progress stores the answer in localStorage (`sgammer.walletAnswer`), closes itself, and the original tab takes it
when it becomes visible. If the browser refuses to close the tab, the sign-in finishes there. Cancelled, forged
or replayed answers show "did not finish signing in". The links are the only external addresses in the client
besides the wallets' install pages. Covered by `tests/walletLink.test.ts` (a simulated Phantom) and e2e step 11.

## Agents
Automated trading agents use the same flow with `agent: true` in `/auth/verify` (the user is flagged `isAgent`,
shown as AGENT) and send the returned `token` as Socket.IO `auth.token` or `Authorization: Bearer <token>`.
See [agents.md](agents.md).

## Security notes
- Replay: one-time nonces. Phishing on other domains: the message includes domain and URI (wallets warn on mismatch).
- CSRF: not applicable — no cookies, so a foreign site cannot make the browser send the session. Trade-off: a
  token in localStorage is readable by script on our own origin, so the client loads no third-party scripts.
- Rate limit: sign-in burst 20 per IP, then 1/s in production (`AUTH_RATE_BURST`, `AUTH_RATE_PER_SEC`; relaxed in development and tests).
- `JWT_SECRET` must be set (≥24 chars) in production. The server refuses to start without it.
