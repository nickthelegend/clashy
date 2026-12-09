#!/usr/bin/env bash
# MIT · Copyright (c) 2026 Nivesh Gajengi
# Build a release-signed Clashy APK for a network (arm64-v8a, R8 + resource shrinking).
#   bash scripts/build-android.sh [devnet|mainnet]      (default devnet)
# Signing: app/plugins/with-release-signing.js reads CLASHY_SIGNING_PROPERTIES (default
# /Volumes/Extreme SSD/Projects/clockin/.keys/clashy-signing.properties); a release build without it fails.
# Big outputs stay on the SSD: TMPDIR defaults to /Volumes/Extreme SSD/dev-cache/tmp.
# The APK lands in app/android/app/build/outputs/apk/release/app-release.apk; its signer and sha256 are printed.
set -euo pipefail
NET="${1:-devnet}"
cd "$(dirname "$0")/../app"
[ -f "env/$NET.env" ] || { echo "no app/env/$NET.env" >&2; exit 1; }
[ "$NET" != mainnet ] || [ "${CLASHY_MAINNET_GO:-}" = yes ] || { echo "refusing mainnet without CLASHY_MAINNET_GO=yes" >&2; exit 1; }
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export TMPDIR="${TMPDIR_OVERRIDE:-/Volumes/Extreme SSD/dev-cache/tmp}"
mkdir -p "$TMPDIR"
set -a; . "env/$NET.env"; set +a
# a store build never carries the device test key
unset EXPO_PUBLIC_CLASHY_DEV_WALLET
CI=1 npx expo prebuild --platform android --clean --no-install
cd android
./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a --no-daemon --max-workers=2
APK="$PWD/app/build/outputs/apk/release/app-release.apk"
BT="$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)"
"$BT/apksigner" verify --print-certs "$APK" | grep -E "certificate (DN|SHA-256 digest)"
shasum -a 256 "$APK"
ls -l "$APK" | awk '{print $5" bytes"}'
