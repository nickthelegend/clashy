#!/usr/bin/env bash
# Makes Clashy's three mainnet keypairs on this Mac if they don't exist yet (never overwrites one), and prints only
# their public addresses. The seed phrases are not shown or saved: back up the .json files themselves (owner-only).
#   bash scripts/mainnet-keys.sh   ->  .keys/mainnet-admin.json (fund this one), mainnet-sponsor.json, mainnet-crank.json,
#                                       mainnet-phoenix.json (the house's Phoenix trader and Flight builder; funded separately)
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .keys; chmod 700 .keys
for k in admin sponsor crank phoenix; do
  f=".keys/mainnet-$k.json"
  [ -f "$f" ] || { solana-keygen new --no-bip39-passphrase --silent -o "$f" >/dev/null; chmod 600 "$f"; }
done
echo "Fund this one address (SOL + the house USDC; docs/MAINNET.md): $(solana-keygen pubkey .keys/mainnet-admin.json)"
echo "sponsor $(solana-keygen pubkey .keys/mainnet-sponsor.json) · crank $(solana-keygen pubkey .keys/mainnet-crank.json) (both topped up from the admin key by mainnet-deploy.sh)"
echo "Phoenix house trader + Flight builder (fund separately with 0.1 SOL + 100 USDC, docs/MAINNET.md): $(solana-keygen pubkey .keys/mainnet-phoenix.json)"
