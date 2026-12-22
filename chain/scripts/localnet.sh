#!/usr/bin/env bash
# Starts the local MagicBlock stack Clashy is tested against, then deploys the program.
#
#   :8999  base L1  mb-test-validator (solana-test-validator with the delegation program DELeGG…),
#                   plus MagicBlock's committor program ComtrB2K… (fetched once from devnet)
#   :7799  rollup   ephemeral-validator pointed at the base layer
#          vrf      MagicBlock's vrf-oracle answering their local test queue
#          usdc     mainnet USDC's mint address, loaded with a local mint authority (test USDC)
#          stocks   a mainnet snapshot of five xStocks and their Orca Whirlpool USDC pools, plus the Whirlpool
#                   and Token-2022 programs (scripts/fork-stocks.ts), so the Stash buys real tokenized stocks
#
# CLASHY_RESET=1 starts both from genesis (they share one ledger dir, so they are always reset together).
# The old ledger is kept, renamed to .localnet/ledger-<time>, never deleted by this script.
# Ledgers live in chain/.localnet on the SSD, not in /tmp on the boot disk.
set -euo pipefail

HERE="$(cd "$(dirname "$0")/.." && pwd)"
cd "$HERE"
# Ports can be moved so a rehearsal stack runs beside another session's (defaults: the ones the tests assume).
BASE_PORT=${CLASHY_BASE_PORT:-8999}
ER_PORT=${CLASHY_ER_PORT:-7799}
FAUCET_PORT=${CLASHY_FAUCET_PORT:-9898}
GOSSIP_PORT=${CLASHY_GOSSIP_PORT:-18000}
DYNAMIC_PORTS=${CLASHY_DYNAMIC_PORTS:-18001-18060}
HOST=${CLASHY_BIND:-127.0.0.1}
DIR="$HERE/.localnet"
# Independent proof runs can share the binaries and genesis inputs while keeping their own ledgers and logs.
RUN_DIR=${CLASHY_LOCALNET_RUN_DIR:-$DIR}
mkdir -p "$DIR" "$RUN_DIR"
up() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t >/dev/null 2>&1; }
# Other projects run chains on this machine too (Dec 23: a mainnet fork took :8999 in the middle of a test). A port held by
# anything but our own kind of validator is refused, never used as ours and never killed.
for p in "$BASE_PORT" "$ER_PORT"; do
  for pid in $(lsof -nP -iTCP:"$p" -sTCP:LISTEN -t 2>/dev/null | sort -u); do
    ps -o command= -p "$pid" | grep -qE 'solana-test-validator|ephemeral-validator' \
      || { echo "!! :$p is taken by another program ($(ps -o comm= -p "$pid")); pick other ports with CLASHY_BASE_PORT and CLASHY_ER_PORT" >&2; exit 1; }
  done
done
wait_rpc() {
  for _ in $(seq 1 120); do
    curl -fsS "http://$HOST:$1" -X POST -H 'content-type: application/json' \
      -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' 2>/dev/null | grep -q ok && return 0
    sleep 2
  done
  echo "!! $2 never became healthy on :$1 (logs in $RUN_DIR)" >&2
  return 1
}

if [ "${CLASHY_RESET:-}" = "1" ]; then
  for p in "$BASE_PORT" "$ER_PORT"; do lsof -nP -iTCP:"$p" -sTCP:LISTEN -t 2>/dev/null | xargs kill -9 2>/dev/null || true; done
  pkill -f "vrf-oracle --rpc-url http://$HOST:$BASE_PORT" 2>/dev/null || true
  sleep 2
  STAMP=$(date +%Y%m%d-%H%M%S)
  [ -d "$RUN_DIR/ledger" ] && mv "$RUN_DIR/ledger" "$RUN_DIR/ledger-$STAMP"
  [ -d "$RUN_DIR/er" ] && mv "$RUN_DIR/er" "$RUN_DIR/er-$STAMP"
  echo "old ledgers kept as $RUN_DIR/ledger-$STAMP and $RUN_DIR/er-$STAMP"
fi

