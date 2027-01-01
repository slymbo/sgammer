# Bonding curve

Source: `shared/curve.ts` (pure, used by server and client), executed by `server/engine/market.ts`.
Tests: `tests/curve.test.ts`, `tests/market.test.ts`, `tests/curveDepth.test.ts`.

Every round has its own coin and its own curve, always traded against **SGAM**.

## Model: constant product with virtual reserves (Pump.fun family)

```
k = Vs · Vc               Vs = virtual SGAM reserve, Vc = virtual coin reserve
P = Vs / Vc               spot price, SGAM per coin
market cap = P · total supply (1,000,000,000)
circulating supply = curve supply − real coin left in the curve
```

**Buy** with gross `g` SGAM:
```
fee = ceil(g · feeBps / 10000)
net = g − fee
out = floor(Vc · net / (Vs + net))
Vs ← Vs + net,  Vc ← Vc − out
```

**Sell** `c` coins:
```
gross = floor(Vs · c / (Vc + c))
fee   = ceil(gross · feeBps / 10000)
seller receives gross − fee
Vs ← Vs − gross,  Vc ← Vc + c
```

- Buying adds SGAM and removes coins, so `P` rises; selling does the opposite. Impact grows with order size.
- **Average execution price** = SGAM paid ÷ coins received (fee included), shown with **price impact**.
- **Slippage**: the client sends `minOut = quotedOut × (1 − tolerance)`; if someone traded first and the output
  is now below `minOut`, the server rejects the trade (`SLIPPAGE_EXCEEDED`).
- **Instant P&L**: the client quotes `quoteSell(allMyCoins)` on the current state with the same code the
  server runs, so "sell everything now" is exact, not an estimate from the spot price.

## Precision and rounding
- All amounts are `bigint` base units with 6 decimals (`1 SGAM = 1_000_000`). Floats are used only for display.
- **Every rounding goes against the trader** (fees up, outputs down), so `k` never decreases and the curve can
  always pay every seller.

## Depth per round (`curveForRound` in `server/game/loop.ts`)
`initialVirtualCoin` is fixed (1,073,000,000); the virtual SGAM depth scales with the money in the room, so
prices stay meaningful for 20 players or 20,000. (Depth also sets the starting price `Vs / Vc`: about
0.00028 SGAM per coin on the minimum curve.)

```
initialVirtualSgam = max( 300,000 SGAM,                 // minimum depth
                          AI traders × 10,000 SGAM,       // the bots' money
                          ½ × SGAM brought into the previous round )
```

Why: with a thin 30k curve a 2,500 SGAM buy moved the price ~25% and the whole supply sold out after ~360k SGAM.
On the minimum curve a 2,500 SGAM buy moves the price under 2%, and a buy-then-sell round trip costs ≈2% (the
fees). Max supply stays 1,000,000,000 whatever the depth (tested).

## Settlement at the bell (`Market.settle`)
Coins still held at the end are redeemed **pro-rata from the real SGAM in the curve**:
```
perCoin = realSgam / Σ coins held
payout_i = floor(realSgam × coins_i / Σ coins held)
realSgam ← realSgam − Σ payouts,  realCoin ← realCoin + Σ coins held,  market closed
```
The redemption is booked like a sale (`redeemCoin`), so realized P&L and the final wallet are consistent.
Settlement only redistributes SGAM that is really there: total SGAM is conserved.

## Invariants (all tested, including fuzzing and full-round simulations)
1. `k' ≥ k` after every trade.
2. `realSgam ≥ 0`, `realCoin ≥ 0`.
3. Constant offsets between virtual and real reserves.
4. Coin conservation: Σ player coins = circulating supply (and 0 after settlement).
5. **SGAM conservation**: Σ wallets + curve reserve + fees + gas burned + ability costs = SGAM brought in.
   Checked every simulated second by `tests/match.test.ts` and `npm run sim`.
6. Price continuity: each trade's `priceBefore` equals the previous trade's `priceAfter`.

## Configuration (`DEFAULT_CURVE`, depth overridden per round)
| Parameter | Value | Meaning |
|---|---|---|
| `totalSupply` | 1,000,000,000 | Max supply of every round coin |
| `curveSupply` | 1,000,000,000 | All of it sellable through the curve |
| `initialVirtualSgam` | per round (≥ 300,000) | Depth |
| `initialVirtualCoin` | 1,073,000,000 | Must exceed `curveSupply` |
| `feeBps` | 100 (1%) | Fee on both sides, in SGAM |

The curve config of every round is stored in `Match.curveConfig`, so history stays reproducible.
