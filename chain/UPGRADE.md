# Upgrading the devnet program to the round-2 build

The exact steps to move devnet's Clashy program (`FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS`) to the round-2 audit
build (docs/AUDIT.md, "Dec 9 round 2"). The program, the hosted crank and relay, and the web app must move together
(docs/DEPLOY-RUNBOOK.md section 2). Nothing here has been run on devnet. Key files are named by path and never opened or
printed. Measured on Dec 9 2026.

## 0. Before you start: devnet refuses SBPF v0 deployments

Devnet activated `disable_sbpf_v0_v1_v2_deployment` (feature `B8JJXCy5amZyWG9r7EnUYLwzXSXTxG7GZ1qZ1qggo83g`) at slot
528,768,000. That was after the last devnet deploy (slot 527,528,893), and devnet now runs Agave 4.5.0-rc.1. Since
then a program can only be deployed or upgraded with an **SBPF v3** build. Programs already deployed keep running.

`anchor build` (platform-tools v1.52, `cargo-build-sbf` 3.1.11) makes an SBPF v0 ELF (`e_flags` 0). On a local
Agave 4.5 validator with devnet's feature set, upgrading to that build fails at the last step:
`Detected sbpf_version required by the executable which are not enabled`. Check the feature yourself (a read):

```bash
curl -s https://api.devnet.solana.com -X POST -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getAccountInfo","params":["B8JJXCy5amZyWG9r7EnUYLwzXSXTxG7GZ1qZ1qggo83g",{"encoding":"base64"}]}'
```

**BLOCKED on a toolchain decision.** The pinned platform-tools v1.52 has no SBPF v3 standard library:
`cargo build-sbf --arch v3` fails with `can't find crate for std` (`the sbpfv3-solana-solana target may not be
installed`; only `sbf`, `sbpf`, `sbpfv1` and `sbpfv2` are in `~/.cache/solana/v1.52`). An SBPF v3 build needs a newer
platform-tools and `cargo-build-sbf`. That is a toolchain upgrade, which this round was told not to make. Then rehearse
it on the local stack: the program must run on the base layer and in MagicBlock's rollup before devnet gets it.
Until then the round-2 code can't reach devnet, and neither can `0473f65`.

## 1. Build

```bash
cd chain
anchor build                                    # IDL + types (and a v0 .so for the local stack and CI)
cmp target/idl/clashy.json ../app/src/chain/idl.json && cmp target/types/clashy.ts ../app/src/chain/idl-types.ts
# the devnet artifact; needs platform-tools with SBPF v3 (see section 0), not v1.52
cargo build-sbf --manifest-path programs/clashy/Cargo.toml --arch v3 --sbf-out-dir target/deploy-v3
ls -l target/deploy-v3/clashy.so
solana program show FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS -u devnet   # Data Length: 1,805,240 on Dec 9
```

## 2. Extend, then upgrade

Extend by the build's size minus the current program data length. Agave 4.x refuses extensions under **10,240 bytes**
unless they reach the maximum size, so round a smaller difference up to 10,240. For the round-2 v0 build (2,026,112 bytes,
`anchor build`) the difference is 220,872 bytes: `solana rent 220872 -u devnet` = **0.569 SOL**, kept as program rent.
On mainnet the same extension would cost about 1.12 SOL. Recompute it for the v3 file, which has a different size.

```bash
SO=target/deploy-v3/clashy.so
EXTRA=$(( $(stat -f %z $SO) - 1805240 )); [ $EXTRA -lt 10240 ] && EXTRA=10240; echo "extend by $EXTRA bytes"
solana rent $EXTRA -u devnet
solana program extend FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS $EXTRA --keypair .keys/devnet-deployer.json -u devnet
solana program deploy $SO --program-id FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS \
  --upgrade-authority .keys/devnet-deployer.json --keypair .keys/devnet-deployer.json -u devnet
```

The upload buffer holds the whole build while it is written: `solana rent 2026149 -u devnet` = **5.218 SOL**, returned
when the upgrade lands. So the deployer needs about **5.8 SOL** at the peak and ends about 0.58 SOL down. If the upload
stops halfway, `solana program show --buffers -u devnet` lists the buffer and `solana program close <buffer>` returns
the SOL.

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
the local stack runs (`ephemeral-validator --version`: 1.1.1). The two run scheduled tasks differently:

- **1.1.1:** a top-level `ExecuteCrank` of `Crank111…`, signed by the validator.
- **2.1.1:** a Hydra crank (`eHyd5…`). Its `Trigger` is followed by the stored instruction, and scheduled instructions
  may not name any signer.

`tick_trade` accepts both (`scheduled_by_keeper`, unit test `only_the_keepers_scheduled_task_can_tick`). The 2.1.1
path is checked against MagicBlock's own source (validator v2.1.1, Hydra v0.2.2) but has **not run** yet: no local 2.1.1
stack, and no devnet deploy (not allowed for this round). `devnet-livecheck.ts` right after the upgrade is the first real
run of it.
