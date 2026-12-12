# Testing

## December 12 (later): the edition on main's Perps & PM UI (merge bbe7601)

The `coingecko` branch now carries main's 325 commits since Dec 7 (the new game screens, Mainnet Lite, the relay
guards) with the six edition games on top.

| Suite | Command | Result |
|---|---|---|
| App rules, catalog and receipts (main's suites plus the edition's) | `cd app && node --test tests/*.test.ts` | **83/83** |
| App types | `cd app && npx tsc --noEmit` | **0 errors** |
| Server, Analyst (Pro) plan | `cd server && COINGECKO_PLAN=pro npm test` | **31 pass, 2 skipped** (the opt-in NFT live tests), 0 fail |
| Relay: receipt memos, rent quotas, relay state | `cd chain && npx tsx --test tests/sponsor-receipt.test.ts tests/relay.test.ts tests/relay-rent.test.ts tests/relay-state.test.ts` | **25 pass, 2 skipped**, 0 fail, against the current program IDL (a stale local `target/idl` from Dec 7 fails the IDL-reading check; rebuild or copy main's) |
| Newcomer play-through on the merged UI (local export, Analyst proxy) | `PW_CHANNEL=chrome ONLY=<game> node scripts/longtail-play.mjs` | Trending War won, Fresh Pool won, Pick the Pump lost, Whale Call lost, Category War won: each settled on live data |
| 375 and 1440 px screenshots | Games, Trending War, Category War, Survive Ten, Whale Call | 0 horizontal overflow, 0 page errors |

Main's 45 new coins and stocks have CoinGecko IDs in `server/src/gecko-markets.ts`; 15 shares are priced from Ondo's
tokenized stock, where CoinGecko had no live xStock quote or the xStock strayed more than 5% from it (checked Dec 12).

## December 12: Category War, Survive Ten and Whale Call

| Suite | Command | Result |
|---|---|---|
| App rules and receipt encoding | `cd app && node --test tests/*.test.ts` | **22/22** (was 19; Category War baskets and the bell grace, Survive Ten breaks/holds/refund and the measured payouts, Whale Call sides and the three new receipts at 400 bytes or less) |
| App types | `cd app && npx tsc --noEmit` | **0 errors** |
| Server, Analyst (Pro) plan | `cd server && COINGECKO_PLAN=pro npm test` (key from the gitignored env, never logged) | **30/30**: adds basket and whale-trade filters, live narratives with at least three fresh quotes per basket, and live whale trades on trending pools |
| Newcomer play-through, new games | local web export + proxy on the Analyst plan, `PW_CHANNEL=chrome ONLY=<game> node scripts/longtail-play.mjs` | Category War **YOU LOST** (settled 6 min after the start), Whale Call **YOU WON**, Survive Ten **YOU WON**; 0 page errors. The first Survive Ten run found the busiest new pool had just rugged (liquidity $66K → $1.35K), so the buttons stayed disabled; Survive Ten now skips a pool with no candle in the last few minutes and names it on screen (`1e1b00c`) |

## December 7: Long Tail edition (CoinGecko modes and devnet round receipts)

| Suite | Command | Result |
|---|---|---|
| App rules and receipt encoding | `cd app && node --test tests/*.test.ts` | **19/19** (was 14; the bell window: a price stamped in time settles even when it arrives late, one stamped after 90 s never does, and no round path scores past the bell) |
| App types | `cd app && npx tsc --noEmit` | **0 errors** |
| Server, keyless plan (social API, plan selection, live CoinGecko prices/trending, GeckoTerminal pools/candles, cache) | `cd server && npm test` | **16/16** keyless (twice). The live checks wait out one Retry-After when CoinGecko's per-IP public limit answers 429, then fail loudly. Demo/Pro not run: no key on this machine |
| Server, **Demo plan** (`COINGECKO_API_KEY` + `COINGECKO_PLAN=demo`, key read from the gitignored `.env`, never logged) | `cd server && COINGECKO_PLAN=demo npm test` | **16/16** on Dec 7: quotes, trending, cache, and Solana pools + 1-minute candles all from `api.coingecko.com` (onchain source = CoinGecko); 6 upstream calls, 0 rate-limited. A live server on the same key answered `/v1/coingecko/{status,quotes,featured,pools,candles/<pool>}`; the key appeared in no log or response. Pro (Analyst) not run yet |
| Server after the rug check and leaderboard (rug-check grading, a real mint account, a live pool graded; leaderboard parsing, scoring, budget, the HTTP route on real devnet) | `cd server && npm test` | **24/24** keyless and **24/24** on the Demo plan |
| Daily leaderboard on devnet: honest calls scored on CoinGecko candles; two opposite calls and a late call refused | `chain/scripts/leaderboard-devnet.ts` (README, Tests) | **5/5** ([log](chain/evidence/leaderboard-devnet-dec07.log)) |
| Relay pays only Clashy receipt memos, never on mainnet | `cd chain && npx tsx --test tests/sponsor-receipt.test.ts` | **3/3** |
| Two real round receipts on Solana devnet through the app's send path | `app/scripts/round-receipt-devnet.mts` (README, Tests) | **2 transactions** ([log](chain/evidence/round-receipts-devnet-dec07.log)); a third from a Fresh Pool round played in the web app: `4sPZWEE5…Rr2Vo16` |

## December 5: current results (read these first)
## December 12: Mainnet Lite (after the Dec 8 deadline)

Real-money legs in the player's own wallet, scored by a server from the chain; no Clashy program on mainnet and no
house capital ([docs/MAINNET-LITE.md](docs/MAINNET-LITE.md)). **Nothing was sent to Solana mainnet**: mainnet was
read only (accounts, programs, the Rent sysvar), and every transaction below ran on a throwaway local fork.

| Suite | Command | Tests | Dec 12 result | Where it runs |
|---|---|---:|---|---|
| Mainnet Lite fork proof: two throwaway players open and close real SOL-PERP legs on Phoenix (via Flight) from their own keys; the server scores the clash from fork state; each score equals that player's real margin change to the quote lot (fills less the Flight builder fee); refusals for a leg before the window, another cluster's genesis, the wrong side, the wrong market, a transaction not signed by the seat's wallet and a replayed signature; Elo and trophies; a memo receipt; a squad call (forged vote and minority refused, a passed vote fans out to one order per member, each signed only by that member, a cross-member submit refused, every copy read back from the chain) and its memo receipt; a squad call voted one member at a time (orders refused while it waits, a vote for other call text refused, passed by the second yes, a late vote refused, listed without signatures); a Jupiter clash on the fork answers Setup required | `cd chain && CLASHY_PHOENIX_RPC=<read-only mainnet RPC> bash scripts/mainnet-lite/fork-proof.sh` | 31 checks | 31/31 pass, 17 fork transactions recorded ([log](chain/evidence/mainnet-lite-fork-dec12-squad-vote.log); the first 25-check run: [log](chain/evidence/mainnet-lite-fork-dec12.log)) | by hand (needs a mainnet RPC) |
| Mainnet Lite rules replayed on those 17 recorded fork transactions (scoring, P&L = margin change, window, side, market, signer, memo binding, replay, genesis, squad votes and member copies, receipt, Elo, forfeit and void; the app signs the server's exact vote text) | `cd chain && npx tsx --test tests/mainnet-lite.test.ts` | 15 | all pass | CI on every push |
| App: the device test key refuses mainnet, the Mainnet Lite screen's steps in order (server, an honest "server isn't answering" step, wallet, Phoenix trader with the server's live rent and no invite code, margin), the no-pot copy, no server = "Setup required", the clash line when the rival has no leg, the squad-copy vote text and steps (vote, own order, close, receipt) | `cd app && node --test --experimental-strip-types tests/mainnet-lite.test.ts` | 8 | all pass (app total 64 → 66) | CI on every push |
| Jupiter Perps legs replayed on 9 real mainnet Jupiter Perps transactions (other traders' instant SOL round trips, two market requests and the keeper fills that executed them, an add-on to an open position): reading the fill from the program's own event, the keeper fill found in the request account's history, the score equal to each position's collateral out minus in (P&L less Jupiter's fee on both legs), refusals for signer, market, missing transaction, mismatched signature, keeper not yet run, a non-Jupiter transaction, side, window, venue, a non-fresh open, a double open, replay and genesis | `cd chain && npx tsx --test tests/jupiter-legs.test.ts` (fixtures: `CLASHY_LITE_RPC=<mainnet RPC> npx tsx scripts/mainnet-lite/jupiter-fixtures.ts`, read only) | 5 | all pass | CI on every push |
| Phoenix production onboarding, read only: the no-referral API builds the registration for a wallet that is not whitelisted on the gated exchange; simulated against mainnet (signatures off) it succeeds, Phoenix's onboarder `EzkM8Y…` is the second signer, the player pays 0.0042536 SOL, and the new 1,520-byte trader has capability flags 62 (deposit allowed) | `cd chain && CLASHY_LITE_RPC=<mainnet RPC> npx tsx scripts/mainnet-lite/register-check.ts` | 1 check | passes ([result](chain/evidence/phoenix-register-check-dec12.json)) | by hand (needs a mainnet RPC) |
| Browser QA of `/lite` and the squad copy on the fork (Expo web export, device test key, 375 and 1440 px): vote → passed → sign my own order → close → receipt, join a clash → open → close, wrong code, server down, no server URL; found and fixed a vague closed-clash line, a lost join error, the clash code wrapping in the card title, an overflowing receipt button and a misleading device-key message while the server is down | `LITE_FORK_QA=1 LITE_QA_WEB_DIR=<web export> bash scripts/mainnet-lite/fork-proof.sh` + the export served locally | by hand | all states render without overflow | by hand |

Not proven: a real mainnet open and close on either venue (needs Nick's yes and his own wallet funding; BLOCKED in
[docs/MAINNET-LITE.md](docs/MAINNET-LITE.md#blocked-what-still-needs-nick)); registration through Phoenix's real
onboarder was simulated against mainnet, not sent (the fork uses a throwaway onboarder with the same permission);
Jupiter legs are read from other traders' real transactions, and Clashy's own Jupiter orders (leg-tx, jupiter-send)
have not been built or sent for a real wallet; the squad screen's "Copy on mainnet" button was type-checked and
linted but not clicked in a browser (it needs a passed vote in a devnet squad; the same calls were exercised from
`/lite`).

## December 10: round-5 contracts fixes (read these first)

Run on a Mac on the round-5 commits (program `11e83ec`, the build deployed to devnet as `v2.4.0-devnet`), on a **fresh
local MagicBlock stack** that started from **devnet's round-4 program bytes** (`solana program dump`), so the upgrade
and the record migration were rehearsed first: old-layout records were made on the round-4 program (two proposals,
their votes, a closed position), the program was upgraded in place to `target/deploy-v3/clashy.so`, and
`scripts/migrate-records.ts --send` grew all 5; then every record read with the new layout, a migrated vote of the
executed proposal closed with its rent back to the sponsor, and the open proposal's vote was refused (`VotingOpen`).
Then the suites in `onchain.yml`'s order, one ledger for all (base Agave 4.5 with devnet's feature set on :8299,
rollup MagicBlock 1.1.1 on :7299, VRF oracle):

```bash
cd chain
CLASHY_BASE_PORT=8299 CLASHY_ER_PORT=7299 CLASHY_FAUCET_PORT=9299 CLASHY_LOCALNET_RUN_DIR=<scratch dir> \
  CLASHY_LOCALNET_PRELOAD_PROGRAM=1 CLASHY_LOCALNET_PROGRAM_SO=<devnet's dumped program> bash scripts/localnet.sh
solana program deploy target/deploy-v3/clashy.so --program-id FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS ...   # after an extend
npx tsx scripts/migrate-records.ts --send
for t in audit crank-warbell relay sponsor trades perps magicblock clashy void crank-abort relay-rent relay-state geo-gate; do npx tsx --test --test-concurrency=1 tests/$t.test.ts; done
```

| Suite | Tests | Fresh ledger, MagicBlock 1.1.1 |
|---|---:|---|
| `audit` (… R4, **R5: the judge's PoC-S1, PoC-M and PoC-G, R3-9 record closes and migration refusals**) | 22 | 20 pass, 1 fail, 1 skipped (as before); the R3-9 test, fixed and rerun alone: 1 pass |
| `crank-warbell` (the running crank prices war entries and marks the bell; **PoC-T: 20 positions marked in 3 transactions**) | 3 | 3 pass |
| `relay` | 13 | 13 pass |
| `sponsor` | 5 | 5 pass |
| `trades` | 12 | 12 pass |
| `perps` | 3 | 3 pass |
| `magicblock` | 4 | 4 pass |
| `clashy` (squads: chest votes, then a war traded by tickets, entries priced after execution, marked at the bell) | 5 | 5 pass |
| `void` | 1 | 1 pass |
| `crank-abort` | 3 | 3 pass |
| `relay-rent` | 5 | 5 pass |
| `relay-state` | 6 | 6 pass |
| `geo-gate` | 9 | 9 pass |

The one `audit` failure was the R3-9 test's own arithmetic: it expected the sponsor's balance to rise by exactly the
vote's rent, but the sponsor also paid the closing transaction's fee (5,000 lamports). The test now subtracts that fee.
The `audit` suite ran on the build just before security.txt's `source_release` became `v2.4.0-devnet`; the local
program was then upgraded to the deployed build for the other suites. PoC-S1 measured: A (a 2x long, two of its
members voting yes) +20 bps, B (Y's pre-approved 20x long, fired on a stale feed) entered at the market price, 0 bps;
A won; H, V1 and V2 claimed 38.804 USDC each, Y 0 (round 4: B won with 400 bps and Y took 116.412).

Program unit tests: `cargo test -p clashy --lib` 47/47; `cargo clippy -p clashy -- -D warnings` and `--tests` clean.
App: `npx tsc --noEmit -p .` clean, `node --test --experimental-strip-types tests/*.test.ts` 48/48.

**Devnet after the upgrade** (slot 531,542,835, Dec 10 12:29 UTC): 40 old-layout records migrated (11 proposals, 19
votes, 10 positions; rent payer the sponsor `AjdLmw…`); `npx tsx scripts/devnet-livecheck.ts` 22 PASS, no FAIL;
`bash scripts/verify-build.sh FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS` MATCH (executable hash `dd6c4c34…`). The
devnet e2e war `h7afdg` (`2hhvFW…`, declared on the round-3 program, 2+2 tickets) is still declared; its fight phase
(`scripts/e2e-war.ts fight h7afdg`, now the round-5 flow: two yes votes per trade, entries priced with the crank key, a
vote window past the last call refused, the bell marked in slices) can run from Dec 11 07:04:30 UTC.

## December 10: round-4 contracts fixes

Run on a Mac on the round-4 commits (program `5a4d50f`, the build deployed to devnet), on a **fresh local MagicBlock
stack** (base Agave 4.5 with devnet's feature set and the program preloaded from `chain/target/deploy-v3/clashy.so`;
rollup MagicBlock 1.1.1; VRF oracle), in `onchain.yml`'s order, one ledger for all suites:

```bash
cd chain
CLASHY_RESET=1 CLASHY_LOCALNET_PRELOAD_PROGRAM=1 CLASHY_LOCALNET_PROGRAM_SO=target/deploy-v3/clashy.so bash scripts/localnet.sh
for t in audit crank-warbell relay sponsor trades perps magicblock clashy void crank-abort relay-rent relay-state geo-gate; do npx tsx --test --test-concurrency=1 tests/$t.test.ts; done
```

| Suite | Tests | Fresh ledger, MagicBlock 1.1.1 |
|---|---:|---|
| `audit` (H-3, H-4, R3-4 bands, N-1, R3-1 PoC-D, R3-9, **R4: the judge's PoC-E, R4-6 roster, R4-5/R4-3 bell and void**) | 18 | 18 pass |
| `relay` (incl. **R4-4: the judge's PoC-R against the running relay**, sponsor-only bindings, CU price cap, new-wallet cap) | 13 | 13 pass |
| `sponsor` | 5 | 5 pass |
| `trades` | 12 | 12 pass on a rerun (first pass 9/12, see below) |
| `perps` | 3 | 3 pass |
| `magicblock` | 4 | 4 pass |
| `clashy` (squads: chest votes, then a war traded by tickets and marked at the bell) | 5 | 5 pass |
| `void` | 1 | 1 pass |
| `crank-abort` | 3 | 3 pass |
| `relay-rent` | 5 | 5 pass |
| `relay-state` | 6 | 6 pass |
| `geo-gate` | 9 | 9 pass |

The first `trades` pass (3 fails: `StaleSource` on a price push, and two games whose scheduled tick came late) ran
while the same Mac was compiling `verify-build.sh` and upgrading devnet; rerun on the same ledger with the machine idle,
12/12. A first full pass on an earlier stack (the same program but security.txt's tag) also had `trades` 12/12 and
caught two test bugs since fixed: the R3-4 band test didn't pass the new rollup-feed account, and the clan test enlisted
while its own pre-war vote still locked the captain's shares (`SharesLocked`).

The crank's new war-bell routine (`scripts/crank.ts`, `warBells`) was also run against the local stack: a 60 s war with
a position open on each side was marked by the running crank 0.7 s after the end, both at the same bell price, and
settled 0.9 s later (a scratch scenario, not a committed test).

Program unit tests: `cargo test -p clashy --lib` 43/43; `cargo clippy -p clashy -- -D warnings` and `--tests` clean.
App: `npx tsc --noEmit -p .` clean, `node --test --experimental-strip-types tests/*.test.ts` 46/46.

**Devnet after the upgrade** (slot 531,498,255, Dec 10 09:30 UTC): `npx tsx scripts/devnet-livecheck.ts` 22 PASS, no
FAIL; `bash scripts/verify-build.sh FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS` MATCH (executable hash `2190dfc1…`).
The devnet e2e war `h7afdg` (`2hhvFW…`, declared on the round-3 program, 2+2 tickets) is still declared; its fight phase
(`scripts/e2e-war.ts fight h7afdg`, round-4 flow) can run from Dec 11 07:04:30 UTC.

**Devnet through the hosted relay after the round-4 deploy** (Dec 10, 10:10–10:18 UTC): the VPS relay, crank, indexer
and hedger at `2fb312d` (relay `/health` commit), so R4-4 is live on the relay players use: a sponsor-only step under a
sign-in must be on the signed-in wallet's own game, and the compute-unit price is capped at 1,000 µlamports/CU. Driven
as on Dec 10 round 3 (`chain/scripts/e2e-hosted.ts`): the page at origin `https://play.clashy.fun` from a local
device-wallet build of `606fb71` (`app/env/devnet.env` plus `EXPO_PUBLIC_CLASHY_DEV_WALLET=1`, served on :8097), each
player signed in with SIWS by its own device key. From `chain/` with `.devnet.env` sourced, `unset CLASHY_FAUCET;
export CLASHY_TEST_USDC_FROM=.keys/devnet-deployer.json CLASHY_E2E_HOSTED_RELAY=1 CLASHY_E2E_LOCAL_URL=http://127.0.0.1:8097`.

| Run | Command | Result |
|---|---|---|
| 4 game trades through the hosted relay, a 100x perp among them | `CLASHY_E2E_USDC=30 E2E_LOG=evidence/e2e-game-trades-dec10-r4-hosted.log npx tsx scripts/e2e-game-trades.ts liq-line hot-streak micro-scalp path-pick` | **4/4 pass**: each settled at its bell by `ProcessUndelegation + SettleTrade` from the TEE validator (the scheduled tick's Magic Action), the app strip showing the chain's payout: liq-line (BTC 100x long) 4.39 USDC [`2HmsVpcz…`](https://explorer.solana.com/tx/2HmsVpczLNWNc4jy1adc2xy46aXpRkkKYbvHdPobaQGeEvQAac2ZbcnJeWMiUBFEXMbAyQxXpoXXWTZ5u5ukPVoE?cluster=devnet), hot-streak 9.70 [`4XwpNEPk…`](https://explorer.solana.com/tx/4XwpNEPkZ92VqNVxbjMS4LamseCt1qNA7M934Wjzeo6dWJiuYhmGcEJsdTJKRvUDqzqFcpDKA2njgTy9HKG8faAZ?cluster=devnet), micro-scalp 5.00 (entry = exit, stake back) [`3KfFf4HJ…`](https://explorer.solana.com/tx/3KfFf4HJJTofHAwnfKZoxC2S4i3AhvYDyPGqvrfPveToSgZXgy8aY9fksQUr2HcJTnUxudtxYkrykwtGLoWsf33M?cluster=devnet), path-pick (UP · UP) 0 [`3BcXRtFM…`](https://explorer.solana.com/tx/3BcXRtFMKAgy7XCGBMSzmYjp74xXre5UySReRLp4yPqRRJ3dmqHERbNep9cmynnLvkFbkiLvGBG3s8LHcTzY59tp?cluster=devnet). Every relay call 200 (3 per game: `open_trade`, the sponsor-only `delegate_trade` under the player's own sign-in, `start_trade`), fee payer the hosted sponsor `6bhtfR…`; no `check_trade` from anyone. Player 0 lamports throughout; 29.094 test USDC back to the bank |
| 1v1 clash through the hosted relay, each player signed in | `DUEL_LOG=evidence/duel-dec10-r4-hosted.log npx tsx scripts/e2e-duel.ts` | **Pass**: duel `GKVmvN…` (ETH), A called UP and won, A 10 → 15, B 10 → 5 test USDC, vault closed, rake 0 bps, both 0 lamports, screens "You won" / "You lost"; settled by the TEE validator [`2NystoNo…`](https://explorer.solana.com/tx/2NystoNoGyKK9RrmJ4GdXBmnTXjoE2CJNbnCuytF79fDYxk6V5fxyS9yPbY4BMiu9axWqtsmWUvqR8TRe2b343vn?cluster=devnet) after 61 `TickDuel` (plus 2 backup `CheckDuel` from the crank key `GJQkg2…`). 10 relay calls, all 200, the sponsor-only `open_private_picks` and `delegate_private_duel` included; no player `check_duel`. A's 15 went back to the bank; **B's 5 test USDC are stranded** in `AhBVyi…` (B's return transfer expired, "block height exceeded", and the driver keeps keys in memory only: `chain/tests/common.ts:262` has no retry) |
| R4-4 refusals on the hosted relay (a second, signed-in, never-funded wallet) | `GUARD_LOG=evidence/relay-guard-dec10-r4-hosted.log npx tsx scripts/e2e-relay-guard-hosted.ts 2N3casmSLgLVwyyKHEPTnJPMhTPMPmR6J2wf1P57L5Hj` | **2/2 pass, nothing sponsored**: `cancel_trade` on the first player's (settled) liq-line trade, signed in as `EQXWA7…`: **403** "cancel_trade: this trade is not yours"; the same wallet's own `init_player` with a compute-unit price of 145,000: **400** "compute budget: only a capped unit limit and price". Afterwards no player account for `EQXWA7…` and the trade unchanged (status 3) |
| Crank war-bell routine (R4-3) on the VPS | read-only: `docker compose … exec crank grep warBells`, `logs --since 30m crank`; live wars by `getProgramAccounts` | **Deployed, idle**: `acted += await warBells(now)` is in the running crank's keeper loop (container up since 10:00:53 UTC); devnet has no live war (1 declared, 4 settled), so it had nothing to mark and logged nothing. Crank log: 3 "block height exceeded" price pushes and 1 "keeper: fetch failed" in 30 minutes, no war errors ([note](chain/evidence/crank-warbell-dec10-r4-hosted.txt)) |

Hydra (MagicBlock scheduler) failed runs after each game went home: 7, 9, 8 and 8 for the trades (32), 3 for the clash,
each within 4 s ([trails](chain/evidence/hosted-relay-dec10-r4-trails.txt)).

## December 10: round-3 contracts fixes

Run on a Mac on the round-3 commits (program `b0660eb`), on a **fresh local MagicBlock stack** (base Agave with the
program preloaded from `chain/target/deploy-v3/clashy.so`, the SBPF v3 build; rollup MagicBlock 1.1.1; VRF oracle),
in `onchain.yml`'s order, one ledger for all suites:

```bash
cd chain
CLASHY_RESET=1 CLASHY_LOCALNET_PRELOAD_PROGRAM=1 CLASHY_LOCALNET_PROGRAM_SO=target/deploy-v3/clashy.so bash scripts/localnet.sh
for t in audit relay-rent relay sponsor trades perps magicblock clashy void geo-gate; do npx tsx --test --test-concurrency=1 tests/$t.test.ts; done
```

| Suite | Tests | MagicBlock 1.1.1 (fresh ledger) | MagicBlock 2.1.1 + hydra-cranker (devnet's version, after rehearsing the devnet upgrade) |
|---|---:|---|---|
| `audit` (H-3, H-4 incl. the round-2 PoC under the default band, R3-4 bands, N-1, **R3-1 PoC-D**, R3-9 closes) | 15 | 15 pass | 15 pass |
| `relay-rent` | 5 | 5 pass | not run (no chain) |
| `relay` | 9 | 9 pass | not run |
| `sponsor` | 5 | 5 pass (4 in the first pass, see below) | not run |
| `trades` (incl. C-1, N-3, **R3-6**) | 12 | 12 pass | 12 pass |
| `perps` | 3 | 3 pass | 3 pass |
| `magicblock` (cranked duel and Royale, private duel; player ticks and checks refused, **R3-2**) | 4 | 4 pass | 1 pass, 3 fail: the known 2.1.1 post-cancel Hydra triggers only (each game got its entry from a scheduled tick, settled and paid) |
| `clashy` (duel, challenge board, VRF, squads and the enlisted war, Royale) | 5 | 5 pass | 5 pass |
| `void` | 1 | 1 pass | 1 pass |
| `geo-gate` | 9 | 9 pass | not run (no chain) |

Logs: `chain/evidence/r3-dec10-er111-*.log` and `chain/evidence/r3-dec10-er211-*.log`. The first `sponsor` pass failed one
case: the test still used `check_duel` as its "rollup-only instruction" example, and the relay no longer sponsors it
(crank-only since R3-2). The test now uses `void_duel` there and checks that `check_duel` is refused; rerun 5/5.

Program unit tests: `cargo test -p clashy --lib` 38/38; `cargo clippy -p clashy -- -D warnings` clean. App:
`npx tsc --noEmit -p .` clean, `node --test --experimental-strip-types tests/*.test.ts` 34/34.

Not covered by an on-chain test: `void_war` (its 30-minute stale-price wait is a constant; unit test
`wars_void_only_on_a_stale_price`). The 2.1.1 column above is a local rollup of devnet's version; games played on
devnet itself after the upgrade are in the next section.

**Devnet after the upgrade** (slot 531,454,631): `npx tsx scripts/devnet-livecheck.ts` 22 PASS, no FAIL (Dec 10 06:36 UTC);
`bash scripts/verify-build.sh FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS` MATCH.

## December 10: devnet end to end after the round-3 upgrade

Dec 10, 06:53–07:38 UTC, on the round-3 program (`b0660eb`), after the VPS relay, crank, indexer, social server and
hedger were redeployed from `8c423a5`. Played through the device-wallet web build of `8c423a5` (`app/dist-devwallet`,
the docs/NICK.md command) against MagicBlock's hosted `devnet-tee` rollup (core 2.1.1), its hosted cranker and VRF, and
Clashy's hosted price crank. Player moves go through a relay: the local loopback one in dev-open mode, or the hosted one
where the row says so. Every result is read from the chain; the per-transaction trails come from the new
`chain/scripts/devnet-trails.ts`. All commands from `chain/` with `.devnet.env` sourced and
`unset CLASHY_FAUCET; export CLASHY_TEST_USDC_FROM=.keys/devnet-deployer.json`.

| Run | Command | Result |
|---|---|---|
| One game per trading engine (13), each round's real trade checked on chain | `E2E_LOG=evidence/e2e-game-trades-dec10-r3-run2.log CLASHY_E2E_USDC=70 npx tsx scripts/e2e-game-trades.ts`, then the three left with a fresh player | **12 of 13 pass**: each trade was settled on chain by `ProcessUndelegation + SettleTrade`, sent by the TEE validator at the trade's bell (the scheduled tick's commit and Magic Action; MagicBlock's cranker sent every `TickTrade`), its vault closed, and the app's strip showed the same payout. **No `check_trade` at all**, from the app, the relay or the crank. Settles: micro-scalp [`4ozLELuW…`](https://explorer.solana.com/tx/4ozLELuWKdxV2XrvZbu6Lk1vMJphkbB5Wwsx35HRyiBgiLkEXR2xjUPLaVivw6K8pzwyJEH5SHcExFant26Wo9zU?cluster=devnet) (lost, 0), range-break [`5U2Xv5nx…`](https://explorer.solana.com/tx/5U2Xv5nxZvRrDK1qmEQDTmq8HrAYnNyY9W139wwa69yQWQbgoXRG5GPSwFKRvA3mML98FNVAc7m4V2U9gWceq5Td?cluster=devnet) (won, 9.70), liq-line (100x perp) [`3ihPt6cg…`](https://explorer.solana.com/tx/3ihPt6cghcGyFUcfozci3ABh8YoYF1J1cXECXyCTUz7NLCMioWQ5P114AcoA9uAMX9WyvHA3z1DaoY81H9SimZwv?cluster=devnet) (4.40), safe-zone [`3XBKvsJt…`](https://explorer.solana.com/tx/3XBKvsJtUFo7WjcyDoTRrxCp8zWVkUKRSxMbHzymz871VRqTNXgYsPnrQXZFFwAegn6W5UcamwFYrziSe2jqucqa?cluster=devnet) (7.98), hot-streak [`51UnhmEs…`](https://explorer.solana.com/tx/51UnhmEsFaxFs2Ztk1wDhqPTP66ksJuKGpFCfpxqs9PzQ63xWHf5y14P98uFVH7brteCFiXBszXk5zbnkCR9TxLm?cluster=devnet) (9.70), knockout [`3Snds7Uk…`](https://explorer.solana.com/tx/3Snds7UkiryaTPw3BmDajfUuuuiozsSL1tyg6qJZ5dgJVCkr2cHVcpgMh3ESrtfgnUr8yYrNZsVmpQENN8CwxoLj?cluster=devnet) (0), flip (100x perp) [`34QSXwwB…`](https://explorer.solana.com/tx/34QSXwwBYmDmDevxTRKo4x8dwNRoaDtMiMjN3MAaKWaoXmZ48HQyX9JjhqiRo7LxHkDiGffF4nK6rhxvAQvRTCob?cluster=devnet) (4.28), pyramid (100x perp) [`Y3tr4dxY…`](https://explorer.solana.com/tx/Y3tr4dxYg8U6a2LmMr72tku8rEBMg6uLP6ZW5s2xXmYA2xHVCNkCK4k97oGZHrLK3uNZBuJ7e2MaRVNdcq4pg2A?cluster=devnet) (4.74), exit-plan (100x perp) [`5G4pgQVg…`](https://explorer.solana.com/tx/5G4pgQVgjenc4GFUDhCGJJvrzTAe4cfgGcRxUP9LYsbTmEN4fGKfMk3xeqeDfqCke1pgq6PJdiWBNsFNHuesikiB?cluster=devnet) (5.16), path-pick [`37RJXSrN…`](https://explorer.solana.com/tx/37RJXSrN7j5ztw64tUftCoZMvnZ9gWpLcg6gEYXjaPPVbpgnojAFih1t7bkgbPaKvVfHVfJQEqJxA3CJAHLWKi6T?cluster=devnet) (9.70), price-tower [`5RDibGQC…`](https://explorer.solana.com/tx/5RDibGQCKAXgQFS1RDwu5QrzrFUH8VUBFHh6AEfGN3f9CS3FJFLWsTXkDCBiAjnCqRxqyhYTsskCZ7GCMZEUhJaK?cluster=devnet) (0), move-roulette [`4tpcK9Ah…`](https://explorer.solana.com/tx/4tpcK9AhoEet4LgUtZqPzCS5kJFHn93aSGGDLTj9hvaoD59m4uq4ru3akty4fvmggkjht1uX33Zbn6hugB73QLNe?cluster=devnet) (0). **target-tap: no trade, as the app says**: twice its first ring came out at a 4.8% win chance, outside the 5–95% fair-odds window, so the round ran as practice. In the first 13-game pass, price-tower and move-roulette were refused on chain with `DailyLimit`: a new player's default daily limit is 50 USDC, and they were the 11th and 12th $5 rounds; both passed with a fresh player. 8 to 10 failed Hydra triggers per trade after it went home, all within 4 s (107 over the 12 trades). The players kept 0 lamports; 75.66 and 10 test USDC went back to the bank. Before this run, a first pass (06:54–07:38) traded nothing: the driver didn't confirm the app's new 18+ line (money gate, `c49363e`), so every round stayed practice; the driver now starts with it confirmed ([log](chain/evidence/e2e-game-trades-dec10-r3-run2.log), [first pass](chain/evidence/e2e-game-trades-dec10-r3.log), [trails](chain/evidence/trade-trails-dec10-r3.txt)) |
| 1v1 clash, two players in two browser contexts, loopback relay | `DUEL_LOG=evidence/duel-dec10-r3.log npx tsx scripts/e2e-duel.ts` | **Pass on chain** (the driver printed FAIL, see why): duel `DftMmH…`, B won, A 10 → 5 and B 10 → 15 test USDC (20 in, 20 out, rake 0 bps), vault closed, both players 0 lamports. **The bell was scored by the scheduled tick**: 62 `TickDuel` from MagicBlock's cranker, the last at the bell (07:16:56); the one `CheckDuel` came from the price crank right after `StartPrivateDuel` (07:15:55), before the bell, and no player or relay sent a check. Settle [`3WbMaPb3…`](https://explorer.solana.com/tx/3WbMaPb3Z4aKyAuAsTmZqQiZYTC7Gc7mC2X2hWtb7aSGGK4ZisyVGsXF9b9T2jGCg1xsAFEDsm1gkiLTqGmkWiDM?cluster=devnet) (`ProcessUndelegation + SettleDuel` from the TEE validator); 8 failed Hydra triggers after it went home, within 3 s. The driver's FAIL is its treasury check: a game trade from the parallel run settled in the same minute and paid its fee to the treasury (+0.005085, [`5G4pgQVg…`](https://explorer.solana.com/tx/5G4pgQVgjenc4GFUDhCGJJvrzTAe4cfgGcRxUP9LYsbTmEN4fGKfMk3xeqeDfqCke1pgq6PJdiWBNsFNHuesikiB?cluster=devnet)); the duel's own settle left the treasury unchanged ([log](chain/evidence/duel-dec10-r3.log)) |
| **Hosted relay** (`https://clashy-relay.201-18-198-162.sslip.io`): game trades and a 1v1 clash, the page at origin `https://play.clashy.fun`, the players signed in with Sign In With Solana | `CLASHY_E2E_HOSTED_RELAY=1 … e2e-game-trades.ts liq-line hot-streak micro-scalp` and `CLASHY_E2E_HOSTED_RELAY=1 … e2e-duel.ts` (setup in `chain/scripts/e2e-hosted.ts`) | **Pass after the relay fix (07:46 to 07:49 UTC)**: 3 of 3 game trades settled at their bell by the scheduled tick's Magic Action (fee payer the TEE validator), the app showing the same payout: liq-line, a 100x perp, 5.03 USDC ([`4tUnHWam…`](https://explorer.solana.com/tx/4tUnHWamShpYujnCj21ir4hLXAXkznpYVp6eMNkWD6YsosvtLWcxvUasr6Wm3dmjW1QvohEDutSSZagGTMguwWbp?cluster=devnet)), hot-streak 9.70 ([`5gngdaMm…`](https://explorer.solana.com/tx/5gngdaMm5GKYZVhrjXD78ndmhLoa4FbhMmpU4VfQLV1UmAg3rB9aSHzuRbR68HFRVHL1RCgu9MAMrG3pCuzkF1v4?cluster=devnet)), micro-scalp 0 ([`57JGPUra…`](https://explorer.solana.com/tx/57JGPUratdaEbD5qY8GrwZnHN6m3wsYXNtVmgVZC3Z6Yg2hEcMvw4NZ9WL6qua8vV8S6xzUuzracyvFeHnvNZ4bs?cluster=devnet)). Every player step (`open_trade`, `delegate_trade`, `start_trade`) went through the hosted relay with 200, fee payer its sponsor `6bhtfR…`; no `check_trade` from anyone. The clash `AP2FJnsw…` (every step through the hosted relay, `open_private_picks` and `delegate_private_duel` included) was scored by the scheduled tick (62 `TickDuel`, one price-crank `CheckDuel` before the bell) and settled as a dead heat, both stakes back ([`2qX793zG…`](https://explorer.solana.com/tx/2qX793zGgmzhguHSiTUTwW4bNG35YSEGCpQG4Pm8dRznj9vSnudG6QgjBkrWvAFsEiLb2jWp45o8xkKuTkSb96MB?cluster=devnet)); both screens said "Dead heat". Hydra crank-cancel failures after going home: 9, 10, 8 and 7, each within 4 s. All leftover test USDC went back to the bank (19.73 from the trade player, 10 + 10 from the duel players). The first run (07:04 UTC, before relay commit `2355a41`) failed: the hosted relay refused the sponsor-only step after the first move (403 "a wallet sign-in covers only transactions that wallet signs"). The crank refunded its two trades; its duel `38uF6S…`, which never reached the rollup, waited at status 2 with 10 test USDC in the vault until the crank's auto-abort (`24bd013`, now `chain/scripts/stuck-duels.ts`) refunded both stakes at 07:57:24 UTC ([`qgQqaMTE…`](https://explorer.solana.com/tx/qgQqaMTEWw5d74xENnEazQsit34ii4ndaNj22kfcCHLP1X4oT5wnhsJQX96kEVc7FFmseMCNAip1cMaozvuyoUS?cluster=devnet), AbortDuel paid by the crank key `GJQkg2…`). How the driver signs in: the page is the local build of `8c423a5` (the app is unchanged since) with the hosted relay address, served by Playwright at `https://play.clashy.fun`, so the relay's CORS check sees the app's own origin; the player's device key signs the same SIWS message a wallet app signs (domain play.clashy.fun, solana:devnet, 24 h) and the page sends it as `Authorization: Bearer siws.…` ([trades log](chain/evidence/e2e-game-trades-dec10-r3-hosted.log), [duel log](chain/evidence/duel-dec10-r3-hosted.log), [trails](chain/evidence/hosted-relay-dec10-r3-trails.txt)) |
| Squad war with enlistment (R3-1), phase 1: declare | `npx tsx scripts/e2e-war.ts declare` (new; each move signed by its player and sponsored through the loopback relay) | **Pass**: five fresh players (0 SOL), set up, waited out the relay's 10-minute warm-up, then squads `w3ah7afdg` (A1, A2, A3) and `w3bh7afdg` (B1, B2), 2 test USDC each into the chests. A1 declared war `2hhvFW…` ([`4sebZBgc…`](https://explorer.solana.com/tx/4sebZBgcVzfZKtUHuKWpiG7Va31CBmQThABt2gd6JZUG4P6DGow7s2paxT5BpwR3iPFDQRu5jjDgreMcx9z7xACj?cluster=devnet)) with at most 3 USDC a side: the war vault stayed at 0. A1, A2, B1 and B2 each enlisted half their shares ([`4yFAnG5k…`](https://explorer.solana.com/tx/4yFAnG5k1RMivxrfVCNLu72AHC249Tk3z4kXNWQRHjZCXAaC9TAYWaSNUrzuxD9TRSVToFsvuQfLVNyQqh4naUV5?cluster=devnet), [`3VTJocB6…`](https://explorer.solana.com/tx/3VTJocB6KD1SSR2EZGa29cRkjEksmDmsY7TBcT2VLXkdvsN64YCenxJLdEC8KdTEDBUjkQMWWeGQuaFsq5NPTauC?cluster=devnet), [`rRuP2bhQ…`](https://explorer.solana.com/tx/rRuP2bhQPicbgH1YwPJeydLg23AKZMEwcDN5nKCaGf6gZc4nirKFS9oAk8hdY8Di8E5RoPpDcqazspXZYS238Uo?cluster=devnet), [`2w3GYyzM…`](https://explorer.solana.com/tx/2w3GYyzMMJNSFBwfrFFCc6zYfW9PwXxFgj3gxfeTZnY6uDc5kn6kvmqjQxKPELYhAUyp2scX6XRRhSUhoLTybmJr?cluster=devnet)): pool 2 / 2 USDC, 2 tickets a side, vault 4 USDC, no wallet balance moved. B1's accept right away was refused by the program (`WarNotice`, in the relay's preflight; nothing landed). A3, who did not enlist, withdrew half their shares while the war was declared and got 1 USDC ([`5wxPutaY…`](https://explorer.solana.com/tx/5wxPutaYMmpvSwAe4iNBka1NE72WWLfdwMg19kR6WxNDj5qxVpZo1Li4MNCiFaY4rtMZNLGVVonHH7pMLRrZyMna?cluster=devnet)); the war vault still held 4 USDC ([log](chain/evidence/e2e-war-dec10-r3.log)) |
| Squad war, phase 2: accept, fight, settle, claim | `npx tsx scripts/e2e-war.ts fight h7afdg` | **Pending, not run**: devnet's squad rules give a declared war 86,400 s of notice, so B1 can accept from **Dec 11 07:04:30 UTC** (until Dec 12 07:04:30). Then: accept, A3 withdraws the rest of their shares mid-war, each squad trades by vote on crank prices (A long SOL 5x, B short SOL 5x), the captains close, anyone settles after the 300 s window, each ticket owner claims (each side's payout split pro rata over its tickets), everyone cashes out and the leftovers go back to the bank. The fight phase is written but has not run on any chain yet. The players' keys are in `chain/.keys/e2e-war-h7afdg.json` (gitignored); 10 test USDC sit in the two chests and the war vault meanwhile |
| Marketing clip (`scripts/clips/clip.sh`, its own loopback relay on :8796) | `bash scripts/clips/clip.sh` | **Recorded and rendered**: duel `Adp23f…`, BTC 48,473.76 → 48,504.83 (+0.064%), A (UP) won at the bell; the app's result screen says **+10.00 test USDC** and the chain paid 10.00 (pot 10, rake 0; A 1 → 11). Settle [`515Un5wn…`](https://explorer.solana.com/tx/515Un5wnrU99EdzKYrQQaWvUkYyxnTqZ7kSTcLLLMa8hL5tP9kqTtt2a5hMHAvLcdeS5RnE8zGsw8e1STFaKS2fb?cluster=devnet). 8 stills checked. Output `grokbot/marketing/clashy-clips/2026-12-10-Adp23fSr/` (outside the repo); 12 test USDC returned to the bank |

## December 9: current results

Run on a Mac (Node 26.5, Rust from `chain/rust-toolchain.toml`) on the Dec 9 commits (program `0473f65`). Every count
below was counted by running the suite, not copied from an older run. The marked counts (tests, lines) are checked
against the repo on every push by `node scripts/doc-numbers.mjs` (CI job `doc-numbers`).

| Suite | Command | Tests | Dec 9 result | Where it runs |
|---|---|---:|---|---|
| Program unit tests (math, chest shares, price scaling, trade pricing and payouts, a real MagicBlock oracle account, the Dec 9 audit invariants) | `cd chain && cargo test -p clashy --lib` | <!-- n:rust-tests -->47<!-- /n --> | all pass | CI on every push |
| Social server (DMs, follows, archive, NFT profile-picture rules, waitlist, interest form, growth events, the private 18+ confirmation), SQLite, offline | `cd server && npm ci && npm test` | <!-- n:server-tests -->12<!-- /n --> | 10 pass, 2 skipped (the devnet reads, below) | CI on every push |
| Social server NFT pictures against a real devnet NFT (Metaplex metadata, holder check) | `cd server && npm run test:live` (`CLASHY_LIVE_TESTS=1`) | 3 | 3 pass | Live checks, every 6 h |
| App typecheck | `cd app && npx tsc --noEmit -p .` | type check | clean (exit 0) | CI on every push |
| App tests: game pools and catalog, one game count across app and landing, trade-call pricing mirror, trade cards, phone-wallet sign-in (SIWS with real ed25519 signatures), the money gate (geofence list, the `/api/geo` answer and its signed token, fail-closed vs devnet notice, the 18+ confirmation) | `cd app && node --test --experimental-strip-types tests/*.test.ts` | <!-- n:app-tests -->66<!-- /n --> | all pass | CI on every push |
| Relay geofence (G6): money-opening instructions on mainnet need a fresh signed location token (valid, expired, forged, impossible times, blocked country and region, missing secret, wiring), real HMAC-SHA256, no chain | `cd chain && npx tsx --test tests/geo-gate.test.ts` | 9 | 9 pass | CI on every push |
| Relay limits survive a restart (judge 3 round 4, N-M5): the daily SOL hard stop, each IP's rent share, the new-wallet and per-player caps and faucet claims saved and reloaded; dropped at the UTC day boundary; an unreadable file stops the relay; no chain | `cd chain && npx tsx --test tests/relay-state.test.ts` | 6 | 6 pass (Dec 10, Mac) | On-chain, relay-guards job |
| The crank's stuck-duel abort (N-L1): the status filter's offset against the IDL coder and the abort window (no chain); on the local stack a matched duel refunded by the crank key after the real 10-minute setup window, open and delegated duels not picked | `cd chain && npx tsx --test --test-concurrency=1 tests/crank-abort.test.ts` | 3 | 2 pass + 1 skipped without a chain (Dec 10, Mac; a validator was in use, so the local-stack case runs first in CI) | On-chain, relay-guards and local-stack jobs |
| The crank's war bell (N5-L3, R5-1, R5-3; `scripts/war-bells.ts`): the War.status filter's offset against the IDL coder (no chain); on the local stack the running crank prices each war trade's entry from a push after its execution, marks a 90 s war at the bell and settles it; PoC-T: 10 positions a side, the 11th refused, 20 marked at the bell in slices of 8 and settled (no void) | `cd chain && npx tsx --test --test-concurrency=1 tests/crank-warbell.test.ts` | 3 | Mac, round 5 (Dec 10, fresh local stack, `11e83ec`): **3/3 pass** ("20 position(s) marked at the bell in 3 transaction(s)"). Before: CI 2/2 on `77f43dd` ([run](https://github.com/KristenAB/clashy/actions/runs/48529955572)) | On-chain, relay-guards and local-stack jobs |
| Chain typecheck (N-L2): relay, crank, indexer, hedger, scripts and tests, strict | `cd chain && npx tsc -p .` (needs `target/idl` and `target/types`: anchor build, or the app's committed copies) | type check | clean (exit 0, Dec 10) | CI on every push |
| Landing: eslint, the share-card API's strict typecheck, the production build | `cd landing && npm ci && npm run lint && npx tsc --noEmit -p api && npm run build` | check | pass (the 4 `no-explicit-any` errors in `api/_duel.ts` fixed Dec 10) | CI on every push |
| ClashyBot replies and scam filter (offline) | `cd bot && node --test --test-name-pattern replies test/*.test.ts` | 1 | 1 pass | CI on every push |
| Production dependency audit: `chain/`, `bot/`, `server/` and `landing/` fail on any high or critical advisory not in [`.github/audit-allowlist.json`](.github/audit-allowlist.json) (each entry has a reason); `app/` fails on critical | `node scripts/audit-gate.mjs <dir>`; `cd app && npm audit --omit=dev --audit-level=critical` | 5 | pass. chain: 3 allowlisted root advisories (dcap-qvl under the ER SDK, bigint-buffer under spl-token, zod under Privy), 0 unlisted; bot, server, landing: 0 high. app: 0 critical, 16 high (Expo, Privy, Anchor; not yet gated) | CI on every push |
| Docs quote the repo's real numbers (tests, `lib.rs` lines, games, IDL instructions) | `node scripts/doc-numbers.mjs` (`--write` fixes them) | check | pass | CI on every push |
| Docker images build from a fresh clone (no anchor output needed) | `docker build -f chain/Dockerfile .`, `docker build -f server/Dockerfile .` | 2 | both build from a `git archive HEAD` export with no `chain/target` (colima, Docker 29.5), and the chain image loads the committed IDL (`FQKy8f…`, 109 instructions) | CI on every push (job `docker-images`) |
| ClashyBot against the Clashy program on devnet: leaderboard, settled duels with a live share card, crank prices under 120 s old, live counts; the Telegram API case is skipped without `CLASHY_TELEGRAM_TOKEN` ("Setup required") | `cd bot && npm test` | 6 | 5 pass, 1 skipped | Live checks, every 6 h |
| Venue router + Phoenix hedge sizing against live Phoenix and Pacifica market lists | `cd chain && npx tsx --test tests/venues-route.test.ts tests/phoenix-hedge.test.ts` | 13 | 13 pass | Live checks, every 6 h |
| Devnet live check (read-only, no keys): program, config, TEE rollup, keeper, 8 prices, VRF queue, sponsor and crank balances | `cd chain && npx tsx scripts/devnet-livecheck.ts` | 22 checks | 22 PASS, no FAIL (Dec 10 05:02 UTC; the sponsor row now reads the hosted relay's sponsor from its `/info`, 6.58 SOL) | Live checks, every 6 h |
| Hosted beta from outside the VPS: relay `/health` (not paused) and `/info` (SIWS), hosted sponsor at least 1 SOL, social `/health`, hedger `/status` | `node scripts/hosted-health.mjs` | 6 checks | 6 PASS (Dec 10 05:02 UTC) | Live checks, every 6 h |
| Android release build: prebuild, R8, release signing, signer check | `bash scripts/build-android.sh devnet` | build | `fun.clashy.app` 2.1.0 (versionCode 2), 116,556,640 bytes, signer SHA-256 `daff0f2c…9cb60226` (the release key, not the debug key); installed on an Android 15 emulator: launches, and Sign in reaches Mobile Wallet Adapter, which answers "no installed wallet" there (no wallet app on the emulator) and the app says so. **This is an earlier build than the released one:** the `v2.1.0-devnet` release asset is 116,634,300 bytes (sha256 `bb92876a…`, same signer and versionCode 2) and has no install record of its own. **Released since:** <!-- n:apk-version -->2.3.0<!-- /n --> (versionCode <!-- n:apk-version-code -->4<!-- /n -->, sha256 `<!-- n:apk-sha256 -->fa06e052<!-- /n -->…`, release `<!-- n:apk-tag -->android-v2.3.0<!-- /n -->`), checked with `apksigner` and `aapt2`, not installed on a device or emulator | by hand |

**CI:** [`.github/workflows/ci.yml`](.github/workflows/ci.yml) holds the deterministic suites (no live network), so a
red run means broken code. [`.github/workflows/live.yml`](.github/workflows/live.yml) holds the suites that read live
networks (devnet, the crank, Phoenix and Pacifica); it runs on every push to `main`, on demand and on a 6-hour schedule (no scheduled run had fired on either mirror as of Dec 10 08:40 UTC; GitHub may delay or drop slots), so a
devnet or venue outage shows there without turning CI red. Until Dec 10 no run on `KristenAB/clashy` passed. First the
bot job read the gitignored `chain/target/idl/clashy.json` (it now reads the committed, byte-identical
`app/src/chain/idl.json`); then the app and bot jobs failed at `npm ci` with EUSAGE, because their lockfiles were written
under a global `legacy-peer-deps=true` on the Mac and leave out unused peers. `app/`, `bot/` and `chain/` now carry an
`.npmrc` with that setting (`48fc96c`), checked with `npm ci` from a clean export under an empty user config. **First
green CI run: [https://github.com/KristenAB/clashy/actions/runs/48478843258](https://github.com/KristenAB/clashy/actions/runs/48478843258)** (Dec 10, `ad793d0`, every job), and Live checks
[48478843295](https://github.com/KristenAB/clashy/actions/runs/48478843295).

**On-chain:** [`.github/workflows/onchain.yml`](.github/workflows/onchain.yml) runs on every change under `chain/`:
clippy with `-D warnings`, the relay guards (no chain needed), and the `audit`, `relay`, `sponsor`, `trades`, `perps`,
`magicblock`, `clashy` and `void` suites on a fresh local MagicBlock stack built from the commit. On GitHub it failed
before any suite until Dec 10: `cargo install anchor-cli` needs `libudev` (`bd16558` installs `libudev-dev` and
`pkg-config`), then MagicBlock's validator refused the runner's 65,536 open-file limit (`1fa8ca7` lifts it). **First
green run: [https://github.com/KristenAB/clashy/actions/runs/48478843327](https://github.com/KristenAB/clashy/actions/runs/48478843327)** (Dec 10, `ad793d0`, 30 min): clippy, relay guards, and on the local
stack audit 12/12, relay 9/9, sponsor 4/5 (1 skipped), trades 11/11, perps 3/3, magicblock 4/4, clashy 5/5, void 1/1.
The same steps on a Mac, Dec 9 evening, in the workflow's order on a fresh
ledger (`CLASHY_RESET=1 CLASHY_LOCALNET_PRELOAD_PROGRAM=1`), with the `0473f65` program build and the committed
VRF-queue and committor fixtures (`chain/tests/fixtures/localnet/`); 43 pass, 2 fail, 1 skipped:

| Suite | Tests | Dec 9 result | Log |
|---|---:|---|---|
| `audit` (the Dec 9 audit's attacks, including a stranger front-running `initialize` on the fresh ledger) | 9 | 9 pass | [log](chain/evidence/onchain-local-dec9-audit.log) |
| `relay` (SIWS, quotas, budget, and the judge's relay PoC against the running relay) | 9 | 9 pass | [log](chain/evidence/onchain-local-dec9-relay.log) |
| `sponsor` (what the relay will and won't pay for, a real sponsored transaction) | 5 | 4 pass, 1 skipped (the forged-Privy-token case needs `CLASHY_PRIVY_APP_ID` / `CLASHY_PRIVY_APP_SECRET`; skipped in CI too) | [log](chain/evidence/onchain-local-dec9-sponsor.log) |
| `trades` (game trades, the C-1 look-back attacks) | 10 | **9 pass, 1 fail**: "a 10x long perp…": the test's own `check_trade` after the bell hit the trade while the crank's tick was already sending it home, and the rollup answered `0xbbf` (AccountOwnedByWrongProgram); the test only tolerates `WrongStatus` / "not delegated" there. Failed the same way on a second ledger. The C-1 attack cases pass | [log](chain/evidence/onchain-local-dec9-trades.log) |
| `perps` (liquidation, the staged 2.5% push refused) | 3 | 3 pass | [log](chain/evidence/onchain-local-dec9-perps.log) |
| `magicblock` (cranks, keeper, Magic Actions, private TEE picks) | 4 | **3 pass, 1 fail**: "private duel…": `delegate_private_duel` ran out of the default 200,000 compute units (the delegation CPI stopped at its CU meter). The app sends it with no compute-budget instruction (`app/src/app/onchain.tsx`), so this needs a fix before the devnet upgrade | [log](chain/evidence/onchain-local-dec9-magicblock.log) |
| `clashy` (duels, knockout, VRF, squads, chest trades, wars, Royale) | 5 | 5 pass | [log](chain/evidence/onchain-local-dec9-clashy.log) |
| `void` (a live duel nobody finishes is voided and refunded in full) | 1 | 1 pass | [log](chain/evidence/onchain-local-dec9-void.log) |

`brief` (the Stash and xStock buys) needs the mainnet fork snapshot and is run by hand; its last run is below.

**SBPF v3 upgrade rehearsal (Dec 10).** Devnet only takes SBPF v3 programs now, so the workflow builds
`chain/scripts/build-v3.sh`'s v3 program and runs the suites on it. On a Mac, `chain/scripts/rehearse-v3-upgrade.sh`
loaded devnet's own program bytes on an Agave 4.5.0-rc.1 base with devnet's feature set, upgraded them to the v3 build
(1,706,256 bytes, `e_flags` 3) the way devnet will be upgraded, then ran the suites
([summary](chain/evidence/sbpf-v3-rehearsal-dec10.txt), chain/UPGRADE.md section 6):

| Rollup | audit | relay | sponsor | trades | perps | magicblock | clashy | void | Log |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| MagicBlock 1.1.1 (as in CI) | 12/12 | 9/9 | 5/5 | 11/11 | 3/3 | 4/4 | 5/5 | 1/1 | [log](chain/evidence/sbpf-v3-dec10-er111-suites.log) |
| MagicBlock 2.1.1 + hydra-cranker (devnet's rollup version) | 12/12 | 9/9 | 5/5 | 11/11 | 3/3 | **1/4** | 4/5, then 1/1 on a rerun | 1/1 | [log](chain/evidence/sbpf-v3-dec10-er211-suites.log) |

Both rollups executed the v3 program. The three 2.1.1 `magicblock` failures are one check: after a game's finishing
tick cancels its crank, 2.1.1's Hydra crank keeps firing failing triggers (the games themselves settle and pay out
correctly). A control run with the v0 build on the same 2.1.1 stack fails the same way
([log](chain/evidence/sbpf-v3-dec10-control-v0-er211.log)), so it is MagicBlock 2.1.1's behavior, not the v3 build's.

## December 10: devnet after the SBPF v3 upgrade

Devnet upgraded to the SBPF v3 build of `eeeb42b` at slot 531,310,138 (Dec 10; Dec 9 20:55 UTC, [`4PsEVAQc…`](https://explorer.solana.com/tx/4PsEVAQcnmmQYrbY1cYTuXuEfWNQcLa6zZSeZ5wzsMveLNT6YUhGRVeJajk4Xk9k6iickXHGBsUfu1uLzXCU4Yu?cluster=devnet)).
Played through the device-wallet web build of HEAD (`2d3b4f8`) on a local loopback relay (dev-open), against the live
program, MagicBlock's hosted `devnet-tee` rollup (core 2.1.1), its hosted cranker and VRF, and Clashy's hosted price
crank. Every result is read from the chain. The `chain/tests/*.test.ts` suites refuse devnet on purpose since the crank
rotation (the Mac's crank key is no longer the program's crank), so these are app-driven runs.

| Run | Command (from `chain/`, `.devnet.env` sourced, `unset CLASHY_FAUCET; CLASHY_TEST_USDC_FROM=.keys/devnet-deployer.json`) | Result |
|---|---|---|
| 1v1 clash, two players in two browser contexts: open → join by link → VRF coin → sealed calls in the TEE → 61 rollup ticks → Magic Action settle | `npx tsx scripts/e2e-duel.ts` | **Pass**: duel `Ay9UiG…`, B won 5 → 15 USDC, A lost 5, vault closed, treasury +0 (rake 0), both players 0 lamports. Settle [`3XCkudZw…`](https://explorer.solana.com/tx/3XCkudZw8pWPmoGtUSchceryt1ZCV17tCSeHb2zr4YwdYU5wC9LFPGf3UPmwdKabeRXjFNEkr9pXvAE5t18MoFWp?cluster=devnet) ([log](chain/evidence/duel-devnet-dec10.log), [trail](chain/evidence/devnet-proof-dec10-duel.txt)) |
| One game per trading engine, each round's real trade checked on chain | `CLASHY_E2E_USDC=100 npx tsx scripts/e2e-game-trades.ts [ids]` | **12 trades settled on chain, all by the scheduled tick**; 7 games also showed the same payout in the app: micro-scalp [`59cj4mwB…`](https://explorer.solana.com/tx/59cj4mwByKQZpNYmMZfMK1ZGzJuEh7Tth1HEpmk2eEkS4umdqPyGnF2cRj1JRJG8SXMJstkafuDhfPnW6X7VWCx6?cluster=devnet), range-break [`5Y3EbkqZ…`](https://explorer.solana.com/tx/5Y3EbkqZArw1HJjRfhAWpt5YvGK2KkHd4yRSDKvkxAjjRSWrxRdaruNZfbrxvYPpXR9Npbu64UBQnXk7JrV5U3cU?cluster=devnet), safe-zone [`4S6UEqAj…`](https://explorer.solana.com/tx/4S6UEqAjupy79BgUDu9jAfBwhqqFAb8gRmByJFwcFSB3YDdJYkMx7uy1oVmriWHZ44AJPo7HRqh6Q72LpgMH4YZz?cluster=devnet), knockout [`3ykz6fto…`](https://explorer.solana.com/tx/3ykz6ftoRU1wofFKkQxFaj2CuZXzWJbkXLHYKKEczbkraFEoS7kKyGpiuXwj9pBhtS6hx6jnKtmMvhyMdB4Um2ko?cluster=devnet), pyramid (100x perp) [`2Jq62vtR…`](https://explorer.solana.com/tx/2Jq62vtRJQqqay2FPCwkpJtwKvq5sZXX59kpioCDVoagFVuJgqBeMqvTxvLT7vUixy2NWu7qBMeXkrZwUDjvXM7Q?cluster=devnet), exit-plan (100x perp) [`vyYTr4Vp…`](https://explorer.solana.com/tx/vyYTr4VpwXctyVJFxZfkiYEggT57j95hv6bm6JswwYasdWtFKir441kjxmYcV6YVsN74Hozbr3QqjHujR3aN1GC?cluster=devnet), flip (100x perp) [`4iKFKAKU…`](https://explorer.solana.com/tx/4iKFKAKUoT2899uWE1yyPzNBWEesrs87oCxSSSBap2uPkMce9AxyHKA5MuNikgXT2R7FDDzqxN5g4rMjDHs9sh9E?cluster=devnet). **Fails, with the trade settled right on chain:** hot-streak [`546Kur1j…`](https://explorer.solana.com/tx/546Kur1jfemiuGhya3LT3v8GaxUMcVwL5D1UaT5Lu9P6nMVysVWhq926dES1NAQg64xag6cUyThW2pygCEpd6Mqj?cluster=devnet) and liq-line [`3GocQR13…`](https://explorer.solana.com/tx/3GocQR13TeocYz9xYbkqtq1bJTUENP8cxoFs6icT9DQkNhsKnCCrCA32MiHZg4rooNwyRpaAK7DFYntSLKN1xKNE?cluster=devnet) (and one earlier micro-scalp) showed an error: the app's own `check_trade` at the bell lost the race to the scheduled tick and got 3007 `AccountOwnedByWrongProgram`, which `app/src/chain/game-trade.ts` doesn't tolerate; price-tower [`4ywsNTM5…`](https://explorer.solana.com/tx/4ywsNTM5Z59w2RGjTztbZJ353aERyW7bccBaQ2PRLJ7Dm9V4KUiwQhgeWHnS3LrRvJRWQ5kvJM7G4itmkypDDBcm?cluster=devnet) settled floor 1's trade while the strip still read "live" (the climb goes on). **Fails, refunded:** the first liq-line and flip runs: `open_trade` landed, the relay's next transaction never landed ("not confirmed in time"), and the hosted crank cancelled and refunded the trade after 2 minutes ([`4Jcx7S7z…`](https://explorer.solana.com/tx/4Jcx7S7zEZo7Q4f2qvgbmgEk7NUD6t95V8NZMRHzbApxiGZmyN5f1CS3b1YXHbjfi9e7U12i7iftqZRv7A2K4pun?cluster=devnet), [`4ewfSrfJ…`](https://explorer.solana.com/tx/4ewfSrfJmkJiHEK2RrvkwFxC1cKaVy8PbZU3ir5XZstCGgAxpvuXdfKxv54WfAo23MUfAn91D45DjQm9hFsYuByX?cluster=devnet)); both passed on a rerun. **Refused:** target-tap, "maximum win is too large a share of the house vault" (the house holds about 101 test USDC). **No trade, as the app says:** price-is-close and more-or-less ("Practice only"), move-roulette (chips on separate slots), path-pick (a turning path) ([log](chain/evidence/e2e-game-trades-devnet-dec10.log), earlier attempts kept) |
| The 2.x scheduled tick on MagicBlock's hosted rollup (N-3), and the crank-cancel gap | `getSignaturesForAddress` on each trade and the duel, both layers | **The scheduled tick settles on hosted 2.1.1**: every trade got `TickTrade` every second from MagicBlock's hosted cranker (fee payer `EMArtf…`) and was settled at its bell by `ProcessUndelegation + SettleTrade` from the validator, with no player or sponsor transaction. **Crank cancel:** 8 to 10 failed Hydra triggers (`Invalid account owner`) per finished game, 118 over 12 trades and the duel, all within 4 s of the game going home, none after (the duel re-read 7 minutes later) ([trails](chain/evidence/trade-trails-devnet-dec10.txt)) |
| Rerun after `488a0cc` (app tolerates the settle racing `check_trade`; the strip follows each trade to its own bell) and `2cede5a` (relay resends until the blockhash expires), web build and local relay rebuilt from `2cede5a`, house vault topped up to 2,006.8 test USDC; practice-only games dropped from the driver, path-pick plays a straight path and move-roulette one end chip | `CLASHY_E2E_USDC=35 npx tsx scripts/e2e-game-trades.ts target-tap hot-streak liq-line price-tower micro-scalp path-pick move-roulette` | **7/7 pass** (22:29–22:36 UTC): each trade settled on chain by the scheduled tick (`ProcessUndelegation + SettleTrade`, vault closed) and the app's strip showed the same payout, no 3007, the tower strip settled: target-tap [`6ivbfibG…`](https://explorer.solana.com/tx/6ivbfibGaE1sBqhqc6qfqtkhMhmndC9vQCgCffTkz7N5q2b5EGeUh2RZuo5u5zbrcwivBBChUXrnNNNM5xGbaMz?cluster=devnet) (lost, 0), hot-streak [`62SYeek5…`](https://explorer.solana.com/tx/62SYeek5gAjiZrPAAcSa3h2ew3miuEtzvmw3zGa8nrs5W2MCeiRKtdWYxkg2GFjgdpeRmYtemoVvoMer6b6BWykZ?cluster=devnet) (won, 9.70), liq-line (100x perp) [`2ZciTEq9…`](https://explorer.solana.com/tx/2ZciTEq98RwJ3dqr3NT2TXU837vYQiZqmGQWESQReXuAajhxGM91srbCTwvztv5Ls3AxfNPu1bKcgBd6uabR6wHA?cluster=devnet) (won, 5.25), price-tower [`2oRZrf5w…`](https://explorer.solana.com/tx/2oRZrf5w5fSnSUagXA5kiL3FTfaruxpJUMXGPqCh9jyWC4kv8kCn4Qe5JyPZFWFA6XmsHW9PjvsK2dXmcAKvQdmS?cluster=devnet) (won, 7.01), micro-scalp [`4SpiNnST…`](https://explorer.solana.com/tx/4SpiNnSTm6SqYDYu8hgEdxzygCw8umPeup8ecBq1R4XLoNbwVeT3QexWTCGbXcJtsjE6KRPjcytCx63GCLA7vH6Q?cluster=devnet) (lost, 0), path-pick (UP · UP) [`2SNcnSo1…`](https://explorer.solana.com/tx/2SNcnSo1HVB6xQT4kJ42fm73fhmGbAL3E83ewPCRAvA9rZNZnYqMFoP9H6fU5iotnuxjkiA3YKAVBsqD5DTMNaME?cluster=devnet) (won, 9.70), move-roulette (BIG JUMP chip) [`3ZhrBwwT…`](https://explorer.solana.com/tx/3ZhrBwwTrvTvL57RuQP4yoXt4Ghjb4vERpipV1hxSRgVAQhQy3uj8kuz4pJg8rwJwvxCXukXw4aAFhj6t1mbF8fX?cluster=devnet) (lost, 0). path-pick and move-roulette each logged one failed `CheckTrade` on the rollup (the app's check losing the race), which the app now ignores. 9 to 10 failed Hydra triggers per trade, 68 in all, all within 4 s of going home. The player kept 0 lamports; the 31.66 test USDC left went back to the bank ([log](chain/evidence/e2e-game-trades-devnet-dec10.log), [trails](chain/evidence/trade-trails-devnet-dec10.txt)) |

## December 5: game trades and venue routing on devnet

| Suite | Command (from `chain/`) | Result |
|---|---|---|
| Game trades on devnet, live program `FQKy8f…` (deployed bytes matched the Nov 29 build, sha256 `51d42597…`) | `source .devnet.env && unset CLASHY_FAUCET && CLASHY_TEST_USDC_FROM=.keys/devnet-deployer.json npx tsx --test --test-concurrency=1 tests/trades.test.ts` | **6/6** ([log](chain/evidence/trades-devnet-dec05.log); the first two attempts in the log failed on test funding: the local faucet key is no longer the mint authority, then the admin's test-USDC bank ran dry, refilled with `scripts/house-to-admin.ts`) |
| Every venue route on devnet (perps only since `258ca51`) | `CLASHY_PHOENIX_RPC=<mainnet> CLASHY_TEST_USDC_FROM=.keys/devnet-deployer.json CLASHY_PHOENIX_SIM_AS=<funded public Phoenix trader> bash scripts/venues-e2e-devnet.sh` | **5/5** ([log](chain/evidence/venues-e2e-devnet-dec05.log); two earlier failed runs kept) |
| Every eligible game's perp legs on a Solana mainnet fork | `CLASHY_GAME_IDS=<id> bash scripts/with-rehearsal-locks.sh chain bash scripts/phoenix-fork/game-rounds.sh --fork-only` | **89/89 games; 145 legs: 141 closed, 4 no position, 0 failed** on Dec 5; after later reruns there are 91 receipts, 147 legs, 142 closed ([docs/GAME-PERPS.md](docs/GAME-PERPS.md)) |
| Unsigned mainnet simulation of every proven open | `CLASHY_PHOENIX_RPC=<mainnet> npx tsx scripts/phoenix-fork/mainnet-sims.ts` | **142/142 OK** (each receipt's `mainnetSimulation`) |

## December 3 round-three fork proofs

| Requested legs | Recorded | Closed with realised P&L | Failed |
|---|---:|---:|---:|
| Historical Phoenix retries | 39 | 15 | 24 |
| Rehearsal plans across 38 games | 94 | 15 | 79 |
| Total | 133 | 30 | 103 |

Each game ran against a fresh Phoenix account snapshot on a local validator. A completed leg has an open signature, an account readback with entry, mark and unrealised P&L, a close signature, zero remaining lots and the realised change in collateral. The retries retain the original receipts in `previousAttempts`. [Per-game receipts](docs/proof/games) · [Append-only run evidence](chain/evidence/game-perps-dec03.log)

Of the 39 retries, 20 opened and then failed to meet the immediate-or-cancel minimum on their reduce-only close. Four band hedges stayed below one tradable lot through the bell. Of the 94 planned legs, 67 hit the same minimum on close and three on open (`OrderIocMinimumNotMet`, Phoenix error 24578). Nine rounded below one base lot before submission. Twelve of the 77 exact legs and three of the 17 approximate legs closed. Big Tech Royale's second window originally expired during setup. A fresh fork reproduced the first window's close rejection and recorded a minimum-fill rejection on the second window's open. Both attempts are in its receipt. [Big Tech Royale](docs/proof/games/big-tech-royale.json)

The current inventory has 142 receipt legs across 86 eligible games, with 38 closed and 104 failed. It includes nine earlier confirmed round trips and the Pacifica Gold Rush quote. Pacifica matches orders off-chain. The separately repeated quote supplied no unsigned Solana order to execute. The 39 historical retries also include Price Is Close, which now sits on the Quiz shelf. [Inventory and proof counts](docs/GAME-PERPS.md) · [Gold Rush](docs/proof/games/gold-rush.json)

The signed capture used a separate local desk ledger (`CLASHY_LOCALNET_RUN_DIR`) with a configurable shred limit (`CLASHY_LOCALNET_LEDGER_SHREDS`). The first desk used 200,000. Subsequent captures used 50,000 to limit disk use. Set `CLASHY_LOCALNET_PRELOAD_PROGRAM=1` on a fresh ledger to load the built Clashy ELF in genesis. Its on-chain bytes matched SHA-256 `51d4259745ec564902bee20a16fb81ce8342f9e9637a5123c087f47773b8df63`. The local desk held 2,000 test USDC. The capture driver creates a device-signed player wallet and a separate Phoenix genesis per game.

The local rollup lacked the 34 native MagicBlock price accounts. On this desk, run `node --import tsx scripts/signed-local-prices.ts` from `chain` with `CLASHY_LOCAL=1`, `CLASHY_SIGNED_STILLS=1` and `CLASHY_CAPTURE_ORACLE_RPC` set to the published devnet rollup in `app/env/devnet.env`. The relay checks account owner, format and publish time, then submits the raw price to the local crank program. The evidence log matches all 34 published mantissas to independent local account reads. The ordinary local crank supplies SPY and GOOGL. [Source and local readbacks](chain/evidence/game-perps-dec03.log)

## December 3 round-two inventory and rerun commands

The Dec 3 inventory covers the 151 games of that day (165 on Dec 9; the 14 added Dec 9 are practice only). It lists 54 with full perp coverage, 32 with partial coverage, 51 Quiz games and 14 additional practice-only games. The 33 multi-leg games count toward full or partial coverage. The seven new engine routes have 94 planned rehearsal legs across 38 games, including five single-leg tap games. [Coverage and per-leg replication](docs/GAME-PERPS.md)

Round one produced nine confirmed opens, mark readbacks and closes. Its other 40 receipts record 35 Phoenix IOC minimum failures, four band deltas below one lot and one Pacifica off-chain quote. The December 3 Pacifica recheck returned a fresh quote and the same execution limit. Its original receipt is in `previousAttempts`. The shared chain lock held by `clashy-base-codex-r2` blocked fresh Phoenix proofs and signed venue stills during this pass. [Observed receipts and capture status](docs/judge/JUDGE-TABLE.md)

From the repository root, with the read-only Phoenix source configured in the environment, run the historical retries and the current game plans separately. The harness creates an independent temporary genesis per game and preserves earlier receipts.

```bash
bash chain/scripts/with-rehearsal-locks.sh chain bash chain/scripts/phoenix-fork/game-rounds.sh --retry-failed
bash chain/scripts/with-rehearsal-locks.sh chain bash chain/scripts/phoenix-fork/game-rounds.sh --plans
```

For signed stills, use the local MagicBlock base and rollup, funded house desk, sponsor and crank. Serve the local Expo export on `127.0.0.1:18964` with `EXPO_PUBLIC_CLASHY_DEV_WALLET=1` and `EXPO_PUBLIC_CLASHY_CAPTURE=1`. Set `work` to a private temporary directory for the Chrome profile. The capture reads the public address through the wallet screen. The browser signs its own profile, Phoenix registration and deposit. The driver records confirmed marked positions, terminal errors and image digests.

```bash
export CLASHY_SIGNED_STILLS=1 CLASHY_CAPTURE_PROFILE="$work/chrome" CLASHY_CAPTURE_ADDRESS_FILE="$work/public-address"
bash chain/scripts/with-rehearsal-locks.sh heavy node chain/scripts/game-stills.mjs --public-wallet
export CLASHY_CAPTURE_WALLET="$(cat "$work/public-address")"
CLASHY_GAME_IDS=coin-clash bash chain/scripts/with-rehearsal-locks.sh chain bash chain/scripts/phoenix-fork/game-rounds.sh --capture
bash chain/scripts/with-rehearsal-locks.sh heavy python3 chain/scripts/game-judge.py --clear-game-feedback
```

Browser measurements at 390 × 844 put the primary actions in view on all eight flagged engines. The last mine tile ended at y=767 and the Tower lane choices ended at y=391. The judging table labels older guest evidence explicitly. All 51 Quiz games and 14 other practice games have fresh before/live captures. All ten screens have 390 px and 1440 px captures. [Judging table and contact sheets](docs/judge/JUDGE-TABLE.md)

Every suite below was re-run on **Nov 26, 2026 (04:38–05:05 UTC)** on a Mac, unless the row says otherwise. The
program, tests and server are unchanged since `a6a7fa9` (later commits change the app, the landing page, the docs, the
proof scripts and `chain/scripts/close-war-trades.ts`, and on Nov 27 seven tagline lines in `web/`, whose build and
lint were re-run then; everything is pushed to GitHub), and the program
binary they ran, `chain/target/deploy/clashy.so`, had sha256 `707e9cb8…`, the build deployed on devnet at the time (the
Nov 29 game-trades upgrade replaced it; today's build and devnet bytes are sha256 `51d42597…`). Raw output is in [`chain/evidence/`](chain/evidence/) (files
ending `-nov26.log`). Per-test detail is in [chain/TESTING.md](chain/TESTING.md).

Nothing on chain is mocked. The on-chain suites run the real Clashy program against MagicBlock's own validator
(`@magicblock-labs/ephemeral-validator` 1.1.1) as the rollup, MagicBlock's delegation program and `vrf-oracle`, on an
Agave 4.5.0-beta.0 test validator that copies devnet's feature set (`chain/scripts/localnet.sh`, started fresh with
`CLASHY_RESET=1`). Prices are live: MagicBlock oracle accounts or Coinbase through the crank. The one staged value is
the 50x liquidation test's price drop, written on chain with the crank key. Every test player holds USDC and 0 SOL;
the sponsor pays all fees and rent.

## Venue routing and Jupiter Perps (Dec 3, 2026)

The Mac ran five suites against live venue APIs. **32 passed, 26 skipped, 0 failed**.
The RPC-dependent cases below need the VPS environment with `CLASHY_PHOENIX_RPC`.
[Complete test output](chain/evidence/venues-dec03.log)

| Suite in `chain/tests/` | Passed | Skipped | What the run established |
|---|---:|---:|---|
| `jupiter-perps-live.test.ts` | 18 | 19 | SOL, ETH and BTC, both sides. Six opens, six sized reductions and six full closes built for public wallets. All opens and full closes verified Jupiter's existing signature. Three sized reductions produced an owner-only keeper request. The 18 transaction simulations and the player-router integration need the VPS. |
| `venue-live.test.ts` | 1 | 3 | Pacifica quoted both sides of 25 USD WIF on its live book. The Phoenix round trip, Jupiter spot round trip and Jupiter Prediction order need the VPS. |
| `venues-route.test.ts` | 8 | 0 | The Jupiter override preserved collateral sizing on all three assets. The live Phoenix SOL book accepted the ordinary sizes on each side and routed oversized calls to Jupiter. The 36-market rules also passed. |
| `phoenix-hedge.test.ts` | 5 | 0 | Phoenix market lookup, sizing and conversion to lots passed against live market data. |
| `real-router.test.ts` | 0 | 4 | The existing Phoenix player-order checks need the VPS and a funded public Phoenix trader. Their earlier result is [4/4 on Nov 30](chain/evidence/real-router-mainnet-nov30.log). |

Reproduce from `chain/`. `CLASHY_JUPITER_PERPS_SIM_AS` below is a funded **public address**. The test finds separate
holders with existing positions for close simulations. Phoenix simulation needs `CLASHY_PHOENIX_SIM_AS` set to a
funded public Phoenix trader flat on SOL. `CLASHY_USDC_SIM_AS` can override the public USDC actor for spot and Prediction.

```sh
CLASHY_JUPITER_PERPS_SIM_AS=9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM \
CLASHY_PACIFICA_API=https://api.pacifica.fi \
node --import tsx --test --test-concurrency=1 --test-reporter=spec \
  tests/jupiter-perps-live.test.ts tests/venue-live.test.ts tests/venues-route.test.ts \
  tests/phoenix-hedge.test.ts tests/real-router.test.ts
```

The first build run exposed three owner-only partial decreases. A subsequent run found Jupiter could return a newer
blockhash in its metadata than the one it signed. The final run checked both transaction shapes and kept the original
transaction blockhash. On the VPS, simulations use `sigVerify: false` with the original message. No execute call or
mainnet spend occurred during the Dec 3 run.

The existing fork runner clones Phoenix and Flight accounts. Jupiter's instant fills need a relay signature bound to
the mainnet message. The owner-only reduction creates a request that requires a separate keeper fill. The Phoenix fork
provides neither service. No validator was started for this run. The existing [Phoenix and Flight fork proof](docs/proof/phoenix-fork.json)
records 9/9 steps. The [hosted venue run](chain/evidence/venues-e2e-hosted-nov29.log) records 5/5 earlier routes.
The Dec 3 docs build and internal link check passed for 58 pages with zero broken targets (`docs-site/`, built
locally; it is not hosted).

## Game trades (Nov 27, 2026, commits 08eae34..c508321)
Each mini-game round's call as a real position (design: [docs/GAME-TRADES.md](docs/GAME-TRADES.md)).

| Suite | Command | Tests | Nov 27 result | Log |
|---|---|---|---|---|
| Program unit tests, now with trade pricing and payouts (normal table, volatility scaling, odds and the 5–95% refusal, perp payout and fee, prediction outcomes) and the raw read of a real MagicBlock oracle account | `cd chain && cargo test -p clashy --lib` | 19 (13 before + 6 new) | 19 pass | `chain/evidence/unit-nov27-trades.log` |
| App pricing mirror: the same cases as the program, plus market mapping (kBONK→BONK, GOLD→XAU), raw-price scaling and quote refusals | `cd app && node --test --experimental-strip-types tests/trade-call.test.ts` | 5 | 5 pass | `chain/evidence/app-trade-call-nov27.log` |
| App type check (all engines now pass their call to `begin`; 33 engines on Dec 9) | `cd app && npx tsc --noEmit -p .` | type check | clean (exit 0) | `chain/evidence/app-tsc-nov27.log` |
| Game trades on chain: a 10x perp with exact P&L, fee and balances; an ends-above prediction at 1.94x; a band priced from volatility; refusals; no early cancel; the admin house withdrawal (refused for others and above the balance) | `cd chain && npx tsx --test --test-concurrency=1 tests/trades.test.ts` | 6 | **6 pass on devnet (Nov 29, after the upgrade)** and 6 pass on the local stack | `chain/evidence/trades-devnet-nov29.log`, `chain/evidence/trades-local-nov29.log`, `docs/proof/devnet-trades-nov29.json` |
| Mainnet readiness, read-only: program id free; MagicBlock delegation, VRF and session-key programs; VRF base queue served; mainnet-tee and regional rollup identities; all 34 oracle markets updating on mainnet-tee | `cd chain && npx tsx scripts/mainnet-check.ts` | 13 | **13 pass (Nov 29)** | `docs/proof/mainnet-checks.json` |
| Mainnet deploy rehearsal: the exact deploy command on a local validator cloning mainnet (delegation and VRF programs, VRF queue, oracle accounts, USDC), with mainnet rules (VRF required, USDC moved by transfer, never minted) | `cd chain && bash scripts/mainnet-deploy.sh --dry-run` | 7 steps | **pass (Nov 29)**: deploy, config, oracle coins, keeper and escrow, desk with 36 markets, 100 USDC house, record | `chain/evidence/mainnet-dryrun-nov29.log`, `docs/proof/mainnet-dryrun.json` |
| Phoenix hedge sizing against Phoenix's live market list (no mocks): which desk markets Phoenix lists (32/36), perps at stake x leverage, yes/no calls by their delta with the 10x-payout cap, inside calls and unlisted markets refused with the reason, sizes in whole lots on the live mark | `cd chain && npx tsx --test tests/phoenix-hedge.test.ts` | 5 | **5 pass (Nov 29)** | run output in the commit `030ce18` message |
| Phoenix on mainnet, simulated (signatures off, nothing sent): register the house trader, deposit 50 USDC, the hedge of seven real game-trade shapes opened and closed in one transaction each, withdraw | `cd chain && CLASHY_PHOENIX_RPC=<mainnet> npx tsx scripts/phoenix-sim.ts` | 10 (+2 skipped by design: gold is isolated-only, an inside call has no direction) | **10/10 OK (Nov 29, 07:4x UTC)** | `chain/evidence/phoenix-sim-nov29.log`, `docs/proof/phoenix-sim.json` |
| Phoenix hedge end to end on the local MagicBlock stack: the 6 game-trade tests run while the hedger (simulate mode) watches; each live trade's Phoenix order is opened and closed in simulation on mainnet | `cd chain && CLASHY_PHOENIX_RPC=<mainnet> bash scripts/phoenix-e2e-local.sh` | 6 trade tests + 3 hedges | **6/6 pass; 2 hedges opened and closed (10x SOL perp -> SOL long 70 lots, reduce-only close; "above" no -> SOL short 137 lots), 1 inside call skipped by design, 0 failed (Nov 29, 07:55 UTC)** | `chain/evidence/phoenix-e2e-local-nov29.log`, `docs/proof/phoenix-hedger-local.json` |
| Phoenix on a **local mainnet fork**: register the house trader, deposit 50 USDC, buy the hedge of a 10x SOL game trade (69 lots), close it reduce-only; then **Flight builder codes**: register Clashy as a builder (5 bps), register a player, deposit, buy and close through Flight; Clashy's fee account grows by the builder fee on each fill. All real transactions | `cd chain && CLASHY_PHOENIX_RPC=<mainnet> bash scripts/phoenix-fork/run.sh` | 9 | **9/9 OK (Nov 30)**: builder fee +24,814 and +24,793 quote lots ($0.0248 each) on a $49.61 order = 5.0 bps | `chain/evidence/phoenix-fork-flight-nov30.log`, `docs/proof/phoenix-fork.json` (Nov 29 run: 4/4, `phoenix-fork-nov29.log`) |
| Venue router against Phoenix's live markets: perps to Phoenix, meme longs to Jupiter spot, 5/15-minute "BTC/ETH above its start" calls (started on the window) to Jupiter Prediction, the rest to paper with the reason; 34/36 markets reach a real venue | `cd chain && npx tsx --test tests/venues-route.test.ts` | 6 | **6 pass (Nov 29)**: every desk market reaches a real venue for a 5x perp, long and short (36/36) | commit `adc4839` |
| Jupiter on mainnet, simulated: WIF, TRUMP, PENGU, USELESS spot hedges bought and sold back in one transaction each; a 5 USDC "Up" order in the live BTC Up/Down round | `cd chain && CLASHY_PHOENIX_RPC=<mainnet> npx tsx scripts/venues-sim.ts` | 12 | **12/12 OK (Nov 29)**, now with Pacifica's live-book pricing (meme shorts, gold, silver) and its testnet signature check | `chain/evidence/venues-sim-nov29.log`, `docs/proof/venues-sim.json` |
| **Every route end to end on devnet:** real game trades on Solana devnet + MagicBlock's TEE rollup while the hedger routes each one (orders in mainnet simulation; Pacifica priced on its live book) | `cd chain && CLASHY_PHOENIX_RPC=<mainnet> bash scripts/venues-e2e-devnet.sh` | 6 cases | **all pass (Nov 29, runs 09:30–09:58 UTC)**: SOL 10x long -> Phoenix 71 lots, closed reduce-only; WIF 5x long -> Jupiter spot 25 USD, bought and sold back; WIF 5x short -> Pacifica 189 WIF, closed; BTC band call -> Phoenix dynamic delta (0 -> -13 -> 0 lots, both rebalances OK); a 5-minute "BTC above its start" started on the 09:40 window -> Jupiter Prediction 9.7 Up shares. Earlier runs' failures (a devnet transaction expiry, a WIF slippage now retried) are kept in the log | `chain/evidence/venues-e2e-devnet-nov29.log`, `docs/proof/venues-e2e-devnet.json` |
| **Every route through the hosted stack:** the same game trades on devnet + the TEE rollup, routed by the hedger running on the VPS (simulate mode on mainnet) while the hosted crank runs | `CLASHY_PHOENIX_STATUS=https://clashy-phoenix.201-18-198-162.sslip.io node --test .phoenix-run/venues-e2e.test.mjs` | 5 routes | **all pass (Nov 29, 22:08–22:25 UTC)**: SOL 10x long -> Phoenix 70 lots, closed; WIF 5x long -> Jupiter spot 25 USD, sold back; WIF short -> Pacifica 185 WIF, closed; BTC band call -> Phoenix dynamic delta, 2 rebalances OK; BTC 5-minute "above its start" -> Jupiter Prediction 9.7 Up shares (5.04 USDC). Two earlier prediction runs failed before any order (a devnet setup expiry; then the hosted crank correctly cancelled a trade the test left unstarted past 120 s, so the test now opens it a minute before the window); both are kept in the log | `chain/evidence/venues-e2e-hosted-nov29.log` |
| **Duel legs through the hosted stack:** a cranked devnet duel on the TEE rollup; the hosted hedger routes each side as that player's own venue order (simulated on mainnet) | `CLASHY_TEST_USDC_FROM=.keys/devnet-deployer.json npx tsx --test --test-name-pattern="a cranked duel finishes" tests/magicblock.test.ts` while the VPS hedger runs; then `GET /duel/<duel>` | 2 legs | **both legs opened and closed (Nov 30)**: a BTC duel, creator long 10x and joiner short 10x, each went to Phoenix BTC-PERP (8 lots, about 47.6 USD, simulated OK) when the duel went live and closed at the finish; the duel settled on Solana by its Magic Action (clashy.fun/ko/HTr6TM… serves the result). The suite's last check, MagicBlock's crank cancelling itself within 30 s, timed out on devnet and is kept in the log | `chain/evidence/duel-legs-hosted-nov30.log` |
| App end to end: one game per mapped engine on devnet, checking the trade on chain | `cd chain && npx tsx scripts/e2e-game-trades.ts` | 13 games | run Dec 10 on the round-3 program: 12/13 pass, target-tap practice only (4.8% odds); see "December 10: devnet end to end after the round-3 upgrade" above | `chain/evidence/e2e-game-trades-dec10-r3-run2.log` |

## Nov 26 full local run (historical)

**56 tests in 10 suites, 56 pass, 0 fail** (Nov 26, 2026). Since then the unit tests grew to 19 and the social server
tests to 9 (the Dec 9 table above); CI is described there.

| Suite | Command (from `chain/` unless noted) | Tests | Nov 26 result | Log |
|---|---|---|---|---|
| Program unit tests (math, chest shares, price scaling, a real MagicBlock oracle account) | `cargo test -p clashy --lib` | 13 | 13 pass | `unit-nov26.log` |
| MagicBlock: cranks, keeper, Magic Actions, private picks, keeper abuse | `npx tsx --test --test-concurrency=1 tests/magicblock.test.ts` | 4 | 4 pass | `suite-magicblock-nov26.log` |
| End to end: duel, challenge board, VRF, clans and wars, Royale | `npx tsx --test --test-concurrency=1 tests/clashy.test.ts` | 5 | 5 pass | `suite-clashy-nov26.log` |
| Perps: 25x vs 25x, 50x liquidation, leverage cap | `npx tsx --test --test-concurrency=1 tests/perps.test.ts` | 3 | 3 pass | `suite-perps-nov26.log` |
| Names, limits, Stash, calls and chat, squads | `npx tsx --test --test-concurrency=1 tests/brief.test.ts` | 9 | 9 pass | `suite-brief-nov26.log` |
| Void: a live duel nobody finishes refunds both stakes | `npx tsx --test tests/void.test.ts` | 1 | 1 pass | `suite-void-nov26.log` |
| Sponsor relay: refusals, withdrawals, forged Privy token, a real 0-SOL sponsored `init_player` | `npx tsx --test tests/sponsor.test.ts` | 5 | 5 pass | `suite-sponsor-nov26.log` |
| Practice clash vs Clashy Bot (rules + live rollup feeds) | `npx tsx scripts/crank.ts`, then `npx tsx --test tests/practice-clash.test.ts` | 5 | 5 pass | `suite-practice-nov26.log` |
| Practice order-book perps on live Phoenix and Pacifica books | `npx tsx scripts/sponsor.ts`, then `npx tsx --test tests/markets.test.ts` | 7 | 7 pass | `suite-markets-nov26.log` |
| Social server (DMs, follows, archive), SQLite | `cd server && npm test` | 4 | 4 pass | `social-nov26.log` |
| Website (the old `web/` landing, removed Dec 9) | `cd web && npm run build && npm run lint` | build + lint | both clean (re-run Nov 27 10:39 UTC at `18c5f93`, after the tagline edit) | not stored |

What the Nov 26 run printed (from the logs):
- **Cranked duel (local):** ETH, settled by the Magic Action 30.8 s after the start, keeper ticks 0 → 31, and the
  finishing tick cancelled its crank with no failed tick after it.
- **Cranked Royale:** SOL, 3 rounds, lives 1/0/0, the survivor was paid 5.82 USDC, nobody resolved or settled by hand.
- **Private duel:** ETH, 25x long vs 25x short; picks stayed private until the start. The local validator is not a
  TEE, so here only the permission account is checked; the A-reads-A, B-reads-nothing check needs the devnet TEE
  (passed Nov 25, `devnet-private.log`, `devnet-mb-cancel.log`).
- **VRF:** SOL rolled in 1,095 ms by MagicBlock's `vrf-oracle` on their local test queue.
- **Duel:** BTC, joiner won, USDC 95 / 104.7, ratings 984 / 1016. **Royale:** one survivor took 5.82 USDC.
- **Clan:** long SOL 5x closed at -0.0175 USDC; a member cashed out exactly 8.333333 USDC (10 of 30 shares of a
  25 USDC chest).
- **Liquidation:** BTC dropped 2.5% (staged), the 50x long was knocked out and the 10x short was paid 9.7 USDC (the pot
  minus the 3% rake). In the 25x vs 25x clash SOL did not move (`pnl 0,0`, a dead heat), so its "P&L is 25x the move" check compared 0 to 0 and
  the multiplier was not exercised on Nov 26. In the Nov 25 run (`suite-perps.log`) BTC moved 1.79 bp and both sides
  scored ±44 bp, 25x the move.
- **Stash fee:** buy 0.05 USDC, sell 0.024865 USDC, both to the treasury.
- **Stash stock buy:** NVIDIA bought through Orca and half sold back, on the local stack against a mainnet snapshot of
  the five xStock Whirlpool pools (`chain/scripts/localnet.sh`); devnet has no xStock pool.
- **Relay:** a wallet with 100 USDC and 0 SOL created its player account through the relay.

**Through the app on devnet (Nov 27):** a private SOL duel (101 transactions, 89 on the rollup, 61 crank ticks) and a
3-player Royale (112, 100 on the rollup, 21 session-key calls), then on iOS Simulators by fresh device test wallets an
earlier private BTC duel (94, 82 on the rollup; not in the current film) and a squad war (19 Solana transactions), and
the demo film's games, played in the Clashy web app (devnet build) on the iOS home screen: a private SOL duel (96, 86
on the rollup, 61 crank ticks, 2 `LockPickSession`; Ben was paid 9.70 USDC, net +4.70 on a 5 USDC stake) and a squad
war and rematch (27 Solana transactions: the first war (13) and the rematch (14, 10:38:01–10:41:03 UTC)). Trails:
`chain/evidence/devnet-proof-nov27-duel.txt`, `-royale.txt`, `-ios-duel.txt`, `-ios-squad-war.txt`, `-ios-duel2.txt`,
`-ios-squad-rematch.txt`. These are recorded runs, not test suites.

**Through the web app on devnet (Nov 26, the film's games):** a private ETH duel (99 transactions, 89 on the rollup),
a 3-player Royale (93, 84 on the rollup) and a squad war (18 Solana transactions, none failed), each played by device
wallets with 0 SOL; trails and every failed transaction explained in `chain/evidence/devnet-proof-nov26.md`. The Nov 25
in-app duel (100 transactions, 88 on the rollup) is in `chain/evidence/devnet-proof.txt`.

## Not re-run on Nov 26

| Suite | Why | Last result |
|---|---|---|
| The same MagicBlock suite on the devnet TEE rollup | It spends devnet SOL and test USDC; this run was read-only on devnet | 4/4 pass in one run on Nov 25 after upgrade `3LJSPdfk…` (`chain/evidence/devnet-mb-cancel.log`) |
| The other suites on devnet | Same reason | Nov 22, on the first program and devnet-as: each passed in at least one run, several after reruns; the 0-SOL sponsored-player test failed there because it needs a real Privy sign-in (`devnet-test-*.log`) |
| Mainnet-fork Phoenix trade | Needs the mainnet fork (`scripts/forknet.sh`) | Sold 1 SOL for 54.660103 USDC, the book expected 54.660103 (Nov 18; not stored in the repo) |
| App lint and type check | Another session had uncommitted app changes in progress, so a run would not test the committed app | Not recorded then; the type check is in CI since Dec 9 |

## No automated tests

- **The app's screens have no UI or end-to-end tests.** `app/tests/` (21 tests) covers the game pools and catalog,
  trade-call pricing, trade cards and the phone-wallet sign-in, not the screens. The Nov 27 app changes (the price chart on the pick screen, the tie line, the Clash
  again fix, the Royale round line, Tap Grid full screen, Draw the Line, the Web Crypto polyfill) are covered only by
  the Nov 27 devnet trails and the demo film. The tie rule itself is the program's (`finish_duel`), and the suites
  above have settled dead heats (`suite-perps-nov26.log`: `winner 3`).
- **The 165 practice games** have no per-game test (the catalog test checks every game can deal the lineup it asks for). `practice-clash.test.ts` covers the practice clash rules and the
  live feeds; `markets.test.ts` covers the live order books.
- **`chain/scripts/close-war-trades.ts`** has no test and no stored run log. The program rule it relies on (any closer
  after the war window, `close_position`) is not covered by a test either; the attack test only checks that a
  non-captain cannot close before the window ends.

## Devnet live check (read-only)

`npx tsx scripts/devnet-livecheck.ts` (from `chain/`) reads the deployed program, config, keeper, prices, VRF queue
and balances without loading any key. Its Nov 26 04:36 UTC result is in [docs/NICK.md](docs/NICK.md#devnet-live-check); the
Dec 9 result (22 PASS, no FAIL) is in the table at the top.
