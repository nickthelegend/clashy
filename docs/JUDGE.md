# Clashy: judged against the Solana Perps & Prediction Markets rubric (self-review, Nov 29, 2026; round 2 at 07:40 UTC)

**The rubric.** The event publishes no main-track criteria. Solana Foundation judges "score 1 to 10"
(https://hackathons.solana.com/how-it-works), and the submission fields show what they look at: repo, a live demo on
devnet or mainnet, a 3-minute pitch video and a 5-minute technical video. So the rows below use those fields, plus fit
to the track's theme ("build perpetuals and prediction markets on Solana"). Each score is what a judge would give
**today**, not after planned work.

| Area | Score | Why | What raises it |
|---|---|---|---|
| Fit to the track | 8 | Every mini-game round can open a real position: a perp (1–100x, P&L capped at ±100%) or a yes/no prediction priced on chain from volatility. **Round 2:** the house no longer keeps that risk; it mirrors every live trade on **Phoenix perps, Solana's on-chain order book** (perps at stake × leverage, yes/no calls by their delta), so each round's P&L is made on a real book. Held back from 8 because the Phoenix leg is proven by mainnet simulation only (no funded trader yet) and rounds are 60 s | A funded Phoenix trader and one live hedged round on mainnet; lead the film with the round → Phoenix order |
| Technical depth (Solana + MagicBlock + Phoenix) | 8.5 | One Anchor program: delegation to MagicBlock's TEE rollup, oracle-priced start and check, Magic Action settlement, VRF, built-in cranks, session keys and a sponsor relay. Plus the Phoenix hedger (Rise SDK): register, deposit, seven real game-trade hedges and withdraw, **10/10 simulated OK on mainnet** ([proof/phoenix-sim.json](proof/phoenix-sim.json)) | The same suites on devnet, then mainnet |
| Live deployment | 6.5 | Duels, squads, Royale **and game trades** are live on devnet (upgraded Nov 29; the trade suite passes 6/6 there with Magic Action payouts). The hosted app at play.clashy.fun still runs the Dev3pack build, so the game-trade strip isn't in the public app yet. Mainnet is ready (one command, a fork dry run, a budget) but not deployed | Ship the current app to the hosted web build after Dev3pack judging; mainnet with a small house (Nick) |
| Demo video | 2 | No Perps & PM film yet. The script is drafted in [FILM-PERPS-PM.md](FILM-PERPS-PM.md) | Record it live on devnet after the upgrade: under 3:00, opening on the product |
| Repo and tests | 8.5 | Real tests with no mocked chain: 56 on-chain (earlier suites), 6 game-trade tests on the local MagicBlock stack, 19 program unit tests, 5 app pricing tests, 5 hedge-sizing tests against Phoenix's live markets, the 10-step mainnet simulation. Every service in one `docker compose up`, SYSTEM-DESIGN §7 for the hedge | Devnet logs for the trade suite |
| Product polish | 8 | The approved clay game look, 151 games, a web app and an Android APK, honest "Setup required" and no-trade states | Unchanged; don't restyle |

**Overall today: 7.5/10** (5.5 before round 2, 6 before the devnet upgrade, 7 before full venue coverage and the
fork). Every one of the 36 markets, long and short, reaches a real Solana venue (Phoenix, Jupiter spot, Pacifica,
Jupiter Prediction, a dynamic delta hedge), each route passed end to end on devnet, and Phoenix ran as real
transactions on a local mainnet fork. Game trades are live
on devnet, and every round's position goes to a real Solana venue (Phoenix perps, Jupiter spot, Jupiter Prediction),
proven end to end on devnet with the venue orders in mainnet simulation. Still missing for 8+: the Perps & PM film,
the current app on the hosted web build, and one funded live venue order. The real order book behind every round lifts fit and depth, but the
event's own fields still score low: the game trades are not live anywhere public (the devnet upgrade waits on about 3
devnet SOL) and there is no Perps & PM film. **After the devnet upgrade, the trade e2e on devnet and the film: about
7.5–8.** With a small mainnet launch (100 USDC house, a funded Phoenix trader, one recorded hedged round): about 8.5.
**9 is not reachable without Nick:** it needs devnet SOL (faucet sign-in + CAPTCHA) or mainnet funds, then a film
recorded live. Everything else on the list is done.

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

## Round 2 (Nov 29, 07:00–08:00 UTC)
- Phoenix perps behind every game trade: venue module, hedge sizing (5 tests on live markets), hedger service with
  live and simulate modes, the app strip line, `phoenix-trader.ts` for Nick, and the mainnet simulation (10/10).
- The mainnet web build reads XORR's RPC proxy, which ends the "public RPC answers 403" blocker.
- Docker: the hedger is a compose service; SYSTEM-DESIGN §7 covers its data flow, failure modes and scaling.
- Found while building: a 60-second binary's delta is many times its stake (a 5 USDC "above" call near the money has a
  delta of thousands of USD), so yes/no hedges are capped at 10x the payout and the rest stays in the house cover.

## Risks a judge (or Nick) should know
- **Basis risk:** the player is paid on MagicBlock's oracle, the hedge fills on Phoenix's book. Over 60 s on liquid
  markets the gap is small, and each hedge records its own `pnlUsd` so it can be watched.
- **Real money:** PvP stakes plus a house desk on mainnet are a regulated activity in many places. The app keeps real
  money off (`EXPO_PUBLIC_CLASHY_REAL_MONEY`) until Nick decides, after a lawyer's read and a geofence
  ([LAUNCH-PLAN.md](LAUNCH-PLAN.md)).
- **Single upgrade key:** the deploy leaves the upgrade authority on the admin key. Moving it to a Squads multisig is
  the step printed at the end of the deploy.
- **Magic Actions on mainnet:** MagicBlock's docs don't say which network they run on. The magic program exists on the
  mainnet rollups, and the crank settles by hand if an action never lands. Confirm with one mainnet trade before
  scaling the house.
- **Prior code:** Clashy was built from Nov 15 for MagicBlock Blitz v10; the organizers allow it (Nick, Nov 29).
