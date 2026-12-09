#!/usr/bin/env bash
# Rehearses the devnet upgrade on a local stack that runs devnet's rules (chain/UPGRADE.md section 0):
#
#   1. dumps the program devnet runs today (a read; nothing is sent to devnet)
#   2. starts the local MagicBlock stack (scripts/localnet.sh) on its own ports and its own ledger, with an Agave 4.5
#      base layer whose genesis copies devnet's feature set (so SBPF v0 deployment is off, exactly as on devnet), and
#      the devnet bytes loaded as the upgradeable Clashy program (upgrade authority: the local admin key)
#   3. upgrades it to target/deploy-v3/clashy.so (scripts/build-v3.sh) with the Agave 4.5 CLI, the same command
#      UPGRADE.md section 2 runs against devnet (extending first only if the build were bigger than the program data),
#      and prints the program data's and the deployer's lamports before and after
#   4. leaves the stack up for the on-chain suites (it prints the env to run them with); stop it with
#      scripts/rehearse-v3-upgrade.sh stop
#
# Settings (all optional):
#   CLASHY_AGAVE_BIN   Agave 4.5 bin dir (default: /Volumes/Extreme SSD/dev-cache/agave-4.5.0-rc.1, devnet's version)
#   CLASHY_MB_BIN      another MagicBlock release's bin dir (e.g. 2.1.1's node_modules/.bin); default: the installed one
#   CLASHY_ER_CONFIG   validator 2.x TOML (made here when CLASHY_MB_BIN is a 2.x release)
#   REHEARSAL_DIR      ledgers and logs (default /Volumes/Extreme SSD/dev-cache/tmp/clashy-v3/run); deleted by `stop`
#   CLASHY_BASE_PORT / CLASHY_ER_PORT   default 8299 / 7299 (off the 8999/7799 other sessions use)
#   REHEARSAL_UPGRADE=0  control run: start from this commit's v0 build (target/deploy/clashy.so, `anchor build`) and
#                        skip the upgrade, to tell a v3 effect from a rollup-version effect
set -euo pipefail

HERE="$(cd "$(dirname "$0")/.." && pwd)"
cd "$HERE"
PROGRAM_ID=FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS
export CLASHY_BASE_PORT=${CLASHY_BASE_PORT:-8299}
export CLASHY_ER_PORT=${CLASHY_ER_PORT:-7299}
export CLASHY_FAUCET_PORT=${CLASHY_FAUCET_PORT:-9299}
export CLASHY_GOSSIP_PORT=${CLASHY_GOSSIP_PORT:-18300}
export CLASHY_DYNAMIC_PORTS=${CLASHY_DYNAMIC_PORTS:-18301-18360}
# validator 2.x serves metrics on 127.0.0.1:9090 unless told otherwise (set in its config file below; 1.1.1's
# --metrics flag doesn't parse, so 1.1.1 keeps its default)
ER_METRICS=${CLASHY_ER_METRICS:-127.0.0.1:9309}
DIR=${REHEARSAL_DIR:-/Volumes/Extreme SSD/dev-cache/tmp/clashy-v3/run}
export CLASHY_AGAVE_BIN=${CLASHY_AGAVE_BIN:-/Volumes/Extreme SSD/dev-cache/agave-4.5.0-rc.1/solana-release/bin}
SOLANA="$CLASHY_AGAVE_BIN/solana"
URL="http://127.0.0.1:$CLASHY_BASE_PORT"

if [ "${1:-}" = "stop" ]; then
  for p in "$CLASHY_BASE_PORT" "$CLASHY_ER_PORT"; do lsof -nP -iTCP:"$p" -sTCP:LISTEN -t 2>/dev/null | xargs kill 2>/dev/null || true; done
  pkill -f "vrf-oracle --rpc-url http://127.0.0.1:$CLASHY_BASE_PORT" 2>/dev/null || true
  pkill -f "hydra-cranker --ephemeral --rpc-url http://127.0.0.1:$CLASHY_ER_PORT" 2>/dev/null || true
  sleep 3
  rm -rf "$DIR"
  echo "stopped; removed $DIR"
  exit 0
fi

for p in "$CLASHY_BASE_PORT" "$((CLASHY_BASE_PORT + 1))" "$CLASHY_ER_PORT" "$((CLASHY_ER_PORT + 1))" "$CLASHY_FAUCET_PORT" "$CLASHY_GOSSIP_PORT"; do
  if lsof -nP -iTCP:"$p" -sTCP:LISTEN -t >/dev/null 2>&1; then echo "!! port $p is taken; pick other ports (CLASHY_BASE_PORT, CLASHY_ER_PORT, ...)" >&2; exit 1; fi
done
SO=target/deploy-v3/clashy.so
[ -s "$SO" ] || { echo "!! $SO missing: run scripts/build-v3.sh first" >&2; exit 1; }
mkdir -p "$DIR"

echo "== 1. the program devnet runs today"
"$SOLANA" program dump -u devnet "$PROGRAM_ID" "$DIR/devnet-old.so" >/dev/null
OLD_LEN=$(wc -c <"$DIR/devnet-old.so" | tr -d ' ')
echo "devnet program: $OLD_LEN bytes, sha256 $(shasum -a 256 "$DIR/devnet-old.so" | cut -d' ' -f1)"

if [ -n "${CLASHY_MB_BIN:-}" ] && [ -z "${CLASHY_ER_CONFIG:-}" ] && PATH="$CLASHY_MB_BIN:$PATH" ephemeral-validator --version | grep -q ' 2\.'; then
  # validator 2.x: storage and metrics come from a config file
  export CLASHY_ER_CONFIG="$DIR/er-2x.toml"
  cat >"$CLASHY_ER_CONFIG" <<EOF
