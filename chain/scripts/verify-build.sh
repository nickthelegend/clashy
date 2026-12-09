#!/usr/bin/env bash
# MIT · Copyright (c) 2026 Nivesh Gajengi
# Verifiable build of the Clashy program (audit: "no verifiable build"). Builds clashy.so inside the pinned Docker image
# with solana-verify, prints its hash, and (with an address) compares it to the program deployed on chain.
#
#   bash scripts/verify-build.sh                        build + hash  (target/deploy/clashy.so)
#   bash scripts/verify-build.sh <program-id> [rpc]     also compare with the deployed program
#
# After a deploy, anyone can check the deployed bytes against the public repo at a commit (OtterSec's API keeps the
# result and explorers show "verified"):
#   solana-verify verify-from-repo -u <rpc> --program-id <program-id> https://github.com/KristenAB/clashy \
#     --commit-hash <commit> --library-name clashy --mount-path chain --remote
# For a program whose upgrade authority is a Squads multisig, upload the verification PDA from the multisig instead
# (solana-verify export-pda-tx ... then propose it in Squads); see docs/MAINNET.md.
#
# Needs: Docker (on this Mac: colima; keep its VM disk on the SSD with COLIMA_HOME, the boot disk is small) and
# solana-verify (cargo install solana-verify --locked). Nothing here reads a key.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
cd "$HERE"
command -v solana-verify >/dev/null || { echo "Setup required: solana-verify (cargo install solana-verify --locked)" >&2; exit 2; }
docker info >/dev/null 2>&1 || { echo "Setup required: a running Docker daemon (colima start, with COLIMA_HOME on the SSD)" >&2; exit 2; }
# the image pins the Solana CLI and Rust the program is built with (chain/rust-toolchain.toml: 1.89.0, Agave 3.1)
IMAGE=${CLASHY_VERIFY_IMAGE:-solanafoundation/solana-verifiable-build:3.1.11}
solana-verify build --library-name clashy --base-image "$IMAGE" .
HASH=$(solana-verify get-executable-hash target/deploy/clashy.so)
echo "clashy.so executable hash: $HASH"
if [ "${1:-}" != "" ]; then
  RPC=${2:-https://api.mainnet-beta.solana.com}
  ONCHAIN=$(solana-verify get-program-hash -u "$RPC" "$1")
  echo "deployed $1 on $RPC: $ONCHAIN"
  [ "$HASH" = "$ONCHAIN" ] && echo "MATCH: the deployed program is this commit's build" || { echo "MISMATCH" >&2; exit 1; }
fi
