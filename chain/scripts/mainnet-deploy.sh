#!/usr/bin/env bash
# Clashy on Solana mainnet + MagicBlock's mainnet Private Ephemeral Rollup, in one command.
#
#   Rehearsal (no real money): bash scripts/mainnet-deploy.sh --dry-run
#     Starts a local validator that clones mainnet (scripts/mainnet-fork.sh), makes throwaway keys, and runs every step
#     below against it with mainnet's rules (CLASHY_FORK=mainnet). Writes docs/proof/mainnet-dryrun.json.
#
#   Real deploy (Nick only): CLASHY_MAINNET_GO=yes bash scripts/mainnet-deploy.sh --real-money
#     CLASHY_AUTHORITY=<admin keypair file>   the ONE address Nick funds (SOL + the house USDC); also the upgrade authority
#     CLASHY_SPONSOR=<keypair file>           fee/rent sponsor for the relay (topped up from the admin key)
#     CLASHY_CRANK=<keypair file>             price crank + backup keeper (topped up from the admin key; not the admin key)
#     CLASHY_TREASURY=<wallet address>        receives the 3% rake in USDC
#     CLASHY_BASE=<paid mainnet RPC URL>      Helius / Triton / OrbitFlare; never printed
#     optional: CLASHY_HOUSE_USDC (default 100), CLASHY_SPONSOR_SOL (0.5), CLASHY_CRANK_SOL (0.3),
#               CLASHY_SWEEP_TO=<wallet> (returns the admin key's leftover SOL above 0.05 at the end)
#
# Steps: build check -> program deploy (or upgrade, through a buffer) -> config, coins, Clashy feeds and boards
# (crank.ts --setup-only) -> MagicBlock: TEE rollup pinned, SOL/BTC/ETH on MagicBlock's oracle, keeper + Magic Action
# escrow (magicblock-setup.ts) -> game-trade desk with 36 markets and the house USDC (desk-setup.ts) -> record
# (docs/proof/mainnet.json + README table) -> sweep. Every step reads the chain first, so a rerun only does what's left.
# It prints addresses only, never a key.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
cd "$HERE"
MODE="${1:-}"
ROOT="$(cd "$HERE/.." && pwd)"
LOCK="/Volumes/Extreme SSD/Projects/grokbot/.locks/chain"
export CLASHY_ER="${CLASHY_ER:-https://mainnet-tee.magicblock.app}"
export CLASHY_ER_VALIDATOR="${CLASHY_ER_VALIDATOR:-MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo}"
export CLASHY_USDC_MINT=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v
export CLASHY_NET=mainnet CLASHY_ROLE=admin
HOUSE_USDC="${CLASHY_HOUSE_USDC:-100}"
SPONSOR_SOL="${CLASHY_SPONSOR_SOL:-0.5}"
CRANK_SOL="${CLASHY_CRANK_SOL:-0.3}"
FORK_PID=""

