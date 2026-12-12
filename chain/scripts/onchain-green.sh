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
#   - the On-chain workflow (which only runs on chain/ and onchain.yml changes) has a run with conclusion "success" on a
#     commit whose chain/ and onchain.yml are byte-identical to HEAD's (so a later docs-only commit on top is fine, and
#     so is a run on the tip of a multi-commit push), on the primary repo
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
# A push of several commits runs once, on its tip, so the run's SHA may be a later commit than $SHA: any run whose
# commit has the same chain/ and onchain.yml as HEAD tested exactly this program, crank and test code.
RUNS=$(gh api "repos/$REPO/actions/workflows/onchain.yml/runs?per_page=60" \
  --jq '.workflow_runs[] | "\(.head_sha) \(.status) \(.conclusion // "-") \(.html_url)"' 2>/dev/null) \
  || override "could not read $REPO's On-chain runs (gh auth?)"
SAME=""
while read -r sha status conclusion url; do
  [ -n "$sha" ] || continue
  git cat-file -e "$sha^{commit}" 2>/dev/null || continue
  git diff --quiet "$sha" HEAD -- chain .github/workflows/onchain.yml || continue
  SAME+="$url $status/$conclusion (${sha:0:7}); "
  if [ "$status" = completed ] && [ "$conclusion" = success ]; then
    echo "On-chain green on ${sha:0:7}, whose chain/ and onchain.yml equal HEAD ${HEAD:0:7}'s (latest chain/ commit $SHORT): $url"
    exit 0
  fi
done <<<"$RUNS"
if [ -z "$SAME" ]; then
  override "no On-chain run on $REPO covers HEAD's chain/ (latest chain/ commit $SHORT): push it first"
fi
override "no successful On-chain run for HEAD's chain/ yet: $SAME"