[metrics]
address = "$ER_METRICS"
[engine.accountsdb]
directory = "$DIR/er/accountsdb"
[engine.ledger]
directory = "$DIR/er"
EOF
fi

echo "== 2. local stack with devnet's feature set and devnet's program bytes"
START_SO="$DIR/devnet-old.so"
[ "${REHEARSAL_UPGRADE:-1}" = "0" ] && START_SO="$HERE/target/deploy/clashy.so" && echo "control run: starting from the v0 build, no upgrade"
CLASHY_LOCALNET_RUN_DIR="$DIR" CLASHY_LOCALNET_PRELOAD_PROGRAM=1 CLASHY_LOCALNET_PROGRAM_SO="$START_SO" \
  bash scripts/localnet.sh
echo "SBPF v0 deployment on this base layer: $("$SOLANA" feature status B8JJXCy5amZyWG9r7EnUYLwzXSXTxG7GZ1qZ1qggo83g -u "$URL" --output json-compact | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const f=JSON.parse(s).features[0];console.log(f.status==="active"?"disabled (B8JJXCy5… active, as on devnet)":"ALLOWED: B8JJXCy5… is "+f.status)})')"

if [ "${REHEARSAL_UPGRADE:-1}" = "0" ]; then
  echo "== 3. skipped (control run)"
else
echo "== 3. upgrade to the v3 build (UPGRADE.md section 2)"
AUTH=.keys/local-authority.json
CUR=$("$SOLANA" program show "$PROGRAM_ID" -u "$URL" --output json-compact | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).dataLen))')
NEW=$(wc -c <"$SO" | tr -d ' ')
EXTRA=$((NEW - CUR))
if [ "$EXTRA" -gt 0 ]; then
  [ "$EXTRA" -lt 10240 ] && EXTRA=10240
  echo "program data $CUR bytes, v3 build $NEW bytes: extend by $EXTRA ($("$SOLANA" rent "$EXTRA" -u "$URL" | head -1))"
  "$SOLANA" program extend "$PROGRAM_ID" "$EXTRA" --keypair "$AUTH" -u "$URL"
else
  echo "program data $CUR bytes, v3 build $NEW bytes: no extend needed"
fi
PDATA=$("$SOLANA" program show "$PROGRAM_ID" -u "$URL" --output json-compact | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).programdataAddress))')
lamports() { "$SOLANA" balance "$1" -u "$URL" --lamports | cut -d' ' -f1; }
AUTH_PK=$("$CLASHY_AGAVE_BIN/solana-keygen" pubkey "$AUTH")
AUTH_BEFORE=$(lamports "$AUTH_PK"); PDATA_BEFORE=$(lamports "$PDATA")
"$SOLANA" program deploy "$SO" --program-id "$PROGRAM_ID" --upgrade-authority "$AUTH" --keypair "$AUTH" -u "$URL"
AUTH_AFTER=$(lamports "$AUTH_PK"); PDATA_AFTER=$(lamports "$PDATA")
echo "program data lamports $PDATA_BEFORE -> $PDATA_AFTER; deployer $AUTH_BEFORE -> $AUTH_AFTER (net $((AUTH_AFTER - AUTH_BEFORE)) lamports)"
"$SOLANA" program show "$PROGRAM_ID" -u "$URL"
"$SOLANA" program dump "$PROGRAM_ID" "$DIR/upgraded.so" -u "$URL" >/dev/null
node -e 'const b=require("fs").readFileSync(process.argv[1]); const f=b.readUInt32LE(48); console.log(`on-chain program ELF e_flags ${f}${f===3?" (SBPF v3)":" (NOT v3)"}`); if(f!==3) process.exit(1)' "$DIR/upgraded.so"
fi

if [ -n "${CLASHY_ER_CONFIG:-}" ]; then
  # Validator 2.x fires scheduled tasks through Hydra (eHyd5…), which needs a cranker running beside the rollup, as on
  # devnet. Its key is a throwaway made here (never printed); it pays its own delegation from a local airdrop.
  CRANKER_KEY="$DIR/hydra-cranker.json"
  [ -s "$CRANKER_KEY" ] || "$CLASHY_AGAVE_BIN/solana-keygen" new --no-bip39-passphrase --silent --outfile "$CRANKER_KEY" >/dev/null
  "$SOLANA" airdrop 10 "$("$CLASHY_AGAVE_BIN/solana-keygen" pubkey "$CRANKER_KEY")" -u "$URL" >/dev/null
  HYDRA_CRANKER_KEYPAIR="$CRANKER_KEY" PATH="$CLASHY_MB_BIN:$PATH" hydra-cranker --ephemeral \
    --rpc-url "http://127.0.0.1:$CLASHY_ER_PORT" --ws-url "ws://127.0.0.1:$((CLASHY_ER_PORT + 1))" \
    --base-rpc-url "$URL" --prometheus-port "$((CLASHY_ER_PORT + 20))" >"$DIR/hydra-cranker.log" 2>&1 &
  echo "hydra-cranker started (log $DIR/hydra-cranker.log)"
fi
ER_ID=$(curl -s "http://127.0.0.1:$CLASHY_ER_PORT" -X POST -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getIdentity"}' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).result.identity))')
cat <<EOF
== 4. ready (rollup identity $ER_ID). Run the suites with:
  CLASHY_LOCAL=1 CLASHY_BASE=$URL CLASHY_ER=http://127.0.0.1:$CLASHY_ER_PORT CLASHY_ER_VALIDATOR=$ER_ID npx tsx --test --test-concurrency=1 tests/audit.test.ts
  (then relay, sponsor, trades, perps, magicblock, clashy, void). Stop and delete the ledgers: $0 stop
EOF
