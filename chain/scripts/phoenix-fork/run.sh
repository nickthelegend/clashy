#!/usr/bin/env bash
# Phoenix perps on a LOCAL mainnet fork, one command (no real money): read and patch mainnet state (build.ts), start a
# local validator on :8960 with it (Agave 4.5 from chain/.localnet, mainnet feature set), then register the house trader,
# deposit 50 USDC, open the hedge of a 10x SOL game trade and close it reduce-only (send.ts). Under the chain lock.
#   CLASHY_PHOENIX_RPC=<mainnet RPC> bash scripts/phoenix-fork/run.sh   -> docs/proof/phoenix-fork.json
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${CLASHY_PHOENIX_RPC:?Setup required: CLASHY_PHOENIX_RPC (a Solana mainnet RPC; read-only here)}"
export PHOENIX_FORK_DIR="$PWD/.phoenix-fork"
mkdir -p "$PHOENIX_FORK_DIR"
BIN="$PWD/.localnet/agave-4.5.0-beta.0/solana-release/bin/solana-test-validator"
[ -x "$BIN" ] || { echo "Setup required: Agave 4.5 in .localnet (scripts/localnet.sh fetches it)" >&2; exit 1; }
LOCK="/Volumes/Extreme SSD/Projects/grokbot/.locks/chain"
until mkdir "$LOCK" 2>/dev/null; do echo "waiting for the chain lock ($(cat "$LOCK/owner" 2>/dev/null))"; sleep 30; done
echo "grokbot-new phoenix-fork $(date -u +%FT%TZ)" > "$LOCK/owner"
PID=""
cleanup() { [ -n "$PID" ] && kill "$PID" 2>/dev/null || true; rm -rf "$LOCK"; }
trap cleanup EXIT
B=node_modules/.bin/esbuild
$B scripts/phoenix-fork/build.ts --bundle --platform=node --format=esm --packages=external --outfile=.phoenix-run/fork-build.mjs --log-level=warning
$B scripts/phoenix-fork/send.ts --bundle --platform=node --format=esm --packages=external --outfile=.phoenix-run/fork-send.mjs --log-level=warning
echo "== $(date -u +%FT%TZ) reading mainnet state (read-only) and patching it for the fork"
node .phoenix-run/fork-build.mjs 2>&1 | grep -v Deprecation
cd "$PHOENIX_FORK_DIR"
rm -rf ledger
ARGS=(--ledger ledger --reset --quiet --rpc-port 8960 --faucet-port 8962 --bind-address 127.0.0.1 --account-dir accounts --clone-feature-set --url https://api.mainnet-beta.solana.com)
for p in $(node -e 'console.log(JSON.parse(require("fs").readFileSync("meta.json")).programs.join(" "))'); do ARGS+=(--bpf-program "$p" "accounts/$p.so"); done
"$BIN" "${ARGS[@]}" > validator.out 2>&1 &
PID=$!
cd - >/dev/null
for i in $(seq 1 60); do curl -sf -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' localhost:8960 | grep -q ok && break; sleep 2; done
echo "== fork up on :8960 (pid $PID)"
node .phoenix-run/fork-send.mjs 2>&1 | grep -v Deprecation
