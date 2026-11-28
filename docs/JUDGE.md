# Clashy: judged against the Solana Perps & Prediction Markets rubric (self-review, Nov 29, 2026)

**The rubric.** The event publishes no main-track criteria. Solana Foundation judges "score 1 to 10"
(https://hackathons.solana.com/how-it-works), and the submission fields show what they look at: repo, a live demo on
devnet or mainnet, a 3-minute pitch video and a 5-minute technical video. So the rows below use those fields, plus fit
to the track's theme ("build perpetuals and prediction markets on Solana"). Each score is what a judge would give
**today**, not after planned work.

| Area | Score | Why | What raises it |
|---|---|---|---|
| Fit to the track | 6 | Every mini-game round can open a real position: a perp (1–100x, P&L capped at ±100%) or a yes/no prediction priced on chain from volatility. But the counterparty is a house desk and rounds last 60 s, so a judge may read it as gamified binary bets, not a perps or prediction market with an order book or AMM | Lead the pitch with the instruments and the pricing (fair odds less a 3% edge, 5–95% refusal), show the desk is fully backed per trade, and keep the 80 no-trade games honest on screen |
| Technical depth (Solana + MagicBlock) | 8 | One Anchor program: delegation to MagicBlock's TEE rollup, oracle-priced start and check, Magic Action settlement, VRF, built-in cranks, session keys and a sponsor relay. The trade layer found and fixed two real bugs on the local MagicBlock stack (Nov 29) | The same suite on devnet, then on mainnet |
| Live deployment | 4 | Duels, squads and Royale are live on devnet. **Game trades are not deployed yet**: the devnet upgrade needs about 3 more devnet SOL. Mainnet is ready (one command, a fork dry run, a budget) but not deployed | Devnet upgrade + `tests/trades.test.ts` on devnet + `e2e-game-trades.ts` in the real app. Mainnet with a small house (Nick) |
| Demo video | 2 | No Perps & PM film yet. The script is drafted in [FILM-PERPS-PM.md](FILM-PERPS-PM.md) | Record it live on devnet after the upgrade: under 3:00, opening on the product |
| Repo and tests | 8 | Real tests with no mocked chain: 56 on-chain (earlier suites), 6 game-trade tests on the local MagicBlock stack, 19 program unit tests and 5 app pricing tests. TESTING.md has the counts and logs; the proof table has devnet transactions | Devnet logs for the trade suite |
| Product polish | 8 | The approved clay game look, 151 games, a web app and an Android APK, honest "Setup required" and no-trade states | Unchanged; don't restyle |

**Overall today: 5.5/10.** The engineering is strong, but the game-trade feature this event cares about is not live
anywhere public and has no video. **After the devnet upgrade, the trade e2e on devnet and the film: about 7.5.**
With a small-cap mainnet launch (house of 100 USDC, real stakes geofenced): about 8.

## Fixed in this pass (Nov 29)
- `open_trade` was never given the USDC mint by the app or the tests, so every trade would have failed. Fixed in
  `app/src/chain/game-trade.ts` and the tests.
- `start_trade` and `check_trade` crashed with a stack access violation on the rollup, because the 48-market desk sat
  on the stack. The accounts are now boxed.
- There was no way to take USDC back out of the house vault: real USDC funded there could only ever leave as payouts.
  Added `withdraw_house` (admin only, at most the vault's balance; open trades are backed in their own vaults), with a
  test.
- Mainnet path: one deploy command (`chain/scripts/mainnet-deploy.sh`), a read-only mainnet check (13/13 pass), a
  dry run on a mainnet fork, a budget, and a `NETWORK=mainnet` web build that says "Setup required" until the program
  is on mainnet.

## Risks a judge (or Nick) should know
- **Real money:** PvP stakes plus a house desk on mainnet are a regulated activity in many places. The app keeps real
  money off (`EXPO_PUBLIC_CLASHY_REAL_MONEY`) until Nick decides, after a lawyer's read and a geofence
  ([LAUNCH-PLAN.md](LAUNCH-PLAN.md)).
- **Single upgrade key:** the deploy leaves the upgrade authority on the admin key. Moving it to a Squads multisig is
  the step printed at the end of the deploy.
- **Magic Actions on mainnet:** MagicBlock's docs don't say which network they run on. The magic program exists on the
  mainnet rollups, and the crank settles by hand if an action never lands. Confirm with one mainnet trade before
  scaling the house.
- **Prior code:** Clashy was built from Nov 15 for MagicBlock Blitz v10. Only the game-trade layer is new (from
  Nov 27), and the event page doesn't say whether earlier code is allowed.
