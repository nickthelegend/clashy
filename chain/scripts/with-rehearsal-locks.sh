#!/usr/bin/env bash
# Run a build/browser job under heavy, or a fork under both machine-wide locks.
set -eu
root="$(cd "$(dirname "$0")/../../../.." && pwd)/.locks"
held=()
release() {
  for lock in "${held[@]}"; do
    if [[ "$(cat "$lock/pid" 2>/dev/null)" == "$$" ]]; then rm -rf "$lock"; fi
  done
}
trap release EXIT
trap 'exit 130' INT TERM
acquire() {
  local lock="$root/$1" pid
  until mkdir -m 700 "$lock" 2>/dev/null; do
    pid="$(cat "$lock/pid" 2>/dev/null || sed -nE 's/.*pid=([0-9]+).*/\1/p' "$lock/owner" 2>/dev/null || true)"
    if [[ "$pid" =~ ^[0-9]+$ ]] && ! kill -0 "$pid" 2>/dev/null; then
      [[ "$(cat "$lock/pid" 2>/dev/null || true)" == "$pid" ]] && rm -rf "$lock"
    else sleep 30; fi
  done
  held+=("$lock")
  echo "$$" > "$lock/pid"
  echo "clashy game perps pid=$$" > "$lock/owner"
}
mode="$1"; shift
case "$mode" in heavy|chain) ;; *) exit 2 ;; esac
acquire heavy
if [[ "$mode" == chain ]]; then acquire chain; fi
"$@"
