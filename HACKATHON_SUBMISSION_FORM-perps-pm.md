# Clashy: Solana Perps & Prediction Markets (paste-ready)

> **Event facts**, read Dec 5, 2026 from https://hackathons.solana.com/hackathons/perps-and-prediction-markets and
> https://hackathons.solana.com/how-it-works:
> - **Deadline:** "Submissions close: Tuesday 8 December, 4:00pm ET" (Dec 8, 2026, 21:00 UTC). "Late submissions aren't
>   accepted." Edits are allowed until then.
> - **Prizes:** the main track is $50,000, awarded by the Solana Foundation: $9,900, $9,000, $8,500, $8,000, $7,500 and
>   $7,100 for places 1 to 6. The pm-AMM bounty is a $1,000 investment from PREDICT; Clashy doesn't use the pm-AMM, so
>   it isn't our track.
> - **Judging:** "could this be a real product that people will actually use?" Judges look for a real user and
>   problem, a working end-to-end demo, a reason it belongs on Solana, and the quality of execution. Scores run 1 to 10,
>   and judging runs through Dec 15.
> - **Fields:** GitHub repo, live demo ("deployed to devnet or mainnet"), pitch video (3 min max), technical video
>   (5 min walkthrough), team, and up to 3 sponsor tracks. Each field is optional, but at least one link is required.
> - **Earlier code:** extending an existing project is allowed if "you say in your description what you added during
>   the hackathon"; judges "score what you built during the hackathon". One submission per team.