COMMITTOR=ComtrB2KEaWgXsW1dhr1xYL4Ht4Bjj3gXnnL6KMdABq
COMMITTOR_SO="$DIR/programs/$COMMITTOR.so"
if [ ! -s "$COMMITTOR_SO" ]; then
  mkdir -p "$DIR/programs"
  solana program dump "$COMMITTOR" "$COMMITTOR_SO" --url https://api.devnet.solana.com >/dev/null 2>&1 \
    && echo "fetched committor $COMMITTOR" || { rm -f "$COMMITTOR_SO"; echo "!! could not fetch the committor program" >&2; }
fi
EXTRA=()
[ -s "$COMMITTOR_SO" ] && EXTRA=(--bpf-program "$COMMITTOR" "$COMMITTOR_SO")
# The stake currency: mainnet USDC's address with a local mint authority (a fork-style stand-in; see scripts/usdc-mint.ts).
USDC_MINT=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v
npx tsx scripts/usdc-mint.ts "$DIR/usdc-mint.json"
EXTRA+=(--account "$USDC_MINT" "$DIR/usdc-mint.json")
# Tokenized stocks from mainnet (snapshot once; rerun scripts/fork-stocks.ts and reset to refresh it).
FORK="$DIR/fork"
[ -s "$FORK/stocks.json" ] || npx tsx scripts/fork-stocks.ts
for f in "$FORK"/accounts/*.json; do EXTRA+=(--account "$(basename "$f" .json)" "$f"); done
for so in "$FORK"/programs/*.so; do EXTRA+=(--bpf-program "$(basename "$so" .so)" "$so"); done
# MagicBlock's 1.1.1 package ships its local VRF test queue (GKE6d7…) already full of 52 stale requests, so local rolls
# fail with "account data too small"; .localnet/vrf/ holds the 0.14.10 package's snapshot of the same queue, which has room.
VRF_QUEUE_OVERRIDE="$DIR/vrf/GKE6d7iv8kCBrsxr78W3xVdjGLLLJnxsGiuzrsZCGEvb.json"
[ -s "$VRF_QUEUE_OVERRIDE" ] && EXTRA+=(--account GKE6d7iv8kCBrsxr78W3xVdjGLLLJnxsGiuzrsZCGEvb "$VRF_QUEUE_OVERRIDE")
# A fresh proof ledger can load the built program alongside the cloned venue programs.
# Agave can execute existing SBPF v0 programs even when it requires v3 for new deployments.
# It is loaded as an upgradeable program whose upgrade authority is the local admin key: `initialize` only accepts the
# upgrade authority (audit H-3), exactly as on devnet and mainnet.
if [ "${CLASHY_LOCALNET_PRELOAD_PROGRAM:-}" = "1" ]; then
  PROGRAM_ID=$(node -p 'require("../app/src/chain/idl.json").address')
  # CLASHY_LOCALNET_PROGRAM_SO: start from other program bytes, e.g. the program dumped from devnet, to rehearse an upgrade.
  PROGRAM_SO=${CLASHY_LOCALNET_PROGRAM_SO:-$HERE/target/deploy/clashy.so}
  EXTRA+=(--upgradeable-program "$PROGRAM_ID" "$PROGRAM_SO" "$(solana-keygen pubkey .keys/local-authority.json)")
fi
# The sponsor pays every fee and rent so players only ever hold USDC. Made once, never printed.
SPONSOR=.keys/local-sponsor.json
[ -s "$SPONSOR" ] || solana-keygen new --no-bip39-passphrase --silent --outfile "$SPONSOR" >/dev/null 2>&1

# MagicBlock's validator 1.1.1 (the version mainnet and the devnet TEE run) is built on Solana 4.0, and its committor's
# transactions don't deserialize on an Agave 3.x base. Devnet runs Agave 4.5, so the local base uses an Agave 4.0
# test validator when one is unpacked under .localnet/agave-*/ (the global CLI that builds the program stays as it is).
# CLASHY_MB_BIN: a directory holding another MagicBlock release's ephemeral-validator, mb-test-validator and vrf-oracle
# (e.g. node_modules/.bin of @magicblock-labs/ephemeral-validator@2.1.1, the version devnet's rollups run).
[ -n "${CLASHY_MB_BIN:-}" ] && export PATH="$CLASHY_MB_BIN:$PATH" && echo "rollup: $(ephemeral-validator --version)"
AGAVE_BIN=${CLASHY_AGAVE_BIN:-$(ls -d "$DIR"/agave-*/solana-release/bin 2>/dev/null | tail -1)}
if [ -n "$AGAVE_BIN" ]; then
  export PATH="$AGAVE_BIN:$PATH"; echo "base layer: $(solana-test-validator --version)"
  # A test validator turns every feature on; devnet still runs SBPF v0 programs (v3 deployment is off there), so copy
  # devnet's own feature set into genesis and rehearse against exactly the rules the devnet upgrade will meet.
  EXTRA+=(--clone-feature-set --url "${CLASHY_FEATURES_FROM:-https://api.devnet.solana.com}")
