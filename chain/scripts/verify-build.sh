#!/usr/bin/env bash
# MIT · Copyright (c) 2026 Nivesh Gajengi
# Reproducible build check of the Clashy program. Builds the SBPF v3 program devnet runs (scripts/build-v3.sh: pinned
# cargo-build-sbf 4.5.0 + platform-tools v1.56), prints its executable hash and, with a program id, compares it with
# the bytes deployed on chain.
#
#   bash scripts/verify-build.sh                        build + hash   (target/deploy-v3/clashy.so)
#   bash scripts/verify-build.sh <program-id> [rpc]     also compare with the deployed program (default rpc: devnet)
#
# The hash is solana-verify's: sha256 of the ELF with trailing zero bytes removed (the program data account is padded
# with zeros, so the deployed copy hashes the same way). With solana-verify installed this script calls it
# (`get-executable-hash` / `get-program-hash`); without it, the same hash comes from `solana program dump` + shasum.
#
# Why not `solana-verify build` (Docker): its published images (solanafoundation/solana-verifiable-build:3.x) build
# SBPF v0, and devnet refuses v0 deployments since slot 528,768,000 (chain/UPGRADE.md section 0). Remote verification
# (OtterSec's API, the explorers' "verified" badge) needs an image with Agave >= 4.5 and `-- --arch v3` passed through to
# cargo build-sbf:
#   solana-verify verify-from-repo -u <rpc> --program-id <program-id> https://github.com/KristenAB/clashy \
#     --commit-hash <commit> --library-name clashy --mount-path chain --base-image <v3-capable image> --remote -- --arch v3
# That path is not run yet (no v3-capable image published when this was written); docs/MAINNET.md step 4.
#
# Needs: the solana CLI (for the on-chain comparison) and the toolchain build-v3.sh installs on the SSD. Reads no key.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
cd "$HERE"
bash scripts/build-v3.sh >&2
SO=target/deploy-v3/clashy.so

# sha256 of a file with its trailing zero bytes removed (what solana-verify hashes)
strip_hash() { python3 -c 'import hashlib,sys; d=open(sys.argv[1],"rb").read().rstrip(b"\0"); print(hashlib.sha256(d).hexdigest())' "$1"; }

if command -v solana-verify >/dev/null; then HASH=$(solana-verify get-executable-hash "$SO"); else HASH=$(strip_hash "$SO"); fi
echo "clashy.so (SBPF v3) executable hash: $HASH"
if [ "${1:-}" != "" ]; then
  RPC=${2:-https://api.devnet.solana.com}
  if command -v solana-verify >/dev/null; then
    ONCHAIN=$(solana-verify get-program-hash -u "$RPC" "$1")
  else
    TMP=$(mktemp -d "${TMPDIR:-/tmp}/clashy-verify.XXXXXX"); trap 'rm -rf "$TMP"' EXIT
    solana program dump -u "$RPC" "$1" "$TMP/onchain.so" >/dev/null
    ONCHAIN=$(strip_hash "$TMP/onchain.so")
  fi
  echo "deployed $1 on $RPC: $ONCHAIN"
  [ "$HASH" = "$ONCHAIN" ] && echo "MATCH: the deployed program is this commit's build" || { echo "MISMATCH" >&2; exit 1; }
fi