> **Corrections after submission (Dec 9, 2026).** The text below is what was pasted before the Dec 8 deadline. Three
> things in it read bigger or older than the repo shows today:
> - "Every call you make in a game is a real perp position" overstates the live demo. Every eligible game's call is
>   sized and routed as a Phoenix perp leg; real fills happened on a local mainnet fork, and the hosted hedger on the
>   devnet beta runs in **simulate mode** (orders simulated against the live mainnet book, not filled).
> - The recount of `docs/proof/games/*.json` gives 91 receipts and 147 legs: 142 closed with realised P&L (87 against
>   the fork-only maker), 4 band rounds with no position and 1 failed (Pacifica's Gold Rush). The form says 145 legs,
>   141 closed, 0 failed.
> - The catalog has 165 games since Dec 9 (151 when this was written; the 14 new ones are practice only).
> The linked repo is `KristenAB/clashy` (history re-authored Dec 8; the hashes cited in the docs are on its `main`).

## Project name
Clashy

## One line
A PvP trading game on Solana where every call you make in a game is a real perp position: 151 games on live prices,
backed by real Phoenix perps on Solana.

## Track
Main track (Perps and Prediction Markets). No sponsor track fits: Clashy doesn't use PREDICT's pm-AMM.

## Description (paste)
**The problem.** Perps apps feel like a cockpit and prediction apps feel like homework. Most people would rather play.
Clashy is a mobile-first PvP trading game: 1v1 clashes, squads that trade together, and 151 short games on live prices
(memes, stocks, crypto, FX). Each game ends in a call, such as up or down, long or short, or which coin moves most.

**What we built during the hackathon: a real perp behind every game.**
- Every game whose call can be one honest position now opens it as a real perp leg on Phoenix, Solana's on-chain perps
  order book. The leg is managed while the round runs and closed reduce-only at the bell.
- A basket game such as Draft Duel opens one leg per coin, so drafting six coins means six Phoenix positions.
- A stock or FX up/down call opens a player-signed directional leg.
- **Proven:** all 89 eligible games, 145 legs, ran on a local fork of Solana mainnet. 141 legs opened, were marked
  (entry, mark, P&L) and closed flat with realised P&L. 54 closed against the copied mainnet order book. 87 closed
  against a labelled fork-only maker, because mainnet makers don't refresh their quotes on a fork. 4 band rounds opened
  no position because the hedge stayed under one lot, and they say so.
- **Checked against the live market:** every proven open, built with the real-money order path, also simulates OK
  against the live mainnet book, 142 of 142. Nothing was signed or sent.
- **Real-money minimum stake:** the app reads each market's lot size and price from Phoenix. It only offers stakes at
  which every leg is at least one lot (Draft Duel starts at $33), and a short stake plays as practice with a plain
  message.
- **Honest edges:** 57 games whose round can't be one position (quizzes, towers, wheels) sit on a Quiz shelf labelled
  "Practice. No market position." Five more say exactly why no perp exists, for example that gold is isolated-margin
  only on Phoenix.
- **Desktop:** wider columns, two-pane chats and a live right rail at 1440 px.
- **Simpler screens and NFT profile pictures:** home, rounds, results and profile show one key number with details a tap away. A player can use an NFT they hold as their picture; the server checks on chain that the wallet holds it. Otherwise an initials disc replaces the old clay avatars.

**Already built before the event (Nov 15–30, 2026):**
- The Anchor program, which was not changed during the hackathon.
- Duels, Royale and squads on MagicBlock's TEE rollup.
- The house desk for game trades, scored on MagicBlock's rollup at the oracle price and settled on Solana by Magic
  Action. It has been live on devnet since Nov 29.
- The venue router (Phoenix, Jupiter, Pacifica, Jupiter Prediction).
- The hosted devnet app and backend.

**Why Solana.** Phoenix is a fully on-chain perps order book with cross margin, and MagicBlock's rollup scores a round
every second at oracle prices. A game round can open, mark and close a real position in under a minute, and anyone can
verify each one.

## Links
| Field | Value |
|---|---|
| GitHub | https://github.com/KristenAB/clashy (public; mirror: https://github.com/nickthelegend/clashy, `main` pushed Dec 7) |
| Live demo | https://play.clashy.fun (Solana devnet + MagicBlock's TEE rollup, test USDC; redeployed Dec 7 with the backend on the VPS) |
| Pitch video (≤3:00) | https://drive.google.com/file/d/19-X_F-jCItLGQYm_NUdSIIJU5R1S8Plj/view (2:19, anyone with the link; same file as `docs/media/clashy-perps-pm.mp4`) |
| Technical video (≤5:00) | optional; not made |
| Team | Nick (Nivesh Gajengi), lead |
| Sponsor tracks | none |

## Status (Dec 5, 2026)
| | |
|---|---|
| Program on devnet | `FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS`. The deployed bytes match `chain/target/deploy/clashy.so` built from this source (checked Dec 5 with `solana program dump`) |
| Devnet game trades | **6/6 pass on devnet (Dec 5)** against the live program and MagicBlock's TEE rollup and oracle, each settled by Magic Action: a 10x SOL perp, an "ends above" call, a band call priced from volatility, the refusals, the 2-minute cancel guard and the admin house withdrawal ([chain/evidence/trades-devnet-dec05.log](chain/evidence/trades-devnet-dec05.log)) |
| Perp legs on a mainnet fork | 89 of 89 eligible games, 145 legs: 141 closed (54 against the copied book, 87 against fork maker liquidity), 4 opened no position, 0 failed ([docs/GAME-PERPS.md](docs/GAME-PERPS.md), receipts in [docs/proof/games/](docs/proof/games/)) |
| Mainnet simulations | 142 of 142 proven opens simulate OK against the live mainnet book (unsigned; a flat public Phoenix trader as the stand-in signer) |
| Judge table | 151 rows with a still, the proof and a score each: [docs/judge/JUDGE-TABLE.md](docs/judge/JUDGE-TABLE.md) |
| Mainnet | Not deployed. Real money waits on Nick (docs/MAINNET-RUN.md) |

## Go-live (Dec 7, on Nick's go)
1. `main` pushed to GitHub.
2. play.clashy.fun redeployed from `main` (the deploy now ships Expo's fonts; see `app/scripts/deploy-play.sh`).
3. VPS: social (NFT pictures, `CLASHY_RPC`), relay, crank, perps hedger, indexer and router rebuilt from `main`. The
   hosted crank had stopped on Dec 5, when a devnet test run took the crank role; the role is back and test runs now
   return it.
4. Film v2 on Drive (link above).
5. Submit before Dec 8, 21:00 UTC.
