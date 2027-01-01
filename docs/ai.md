# AI traders (`server/game/ai/bots.ts`)

Every bot reads the same public signals a human sees, computed by `Market.indicators()`:
price change over 5s / 15s / 60s, buy pressure (share of buy volume in the last 15s), volume, 30s volatility,
drawdown from the round high, gain from the round low, 5s and 20s moving averages. It also reads market
**sentiment** from active events and recent news, plus its own wallet: exposure (coin share of value), P&L vs
cost basis, supply share. Bots keep an SGAM reserve for the next gas payments.

The seeded RNG only jitters thresholds, sizes and reaction times. The **direction** of every decision comes from
strategy. Bot orders execute through the curve with the same validation as human orders.

| Personality | Strategy |
|---|---|
| **Whale** | Thinks slowly (2.5× reaction time). Buys capitulation (drawdown > 25% and weak buy pressure) with 25–40% of their SGAM, sells 50–100% into euphoria (price > 60% off the low, strong buy pressure, in profit) |
| **Degen** | Fast. Score = momentum + buy pressure + FOMO + news − exposure, and apes in with 15–40% when it's high. Takes profit at 2×, capitulates at −40% |
| **Paper Hands** | Chases green candles with small size. Dumps everything on −7%, a sharp 5s drop, panic or bearish news. Takes +15% |
| **Diamond Hands** | Buys early and buys dips (drawdown > 15%). Only trims 25% at +300% |
| **Analyst** | Trend-follower: buys on a bullish MA crossover with buy pressure > 55%. Stop-loss −12%, take-profit +25%, exits on a bearish crossover. Ignores news. **Calls out** the wallet that just rugged (30/55/80% chance by difficulty) |
| **Scammer** | State machine with the same limits as human scammers. **Accumulate** quietly to 5–10% of supply → **Pump** (shill raid, bullish fake news, prop the chart, top up to ≥4% supply, skim profit on huge pumps) until the rug unlocks → **Dump** (rug pull if eligible, else distribute) → **Done** (bearish FUD, re-accumulate after a crash) |

Every bot starts each round with the same 10,000 SGAM as a new player. Their count is `BOT_COUNT` (default 24).

## Difficulty
| | Reaction time | News gullibility | Discipline (stops) |
|---|---|---|---|
| Easy | 3.5–7s | 1.4× | looser |
| Normal | 2–4.5s | 1.0× | normal |
| Hard | 1–2.6s | 0.6× | strict; scammer targets bigger profit |

## Balance check
`npm run sim -- [rounds=5] [bots=24] [difficulty=NORMAL] [roundSec=900]` runs AI-only 15-minute rounds in fake
time (≈40 ms each) and checks SGAM conservation every simulated second. Latest run (3 rounds, 24 bots,
NORMAL): ≈580 trades and ≈0.87M SGAM volume per round, two rugs and two exposed scammers per round, every
event type firing, all 25 traders alive at the bell (gas costs ≈6% for a full round), rounds won by a Whale or
an Analyst while Paper Hands bleed small losses.
