#!/usr/bin/env bash
# Usage from chain: bash scripts/with-rehearsal-locks.sh chain bash scripts/phoenix-fork/game-rounds.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${CLASHY_PHOENIX_RPC:?Set the mainnet RPC environment variable}"
export CLASHY_GAME_REPORT="${CLASHY_GAME_REPORT:-$PWD/../docs/proof/game-perps.json}" CLASHY_DESK_MARKETS="$PWD/markets.json"
# A new genesis per failed game restores the two-sided book and oracle accounts.
if [[ "${1:-}" == --plans ]]; then
  failed=0
  while read -r id; do
    echo "Rehearsing plan: $id"
    CLASHY_GAME_IDS="$id" bash scripts/phoenix-fork/game-rounds.sh --fork-only || failed=1
  done < <(node -e 'const ids=process.env.CLASHY_GAME_IDS?.split(","); for(const g of require(process.env.CLASHY_GAME_REPORT).games) if(g.rehearsal?.length && (!ids || ids.includes(g.id))) console.log(g.id)')
  exit "$failed"
fi
if [[ "${1:-}" == --retry-failed ]]; then
  # Replay the original failed leg, including the retired guess route, only in this historical fork audit.
  baseline=$(mktemp)
  trap 'rm -f "$baseline"' EXIT
  git show 8d30324:docs/proof/game-perps.json > "$baseline"
  export CLASHY_GAME_REPORT="$baseline"
  failed=0
  while read -r id venue; do
    echo "Retrying $venue: $id"
    if [[ "$venue" == phoenix-* ]]; then
      CLASHY_GAME_IDS="$id" bash scripts/phoenix-fork/game-rounds.sh --fork-only || failed=1
    else
      CLASHY_GAME_IDS="$id" CLASHY_PUBLIC_GAME_PROOFS=1 node_modules/.bin/tsx --test --test-name-pattern='public venue game proofs' tests/game-perps.test.ts || failed=1
    fi
  done < <(node -e '
    const {execFileSync}=require("node:child_process");
    const tree="8d30324", dir="docs/proof/games";
    const names=execFileSync("git",["ls-tree","-r","--name-only",tree,"--",dir],{encoding:"utf8",cwd:".."}).trim().split("\n");
    for (const name of names) {
      const r=JSON.parse(execFileSync("git",["show",tree+":"+name],{encoding:"utf8"}));
      const ids=process.env.CLASHY_GAME_IDS?.split(",");
      if(r.status==="failed" && (!ids || ids.includes(r.game))) console.log(r.game,r.venue);
    }')
  exit "$failed"
fi
umask 077
mkdir -p .phoenix-fork
export PHOENIX_FORK_DIR="$(mktemp -d "$PWD/.phoenix-fork/game-rounds.XXXXXX")"
validator=""
hedger=""
cleanup() {
  if [[ -n "${maker:-}" ]]; then kill "$maker" 2>/dev/null || true; wait "$maker" 2>/dev/null || true; fi
  if [[ -n "$hedger" ]]; then kill "$hedger" 2>/dev/null || true; wait "$hedger" 2>/dev/null || true; fi
  if [[ -n "$validator" ]]; then kill "$validator" 2>/dev/null || true; wait "$validator" 2>/dev/null || true; fi
  rm -rf "$PHOENIX_FORK_DIR"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
bin="$PWD/.localnet/agave-4.5.0-beta.0/solana-release/bin/solana-test-validator"
[[ -x "$bin" ]] || { echo 'Missing local Agave validator'; exit 1; }
if [[ "${1:-}" == --capture ]]; then
  : "${CLASHY_CAPTURE_PROFILE:?Use the browser profile from --public-wallet}"
  : "${CLASHY_CAPTURE_WALLET:?Provide its public address}"
  : "${CLASHY_GAME_IDS:?Select eligible games to photograph}"
  for port in 8999 7799 8790 18964; do
    lsof -nP -iTCP:"$port" -sTCP:LISTEN -t >/dev/null || { echo "Local capture dependency offline at :$port"; exit 1; }
  done
  if lsof -nP -iTCP:8792 -sTCP:LISTEN -t >/dev/null; then echo 'The capture hedger port is occupied'; exit 1; fi
else
  unset CLASHY_CAPTURE_WALLET
fi
# Reuse the exchange metadata client for this one genesis, including the house setup.
node --import tsx --input-type=module -e '
  import { withVenueSession } from "./scripts/phoenix/venue.ts";
  await withVenueSession(() => import("./scripts/phoenix-fork/build.ts"));'
(
  cd "$PHOENIX_FORK_DIR"
  args=(--ledger ledger --quiet --rpc-port 8960 --faucet-port 8962 --bind-address 127.0.0.1 --account-dir accounts --clone-feature-set --url mainnet)
  if [[ "${1:-}" == --capture ]]; then args+=(--gossip-port 18100 --dynamic-port-range 18101-18161); fi
  for program in $(node -p 'require("./meta.json").programs.join(" ")'); do args+=(--bpf-program "$program" "accounts/$program.so"); done
  exec "$bin" "${args[@]}"
) > "$PHOENIX_FORK_DIR/validator.out" 2>&1 &
validator=$!
for i in {1..60}; do
  if ! kill -0 "$validator" 2>/dev/null; then
    for log in "$PHOENIX_FORK_DIR/validator.out" "$PHOENIX_FORK_DIR/ledger/validator.log"; do
      if [[ -f "$log" ]]; then
        grep -Ei 'error|panic|fatal|fail|unavailable' "$log" | tail -10 | sed -E 's@(https?|wss?)://[^ ]+@[endpoint omitted]@g' || true
      fi
    done
    echo 'Phoenix fork validator exited during startup'
    exit 1
  fi
  if curl -sf --max-time 2 -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' 127.0.0.1:8960 | grep -q '"ok"'; then break; fi
  sleep 2
done
if [[ "${1:-}" == --capture ]]; then
  node_modules/.bin/tsx scripts/phoenix-fork/send.ts --setup-only
  export CLASHY_LOCAL=1 CLASHY_BASE=http://127.0.0.1:8999 CLASHY_ER=http://127.0.0.1:7799
  export CLASHY_PHOENIX_GAME_FORK=1 CLASHY_PHOENIX_MODE=live CLASHY_PHOENIX_BIND=127.0.0.1 CLASHY_PHOENIX_PORT=8792
  CLASHY_FLIGHT_BUILDER=$(node -p 'require(process.env.PHOENIX_FORK_DIR+"/meta.json").trader')
  export CLASHY_FLIGHT_BUILDER CLASHY_SIGNED_STILLS=1
  node --import tsx scripts/phoenix-hedger.ts > "$PHOENIX_FORK_DIR/hedger.log" 2>&1 &
  hedger=$!
  for i in {1..30}; do
    kill -0 "$hedger" || { echo 'Local capture hedger exited'; exit 1; }
    if curl -sf --max-time 2 http://127.0.0.1:8792/status >/dev/null; then break; fi
    sleep 1
  done
  # Fork-only liquidity at the cloned mark, so the app's orders meet a quote (labelled in signed-local.json).
  node --import tsx scripts/phoenix-fork/capture-maker.ts > "${CLASHY_CAPTURE_MAKER_LOG:-$PHOENIX_FORK_DIR/capture-maker.log}" 2>&1 &
  maker=$!
  export CLASHY_CAPTURE_MAKER=1
  node scripts/game-stills.mjs --fund-wallet
  IFS=',' read -ra game_ids <<< "$CLASHY_GAME_IDS"
  node scripts/game-stills.mjs "${game_ids[@]}"
elif [[ "${1:-}" == --fork-only ]]; then
  node_modules/.bin/tsx --test --test-name-pattern='game round venue proofs' tests/game-perps.test.ts
else
  node_modules/.bin/tsx --test tests/game-perps.test.ts
fi