fi

if up "$BASE_PORT"; then echo "base already up on :$BASE_PORT"; else
  echo "starting base on :$BASE_PORT"
  mb-test-validator --rpc-port "$BASE_PORT" --ledger "$RUN_DIR/ledger" --faucet-port "$FAUCET_PORT" --gossip-port "$GOSSIP_PORT" --dynamic-port-range "$DYNAMIC_PORTS" \
    --limit-ledger-size "${CLASHY_LOCALNET_LEDGER_SHREDS:-5000000}" ${EXTRA[@]+"${EXTRA[@]}"} >"$RUN_DIR/base.log" 2>&1 &
  wait_rpc "$BASE_PORT" base
fi

# Fund the local authority and deploy the program (idempotent: upgrades if already there).
URL="http://$HOST:$BASE_PORT"
AUTH=.keys/local-authority.json
solana airdrop 50 "$(solana-keygen pubkey $AUTH)" --url "$URL" >/dev/null 2>&1 || true
solana airdrop 100 "$(solana-keygen pubkey $SPONSOR)" --url "$URL" >/dev/null 2>&1 || true
if [ "${CLASHY_LOCALNET_PRELOAD_PROGRAM:-}" = "1" ]; then
  node --input-type=module -e '
    import { Connection, PublicKey } from "@solana/web3.js";
    const info = await new Connection(process.argv[1], "confirmed").getAccountInfo(new PublicKey(process.argv[2]));
    if (!info?.executable) throw new Error("Clashy program missing from local genesis");
  ' "$URL" "$PROGRAM_ID"
  echo "verified Clashy executable in local genesis"
else
  solana program deploy target/deploy/clashy.so --program-id target/deploy/clashy-keypair.json \
  --keypair "$AUTH" --upgrade-authority "$AUTH" --url "$URL" >/dev/null
  echo "deployed clashy $(solana-keygen pubkey target/deploy/clashy-keypair.json)"
fi

if up "$ER_PORT"; then echo "rollup already up on :$ER_PORT"; else
  echo "starting rollup on :$ER_PORT"
  ER_ARGS=(--no-tui --storage "$RUN_DIR/er")
  # Validator 2.x takes a TOML config instead of --no-tui/--storage (scripts/rehearse-v3-upgrade.sh writes one with
  # this run's storage and metrics address).
  [ -n "${CLASHY_ER_CONFIG:-}" ] && ER_ARGS=("$CLASHY_ER_CONFIG")
  RUST_LOG=${CLASHY_ER_LOG:-info,magicblock_task_scheduler=debug} ephemeral-validator "${ER_ARGS[@]}" --listen "$HOST:$ER_PORT" \
    --remotes "http://$HOST:$BASE_PORT" --remotes "ws://$HOST:$((BASE_PORT + 1))" >"$RUN_DIR/er.log" 2>&1 &
  wait_rpc "$ER_PORT" rollup
fi
# MagicBlock's VRF oracle (ships with their validator CLI): answers randomness requests on their test queue
# GKE6d7…, which the local config points coin rolls at. Devnet and mainnet use MagicBlock's hosted oracles.
if pgrep -f "vrf-oracle --rpc-url http://$HOST:$BASE_PORT" >/dev/null 2>&1; then echo "vrf-oracle already up"; else
  echo "starting vrf-oracle"
  RUST_LOG=info vrf-oracle --rpc-url "http://$HOST:$BASE_PORT" --websocket-url "ws://$HOST:$((BASE_PORT + 1))" >"$RUN_DIR/vrf-oracle.log" 2>&1 &
fi
echo "base :$BASE_PORT  rollup :$ER_PORT  vrf-oracle  ready"
