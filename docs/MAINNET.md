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

## Budget (rent re-measured on mainnet Dec 10, 2026; SOL at $60.92, Coinbase spot, 2026-12-10 05:20 UTC)
**Fund one address**, the admin key that `bash chain/scripts/mainnet-keys.sh` prints, with the SOL and USDC below. The
deploy tops up the sponsor and crank from it and can sweep what's left back to you (`CLASHY_SWEEP_TO`).

| Line | SOL | USD | Refundable? | Source |
|---|---|---|---|---|
| Program data rent (the build `mainnet-deploy.sh` ships, `target/deploy/clashy.so` from `anchor build` of `eeeb42b`: 2,026,112 bytes, SBPF v0) | 5.2177 | $318 | Only by closing the program (`solana program close`) | (2,026,112 program bytes + 45-byte program-data header + 128-byte account overhead) × 2,575 lamports/byte (mainnet's rate on Dec 10: `solana rent 0 -u mainnet-beta` = 329,600 = 128 × 2,575; it was 5,080 on Dec 9 and 6,960 before) = 2,026,285 × 2,575 = 5,217,683,875 lamports; `solana rent 2026157 -u mainnet-beta` = 5.217683875 SOL. Mainnet still takes SBPF v0 deploys (Dec 10: SIMD-0500's feature account `B8JJXCy…` is not activated there, unlike devnet). If it is by launch, ship the SBPF v3 build that devnet runs (`scripts/build-v3.sh`, 1,706,256 bytes): `solana rent 1706301 -u mainnet-beta` = 4.394 SOL. Was 10.03 SOL for the 1,974,488-byte build at the Dec 9 rate |
| Upload buffer | 0 extra | | The CLI fills a buffer, and the loader turns its lamports into the program data, so the peak is one program's rent | measured on devnet Nov 22; the fork dry run fits it |
| Deploy and setup: 102 transactions, the setup accounts (config, 8 + 8 price feeds, 2 boards, keeper, desk, house and treasury token accounts, delegation deposits) and the keeper's 0.05 SOL | 0.21 | $13 | Mostly locked as rent | dry run: 0.258 SOL at the fork's rent rate (6,960 lamports/byte vs mainnet's 5,080), scaled to mainnet |
| Sponsor float (the keeper's 0.05 SOL action escrow, then fees and rent for new players) | 0.50 | $30 | Spent | `CLASHY_SPONSOR_SOL` |
| Crank float (price pushes, backup keeper) | 0.30 | $18 | Spent | `CLASHY_CRANK_SOL` |
| **Fund the admin address with** | **6.7 SOL** ($408) | | The deploy refuses to start below rent + sponsor and crank floats + 0.2 keeper float + 0.3 for fees: 5.218 + 0.5 + 0.3 + 0.2 + 0.3 = **6.52 SOL** for this build. 6.7 leaves about 0.18 SOL for the ~2,030 buffer-write transactions (about 0.01 SOL at 5,000 lamports each) and priority fees; `CLASHY_SWEEP_TO` returns what's left. Recompute if the program or the rent rate changes: every extra 1,000 bytes adds 0.002575 SOL at Dec 10's rate | `mainnet-deploy.sh` step 1 (it reads the rent for the built .so from the cluster) |
| House bankroll for game trades | 100 USDC | $100 | Yes: `withdraw_house` (admin) | `CLASHY_HOUSE_USDC` |
| Phoenix house trader: account rent at registration | 0.0382 SOL | $2.33 | Locked while the trader account exists | measured: a live Phoenix trader account is 5,360 bytes, 38,196,480 lamports (Nov 29) |
| Phoenix collateral for the hedge | 100 USDC | $100 | Yes: `phoenix-trader.ts withdraw` | covers the default 250 USD per-hedge cap at a few x leverage; raise with volume |
| Phoenix trader SOL for fees | 0.05 SOL | $3.05 | Spent | about 5,000 lamports + priority fee per order, two orders per round |

### Running costs (USD at Nov 28's $70.40; rent lines measured at the rent rate of their day)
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
- A lawyer's read: PvP stakes and a house desk are regulated in many places ([LAUNCH-PLAN.md](LAUNCH-PLAN.md)). The
  lawyer reviews the geofence list in `app/src/data/geo.ts` too ([below](#geofence-and-18-gate-g6)).
- `CLASHY_GEO_SECRET` set on the Vercel project `clashy-play` and in the mainnet relay's env (`deploy/mainnet.env`), the
  same value, at least 32 characters (`openssl rand -base64 48`). Without it every money-opening transaction is refused.
- **On-chain CI green on the exact commit.** The On-chain workflow (`.github/workflows/onchain.yml`, every attack and
  game suite on a local MagicBlock stack built from the commit) has passed on the commit being deployed, with every
  suite run (none skipped). `scripts/mainnet-deploy.sh --real-money` refuses otherwise (`chain/scripts/onchain-green.sh`;
  the override `CLASHY_ONCHAIN_GATE_OVERRIDE="<reason>"` is for devnet emergencies, never for mainnet). Devnet was
  upgraded twice before that run finished (judge 3, rounds 5 and 6).
- Move the upgrade authority and the admin role to a Squads multisig ([below](#admin-keys-squads-multisig-and-timelock)).
- Run one mainnet game trade with the 100 USDC house before scaling it, to confirm Magic Action settlement.
- The app keeps real money off until a build sets `EXPO_PUBLIC_CLASHY_REAL_MONEY=1`.

## Geofence and 18+ gate (G6)
Built Dec 10, 2026; **the list is pending lawyer review**. It is a business choice, not a legal opinion.

- **One list:** `app/src/data/geo.ts`. Real money (mainnet USDC stakes) is off in India (where we live), the US and its
  territories, the EU and EEA, and the UAE (the places GROWTH-PLAN §2 flags for counsel), plus a screening group (Cuba,
  Iran, North Korea, Syria, Russia, Belarus, and Crimea, Sevastopol, Donetsk and Luhansk) that is also off for the devnet
  test-USDC showcase. An unknown location means real money off. Every place not listed is unreviewed too.
- **Where it's read:** `GET https://play.clashy.fun/api/geo` (`app/api/geo.ts`, a Vercel function that
  `scripts/deploy-web.sh` bundles into the web export) answers `{country, region, money, reason, token}` from Vercel's
  `x-vercel-ip-country` and `x-vercel-ip-country-region` headers and stores nothing. Where real money is allowed it adds
  a token signed with `CLASHY_GEO_SECRET` (HMAC-SHA256, 10 minutes). Without the secret the answer says "Setup required"
  and has no token.
- **App:** before a player's first stake on any network (open or join a clash, a Royale, a squad war, a chest deposit, a
  game round's trade, player-signed perps orders) one sheet asks "I'm 18 or older and allowed to play for money where I
  live", with links to Terms and Responsible play. The answer is kept on the device, and with the wallet on the social
  server (`PUT /v1/me/attest`, private) when the wallet already has a session there. Where money is off, the duel and
  Royale lobbies say "Not available where you are" and offer practice. Practice and free sponsor prizes never ask. A
  mainnet or real-money build fails closed (no answer or no token means money off); the devnet build fails open with a
  notice ("Couldn't check your location · devnet test USDC only"). The native app asks play.clashy.fun over HTTPS.
- **Relay (not client-only):** a mainnet relay sponsors `open_duel`, `join_duel`, `create_tournament`,
  `join_tournament`, `declare_war`, `accept_war`, `deposit_chest` and `open_trade` only with a fresh `x-clashy-geo` token
  for an allowed place. It checks the list again, so a change applies to tokens already issued. Without
  `CLASHY_GEO_SECRET` it refuses them with "Setup required" (503). Settling, cancelling, refunding and withdrawing are
  never gated, so no money gets stuck. Devnet relays don't check. `GET /info` shows `geofence: on | setup required | off`.
  Tests: `cd chain && npx tsx --test tests/geo-gate.test.ts`, `cd app && node --test --experimental-strip-types tests/money-gate.test.ts`.
- **Limits:** IP location is a signal, not proof: a VPN gets around it. The relay check only covers what the relay
  sponsors. A player who pays their own fees can call the program directly, and the program doesn't check location.
  Say this to the lawyer.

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
  reach. Lowering the rake or the edge, turning VRF on, pausing the crank and tightening a feed's price band apply at
  once. A new crank key is queued like any other change (2 days), and so is a looser price band.
- **Crank:** pushes prices with a source time that only moves forward, bounded per coin by its `FeedBand`: by default
  0.25% a second of source time and 3% in one push; `scripts/set-bands.ts` sets each coin's band from its volatility,
  never above 1% a second and 10%. It can't be the admin. A squad war whose price feed stops for 30 minutes can be voided
  by anyone (every enlisted ticket is refunded).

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
   `solana program write-buffer target/deploy-v3/clashy.so` (the SBPF v3 build from `chain/scripts/build-v3.sh`), then `solana program set-buffer-authority <BUFFER> --new-buffer-authority <VAULT>`.
4. Verified build, uploaded from the multisig (the upgrade authority signs the verification PDA):
   ```bash
   solana-verify export-pda-tx https://github.com/KristenAB/clashy --program-id <PROGRAM_ID> --uploader <VAULT> \
     --library-name clashy --mount-path chain --commit-hash <COMMIT> --encoding base58 --compute-unit-price 0
   # propose the printed transaction in Squads and approve it, then:
   solana-verify remote submit-job --program-id <PROGRAM_ID> --uploader <VAULT>
   ```
   `bash chain/scripts/verify-build.sh <PROGRAM_ID> <mainnet RPC>` rebuilds the SBPF v3 program (`build-v3.sh`) and
   compares its hash with the deployed bytes. The remote job above needs a verifiable-build image that can build SBPF v3
   (Agave 4.5 or later, `-- --arch v3`); the published 3.x images build v0. Not run yet.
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
