#!/usr/bin/env bash
# Redeploy play.clashy.fun (Vercel project clashy-play) from the current checkout: the devnet web build with Privy
# sign-in (no device test wallets), served as a single-page app. Run only on Nick's go.
#   bash app/scripts/deploy-play.sh            # builds, then deploys to production
#   DRY_RUN=1 bash app/scripts/deploy-play.sh  # builds and stages only; prints what it would deploy
#   SKIP_BUILD=1 bash app/scripts/deploy-play.sh  # deploys the existing dist-devnet build
set -euo pipefail
cd "$(dirname "$0")/.."
[ -n "${SKIP_BUILD:-}" ] || NETWORK=devnet bash scripts/build-web.sh
STAGE=$(mktemp -d "${TMPDIR:-/tmp}/clashy-play.XXXXXX")
cp -R dist-devnet/. "$STAGE/"
# the Vercel CLI never uploads node_modules folders, and Expo puts the fonts under assets/node_modules: serve them
# from assets/_nm under their original URLs (on Dec 7 the missing fonts left the app on a black screen)
if [ -d "$STAGE/assets/node_modules" ]; then mv "$STAGE/assets/node_modules" "$STAGE/assets/_nm"; fi
# every route serves the app; static files are served as they are
cat > "$STAGE/vercel.json" <<'JSON'
{ "cleanUrls": false, "rewrites": [
  { "source": "/assets/node_modules/:path*", "destination": "/assets/_nm/:path*" },
  { "source": "/((?!_expo/|assets/|favicon.ico).*)", "destination": "/index.html" }
] }
JSON
echo "staged $(find "$STAGE" -type f | wc -l | tr -d ' ') files in $STAGE (commit $(git rev-parse --short HEAD))"
if [ -n "${DRY_RUN:-}" ]; then echo "DRY_RUN: not deploying"; exit 0; fi
cd "$STAGE"
vercel link --yes --project clashy-play >/dev/null
vercel deploy --prod --yes
echo "deployed; check https://play.clashy.fun (then: rm -rf $STAGE)"
