#!/usr/bin/env bash
# MIT · Copyright (c) 2026 Nivesh Gajengi
# One command: record a REAL 1v1 clash on Solana devnet from both phones, then render a 20 s vertical KO clip.
#
#   scripts/clips/clip.sh                 (from projects/clashy)
#
# It serves the device-wallet web build (app/dist-devwallet) on :8099, starts its own loopback dev-open relay on :8796
# (CLIP_WEB_PORT / CLIP_RELAY_PORT to change), runs record.mts (two fresh test players, 6 test USDC each from the bank,
# a 5 test USDC crypto clash, leftovers sent back), then render.mjs. Everything it starts is stopped on exit.
# Output: $CLIP_OUT_ROOT/<date>-<duel>/ (default grokbot/marketing/clashy-clips) with clip.mp4, poster.jpg, meta.json,
# caption.txt. Raw frames live in $CLIP_TMP (default /Volumes/Extreme SSD/dev-cache/tmp/clashy-clips) and are deleted after a
# good render unless KEEP_RAW=1. Re-render a kept run: node scripts/clips/render.mjs <runDir> <outDir>
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WEB_PORT="${CLIP_WEB_PORT:-8099}"
RELAY_PORT="${CLIP_RELAY_PORT:-8796}"
TMP_ROOT="${CLIP_TMP:-/Volumes/Extreme SSD/dev-cache/tmp/clashy-clips}"
OUT_ROOT="${CLIP_OUT_ROOT:-$ROOT/../../marketing/clashy-clips}"
RUN="$TMP_ROOT/run-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$RUN" "$OUT_ROOT"

die() { echo "clip: $*" >&2; exit 1; }
WEB_DIR="${CLIP_WEB_DIR:-dist-devwallet}"
[ -f "$ROOT/app/$WEB_DIR/index.html" ] || die "Setup required: the device-wallet web build app/$WEB_DIR (see scripts/clips/README.md: npx expo export -p web with EXPO_PUBLIC_CLASHY_DEV_WALLET=1 and EXPO_PUBLIC_CLASHY_PHOENIX)"
# the venue panel on the clash screen reads the hosted hedger; a build without its address shows "hedger offline"
grep -rqs "clashy-phoenix" "$ROOT/app/$WEB_DIR/_expo" || die "Setup required: app/$WEB_DIR was built without EXPO_PUBLIC_CLASHY_PHOENIX (the hosted hedger, https://clashy-phoenix.201-18-198-162.sslip.io), so the clip would show 'hedger offline'"
[ -f "$ROOT/chain/.devnet.env" ] || die "Setup required: chain/.devnet.env (devnet RPC, rollup and key paths)"
[ -f "$ROOT/chain/.keys/devnet-deployer.json" ] || die "Setup required: the test-USDC bank key chain/.keys/devnet-deployer.json"
command -v ffmpeg >/dev/null || die "Setup required: ffmpeg"
for p in "$WEB_PORT" "$RELAY_PORT"; do
  if lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1; then die "port $p is already in use (set CLIP_WEB_PORT / CLIP_RELAY_PORT)"; fi
done

PIDS=()
cleanup() {
  for pid in "${PIDS[@]:-}"; do [ -n "$pid" ] && kill "$pid" 2>/dev/null || true; done
  sleep 1
  for pid in "${PIDS[@]:-}"; do [ -n "$pid" ] && kill -9 "$pid" 2>/dev/null || true; done
}
trap cleanup EXIT INT TERM

echo "clip: run dir $RUN"
node "$ROOT/app/scripts/serve-web.mjs" "$WEB_PORT" "$WEB_DIR" >"$RUN/web.log" 2>&1 &
PIDS+=($!)

# the relay: loopback only, dev-open (no sign-in) for these two device test wallets; it refuses mainnet and public binds
(
  cd "$ROOT/chain"
  set -a; source .devnet.env; set +a
  CLASHY_ROLE=relay CLASHY_SPONSOR_PORT="$RELAY_PORT" CLASHY_APP_ORIGIN="http://127.0.0.1:$WEB_PORT" CLASHY_RELAY_DEV_OPEN=1 \
    exec node_modules/.bin/tsx scripts/sponsor.ts
) >"$RUN/relay.log" 2>&1 &
PIDS+=($!)

for i in $(seq 1 60); do
  if curl -s -o /dev/null "http://127.0.0.1:$WEB_PORT/" && lsof -nP -iTCP:"$RELAY_PORT" -sTCP:LISTEN >/dev/null 2>&1; then break; fi
  [ "$i" = 60 ] && die "web build or relay did not start (see $RUN/web.log, $RUN/relay.log)"
  sleep 1
done
echo "clip: web build on :$WEB_PORT, relay on :$RELAY_PORT"

(
  cd "$ROOT/chain"
  set -a; source .devnet.env; set +a
  unset CLASHY_FAUCET
  CLASHY_TEST_USDC_FROM=.keys/devnet-deployer.json CLIP_RELAY_PORT="$RELAY_PORT" CLIP_APP_URL="http://127.0.0.1:$WEB_PORT" \
    node_modules/.bin/tsx ../scripts/clips/record.mts "$RUN"
) || die "recording failed (see $RUN/run.log)"

cleanup; PIDS=()

DUEL="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).duel)' "$RUN/record.json")"
OUT="$OUT_ROOT/$(date -u +%Y-%m-%d)-${DUEL:0:8}"
node "$ROOT/scripts/clips/render.mjs" "$RUN" "$OUT" || die "render failed (raw frames kept in $RUN)"
cp "$RUN/run.log" "$OUT/run.log"
if [ "${KEEP_RAW:-0}" != 1 ]; then rm -rf "$RUN"; else echo "clip: raw frames kept in $RUN"; fi
echo "clip: $OUT/clip.mp4"
