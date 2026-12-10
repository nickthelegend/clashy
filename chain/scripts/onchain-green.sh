#!/usr/bin/env bash
# MIT · Copyright (c) 2026 Nivesh Gajengi
# The "On-chain CI green on the exact commit" gate (round 6, N6-M2). Run it before any program deploy or upgrade
# (devnet or mainnet): it refuses unless the On-chain workflow (.github/workflows/onchain.yml: clippy, the relay guards
# and every attack and game suite on a local MagicBlock stack built from the commit) passed on the commit being
# deployed. Twice in a row devnet was upgraded while that run was still going, and once it then went red.
#
#   bash scripts/onchain-green.sh                      # checks HEAD; exit 0 only if green
#   CLASHY_ONCHAIN_GATE_OVERRIDE="<reason>" bash …     # explicit override: prints the reason and goes on (say so in
#                                                        UPGRADE.md / the release notes)
#
# What it checks:
#   - chain/ has no uncommitted changes (the build would not be the commit CI ran);
#   - the commit CI ran is the latest one that touched chain/ or onchain.yml (the workflow only runs on those paths),
#     so a later docs-only commit on top is fine: its chain/ tree is the same;
#   - the On-chain workflow has a run with conclusion "success" for exactly that SHA on the primary repo
#     (CLASHY_CI_REPO, default KristenAB/clashy: it carries the local SHAs; the nickthelegend mirror re-authors them).
# Needs `gh` signed in with read access to the repo. Prints no tokens.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
REPO="${CLASHY_CI_REPO:-KristenAB/clashy}"
override() {
  if [ -n "${CLASHY_ONCHAIN_GATE_OVERRIDE:-}" ]; then
    echo "!! On-chain gate OVERRIDDEN: $1 (reason: $CLASHY_ONCHAIN_GATE_OVERRIDE)" >&2
    exit 0
  fi
  echo "Refusing: $1" >&2
  echo "Wait for the On-chain run to pass (gh run list -R $REPO -w On-chain), or set CLASHY_ONCHAIN_GATE_OVERRIDE=\"<reason>\"." >&2
  exit 1
}

cd "$ROOT"
if [ -n "$(git status --porcelain -- chain .github/workflows/onchain.yml)" ]; then
  override "chain/ has uncommitted changes, so the build is not the commit CI ran"
fi
SHA=$(git log -1 --format=%H -- chain .github/workflows/onchain.yml)
HEAD=$(git rev-parse HEAD)
SHORT=${SHA:0:7}
command -v gh >/dev/null || override "gh is not installed, so the On-chain result for $SHORT can't be read"
RUNS=$(gh api "repos/$REPO/actions/workflows/onchain.yml/runs?head_sha=$SHA&per_page=20" \
  --jq '[.workflow_runs[] | "\(.id) \(.status) \(.conclusion // "-") \(.html_url)"] | .[]' 2>/dev/null) \
  || override "could not read $REPO's On-chain runs for $SHORT (gh auth?)"
GREEN=$(printf '%s\n' "$RUNS" | awk '$2 == "completed" && $3 == "success" { print $4; exit }')
if [ -n "$GREEN" ]; then
  echo "On-chain green on $SHORT (the latest chain/ commit$([ "$SHA" = "$HEAD" ] && echo ', = HEAD' || echo ", under HEAD ${HEAD:0:7}")): $GREEN"
  exit 0
fi
if [ -z "$RUNS" ]; then
  override "no On-chain run on $REPO for $SHORT (push it first)"
fi
override "no successful On-chain run for $SHORT yet: $(printf '%s' "$RUNS" | awk '{ printf "%s %s/%s; ", $4, $2, $3 }')"
