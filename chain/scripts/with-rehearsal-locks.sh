#!/usr/bin/env bash
# Run a build/browser job under heavy, or a fork under both machine-wide locks.
set -eu
root="$(cd "$(dirname "$0")/../../../.." && pwd)/.locks"
mode="$1"; shift
case "$mode" in heavy|chain) ;; *) exit 2 ;; esac
release() {
  local lock
  for lock in "$root/chain" "$root/heavy"; do
    if [[ "$(cat "$lock/pid" 2>/dev/null || true)" == "$$" ]]; then rm -rf "$lock"; fi
  done
}
trap release EXIT
trap 'exit 130' INT TERM
owner_pid() {
  cat "$1/pid" 2>/dev/null || sed -nE 's/.*pid=([0-9]+).*/\1/p' "$1/owner" 2>/dev/null || true
}
acquire() {
  local lock="$root/$1" pid
  if ! mkdir -m 700 "$lock" 2>/dev/null; then
    pid="$(owner_pid "$lock")"
    if [[ "$pid" =~ ^[0-9]+$ ]] && ! kill -0 "$pid" 2>/dev/null && [[ "$(owner_pid "$lock")" == "$pid" ]]; then
      rm -rf "$lock"
    fi
    return 1
  fi
  echo "$$" > "$lock/pid"
  echo "clashy game perps pid=$$" > "$lock/owner"
}
# Another job may already have the chain lock and still need heavy. Hold both or neither while waiting.
while :; do
  if acquire heavy && { [[ "$mode" == heavy ]] || acquire chain; }; then break; fi
  release
  sleep 30
done
"$@"
