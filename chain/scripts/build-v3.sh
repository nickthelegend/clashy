#!/usr/bin/env bash
# Builds the SBPF v3 program devnet (and later mainnet) needs: devnet activated disable_sbpf_v0_v1_v2_deployment
# (B8JJXCy5…) at slot 528,768,000, so only v3 ELFs can be deployed or upgraded there. See chain/UPGRADE.md section 0.
#
#   cargo-build-sbf 4.5.0 (crates.io; the one Agave 4.5's own cargo-build-sbf wrapper installs)
#   platform-tools v1.56 (Rust 1.89.0, the same rustc as the v1.52 the v0 `anchor build` uses; v1.53 is the first
#                         with SBPF v3, and cargo-build-sbf recommends v1.56 for its v3 fixes)
#
# Output: target/deploy-v3/clashy.so (checked: ELF e_flags must be 3). `anchor build` stays as it is for the IDL,
# the TypeScript types and the v0 .so the local stack has always run.
#
# Toolchains live on the SSD, never on the boot disk:
#   CLASHY_SBF_HOME      default /Volumes/Extreme SSD/dev-cache/solana-sbf
#     cargo-build-sbf-4.5.0/bin/cargo-build-sbf   (cargo install cargo-build-sbf@4.5.0 --locked --root …)
#     platform-tools/v1.56/platform-tools         (downloaded by cargo-build-sbf on first use, SOLANA_PLATFORM_TOOLS_DIR)
# On a fresh machine this script installs both there (cargo-build-sbf 4.5.0 needs rustc >= 1.97.1 to compile itself;
# set CLASHY_HOST_RUST to a toolchain that new, e.g. 1.99.0 or stable).
set -euo pipefail

CBS_VERSION=4.5.0
TOOLS_VERSION=v1.56
HERE="$(cd "$(dirname "$0")/.." && pwd)"
SBF_HOME=${CLASHY_SBF_HOME:-/Volumes/Extreme SSD/dev-cache/solana-sbf}
CBS="$SBF_HOME/cargo-build-sbf-$CBS_VERSION/bin/cargo-build-sbf"
export SOLANA_PLATFORM_TOOLS_DIR="$SBF_HOME/platform-tools"
mkdir -p "$SOLANA_PLATFORM_TOOLS_DIR"

if [ ! -x "$CBS" ]; then
  echo "installing cargo-build-sbf $CBS_VERSION into $SBF_HOME"
  BUILD_TMP="$SBF_HOME/.cbs-build"
  (cd "$SBF_HOME" && CARGO_TARGET_DIR="$BUILD_TMP" cargo "+${CLASHY_HOST_RUST:-stable}" install "cargo-build-sbf@$CBS_VERSION" \
    --locked --root "$SBF_HOME/cargo-build-sbf-$CBS_VERSION")
  rm -rf "$BUILD_TMP"
fi
"$CBS" --version | head -1

cd "$HERE"
OUT=target/deploy-v3
"$CBS" --tools-version "$TOOLS_VERSION" --arch v3 --manifest-path programs/clashy/Cargo.toml --sbf-out-dir "$OUT"

# cargo-build-sbf writes a fresh random program keypair next to the .so when none is there. It is not the program's
# key (that is target/deploy/clashy-keypair.json, and devnet upgrades by address anyway), so drop it.
rm -f "$OUT/clashy-keypair.json"
SO="$OUT/clashy.so"
FLAGS=$(node -e 'const b=require("fs").readFileSync(process.argv[1]); console.log(b.readUInt32LE(48))' "$SO")
SIZE=$(wc -c <"$SO" | tr -d ' ')
[ "$FLAGS" = "3" ] || { echo "!! $SO has ELF e_flags $FLAGS, not 3 (SBPF v3)" >&2; exit 1; }
echo "SBPF v3 (e_flags $FLAGS): $SO, $SIZE bytes, sha256 $(shasum -a 256 "$SO" | cut -d' ' -f1)"
