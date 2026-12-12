#!/usr/bin/env bash
# Mainnet Lite end to end on a LOCAL mainnet fork (no real money, nothing sent to mainnet):
#   1. fork-build.ts reads the Phoenix accounts from mainnet (read-only) and patches two things for a local validator;
#   2. a local validator (Agave 4.5, mainnet's feature set) serves them on :18990;
#   3. the Mainnet Lite server (scripts/mainnet-lite/server.ts) runs against that fork on :18994;
#   4. fork-run.ts plays it: two throwaway players open and close real SOL-PERP legs from their own keys, the server
#      scores the clash from the fork's chain, the refusals are probed, and a squad call fans out to one order per member,
#      each signed by that member, plus SPL Memo receipts.
#   CLASHY_PHOENIX_RPC=<mainnet RPC> bash scripts/mainnet-lite/fork-proof.sh   (LITE_FORK_MAKER=1 adds fork-only quotes)
# Every key is a throwaway in a temporary directory that is deleted on exit, with the ledger.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${CLASHY_PHOENIX_RPC:?Setup required: CLASHY_PHOENIX_RPC (a Solana mainnet RPC; read-only here)}"
BIN="$PWD/.localnet/agave-4.5.0-beta.0/solana-release/bin/solana-test-validator"
[ -x "$BIN" ] || { echo "Setup required: Agave 4.5 in chain/.localnet (scripts/localnet.sh fetches it)" >&2; exit 1; }
for port in 18990 18991 18992 18993 18994; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN -t >/dev/null 2>&1; then echo "Port $port is in use" >&2; exit 1; fi
done
LOCK="/Volumes/Extreme SSD/Projects/grokbot/.locks/chain"
until mkdir "$LOCK" 2>/dev/null; do echo "waiting for the chain lock ($(cat "$LOCK/owner" 2>/dev/null))"; sleep 30; done
echo "mainnet-lite fork-proof $(date -u +%FT%TZ)" > "$LOCK/owner"
umask 077
mkdir -p .phoenix-fork
export PHOENIX_FORK_DIR="$(mktemp -d "$PWD/.phoenix-fork/lite.XXXXXX")"
VALIDATOR="" SERVER=""
cleanup() {
  [ -n "$SERVER" ] && kill "$SERVER" 2>/dev/null && wait "$SERVER" 2>/dev/null || true
  [ -n "$VALIDATOR" ] && kill "$VALIDATOR" 2>/dev/null && wait "$VALIDATOR" 2>/dev/null || true
  rm -rf "$PHOENIX_FORK_DIR" "$LOCK"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
echo "== $(date -u +%FT%TZ) reading mainnet state (read-only) for the fork"
node --import tsx scripts/mainnet-lite/fork-build.ts 2>&1 | grep -v Deprecation
(
  cd "$PHOENIX_FORK_DIR"
  args=(--ledger ledger --quiet --rpc-port 18990 --faucet-port 18992 --gossip-port 18993 --dynamic-port-range 18995-19021
    --bind-address 127.0.0.1 --account-dir accounts --clone-feature-set --url https://api.mainnet-beta.solana.com --limit-ledger-size 50000000)
  for p in $(node -p 'require("./meta.json").programs.join(" ")'); do args+=(--bpf-program "$p" "accounts/$p.so"); done
  exec "$BIN" "${args[@]}"
) > "$PHOENIX_FORK_DIR/validator.out" 2>&1 &
VALIDATOR=$!
for _ in $(seq 1 60); do
  kill -0 "$VALIDATOR" 2>/dev/null || { tail -5 "$PHOENIX_FORK_DIR/validator.out" >&2; echo "the fork validator exited" >&2; exit 1; }
  curl -sf --max-time 2 -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' 127.0.0.1:18990 | grep -q '"ok"' && break
  sleep 2
done
echo "== fork up on :18990 (pid $VALIDATOR)"
CLASHY_LITE_RPC=http://127.0.0.1:18990 CLASHY_LITE_ALLOW_FORK=1 CLASHY_LITE_PORT=18994 CLASHY_LITE_DIR="$PHOENIX_FORK_DIR/lite" \
  CLASHY_FLIGHT_BUILDER="$(node -p 'require(process.env.PHOENIX_FORK_DIR+"/meta.json").actors.builder')" \
  node --import tsx scripts/mainnet-lite/server.ts > "$PHOENIX_FORK_DIR/server.log" 2>&1 &
SERVER=$!
for _ in $(seq 1 30); do
  kill -0 "$SERVER" 2>/dev/null || { cat "$PHOENIX_FORK_DIR/server.log" >&2; echo "the Mainnet Lite server exited" >&2; exit 1; }
  curl -sf --max-time 2 127.0.0.1:18994/lite/health >/dev/null && break
  sleep 1
done
echo "== Mainnet Lite server up on :18994 (pid $SERVER): $(grep "\[lite\]" "$PHOENIX_FORK_DIR/server.log")"
node --import tsx scripts/mainnet-lite/fork-run.ts 2>&1 | grep -v Deprecation
# UI QA (LITE_FORK_QA=1 LITE_QA_WEB_DIR=<the local web build's folder>): keep the fork and the server up, and hand the
# browser player's throwaway fork key to the local web build (removed again on exit). Stops when LITE_QA_WEB_DIR/stop
# appears or after LITE_QA_HOLD_SECS (default 40 minutes).
if [ "${LITE_FORK_QA:-}" = 1 ] && [ -n "${LITE_QA_WEB_DIR:-}" ]; then
  QA_KEY="$LITE_QA_WEB_DIR/qa-key.json"
  trap 'rm -f "$QA_KEY"; cleanup' EXIT
  cp "$PHOENIX_FORK_DIR/qa.json" "$QA_KEY"
  echo "== QA hold: fork :18990, Mainnet Lite :18994; touch $LITE_QA_WEB_DIR/stop to end"
  for _ in $(seq 1 "${LITE_QA_HOLD_SECS:-2400}"); do [ -e "$LITE_QA_WEB_DIR/stop" ] && break; sleep 1; done
fi
