# Clashy on mainnet: what it runs on, what it costs, how to launch

**Status (Dec 9, 2026): ready, not deployed; keys made, waiting for funding. The budget below is for the Dec 9 audit-fix build (`0473f65`), which devnet doesn't run yet either.** The hosted devnet stack already routes
every game trade to its mainnet venue in simulation (`chain/evidence/venues-e2e-hosted-nov29.log`). Deploying is Nick's step ([NICK.md](NICK.md), step 3).

## What runs where (checked read-only on Nov 29: [proof/mainnet-checks.json](proof/mainnet-checks.json), 13/13 pass)
| Piece | Mainnet | Source |
|---|---|---|
| Solana program `clashy` | `FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS`: free on mainnet (same keypair as devnet) | `getAccountInfo` |
| Rollup | MagicBlock Private Ephemeral Rollup, `https://mainnet-tee.magicblock.app`, validator `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo`, core 1.1.1 (the same identity as devnet-tee). It runs built-in cranks, private accounts and the oracle | [MagicBlock PER quickstart](https://docs.magicblock.gg/pages/private-ephemeral-rollups-pers/how-to-guide/quickstart); `getIdentity` |
| Regional rollups (not used) | as / eu / us `.magicblock.app`, identities `MAS1Dt9q…`, `MEUGGrYP…`, `MUS3hc9T…`, core 1.1.1 | [local-setup](https://docs.magicblock.gg/pages/get-started/how-integrate-your-program/local-setup) |
| Delegation program | `DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh`, executable | `getAccountInfo` |
| Pricing oracle | `PriCems5…`. **All 34 MagicBlock game-trade markets update on mainnet-tee** (two reads 3 s apart); SPY and GOOGL are Clashy feeds made at deploy | [oracle](https://docs.magicblock.gg/pages/tools/oracle/implementation) |
| VRF | Program `Vrf1RNUj…`, base queue `Cuj97ggr…` (served: a request landed 2026-11-28 20:13 UTC) | [VRF technical details](https://docs.magicblock.gg/pages/verifiable-randomness-functions-vrfs/introduction/technical-details) |
| Session keys | `KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5`, executable | [session keys](https://docs.magicblock.gg/pages/tools/session-keys/introduction) |
| Magic Actions | **Unverified on mainnet.** The magic program exists on the mainnet rollups, but no doc names a network. If an action doesn't land, the app and the crank settle by hand | [magic actions](https://docs.magicblock.gg/pages/ephemeral-rollups-ers/magic-actions/overview) |
| USDC | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`, 6 decimals | [Solscan](https://solscan.io/token/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v) |
| Solana RPC | **XORR's own mainnet RPC proxy** (`api.xorr.finance`; the provider key stays on that server): serves mainnet to any origin, used by the mainnet web build (`app/env/mainnet.env`) and the Phoenix tools (checked Nov 29). The public `api.mainnet-beta.solana.com` answers browsers with 403, and MagicBlock's `rpc.magicblock.app/mainnet` is access-restricted | `getGenesisHash` with `Origin: https://play.clashy.fun` |
| Phoenix perps (the house hedge) | Program `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih`, API `perp-api.phoenix.trade`, Rise SDK 0.7.10; 110 markets, 32 of the desk's 36 listed (gold is isolated-only, so skipped). Every hedge transaction simulated OK on mainnet: [proof/phoenix-sim.json](proof/phoenix-sim.json) | [docs.phoenix.trade](https://docs.phoenix.trade/llms.txt) |

## Budget (SOL at $70.40, Coinbase spot, 2026-11-28 20:30 UTC)
**Fund one address**, the admin key that `bash chain/scripts/mainnet-keys.sh` prints, with the SOL and USDC below. The
deploy tops up the sponsor and crank from it and can sweep what's left back to you (`CLASHY_SWEEP_TO`).

| Line | SOL | USD | Refundable? | Source |
|---|---|---|---|---|
| Program data rent (the Dec 9 build `0473f65`: 1,974,488 bytes) | 10.0313 | $706 | Only by closing the program (`solana program close`) | (1,974,488 program bytes + 45-byte program-data header + 128-byte account overhead) × 5,080 lamports/byte (mainnet's rate on Dec 9: `solana rent 0` = 650,240 = 128 × 5,080) = 1,974,661 × 5,080 = 10,031,277,880 lamports; `solana rent 1974533 -u mainnet-beta` = 10.03127788 SOL. Was 8.98 SOL for the 1,767,536-byte Nov build |
| Upload buffer | 0 extra | | The CLI fills a buffer, and the loader turns its lamports into the program data, so the peak is one program's rent | measured on devnet Nov 22; the fork dry run fits it |
| Deploy and setup: 102 transactions, the setup accounts (config, 8 + 8 price feeds, 2 boards, keeper, desk, house and treasury token accounts, delegation deposits) and the keeper's 0.05 SOL | 0.21 | $15 | Mostly locked as rent | dry run: 0.258 SOL at the fork's rent rate (6,960 lamports/byte vs mainnet's 5,080), scaled to mainnet |
| Sponsor float (the keeper's 0.05 SOL action escrow, then fees and rent for new players) | 0.50 | $35 | Spent | `CLASHY_SPONSOR_SOL` |
| Crank float (price pushes, backup keeper) | 0.30 | $21 | Spent | `CLASHY_CRANK_SOL` |
| **Fund the admin address with** | **11.5 SOL** ($810) | | The deploy refuses to start below rent + sponsor and crank floats + 0.2 keeper float + 0.3 for fees: 10.031 + 0.5 + 0.3 + 0.2 + 0.3 = **11.33 SOL** for this build. 11.5 leaves about 0.17 SOL for the ~1,975 buffer-write transactions (about 0.01 SOL at 5,000 lamports each) and priority fees; `CLASHY_SWEEP_TO` returns what's left. Recompute if the program grows: every extra 1,000 bytes adds 0.00508 SOL | `mainnet-deploy.sh` step 1 (it reads the rent for the built .so) |
| House bankroll for game trades | 100 USDC | $100 | Yes: `withdraw_house` (admin) | `CLASHY_HOUSE_USDC` |
| Phoenix house trader: account rent at registration | 0.0382 SOL | $2.71 | Locked while the trader account exists | measured: a live Phoenix trader account is 5,360 bytes, 38,196,480 lamports (Nov 29) |
| Phoenix collateral for the hedge | 100 USDC | $100 | Yes: `phoenix-trader.ts withdraw` | covers the default 250 USD per-hedge cap at a few x leverage; raise with volume |
| Phoenix trader SOL for fees | 0.05 SOL | $3.55 | Spent | about 5,000 lamports + priority fee per order, two orders per round |

### Running costs
| Line | Cost | Source |
|---|---|---|
| A new player (player, profile, handle, USDC account rent, paid by the sponsor) | 0.0054 SOL ($0.38), not refundable | measured on devnet: 0.001123 + 0.001361 + 0.000859 + 0.00204 |
| A duel: MagicBlock session fee 0.003 SOL per delegation + VRF 0.0005–0.0008 SOL + fees | about 0.004 SOL ($0.28) | [MagicBlock fees](https://docs.magicblock.gg/pages/ephemeral-rollups-ers/introduction/fees-and-commit-economics), [pricing](https://docs.magicblock.gg/pages/overview/additional-information/pricing) |
| A game trade: session fee 0.003 SOL + fees (the trade's rent comes back at settlement) | about 0.0035 SOL ($0.25) | same |
| Its Phoenix hedge: taker fee in and out | about 0.07% of the notional: $0.035 on a 10x perp of 5 USDC (50 USD), measured in the simulation (`roundTripFeesUsd`) | [proof/phoenix-sim.json](proof/phoenix-sim.json) |
| Crank price pushes | about 0.09 SOL/day ($6), measured on devnet | docs/NICK.md devnet check |
| RPC | $49/month (Helius Developer), or OrbitFlare's free week | provider pages |
| Hosting (relay, crank, social, indexer) | the existing VPS | HOSTING.md |

**Unit economics, honestly.** At the minimum stake (1 USDC), the 3% rake on a 2 USDC duel pot is $0.06, while the
duel costs about $0.28 in SOL. A game trade's 3% edge is taken on profit only. So small rounds lose money for the
sponsor. Before real money: set a higher minimum stake on mainnet (at least 10 USDC per side for duels), or charge the
session fee to the player.

## Before real money (Nick's call)
- A lawyer's read and a geofence: PvP stakes and a house desk are regulated in many places ([LAUNCH-PLAN.md](LAUNCH-PLAN.md)).
- Move the upgrade authority and the admin role to a Squads multisig ([below](#admin-keys-squads-multisig-and-timelock)).
- Run one mainnet game trade with the 100 USDC house before scaling it, to confirm Magic Action settlement.
- The app keeps real money off until a build sets `EXPO_PUBLIC_CLASHY_REAL_MONEY=1`.

## The Phoenix hedge on mainnet (Nick's steps, after the deploy)
1. `chain/.keys/mainnet-phoenix.json` (its own key, never the admin key; `mainnet-keys.sh` makes it, address
   `58GaY4jUG5KAnJs8LvnYE9TLEEQGFrtnrg2dzjyGYKij`): fund it with 0.1 SOL and 100 USDC.
2. `cd chain && CLASHY_PHOENIX_RPC=<mainnet RPC> CLASHY_PHOENIX_TRADER=.keys/mainnet-phoenix.json CLASHY_MAINNET_GO=yes npx tsx scripts/phoenix-trader.ts register`
   then `... phoenix-trader.ts deposit 100` and `... phoenix-trader.ts builder 5` (Clashy's Flight builder code).
3. On the server: `CLASHY_PHOENIX_MODE=live`, `CLASHY_PHOENIX_RPC`, `CLASHY_PHOENIX_TRADER` in `deploy/mainnet.env`, then
   `bash deploy/up.sh mainnet` (the `phoenix` service). Until step 2 is done, every hedge shows "Setup required".

## Admin keys: Squads multisig and timelock
Not done yet; Nick runs these after the mainnet deploy. Nothing here has been run on mainnet.

Roles (audit H-3, Dec 9):
- **Upgrade authority:** can replace the program. It's the only key that can call `initialize` (the program checks
  `ProgramData.upgrade_authority_address`), so nobody can front-run the deploy.
- **Admin** (`config.authority`): queues feed, market, validator, treasury and VRF changes. These wait out the guard's
  timelock: at least 2 days, and 15 days to raise the rake. Starts are refused for any game a pending change would
  reach. Lowering the rake or the edge, turning VRF on and rotating the crank key apply at once.
- **Crank:** pushes prices, bounded at 1% a second (10% at most) with a source time that only moves forward. It can't be
  the admin.

Steps after `mainnet-deploy.sh` (which deploys with the admin key as upgrade authority, then runs `initialize` and
`init_guard`):
1. Create a Squads v4 multisig at [app.squads.so](https://app.squads.so): 2-of-3 or better, with members on separate
   devices. Note its **vault** address (`<VAULT>`), not the multisig account.
2. Admin role, in two steps:
   ```bash
   cd chain
   CLASHY_ROLE=admin CLASHY_BASE=<mainnet RPC> CLASHY_AUTHORITY=<admin keypair> CLASHY_MAINNET_GO=yes \
     npx tsx scripts/admin-handover.ts <VAULT>
   ```
   It sends `transfer_admin` and prints the `accept_admin` instruction. Propose that in Squads (Transaction Builder,
   import) and approve it. Check with `npx tsx scripts/mainnet-check.ts`: `config.authority` should be `<VAULT>`.
3. Upgrade authority:
   ```bash
   solana program set-upgrade-authority <PROGRAM_ID> --new-upgrade-authority <VAULT> \
     --skip-new-upgrade-authority-signer-check --keypair <admin keypair> --url <mainnet RPC>
   solana program show <PROGRAM_ID> --url <mainnet RPC>   # Authority: <VAULT>
   ```
   From then on, upgrades are a Squads "program upgrade" proposal from a buffer:
   `solana program write-buffer target/deploy/clashy.so`, then `solana program set-buffer-authority <BUFFER> --new-buffer-authority <VAULT>`.
4. Verified build, uploaded from the multisig (the upgrade authority signs the verification PDA):
   ```bash
   solana-verify export-pda-tx https://github.com/KristenAB/clashy --program-id <PROGRAM_ID> --uploader <VAULT> \
     --library-name clashy --mount-path chain --commit-hash <COMMIT> --encoding base58 --compute-unit-price 0
   # propose the printed transaction in Squads and approve it, then:
   solana-verify remote submit-job --program-id <PROGRAM_ID> --uploader <VAULT>
   ```
   `bash chain/scripts/verify-build.sh <PROGRAM_ID> <mainnet RPC>` compares the local Docker build with the deployed bytes.
5. Watch queued changes: `scripts/watchdog.ts` posts every queued admin change to the ops chat the day it is queued.

## Commands
```bash
cd chain
npx tsx scripts/mainnet-check.ts                                   # read-only checks (no keys needed)
bash scripts/mainnet-deploy.sh --dry-run                           # the whole deploy on a local fork of mainnet
bash scripts/mainnet-keys.sh                                       # Nick: make keys, print the address to fund
CLASHY_MAINNET_GO=yes bash scripts/mainnet-deploy.sh --real-money  # Nick: the real deploy (env in NICK.md)
cd ../app && NETWORK=mainnet bash scripts/build-web.sh             # the mainnet web build
```