case "$MODE" in
  --dry-run)
    OUT="$ROOT/docs/proof/mainnet-dryrun.json"
    # relative path: the Solana CLI reads a keypair path with a space in it ("Extreme SSD") as a bad signer source
    KEYS=.mainnet-fork-keys; rm -rf "$KEYS"; mkdir -p "$KEYS"; chmod 700 "$KEYS"
    for k in admin sponsor crank treasury; do solana-keygen new --no-bip39-passphrase --silent --force -o "$KEYS/$k.json" >/dev/null; done
    export CLASHY_AUTHORITY="$KEYS/admin.json" CLASHY_SPONSOR="$KEYS/sponsor.json" CLASHY_CRANK="$KEYS/crank.json"
    CLASHY_TREASURY="$(solana-keygen pubkey "$KEYS/treasury.json")"; export CLASHY_TREASURY
    # one chain validator at a time on this Mac
    until mkdir "$LOCK" 2>/dev/null; do echo "waiting for the chain lock ($(cat "$LOCK/owner" 2>/dev/null))"; sleep 30; done
    echo "grokbot-new $(date -u +%FT%TZ)" > "$LOCK/owner"
    cleanup() { bash scripts/mainnet-fork.sh --stop >/dev/null 2>&1 || true; rm -rf "$LOCK" "$KEYS"; }
    trap cleanup EXIT
    bash scripts/mainnet-fork.sh "$(solana-keygen pubkey "$CLASHY_AUTHORITY")" "$HOUSE_USDC"
    export CLASHY_FORK=mainnet CLASHY_BASE=http://127.0.0.1:8941
    URL="$CLASHY_BASE"
    # the fork's faucet stands in for Nick funding the one address: the program rent plus the setup float
    solana airdrop 20 "$(solana-keygen pubkey "$CLASHY_AUTHORITY")" --url "$URL" >/dev/null
    echo "dry run on a mainnet fork ($URL) · rollup $CLASHY_ER (read only: the fork's delegations never reach it)"
    ;;
  --real-money)
    if [ "${CLASHY_MAINNET_GO:-}" != "yes" ]; then
      echo "Refusing: this moves real money on mainnet. Set CLASHY_MAINNET_GO=yes and pass --real-money (Nick only)." >&2; exit 1
    fi
    OUT="$ROOT/docs/proof/mainnet.json"
    missing=()
    for v in CLASHY_AUTHORITY CLASHY_SPONSOR CLASHY_CRANK CLASHY_TREASURY CLASHY_BASE; do [ -n "${!v:-}" ] || missing+=("$v"); done
    [ ${#missing[@]} -eq 0 ] || { echo "Setup required: set ${missing[*]} (see the header of this script)" >&2; exit 1; }
    case "$CLASHY_BASE" in *devnet*|*testnet*|*127.0.0.1*|*localhost*) echo "CLASHY_BASE is not a mainnet RPC" >&2; exit 1 ;; esac
    unset CLASHY_FORK
    URL="$CLASHY_BASE"
    # round 6 (N6-M2): real money only on a commit whose On-chain workflow passed (docs/MAINNET.md, "Before real money")
    bash scripts/onchain-green.sh
    ;;
  *) echo "usage: bash scripts/mainnet-deploy.sh --dry-run | CLASHY_MAINNET_GO=yes bash scripts/mainnet-deploy.sh --real-money" >&2; exit 1 ;;
esac

for f in "$CLASHY_AUTHORITY" "$CLASHY_SPONSOR" "$CLASHY_CRANK"; do [ -f "$f" ] || { echo "Setup required: $f is not a keypair file" >&2; exit 1; }; done
ADMIN=$(solana-keygen pubkey "$CLASHY_AUTHORITY")
SPONSOR=$(solana-keygen pubkey "$CLASHY_SPONSOR")
CRANK=$(solana-keygen pubkey "$CLASHY_CRANK")
[ "$CRANK" != "$ADMIN" ] || { echo "The crank key is the admin key; give the crank its own keypair (the program refuses this)" >&2; exit 1; }
step() { echo; echo "== $*"; }

step "1/7 build check"
SO=target/deploy/clashy.so
[ -s "$SO" ] || { echo "Build first: anchor build" >&2; exit 1; }
PROGRAM=$(solana-keygen pubkey target/deploy/clashy-keypair.json)
IDL_ID=$(node -e "console.log(require('./target/idl/clashy.json').address)")
[ "$PROGRAM" = "$IDL_ID" ] || { echo "target/idl/clashy.json names $IDL_ID but the program keypair is $PROGRAM: rebuild" >&2; exit 1; }
SIZE=$(stat -f%z "$SO" 2>/dev/null || stat -c%s "$SO")
echo "program $PROGRAM · $SIZE bytes · sha256 $(shasum -a 256 "$SO" | cut -c1-16)…"
RENT=$(solana rent "$SIZE" --url "$URL" --lamports | awk '/Rent-exempt minimum/ {print $3}')
SOL_FLOAT=$(node -e "console.log(Math.round(($SPONSOR_SOL+$CRANK_SOL+0.2)*1e9))")
NEED=$(( RENT + SOL_FLOAT + 300000000 ))
HAVE=$(solana balance "$ADMIN" --url "$URL" --lamports | awk '{print $1}')
echo "admin $ADMIN holds $HAVE lamports; this deploy needs about $NEED (program rent $RENT, sponsor + crank + keeper float, fees)"
if solana program show "$PROGRAM" --url "$URL" >/dev/null 2>&1; then
  echo "program already deployed: this run upgrades it if the build changed"
