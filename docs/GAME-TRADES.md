# Game trades: every round's call as a real position

> **Dec 23:** a round now uses one kind of money, picked before the tap, and a wallet round rolls only markets its trade can
> open on. By the current catalog, 48 of 165 games can use test USDC; the table and the reasons are in the docs site's Game
> kit page and are counted by `app/tests/game-count.test.ts`. The Nov 27 coverage tables below are kept as they were.

> **Status (Nov 27, 2026):** program, app, engine mappings and tests are written and committed locally. The devnet
> program upgrade is **BLOCKED** on devnet SOL (see [NICK.md](NICK.md)), so no game trade has run on devnet yet, and
> `chain/tests/trades.test.ts` has not run. Nothing here claims a live trade until those runs are logged in
> `chain/evidence/`.

## What happens in a round
1. The engine passes the player's call to `g.begin(end, call)` (`app/src/games/kit/api.ts`). A call is one of:
   - **perp**: long or short, leverage 1–100x. P&L is leverage × the oracle move, capped at ±100% of the stake.
   - **above**: yes or no on "the price ends above entry + offset".
   - **inside**: yes or no on "the price ends within entry ± band".
2. The game screen (`app/src/app/games/[id].tsx`, via `useGameTrade`) opens the trade in the background:
   - `open_trade` on Solana moves the stake and the house's **cover** (the trade's maximum win) into the trade's vault,
     so every payout is fully backed.
   - `delegate_trade` hands it to the MagicBlock rollup.
   - `start_trade` sets the entry from MagicBlock's live oracle there.
3. At the bell, the app calls `check_trade` on the rollup. The trade is committed home and a **Magic Action** runs
   `settle_trade` on Solana:
   - the player gets the payout;
   - the fee goes to the treasury;
   - the rest goes back to the house vault.

   The crank backs this up: it checks trades the app left, settles a trade whose Magic Action missed, and voids or
   cancels a stuck one, refunding in full.
4. The game keeps its own practice result. The **real-trade strip** under the game shows the trade's entry, exit,
   strike, payout, net and explorer links, or says why the round has no trade.

## Pricing (on chain, `programs/clashy/src/math.rs`)
- **Perp:** payout = stake × (1 + P&L), with P&L in [−100%, +100%]. The fee is the edge (3%) on profit only.
- **Prediction:** the win chance `p` comes from a zero-drift normal model. σ = the coin's 60-second volatility ×
  √(length / 60), set per coin by the admin from Coinbase 1-minute candles (`scripts/desk-setup.ts`).
  - The payout is the fair 1/p less the 3% edge, capped at 10x.
  - Calls with a win chance outside 5–95% are refused (`BadOdds`), so a far-off strike is never sold at even money.
- The app mirrors this exactly (`app/src/games/kit/trade-call.ts`), so it can quote a trade, or refuse one, before
  sending it.

## Which games trade (computed from the catalog, Nov 27)
A round trades only when **both** of these hold:
- its engine has a matching position;
- its market is one of the desk's **36 markets** ([chain/markets.json](../chain/markets.json)): 34 MagicBlock oracle
  feeds live on the devnet rollup, plus SPY and GOOGL from Clashy's crank-pushed feeds.
  - The 34 oracle feeds: SOL, BTC, ETH, the alts, the memes (BONK, PEPE, SHIB, WIF, PENGU, TRUMP, FARTCOIN, USELESS…),
    NVDA, TSLA, AAPL, gold and silver.
  - Not covered (no feed on the rollup, read Nov 27): MSFT, AMZN, META, NFLX, AMD, COIN, MSTR, QQQ and most other
    stocks, fx, oil, copper, PUMP and PIPPIN.

Trades store each feed's **raw price mantissa**. P&L and strikes are relative, so a coin priced in millionths of a
dollar keeps full precision, and the wrong exponents some oracle accounts store (13 feeds) never matter. The app
scales prices for display with each market's exponent.

| | Games |
|---|---|
| Trade on every round | 36 |
| Trade on some rounds (the game rolls from a pool that mixes covered and uncovered markets) | 34 |
| Engine matches, but no covered market | 1 |
| No single matching position (rankings, several markets, past data, touches within a window) | 80 |
| **Total** | **151** |

Approximations are marked with "≈" on the receipt. In these, the game also scores something the trade can't, such as
a touch before the bell, an early cash-out, a flip, or leverage over 100x (which falls back to an up/down call):
range stay/side, touch, cashout, survive, ko, flip, addonce, timer, same-way paths and roulette regions. Exact
matches: updown, range (bell), guess (the trade is "ends on your side of the midpoint with Clashy Bot's guess"), tower
floor 1, streak's first call, and a single picks line.

Predictions are priced only on markets with a measured volatility (from Coinbase 1-minute candles, set by
`scripts/desk-setup.ts`). On the others, a prediction call is refused with the reason shown, and perps still trade.

| Engine | Games | Trade coverage |
|---|---|---|
| `addonce` | 2 | every round 2 |
| `bingo` | 4 | no matching position 4 |
| `bracket` | 4 | no matching position 4 |
| `candle` | 5 | no matching position 5 |
| `capguess` | 2 | no matching position 2 |
| `cashout` | 6 | every round 3, some rounds 3 |
| `compare` | 4 | no matching position 4 |
| `draft` | 5 | no matching position 5 |
| `drawline` | 1 | no matching position 1 |
| `elim` | 4 | no matching position 4 |
| `flip` | 3 | every round 2, some rounds 1 |
| `guess` | 4 | every round 2, some rounds 2 |
| `ko` | 3 | every round 2, some rounds 1 |
| `leader` | 2 | no matching position 2 |
| `mines` | 4 | no matching position 4 |
| `path` | 4 | every round 2, some rounds 2 |
| `picks` | 5 | every round 1, some rounds 4 |
| `podium` | 5 | no matching position 5 |
| `race` | 13 | no matching position 13 |
| `range` | 6 | every round 3, some rounds 3 |
| `rewind` | 5 | no matching position 5 |
| `roulette` | 5 | every round 2, some rounds 3 |
| `royale` | 4 | no matching position 4 |
| `snipe` | 5 | no matching position 5 |
| `streak` | 7 | every round 5, some rounds 2 |
| `survive` | 4 | every round 3, some rounds 1 |
| `sync` | 4 | no matching position 4 |
| `tapgrid` | 5 | no matching position 5 |
| `timer` | 4 | every round 2, some rounds 2 |
| `touch` | 4 | every round 2, some rounds 2 |
| `tower` | 5 | every round 3, some rounds 2 |
| `updown` | 9 | every round 2, no covered market 1, some rounds 6 |
| `whochart` | 4 | no matching position 4 |

## Where the market list comes from
MagicBlock's oracle (`PriCems5…`) derives each feed's account as the PDA of
`["price_feed", "pyth-lazer", <Pyth Lazer id as a decimal string>]`, per its source
([real-time-pricing-oracle](https://github.com/magicblock-labs/real-time-pricing-oracle)). All 197 accounts on the
devnet rollup matched a Lazer symbol (133 updating within a minute on Nov 27).
- `chain/markets.json` lists the 36 markets the games use, in desk order.
- `chain/scripts/desk-setup.ts` writes the list to the desk.
- `chain/scripts/sync-markets.py` copies it into the app.
