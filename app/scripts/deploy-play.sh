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
# every route serves the app; static files are served as they are. Expo names every bundle and asset by its content
# hash, so those cache for a year; index.html and the manifest revalidate so a deploy shows up at once.
cat > "$STAGE/vercel.json" <<'JSON'
{ "cleanUrls": false, "rewrites": [
  { "source": "/assets/node_modules/:path*", "destination": "/assets/_nm/:path*" },
  { "source": "/((?!_expo/|assets/|favicon.ico|manifest.webmanifest|og.png|icon-|apple-touch-icon).*)", "destination": "/index.html" }
], "headers": [
  { "source": "/_expo/static/(.*)", "headers": [{ "key": "Cache-Control", "value": "public, max-age=31536000, immutable" }] },
  { "source": "/assets/(.*)", "headers": [{ "key": "Cache-Control", "value": "public, max-age=31536000, immutable" }] },
  { "source": "/(og.png|icon-192.png|icon-512.png|apple-touch-icon.png|favicon.ico)", "headers": [{ "key": "Cache-Control", "value": "public, max-age=86400" }] },
  { "source": "/(.*)", "headers": [
    { "key": "X-Content-Type-Options", "value": "nosniff" },
    { "key": "Referrer-Policy", "value": "strict-origin-when-cross-origin" },
    { "key": "Content-Security-Policy", "value": "frame-ancestors 'self'" }
  ] }
] }
JSON
echo "staged $(find "$STAGE" -type f | wc -l | tr -d ' ') files in $STAGE (commit $(git rev-parse --short HEAD))"
if [ -n "${DRY_RUN:-}" ]; then echo "DRY_RUN: not deploying"; exit 0; fi
cd "$STAGE"
vercel link --yes --project clashy-play >/dev/null
vercel deploy --prod --yes
echo "deployed; check https://play.clashy.fun (then: rm -rf $STAGE)"
