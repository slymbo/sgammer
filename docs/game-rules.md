# Game rules (as implemented)

All numbers come from `server/config.ts` (`rules`) and `server/game/*`. Tests: `tests/match.test.ts`.

## Money
| | SGAM | The round coin |
|---|---|---|
| What | The stable coin (1 SGAM = $1, virtual) | A new memecoin every round, random name and ticker (e.g. *Sigma Whale*, `$SWHALE`) |
| Supply | Grows only by sign-up grants and refills | **Always 1,000,000,000**, all on the bonding curve |
| Used for | Buying the coin, P&L, gas, ability costs, bonds | Holding / trading during its round |

Nothing is redeemable for real money. There are no deposits, withdrawals or real stakes.

## Persistent wallet
- A new player receives **10,000 SGAM once** (on first sign-in).
- That balance is **yours across rounds**: whatever you have at the bell — more or less — is what you keep.
- **Refill**: when your wallet falls **under 10 SGAM** it is set back to **10,000 SGAM** — automatically at the bell
  and when you enter a round, no cooldown (`server/game/refill.ts`, one conditional update so it can't double up).
  It is *set to* 10,000, not added on top. `POST /api/wallet/relief` does the same on request.
- **MAX** fills the amount box with your whole wallet, truncated (never rounded up), and at submit time uses what the
  wallet holds then (gas may have been taken since the click).

## The one global game
- There is **one game**, never several, never private rooms. A round trades for **at most 15 minutes** (it
  ends earlier when the coin is rugged), then a **20 s** results break, then the next coin launches. Forever.
- You can join at any moment of a round. You enter with your **whole balance** (minimum **10 SGAM**).
- In the round your wallet is `SGAM + coin × price` (`server/engine/wallet.ts`): cost basis by average cost,
  realized and unrealized P&L, total invested, gas and fees are all tracked.

## Rugs depend on the market (`server/game/fate.ts`)
When a round opens the dev secretly gets a character: a **scam dev** (`rules.rugChance`, default **0.95**) or an
honest one. A scam dev pulls the liquidity only when the market gives a reason — checked every tick (`devDecision`):

| Reason | When |
|---|---|
| **GREED** | the market cap makes a new high ≥ the launch pump's top × 1.03–1.3 (the launch pump always fades, so it must be beaten) |
| **CRASH** | the price fell 12–30% from its peak since the dev started watching **and** buyers stopped (net selling over the last 10 s) — a bundle dump, a player's rug or a panic |
| **STALL** | nobody made a new high for the dev's patience (1.5–6 min): people stopped buying |

While people keep buying (new highs, below the greed target) the dev waits. No decisions in the first
min(60 s, 15%) or the last min(30 s, 10%) of the round: a scam dev still waiting there lets the coin live to the
bell. Once the dev decides: **RUG RISK** flashes, the launch bundle dumps 0–4 s before the pull, the pull comes
6–12 s after the signal. Honest devs never pull (50% of their coins get a false-alarm signal).

The launch **bundle** (4–8 NPC wallets, ~0.6–1.5% of curve depth each) buys in the instant the market opens; in 60% of
coins it takes profit on its own at a new high (launch top × 1.0–1.2) — its dump can be the CRASH that makes the dev pull.

Measured with `npm run sim -- 60 24` (24 AI traders, 15-minute rounds): 58/60 coins rugged — 32 CRASH, 19 STALL,
7 GREED; 19 within 2 min, 23 at 2–5 min, 14 at 5–10 min, 2 after 10 min. Survivors are the honest-dev coins.

## Player bundles and rugs
Every player can **bundle** once per coin (📦 Bundle tab in the trade panel, at least 50 SGAM): one buy split over
3–5 fresh anonymous wallets in the same instant. The tape shows those wallets (e.g. `7xKp…3fQa 📦`), never your name;
the bundle is left out of your public supply share. The coins stay in your wallet (P&L, gas and settlement as usual).

Then you can **rug**: dump every bundle wallet in the same instant, through the curve (normal fee). Nothing is faked:
- on a big market a small dump is just a sell — the coin lives on;
- a dump that is big for the market cap crashes the price, buyers stop, and a scam dev pulls (CRASH). If the coin
  dies within 30 s of your dump, **you** rugged it: the signal, the results ("Got rugged by NAME") and the history
  name you, and your name shows in red ☠ from then on (see *Who rugged you*);
- with an honest dev the coin never dies from a dump.

The round ends whenever the market cap is under 5,000 SGAM; with curve depth ≥ 300,000 SGAM only a pull can
cause that. **The pull** (`Market.pullLiquidity`) moves every SGAM the curve really holds into the dev's wallet
and removes the virtual depth (never anyone's money), so the coin is worth what it can be redeemed for: **0**.
It is recorded as a `PULL` trade (price → 0). No SGAM is created or destroyed — the simulation checks this every
simulated second. Holders redeem 0 at settlement; whoever sold before keeps their SGAM. Bundle trades are
`BUNDLE` (📦 on the tape). Insiders and the outside whale are NPCs: they bring their own SGAM and are not ranked.
The seed that drives the fate is never revealed before the round ends.

## The 10 SGAM rule (elimination)
If your round wallet value falls **below 10 SGAM** you are **REKT** for the rest of the round (you keep what is
left). Holding zero SGAM while still holding coins does not eliminate you; only total value counts.

## Survival gas
Every **60 seconds** each living trader burns `entry wallet × 0.05% × level`. The level starts at 1 and rises
every interval, so standing still costs ≈6% over a full 15-minute round (0.05% × (1+2+…+15)). If your SGAM is
short, just enough coin is **force-sold through the curve** (⛽ on the tape). Gas is burned.

## The bell: settlement
When the round ends, every coin still held is **redeemed pro-rata from the SGAM actually in the curve**
(`Market.settle`): `payout = reserve × yourCoins / allCoinsHeld`. That is fair and conserves money, but it is
usually worse than selling into the curve before the bell — the instant P&L shows what a sale would pay *now*.
Then every balance changes by `final wallet − wallet brought in` (written in one transaction).

## Ranking
- **Round ranking** by **% gain** (`pnlPct`), so a 50 SGAM wallet and a 500,000 SGAM wallet compete fairly.
  Survivors above the REKT. Everyone sees the top 50 live plus their own rank.
- **Global ranking** (`/leaderboard`): wealth (persistent balance), XP, round wins, lifetime net profit.

## Instant P&L
Under the buy/sell button the trade panel shows, live: what selling everything *now* would pay (curve maths with
impact and fee), the open P&L in SGAM and %, holding, average entry, current price, round P&L, realized P&L,
SGAM left and gas paid. It turns green or red the moment the price moves.

## Clean language (`shared/moderation.ts`)
No adult words, slurs or swearing anywhere. The filter normalises case, accents and leetspeak (`D1ck`), reads
camelCase (`MobyDick`) and spaced-out letters (`f.u.c.k`), and knows English, German, Spanish, Portuguese,
French, Russian and Hindi/Urdu terms. Coin names and tickers (e.g. "Royal Ape" → `$RAPE`), AI trader names, bundle
and dev wallet names and default player names are re-rolled until clean; a rude display name is refused with
`NAME_NOT_ALLOWED`; rude chat words are replaced by ★. Known trade-off: a few innocent words that contain a rude one
(e.g. "Scunthorpe") are blocked too.

## Profile picture and SGAM
Every player has a **round profile picture**: a tree they choose on their profile page ("Choose your tree": oak, pine,
palm, cactus, birch, blossom, autumn, snow pine, baobab, bonsai, willow, cypress) on their colour. Beside it, the
header of every page and of the game shows **how much SGAM you have** (in the game: your live wallet value while
seated, otherwise your saved balance). The picture also appears on the home page, the live ranking and the global
ranking. Trees are built in (`shared/avatars.ts`, drawn in `Avatar.tsx`): no uploads, so no storage, no third-party
images and no adult pictures. New players get a tree derived from their wallet address.

## Who rugged you — devs come back (`server/game/devs.ts`)
Every coin has a **dev** with a readable name (e.g. LaunchLeo), shown in the coin header ("Dev: …", or "new" for a
name that never rugged). When the dev pulls the liquidity, the signal, the feed, the results screen ("Got rugged by
☠ NAME", in red) and the round history ("RUGGED by NAME") all name them. From then on that name is a **known
rugger**: wherever it appears (coin header, tape, chat, rankings) it is drawn **in red with ☠ and a count** of the
coins it rugged (`TraderName`). Ruggers are stored in `Match.ruggedBy` and survive restarts.

Devs come back, and the name is a real but imperfect tell: a coin that will be rugged is launched by a known rugger
70% of the time (otherwise a new name); a coin that will survive is launched by a new name, except 15% of the time
by a rugger who "went legit". So a red dev means a rug is very likely; a new dev is safer but still usually rugs.

## No brand names
Nothing in the game names a real company, exchange, person, app or other coin: AI traders, coin-name words,
headlines and events are generic ("BUYING FRENZY", "a big exchange", "chat groups"). The only exception is the
wallet names needed to sign in (Phantom, Solflare, Solana on the sign-in buttons and in the privacy text), because
a player can't sign in without knowing which wallet to open. `tests/moderation.test.ts` checks every UI string,
bot name, coin word and headline against a brand list.

## When a coin is finished
When a coin ends (rugged or at the bell) the break screen says **"$TICKER IS FINISHED"** with the results and asks
what's next: **Play again** (wait in the game and get a seat in the next coin), **Home**, or Close. If the player
doesn't choose, the next coin does **not** seat them: they are taken to the home page (`/?again=1`), which asks
**"Play again?"** and shows their wallet and the live round. `/` is the home page, `/play` is the game; opening
`/play` means you want to play, so you get a seat in the live coin.

## The chart is the market cap
The chart plots **market cap** (price × 1,000,000,000 coins) — the same number as the top bar — instead of the tiny
coin price; the top bar shows both the price and the market cap. Volume bars stay in SGAM.

## Buys and sells on the chart
Trades are drawn **inside the chart as circles** with the side's letter (B/S, translated: K/V in German, 买/卖 in
Chinese …) at the price they executed: your own trades (white ring), the bundle and the dev's pull, and other
traders' orders over 1,500 SGAM (one circle per candle and side). `client/src/lib/tradeBubbles.ts` is a
lightweight-charts series primitive, so the circles follow zoom and pan.

## Signals never block
Rug risk, bundle dumps, the pull, rug pulls, panic selling, exposed scammers and fake-news debunks flash a coloured frame and a pill at the top of
the screen (`SignalFlash`). It is `pointer-events: none` and animates only colour and opacity, so **nothing
moves and you can keep trading** while it flashes.

## Hidden roles (`server/game/roles.ts`)
Dealt on join: about **1 in 6** joiners is a **Scammer**, about **1 in 6** a **Detective**, the rest **Traders**.
AI bots with the Scammer personality are scammers.
- **Trader**: survive and finish in profit.
- **Scammer**: manipulate the market. Objectives: finish ≥150% of the entry wallet, never get exposed,
  optionally pull a rug. Scammers see each other and share a private chat channel.
- **Detective**: find scammers. Objectives: expose a scammer, debunk a fake headline, survive.

## Abilities (`server/game/abilities.ts`)
| Ability | Who | Cost | Cooldown | Uses | Effect |
|---|---|---|---|---|---|
| Plant Fake News | Scammer | 100 SGAM | 45 s | 6 | Anonymous headline; gullible AI reacts ~20 s |
| Coordinated Pump | Scammer | 250 SGAM | 90 s | 3 | SHILL RAID: AI buy appetite up for 20 s |
| Rug Pull | Scammer | 0 | — | 1 | After 30% of the round, with ≥3% of circulating supply: dumps the whole bag **fee-free**, then 20 s of panic and a RUG signal |
| Investigate Wallet | Detective | 0 | 40 s | 6 | Private report: supply share, recent trades, front-running, manipulation tools used in the last 90 s, abnormal concentration |
| Fact-Check News | Detective | 0 | 25 s | 8 | Publicly marks a headline REAL/FAKE (FAKE flashes a signal) |
| Call Out Scammer | Everyone | bond | 60 s | 2 | Bond = 5% of wallet (2.5% for detectives). **Right**: scammer exposed (SCAM signal, tools disabled), you seize 25% of their SGAM and coin. **Wrong**: your bond goes to the accused |

Abilities never set prices: they publish news, change AI appetite, or place real curve orders.

## Market events (`server/game/events.ts`)
A director picks one every 25–45 s, weighted by market state: WHALE ALERT (an outside whale NPC places a real
order), FOMO, PANIC SELLING (with a PANIC signal), FAKE NEWS, DIAMOND HANDS, MARKET RECOVERY (only after a
drawdown), RUG PULL (if an AI scammer qualifies).

## Progression (`server/game/progression.ts`)
XP per round = 50 + 50 (survived) + 150 × (share of the field you beat) + 100 (1st) + profit % (0–200)
+ 40 per objective + 10 per achievement. Level = ⌊√(XP / 100)⌋ + 1.
Achievements (`shared/achievements.ts`, 12): Welcome to the Trenches, Survivor, Top Degen, Double Up, Whale Move,
Big Win, Diamond Hands, Rug Doctor, Perfect Crime, Sherlock, REKT, Top 10% (rounds with ≥10 players).