elif [ "$HAVE" -lt "$NEED" ]; then
  echo "Not enough SOL on $ADMIN (have $HAVE, need about $NEED lamports). Fund this one address and rerun." >&2; exit 1
fi

step "2/7 program deploy (or upgrade through a buffer)"
# --max-len = the exact size: rent for the program once; a bigger later build needs `solana program extend` first
solana program deploy "$SO" --program-id target/deploy/clashy-keypair.json --max-len "$SIZE" \
  --keypair "$CLASHY_AUTHORITY" --upgrade-authority "$CLASHY_AUTHORITY" --url "$URL" --with-compute-unit-price 10000 \
  | grep -E "^(Program Id|Signature)" || true
solana program show "$PROGRAM" --url "$URL" | grep -E "Authority|Data Length"

step "3/7 fund the sponsor and crank from the admin key"
top_up() { # $1 pubkey $2 SOL target
  local have want; have=$(solana balance "$1" --url "$URL" --lamports | awk '{print $1}'); want=$(node -e "console.log(Math.round($2*1e9))")
  if [ "$have" -lt "$want" ]; then
    solana transfer "$1" "$(node -e "console.log(($want-$have)/1e9)")" --from "$CLASHY_AUTHORITY" --fee-payer "$CLASHY_AUTHORITY" \
      --allow-unfunded-recipient --url "$URL" --no-wait >/dev/null && echo "topped up $1 to $2 SOL"
  else echo "$1 already holds $(node -e "console.log($have/1e9)") SOL"; fi
}
top_up "$SPONSOR" "$SPONSOR_SOL"; top_up "$CRANK" "$CRANK_SOL"
sleep 2

step "4/7 config, coins, Clashy price feeds and boards"
npx tsx scripts/crank.ts --setup-only

step "5/7 MagicBlock: TEE rollup, oracle coins, keeper + Magic Action escrow"
npx tsx scripts/magicblock-setup.ts

step "6/7 game-trade desk and house ($HOUSE_USDC USDC from the admin wallet)"
npx tsx scripts/desk-setup.ts "$HOUSE_USDC"

step "7/7 record"
mkdir -p "$ROOT/docs/proof"
if [ "$MODE" = --real-money ]; then npx tsx scripts/mainnet-record.ts "$OUT" --readme; else npx tsx scripts/mainnet-record.ts "$OUT"; fi
if [ -n "${CLASHY_SWEEP_TO:-}" ]; then
  LEFT=$(solana balance "$ADMIN" --url "$URL" --lamports | awk '{print $1}')
  if [ "$LEFT" -gt 60000000 ]; then
    solana transfer "$CLASHY_SWEEP_TO" "$(node -e "console.log(($LEFT-50000000)/1e9)")" --from "$CLASHY_AUTHORITY" --fee-payer "$CLASHY_AUTHORITY" \
      --allow-unfunded-recipient --url "$URL" >/dev/null && echo "swept the admin key's leftover SOL (kept 0.05 for upgrades) to $CLASHY_SWEEP_TO"
  fi
fi
cat <<EOF

Done ($MODE). Program $PROGRAM, proof in ${OUT#$ROOT/}.
Next (real deploy only):
  - move the upgrade authority to a Squads multisig:  solana program set-upgrade-authority $PROGRAM --new-upgrade-authority <squads vault> --keypair \$CLASHY_AUTHORITY --url \$CLASHY_BASE
  - run the relay, crank and indexer for mainnet:     bash deploy/up.sh mainnet   (on the VPS, with deploy/mainnet.env; sponsor and crank keys only)
  - build and ship the mainnet web app:               cd app && NETWORK=mainnet bash scripts/build-web.sh
EOF
