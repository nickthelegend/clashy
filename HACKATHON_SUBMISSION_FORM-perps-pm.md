# Clashy: Solana Perps & Prediction Markets hackathon (draft, not submitted)

> Draft for Nick. Event facts, read Nov 29, 2026 from https://hackathons.solana.com/hackathons/perps-and-prediction-markets
> and https://hackathons.solana.com/how-it-works:
> - **Launch:** "Launches Dec 1, 2026", with no hour or time zone. **Deadline: not stated.** The event page says "One
>   week to build", while the site-wide page says "You have 14 days from launch to submission deadline". Check the
>   dashboard when it opens.
> - **Prizes:** $100,000 main track, awarded by the Solana Foundation (1st $50,000, 2nd $30,000, 3rd $20,000), plus
>   $1,000 in bounties.
> - **Bounties:** The only prize bounty is "Best use of the pm-AMM by PREDICT", which Clashy doesn't use, so it's not
>   our track. OrbitFlare gives participants a free week of its Developer RPC plan. There is no MagicBlock bounty.
> - **Submission fields** (all optional): GitHub repo, a live demo "deployed to devnet or mainnet", a pitch video (3 min
>   max), a technical video (5 min walkthrough), team members, and up to 3 sponsor tracks.
> - **Judging:** main-track judges are chosen by the Solana Foundation and "score 1 to 10". "Late submissions aren't
>   accepted."
> - **Rules not stated:** whether code written before the event counts, and how many entries are allowed. **Ask the
>   organizers about prior code before submitting** (see docs/NICK.md).
>
> The earlier MagicBlock Solana Blitz v10 form is [HACKATHON_SUBMISSION_FORM.md](HACKATHON_SUBMISSION_FORM.md) and is
> unchanged. MagicBlock has no open event right now (build.magicblock.app lists Blitz as "Next edition soon").

## Project name
Clashy

## One line
Play a 60-second price game and your call is a real position: a perp or a yes/no prediction, opened on Solana, scored
on MagicBlock's rollup at the oracle price, settled on Solana when the round ends.

## Track
Main track (Perps and Prediction Markets). Not the pm-AMM bounty: Clashy doesn't use PREDICT's pm-AMM.

## What it does
- Clashy is a PvP trading game: 1v1 clashes, squad wars and 151 mini-games on live prices.
- For this event, every mini-game round can take the player's call as a real position, in the background while they
  play:
  - **Perps:** long or short, 1–100x. P&L is leverage × the move, capped at ±100% of the stake.
  - **Predictions:** yes or no on "ends above X" or "stays inside ±band", priced on chain from each coin's volatility:
    the fair odds less a 3% edge, capped at 10x. Calls outside a 5–95% win chance are refused.
- A house desk takes the other side and locks each trade's maximum win in the trade's vault, so every payout is fully
  backed.
- A round with no honest matching position says why on screen; it never shows a fake fill.

## How it works on chain
`open_trade` (Solana: stake + house cover into a vault) → `delegate_trade` → `start_trade` on the MagicBlock rollup at
MagicBlock's oracle price → `check_trade` at the bell → commit + undelegate → `settle_trade` by Magic Action on Solana.
The crank is the backup: it checks, settles, voids or cancels anything an app left behind, refunding in full.

## Status (Nov 27, 2026, fill in before submitting)
| | |
|---|---|
| Program | Written and unit-tested (19/19). **Not yet on devnet**: the upgrade is blocked on devnet SOL. **Mainnet-ready:** one command, a dry run on a mainnet fork, a budget ([docs/MAINNET.md](docs/MAINNET.md)) |
| Mainnet | MagicBlock's mainnet Private Ephemeral Rollup (`mainnet-tee.magicblock.app`) runs everything Clashy uses: the oracle (all 34 markets updating), VRF, cranks and session keys. Checked read-only on Nov 29 ([docs/proof/mainnet-checks.json](docs/proof/mainnet-checks.json)). Deploying is Nick's step |
| App | Every engine passes its call; the app's pricing matches the program (5/5 tests); the app type check is clean |
| On-chain tests | `chain/tests/trades.test.ts`: **6/6 pass on the local MagicBlock stack** (including the admin `withdraw_house`) (Nov 29, `chain/evidence/trades-local-nov29.log`); the first run found two bugs, both fixed (the app and tests never passed the USDC mint to `open_trade`; `start_trade`/`check_trade` overflowed the stack until their accounts were boxed). Not yet run on devnet |
| Coverage | 36 of 151 games trade on every round and 34 on some rounds, across 36 markets (34 MagicBlock oracle feeds plus 2 Clashy feeds); 80 have no single matching position ([docs/GAME-TRADES.md](docs/GAME-TRADES.md)) |
| Deployment table | Fill in after the devnet upgrade: program upgrade tx, desk and house vault, one settled trade of each kind |
| Demo video | Not recorded. Script draft: [docs/FILM-PERPS-PM.md](docs/FILM-PERPS-PM.md) |
| Repo | https://github.com/nickthelegend/clashy (public). The commits below are local only and not pushed yet |

## Built before the event (disclosure)
Clashy existed before this hackathon: it was built Nov 15–27, 2026 and submitted to MagicBlock Solana Blitz v10. That
includes the duels, squads, Royale, the 151 practice games, the MagicBlock integration and the devnet deployment. See
the README's "Before and after kickoff".

## New for this event (Nov 27, 2026 onward, UTC)
| Commit | Time (UTC) | What |
|---|---|---|
| `033a964` | Nov 27 16:49 | Event facts and open decisions (docs/NICK.md) |
| `4d9a7ff` | Nov 27 16:55 | Program: game trades (desk, open/delegate/start/check/void/settle/cancel trade; pricing and payout math with 6 unit tests) |
| `4e5954d` | Nov 27 16:57 | Relay pays for the trade instructions; app IDL updated |
| `38024eb` | Nov 27 17:01 | App: the trade layer in the game kit (`begin(end, call)`), the real-trade strip, the pricing mirror and its tests |
| `100cf57` | Nov 27 17:03 | Every engine passes its call (16 trade, 18 say why not) |
| `d01dae9` | Nov 27 17:05 | On-chain trade tests, crank backup, desk setup |
| (this commit) | Nov 27 | Docs: GAME-TRADES.md, TESTING.md, README, this form, the film draft |
