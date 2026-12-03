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
    CLASHY_GAME_IDS="$id" bash scripts/phoenix-fork/game-rounds.sh --fork-only || failed=1
  done < <(node -e 'for(const g of require(process.env.CLASHY_GAME_REPORT).games) if(g.rehearsal?.length) console.log(g.id)')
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
      if(r.status==="failed") console.log(r.game,r.venue);
    }')
  exit "$failed"
fi
umask 077
mkdir -p .phoenix-fork
export PHOENIX_FORK_DIR="$(mktemp -d "$PWD/.phoenix-fork/game-rounds.XXXXXX")"
validator=""
cleanup() {
  if [[ -n "$validator" ]]; then kill "$validator" 2>/dev/null || true; wait "$validator" 2>/dev/null || true; fi
  rm -rf "$PHOENIX_FORK_DIR"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
bin="$PWD/.localnet/agave-4.5.0-beta.0/solana-release/bin/solana-test-validator"
[[ -x "$bin" ]] || { echo 'Missing local Agave validator'; exit 1; }
node_modules/.bin/tsx scripts/phoenix-fork/build.ts
(
  cd "$PHOENIX_FORK_DIR"
  args=(--ledger ledger --quiet --rpc-port 8960 --faucet-port 8962 --bind-address 127.0.0.1 --account-dir accounts --clone-feature-set --url https://api.mainnet-beta.solana.com)
  for program in $(node -p 'require("./meta.json").programs.join(" ")'); do args+=(--bpf-program "$program" "accounts/$program.so"); done
  exec "$bin" "${args[@]}"
) > "$PHOENIX_FORK_DIR/validator.out" 2>&1 &
validator=$!
for i in {1..60}; do
  kill -0 "$validator" || { tail -12 "$PHOENIX_FORK_DIR/validator.out"; exit 1; }
  if curl -sf --max-time 2 -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' 127.0.0.1:8960 | grep -q '"ok"'; then break; fi
  sleep 2
done
if [[ "${1:-}" == --fork-only ]]; then
  node_modules/.bin/tsx --test --test-name-pattern='game round venue proofs' tests/game-perps.test.ts
else
  node_modules/.bin/tsx --test tests/game-perps.test.ts
fi
