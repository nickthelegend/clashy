# Upgrading the devnet program (rounds 2 to 6)

The exact steps to move devnet's Clashy program (`FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS`) to the round-2 audit
build (docs/AUDIT.md, "Dec 9 round 2"). The program, the hosted crank and relay, and the web app must move together
(docs/DEPLOY-RUNBOOK.md section 2). Nothing here has been run on devnet. Key files are named by path and never opened or
printed. Measured on Dec 9 2026.

## Round 6 upgrade (Dec 23, program `239693f`)

**Done on Dec 23:** upgraded at slot <!-- n:devnet-slot -->536,200,799<!-- /n --> (10:54 UTC, [tx](https://explorer.solana.com/tx/2oFs272LqaAoWfAAdwv32uBxzsLfdbNBeQefXAbiybzeRem1Rocxu2Tj6E5HmpNXv6o3sQ7G3YV46kejqPwapVGD?cluster=devnet)), the same way as round 5 (Agave 4.5 CLI, no extend).
The gate was run first: `scripts/onchain-green.sh` green on `92c5130`, whose `chain/` is this one ([run](https://github.com/KristenAB/clashy/actions/runs/51302250447)). Program data is
now <!-- n:devnet-data-length -->1,911,000<!-- /n --> bytes, the executable hash `<!-- n:devnet-exec-sha256 -->6dfe4089<!-- /n -->…`, no buffer is left over, and the deployer paid 0.072 SOL net (11.1606 to 11.0890).
Tag `<!-- n:devnet-tag -->v2.5.0-devnet<!-- /n -->` is the security.txt `source_release`.

Section 3's admin steps were already in force and only read back: guard yes, rake 0 bps, squad rules 259200 s and 86400 s,
nothing due. No migration: round 6 changes no account layout. `devnet-livecheck.ts`: 22 PASS, no FAIL.

## Round 5 upgrade (Dec 10, program `11e83ec`)

The round-5 build (docs/AUDIT.md, "Dec 10 round 5") goes on devnet the same way (sections 0–2: `build-v3.sh`, Agave 4.5
CLI, no extend: SIMD-0433 lets `Upgrade` grow the program data). **Done on Dec 10:** upgraded at slot 531,542,835 (12:29 UTC, [tx](https://explorer.solana.com/tx/5WXJJ6dnYbWaHsd3QvS7yKfpi7iyzRVYSr2i4NEKtpz6jRuSeptpVBgg6nDkdXQcbwmyEPLmc3hocVTTnQNgSZX3?cluster=devnet)), program data now 1,886,936 bytes, no buffer left over; the 40 old-layout squad records migrated right after (7 transactions, rent payer the sponsor); the deployer (also the admin) paid 0.149 SOL net for both (11.8045 → 11.6552 SOL: the larger program data's rent, about 0.14 SOL, the records' extra rent and fees); `verify-build.sh` reports MATCH (executable hash `dd6c4c34…`) and the live check 22/22 PASS. Tag `v2.4.0-devnet` (annotated, on `11e83ec`) is the security.txt `source_release`; it must be pushed with the commits.

**Before the upgrade:** devnet had no live war, no open squad position and one open proposal; the one declared war
(`2hhvFW…`, the e2e war `h7afdg`, notice until Dec 11 07:04:30 UTC, 2+2 tickets) was declared on the round-3 program,
so its squad A has no `war` set; `accept_war` takes it as before.

**Size:** the v3 build is 1,886,936 bytes, 54,304 more than round 4 (1,832,632).

**Account layout (changed):** `Proposal`, `Vote` and `ClanPosition` end with a 32-byte `rent_payer`. Records made
before this build are 32 bytes short: the program and the new IDL can't read them (Anchor's `.all()` fails on the
whole list), so the migration runs **right after the upgrade**, before anything else. The old app and relay still read
grown records (Anchor ignores trailing bytes).

**Right after the upgrade, in this order:**
1. **Migrate the squad records** (admin key; about 0.00022 SOL of extra rent a record, paid by the admin):
   ```bash
   source .devnet.env && CLASHY_ROLE=admin npx tsx scripts/migrate-records.ts           # dry run: lists them
   source .devnet.env && CLASHY_ROLE=admin npx tsx scripts/migrate-records.ts --send    # grows them, 6 per transaction
   ```
   Rehearsed on a local stack that started from devnet's round-4 bytes with old-layout records (a proposal executed and
   one open, their votes, a closed position): after the upgrade and the migration every record read with the new
   layout, a migrated vote of the executed proposal closed with its rent to the sponsor, and the open one's close was
   refused (`VotingOpen`).
2. **Crank** (VPS): redeploy with this commit's `chain/scripts/crank.ts` and `war-bells.ts`. Only the crank key prices
   a war trade's entry (`mark_war_entries`, a push published 1–10 s after the execution) and marks the bell
   (`mark_war_bell`, in slices of 8). The round-4 crank still marks war positions at the bell with `close_position`
   (still accepted), but it never prices entries, so until the redeploy every war trade closes flat (P&L 0). By hand,
   with the crank key: `scripts/close-war-trades.ts <squad>` at the bell; the e2e driver prices its own entries.
3. **Web app and landing**: deploy from this commit (`app/src/app/onchain-clan.tsx`: war votes carry the pool, war
   executes carry the squad's open positions and two yes votes, the war card lists ticket holders). The old app's war
   votes are refused (`NoQuorum`, no pool) and its war executes too (`WarPositionsList`/`NeedTwoVoters`); chest trades
   are unchanged. The relay needs no change (the new crank and admin instructions aren't player instructions, so it
   never sponsors them).
4. Check: `npx tsx scripts/devnet-livecheck.ts` (all PASS) and `bash scripts/verify-build.sh
   FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS` (MATCH).

## Round 4 upgrade (Dec 10, program `5a4d50f`)

The round-4 build (docs/AUDIT.md, "Dec 10 round 4") goes on devnet the same way (sections 0–2: `build-v3.sh`, Agave 4.5
CLI). **Done on Dec 10:** upgraded at slot 531,498,255 (09:30 UTC, [tx](https://explorer.solana.com/tx/5P9hRKoS4XCHtEv38GzVR4fzJ1dFqajxB1iMtE5YNcY6WndTwtxt4wBURJD4b85UPU8vrgt5sBppp4BkzmR2o6Rd?cluster=devnet)), program data then 1,832,632 bytes, no buffer left over, the deployer paid 0.0574 SOL net (the larger program data's rent, 0.0482 SOL, plus fees); `verify-build.sh` reports MATCH (executable hash `2190dfc1…`) and the live check 22/22 PASS. Tag `v2.3.0-devnet` (annotated, on `5a4d50f`) is the security.txt `source_release`; it must be pushed with the commits.

**Before the upgrade:** devnet had no live war and no open squad position; the one declared war (`2hhvFW…`, the e2e war
`h7afdg`, notice until Dec 11 07:04:30 UTC, 2+2 tickets) runs on unchanged (no layout change: its roster closes at the
end of its notice, when it can be accepted, as before). Duels, Royales and game trades in flight are unaffected (only
Royale calls now close 2 s before each bell).

**Size:** the v3 build is 1,832,632 bytes, 18,712 more than round 3 (1,813,920). As in round 3, SIMD-0433 lets `Upgrade` grow the program data itself: no `extend`. The buffer's rent (4.72 SOL for 1,832,669 bytes) came back at the upgrade.

**Account layout:** no change. A war trade is a `Proposal` with status 3; the war context goes in as remaining
accounts. `set_feed_band` takes the coin's rollup feed as one more account (`scripts/set-bands.ts` passes it).

**Right after the upgrade, in this order:**
1. **Crank** (VPS): redeploy with this commit's `chain/scripts/crank.ts`. Only the crank key may mark a war position,
   at a base price published within 10 s after the war's end and no later than 120 s after it; the new crank does it
   by itself (`warBells`: one base push after the end, every open position marked, then `settle_war`, or `void_war`
   past the window). Until it is redeployed, `npx tsx scripts/close-war-trades.ts <squad>` with the crank key marks a
   squad's positions by hand inside that window.
2. **Relay** (VPS): redeploy with `chain/scripts/sponsor.ts` and `relay-guard.ts` (R4-4: sponsor-only steps bound to
   the signed-in wallet, the 1,000 µlamport CU price cap).
3. **Web app and landing**: deploy from this commit (`app/src/app/onchain-clan.tsx` sends the war and ticket with war
   trades and with taking a ticket back; the old app's war-time propose and vote are refused with `NoTicket`, and its
   ticket withdrawals before a war with `EnlistClosed`). The IDL copies changed only in errors, docs and the
   `set_feed_band` account list.
4. Check: `npx tsx scripts/devnet-livecheck.ts` (all PASS) and `bash scripts/verify-build.sh
   FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS` (MATCH).

## Round 3 upgrade (Dec 10, program `b0660eb`)

The round-3 build (docs/AUDIT.md, "Dec 10 round 3") goes on devnet the same way as round 2 (sections 0–2: `build-v3.sh`,
Agave 4.5 CLI, no extend). **Done on Dec 10:** upgraded at slot 531,454,631 (06:36 UTC, [tx](https://explorer.solana.com/tx/4ng3dUwMbc7one5thxaC8jD3Sh8ooW7QLpSBVfqSmzJCNUfpWfZJW7rXS8xcDvmFzi7r1QsFvVkZbVRgea5ctFtW?cluster=devnet)), program data now 1,813,920 bytes, no buffer left over, the deployer paid 0.286 SOL net (the larger program data's rent plus fees); `verify-build.sh` reports MATCH and the live check 22/22 PASS. Rehearsed first on a local 2.1.1 stack from devnet's own bytes (docs/AUDIT.md, round 3 runs).

**Before the upgrade:** settle or cancel every war that is live or declared with the old program, so no pre-round-3
war has to run on the legacy path. On Dec 10 devnet had one live war (`CeWQUB…`, ended in November, no open positions);
it was settled with the old program ([tx](https://explorer.solana.com/tx/3i3yiTBeM4izitqHYPWePeBN4fQHuFSZ8xnS2PZNZuEFvvidExLQnRcMjDLhSM313hMouzA8YZzRJ5Rn8YqPCese?cluster=devnet), a tie,
both stakes back). All 4 devnet wars are settled. The legacy path stays in the program anyway (a war with no pool keeps
the old escrow).

**Size:** the v3 build is 1,813,920 bytes, 107,664 bytes more than the round-2 build devnet ran (1,706,256). SIMD-0433
lets `Upgrade` grow the program data itself, so there is still no `extend`. Rent for 1,813,957 bytes of buffer:
4.671268875 SOL (returned at the upgrade).

**Account layout:** no live account changes. New PDAs: `WarPool` `["wpool", war]`, `WarTicket` `["wticket", war,
wallet]`, `FeedBand` `["band", coin]`. Nothing to migrate.

**Right after the upgrade, in this order:**
1. **Crank** (VPS): redeploy with this commit's `chain/scripts/crank.ts`, `chain/scripts/apply-due.ts` and
   `chain/tests/common.ts`. The new crank passes each coin's `FeedBand` account with every push and clamps to it. An
   old crank still works (a push without the band account gets the default band, 25 bps/s and 3%), but its own clamp is
   1%/s, so on a fast move its pushes fail with `PriceJump` until it is redeployed. `check_duel`, `resolve_round` and
   `check_trade` are now the crank key's alone; the old crank already sends them as the crank, but only 10 s after a
   bell (its backup delay), which is past the new bell window, so its backup can only void. On devnet every game is
   cranked (the keeper exists), so the scheduled ticks set entries and score bells either way.
2. **Relay** (VPS): redeploy with `chain/scripts/sponsor.ts`, `relay-guard.ts` and `geo-gate.ts`. Without it players
   can't `enlist_war` or `claim_war` through the relay.
3. **Web app and landing**: deploy from this commit's IDL (`app/src/chain/idl.json`, `landing/api/_idl.json`). An old
   app's `declare_war` / `accept_war` account lists no longer match.
4. **Price bands** (optional; the default already applies): `CLASHY_BASE=https://rpc.magicblock.app/devnet
   CLASHY_AUTHORITY=.keys/devnet-deployer.json CLASHY_ROLE=admin npx tsx scripts/set-bands.ts --dry-run`, then without
   `--dry-run`. Every coin's feed is already live on devnet, so **any band looser than the default is queued behind the
   2-day guard** and applies on Dec 12 about 06:38 UTC (queued Dec 10 06:38 UTC for SOL 28, BTC 29, ETH 28 bps/s, cap 300; the stocks keep the default) at the earliest (`scripts/apply-due.ts`, or the crank's once-a-minute sweep).
   Until then every coin runs at the default band.
5. Check: `npx tsx scripts/devnet-livecheck.ts` (all PASS) and `bash scripts/verify-build.sh
   FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS` (MATCH).

**State already on chain:** trades, duels and Royales live at the moment of the upgrade finish on their scheduled ticks
as before; one started but not yet priced can't exist (the old build priced at the start). Vote locks and captaincy
records from before the upgrade can be closed once due (`close_vote_lock`, `close_squad_term`); the crank sweeps vote
locks.

.

## 0. Devnet only takes SBPF v3 programs now

Devnet activated `disable_sbpf_v0_v1_v2_deployment` (SIMD-0500, feature `B8JJXCy5amZyWG9r7EnUYLwzXSXTxG7GZ1qZ1qggo83g`)
at slot 528,768,000. That was after the last devnet deploy (slot 527,528,893), and devnet now runs Agave 4.5.0-rc.1.
Since then a program can only be deployed or upgraded with an **SBPF v3** build. Programs already deployed keep running.
Check the feature yourself (a read):

```bash
curl -s https://api.devnet.solana.com -X POST -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getAccountInfo","params":["B8JJXCy5amZyWG9r7EnUYLwzXSXTxG7GZ1qZ1qggo83g",{"encoding":"base64"}]}'
```

`anchor build` (platform-tools v1.52, `cargo-build-sbf` 3.1.11) still makes an SBPF v0 ELF (`e_flags` 0), and v1.52 has
no SBPF v3 standard library (`cargo build-sbf --arch v3` fails with `can't find crate for std`). The devnet artifact
comes from **`scripts/build-v3.sh`** instead (Dec 10):

| Piece | Version | Where |
|---|---|---|
| `cargo-build-sbf` | **4.5.0** (crates.io; Agave 4.5's own `cargo-build-sbf` wrapper installs exactly this) | `/Volumes/Extreme SSD/dev-cache/solana-sbf/cargo-build-sbf-4.5.0/bin` |
| platform-tools | **v1.56** (Rust 1.89.0, the same rustc as v1.52; v1.53 is the first with SBPF v3 and v1.56 has the v3 fixes `cargo-build-sbf`'s README recommends) | `SOLANA_PLATFORM_TOOLS_DIR=/Volumes/Extreme SSD/dev-cache/solana-sbf/platform-tools` |
| Crates | unchanged: Anchor 0.32.1, `ephemeral-rollups-sdk` 0.18.0, `session-keys` 3.1.1, `solana-define-syscall` ≥ 2.3.0 already in the lock | |
| Solana CLI for the upgrade | **Agave 4.5.0-rc.1** (devnet's version; 4.x is required for v3) | `/Volumes/Extreme SSD/dev-cache/agave-4.5.0-rc.1/solana-release/bin` |

`cargo-build-sbf` 4.5.0 defaults to `--arch v3` and platform-tools v1.57 (Rust 1.95); the script pins v1.56 so the
compiler doesn't move. It needs rustc ≥ 1.97.1 to compile itself (`cargo +1.99.0 install cargo-build-sbf@4.5.0 --locked
--root …`; the script does this on a fresh machine with `CLASHY_HOST_RUST`). Nothing goes on the boot disk: the
toolchains are on the SSD, and the program builds into `chain/target`. `anchor build` is unchanged and still makes the
IDL, the TypeScript types and the v0 `target/deploy/clashy.so` (byte-identical to before).

`~/.cache/solana/v2.3.2` is not a toolchain: it holds Criterion (the C test framework `cargo-build-sbf` fetches for C
programs), 744 KB, unrelated to this build.

## 1. Build

```bash
cd chain
anchor build                                    # IDL + types (and the v0 .so the local stack has always run)
cmp target/idl/clashy.json ../app/src/chain/idl.json && cmp target/types/clashy.ts ../app/src/chain/idl-types.ts
bash scripts/build-v3.sh                        # the devnet artifact: target/deploy-v3/clashy.so, checks e_flags = 3
solana program show FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS -u devnet   # Data Length: <!-- n:devnet-data-length -->1,911,000<!-- /n --> since the round-5 upgrade (Dec 10; chain/deployed/devnet.json)
```

On `b6cc171`'s program source: **1,706,256 bytes**, `e_flags` 3, sha256
`c507d4321fe010877701bcbe8284122f769a974dd484dfc9be93b0417ecd4e65`. The v3 build is smaller than the v0 one
(2,026,112 bytes) and smaller than what devnet held before it (1,805,240; 1,813,920 since the round-3 upgrade).

## 2. Upgrade (no extend)

**No `solana program extend`.** The v3 build is 98,984 bytes smaller than devnet's program data. On top of that, devnet
has SIMD-0433 active (`EhisBfVtGvEA8bVCVN5VMaYEaX6iTfoUrmcDi8LY7Kxy`, slot 528,336,000): `Upgrade` itself resizes the
program data account to the new ELF's length, in both directions, so an extend before an upgrade is never needed there
again. (The old formula `EXTRA=size − 1805240`, rounded up to 10,240, would have *extended by 10,240* on a negative
difference; that rent would just have been refunded by the upgrade.)

**Gate first: On-chain CI green on the exact commit** (round 6, N6-M2). Push the commit, wait for the On-chain workflow
(`.github/workflows/onchain.yml`: clippy, the relay guards and every attack and game suite on a local MagicBlock stack
built from it) to pass, then check it. Rounds 4 and 5 were upgraded while that run was still going, and round 5's then
went red, so the deployed war flow had only a Mac run behind it. `scripts/deploy.sh` and `scripts/mainnet-deploy.sh
--real-money` run this check themselves; for this manual upgrade run it by hand:

```bash
bash scripts/onchain-green.sh   # exit 0 only if the latest chain/ commit has a successful On-chain run on KristenAB/clashy
# override only with a written reason, and say so in the upgrade record: CLASHY_ONCHAIN_GATE_OVERRIDE="<reason>" bash …
```

Upgrade checklist, in order: (1) `bash scripts/onchain-green.sh` green; (2) `build-v3.sh` from that clean commit;
(3) the deploy below; (4) section 3; (5) `verify-build.sh` MATCH and `devnet-livecheck.ts` all PASS; (6) the record
(`chain/deployed/devnet.json`, tag) and the On-chain run's link in TESTING.md.

Use the Agave 4.5 CLI (section 0):

```bash
export PATH="/Volumes/Extreme SSD/dev-cache/agave-4.5.0-rc.1/solana-release/bin:$PATH"; solana --version   # 4.5.0-rc.1
solana program deploy target/deploy-v3/clashy.so --program-id FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS \
  --upgrade-authority .keys/devnet-deployer.json --keypair .keys/devnet-deployer.json -u devnet
```

The 4.5 CLI prints a 12-word recovery phrase for the temporary **buffer** account while it uploads (not the deployer's
key; it only matters if the upload stops halfway). Keep that terminal output private all the same.

**SOL** (devnet's rent on Dec 10, `solana rent <bytes> -u devnet`; the loader code is Agave 4.5's `Upgrade`):

| | Bytes | SOL |
|---|---|---|
| Upload buffer (37-byte header + ELF), held during the upload | 1,706,293 | **4.394034075** |
| Write transactions (about 1,700 at 5,000 lamports; 0.0086 SOL measured locally) | | ~0.009 |
| Program data today (holds more than its rent) | 1,805,285 | 9.17149804 |
| Program data after the upgrade (set to exactly its rent) | 1,706,301 | 4.394054675 |
| Back to the deployer at the upgrade (program data surplus + buffer) | | **9.17147744** |

So the deployer needs about **4.41 SOL** at the peak and ends about **4.77 SOL up** (9.17147744 − 4.394034075 − fees):
the upgrade refunds the program data's surplus rent. In the local rehearsal (section 6) the same rule moved the program
data from 12.565674480 to 11.876745840 SOL and the deployer ended 0.680373640 SOL up (0.688928640 − 0.008555000 in
fees); local rent is higher than devnet's, so only the rule carries over, not the amounts. If the upload stops halfway,
`solana program show --buffers -u devnet` lists the buffer and `solana program close <buffer>` returns the SOL.

## 3. Right after the upgrade, in this order

1. **Admin guard** (if this is the first upgrade since the Nov 29 build): `init_guard` with a 2-day delay, then the
   devnet rake (`scripts/devnet-post-upgrade.mts`, docs/DEPLOY-RUNBOOK.md section 3):
   ```bash
   CLASHY_BASE=https://rpc.magicblock.app/devnet CLASHY_AUTHORITY=.keys/devnet-deployer.json npx tsx ../scripts/devnet-post-upgrade.mts
   ```
2. **Squad rules (N-1).** The first `set_squad_rules` call takes effect at once; after that, lowering waits out the
   timelock. So set them now, before anyone else could rely on the bootstrap: 3 days of captain tenure and 1 day of
   war notice (the program defaults, written down explicitly).
   ```bash
   CLASHY_BASE=https://rpc.magicblock.app/devnet CLASHY_AUTHORITY=.keys/devnet-deployer.json CLASHY_ROLE=admin \
     npx tsx scripts/set-squad-rules.ts 259200 86400
   ```
3. **Crank (H-4).** Restart the hosted crank with this commit's `chain/scripts/` and `chain/tests/common.ts`. An older
   crank pushes two prices in the same second, which is now refused (`StaleSource`). The crank key doesn't change, and
   must not change here: a new crank key now waits out the 2-day timelock (`scripts/set-crank.ts` queues it;
   `scripts/apply-due.ts` or the crank's own once-a-minute sweep applies it when due). Pausing (`set-crank.ts
   11111111111111111111111111111111`) is immediate.
4. **Relay (N-4).** Restart the relay. Optional settings: `CLASHY_RENT_DAILY_SOL` (default: the sponsor's daily budget),
   `CLASHY_RENT_IP_SHARE_BPS` (1000), `CLASHY_RENT_NET_SHARE_BPS` (2500), `CLASHY_RENT_WARMUP_MIN` (10).
   `GET /health` now has a `rent` object with the budget remaining.
5. **Web app.** Deploy the web app built from this commit's IDL. `accept_war` now takes A's chest and the squad records,
   `declare_war` takes the guard, `claim_captain`/`transfer_captain` take a payer, and `start_trade` takes the
   instructions sysvar. Anchor fills these in, but only clients built with the new IDL do.

## 4. State already on chain

- **Captains.** Squads with no captaincy record are treated as led by their founder, with tenure already served. The
  Nov 29 devnet build has no `claim_captain`, so no captain can have been bought before the upgrade.
- **Wars declared before the upgrade** already hold A's stake and lock A. Accepting one still works (A's stake isn't
  taken twice); cancelling one returns whatever its vault holds.
- **Game trades started before the upgrade** have no scheduled tick with the instructions sysvar. Their ticks are refused
  (`NotScheduler`), so they are voided after the bell window and refunded in full (`void_trade`).

## 5. Check

```bash
solana program show FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS -u devnet          # Last Deployed In Slot moves
CLASHY_BASE=https://rpc.magicblock.app/devnet npx tsx scripts/set-squad-rules.ts      # tenure 259200 s, notice 86400 s
CLASHY_BASE=https://rpc.magicblock.app/devnet npx tsx scripts/apply-due.ts            # applied: [] (nothing due)
npx tsx scripts/devnet-livecheck.ts                                                   # a real trade starts, ticks and settles
curl -s https://clashy-relay.201-18-198-162.sslip.io/health | jq .rent
```

## The rollup validator version matters for scheduled ticks

MagicBlock's devnet rollups (`devnet-tee`, `devnet`, `devnet-as`) report **core 2.1.1** (released Dec 9), not the 1.1.1
the local stack and CI run (`ephemeral-validator --version`: 1.1.1). The two run scheduled tasks differently:

- **1.1.1:** a top-level `ExecuteCrank` of `Crank111…`, signed by the validator.
- **2.1.1:** a Hydra crank (`eHyd5…`) fired by a separate `hydra-cranker`. Its `Trigger` is followed by the stored
  instruction, and scheduled instructions may not name any signer.

`tick_trade` accepts both (`scheduled_by_keeper`, unit test `only_the_keepers_scheduled_task_can_tick`). Since Dec 10
the 2.1.1 path **has run** on a local 2.1.1 rollup with `hydra-cranker` 0.2.2 (section 6): 97 Hydra-fired `TickTrade`s,
the N-3 test ("the player's own tick at the bell is refused; the scheduled tick scores it") passes, and so do all 11
trade tests.

**On MagicBlock's hosted `devnet-tee` 2.1.1 (Dec 10, after the devnet upgrade at slot 531,310,138):** the 2.x path works
there too. Every game trade played through the web app (`scripts/e2e-game-trades.ts`, device-wallet build, local
dev-open relay, the hosted crank's prices) was ticked every second by MagicBlock's hosted cranker (fee payer `EMArtf…`,
`TickTrade`, 11 to 121 per trade) and settled at its bell by the scheduled tick's commit: `ProcessUndelegation +
SettleTrade` on Solana, sent by the validator, with no player or sponsor transaction. A 1v1 duel ran the same way
(61 `TickDuel`s, then `ProcessUndelegation + SettleDuel`). Logs: `chain/evidence/e2e-game-trades-devnet-dec10.log`,
`chain/evidence/trade-trails-devnet-dec10.txt`, `chain/evidence/devnet-proof-dec10-duel.txt`.

**Known 2.1.1 difference: the finishing tick's cancel doesn't stop the Hydra crank.** When a duel or Royale ends, its
last tick calls `CancelCrank` (`cancel_ticks`). On 1.1.1 the crank stops. On 2.1.1 the cancel is accepted
("Successfully added cancel request for task …") but the Hydra crank keeps firing: about 10 triggers fail with
`Invalid account owner` (the game has gone home) before `hydra-cranker` parks it. Money is not affected: every game
settled and paid out with the right rake and Elo, and the failing triggers change nothing. The same happens with the
v0 build (control run), so it is MagicBlock 2.1.1's behavior, not the SBPF v3 build's. Effects on devnet: some failed
trigger transactions per finished game on the rollup, and the `magicblock` suite's check "no failed tick after the
cancel" fails against a 2.x rollup (3 of its 4 tests). Not tried yet: ask MagicBlock how a program cancels a Hydra
crank created through the legacy `ScheduleTask`; check whether their newer SDK's scheduling (≥ 0.20, which needs Anchor
1.2) cancels it; or have Clashy listed in the rollup's `legacy-crank-programs` setting ("targets that need Crank as the
top-level program"; a validator config, so MagicBlock's to set on hosted rollups), which may bring back the 1.1.1 path.
On the hosted `devnet-tee` (Dec 10) it is the same burst, and it stops: 8 to 11 failed `eHyd5…` triggers
(`Invalid account owner`) within 3 s of each game going home, then none (the duel's count was re-read 7 minutes later,
unchanged).

## 6. Rehearsal on a local stack with devnet's rules (Dec 10)

`scripts/rehearse-v3-upgrade.sh` does what section 2 does, locally: it dumps devnet's program (a read), starts the stack
on its own ports (8299/7299) and ledger (`/Volumes/Extreme SSD/dev-cache/tmp/clashy-v3/run`) with an **Agave 4.5.0-rc.1**
base whose genesis copies devnet's feature set (`--clone-feature-set`: SBPF v0 deployment off, SIMD-0433 on), loads
devnet's bytes as the upgradeable program, upgrades it to `target/deploy-v3/clashy.so` with the 4.5 CLI, and checks the
on-chain ELF is v3. `scripts/er-runs-program.mjs <rollup> <base>` then shows which ELF the rollup holds and which Clashy
instructions it executed.

```bash
bash scripts/build-v3.sh
bash scripts/rehearse-v3-upgrade.sh                                      # MagicBlock 1.1.1 rollup (the installed one)
CLASHY_MB_BIN="/Volumes/Extreme SSD/dev-cache/magicblock-2.1.1/node_modules/.bin" \
  bash scripts/rehearse-v3-upgrade.sh                                    # MagicBlock 2.1.1 rollup + hydra-cranker
# it prints the env for the suites (CLASHY_LOCAL=1 CLASHY_BASE=…:8299 CLASHY_ER=…:7299 …), then:
bash scripts/rehearse-v3-upgrade.sh stop                                 # stops it and deletes the ledgers
```

Results (`chain/evidence/sbpf-v3-rehearsal-dec10.txt` and the `sbpf-v3-dec10-*.log` files next to it):

| Rollup | Upgrade | Suites on the v3 program | The rollup ran the v3 ELF |
|---|---|---|---|
| MagicBlock **1.1.1** | devnet bytes (1,805,240, v0) → v3 (1,706,256): no extend, landed, on-chain `e_flags` 3 | audit 12/12, relay 9/9, sponsor 5/5, trades 11/11, perps 3/3, magicblock 4/4, clashy 5/5, void 1/1: **50/50** | yes: holds it as a LoaderV4 program, `e_flags` 3; ran `StartDuelCranked`, cranked `TickDuel`s, `CheckDuel`, `PushPrice` |
| MagicBlock **2.1.1** + hydra-cranker 0.2.2 | same | audit 12/12, relay 9/9, sponsor 5/5, trades 11/11, perps 3/3, void 1/1, clashy 5/5 (Royale passed on a rerun; first run `PriceStale` at `startTournament`), magicblock 1/4: only the crank-cancel check fails (above) | yes: `e_flags` 3; ran 18 instruction kinds incl. Hydra-fired `TickTrade` (97), `TickDuel` (124), `TickRound` (14), `StartPrivateDuel`, `LockPickSession`, `VoidDuel` |
| 2.1.1, **control** (v0 build, no upgrade) | none | audit 12/12, magicblock 1/4 with the same cancel failures | `e_flags` 0 |

**Does MagicBlock's rollup execute an SBPF v3 program? Yes, on both 1.1.1 and 2.1.1**, locally, with the exact devnet
v3 artifact. Since Dec 10 the hosted `devnet-tee` rollup and its hosted cranker run the upgraded v3 program too
(section "The rollup validator version…" above).

The Agave 4.5 CLI printed a buffer recovery phrase during each local upgrade even though the upload completed; the
evidence file has it removed.
