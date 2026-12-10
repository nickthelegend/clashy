#!/usr/bin/env bash
# Build the Clashy web app for a network and deploy it to Vercel (project clashy-play → play.clashy.fun).
#   bash scripts/deploy-web.sh [devnet|mainnet]     (default devnet; needs `vercel login` on this machine)
# Vercel drops any folder named node_modules from uploads, so Expo's assets/node_modules (fonts, router assets) is
# renamed to assets/nm and the bundle paths rewritten, or the fonts 404.
set -euo pipefail
NET="${1:-devnet}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/app"
# Only a committed tree is deployed, so the live site can always be traced to one commit (play.clashy.fun/version.json).
DIRTY="$(git status --porcelain -- . ../scripts/deploy-web.sh ../chain/package-lock.json)"
[ -z "$DIRTY" ] || { printf 'refusing to deploy uncommitted changes in app/:\n%s\n' "$DIRTY" >&2; exit 1; }
COMMIT="$(git rev-parse HEAD)"
[ -f "env/$NET.env" ] || { echo "no app/env/$NET.env" >&2; exit 1; }
[ "$NET" != mainnet ] || [ "${CLASHY_MAINNET_GO:-}" = yes ] || { echo "refusing mainnet without CLASHY_MAINNET_GO=yes" >&2; exit 1; }
OUT="$(mktemp -d)/clashy-web"
(set -a; . "env/$NET.env"; set +a; EXPO_PUBLIC_CLASHY_COMMIT="$COMMIT" npx expo export -p web --output-dir "$OUT")
# The geofence's location check (GET /api/geo, app/api/geo.ts) as one self-contained Vercel function. It signs answers
# with CLASHY_GEO_SECRET from the Vercel project's env; without it the answer says "Setup required" and money stays off.
ESBUILD=../chain/node_modules/.bin/esbuild
[ -x "$ESBUILD" ] || { echo "no $ESBUILD: run npm ci in chain/ first" >&2; exit 1; }
"$ESBUILD" api/geo.ts --bundle --platform=node --format=esm --target=node20 --log-level=warning --outfile="$OUT/api/geo.mjs"
cd "$OUT"
printf '{"commit":"%s","net":"%s","builtAt":"%s"}\n' "$COMMIT" "$NET" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > version.json
if [ -d assets/node_modules ]; then
  mv assets/node_modules assets/nm
  grep -rl "assets/node_modules/" _expo index.html | while read -r f; do sed -i.bak 's#assets/node_modules/#assets/nm/#g' "$f" && rm "$f.bak"; done
fi
mkdir -p .vercel
echo '{"projectId":"prj_PmjjdKFgBtM6WC2sD1U3X9gtHaJE","orgId":"team_gwapD8j8P5T3NxIU746NjNxe","projectName":"clashy-play"}' > .vercel/project.json
echo '{"cleanUrls":false,"rewrites":[{"source":"/((?!_expo/|assets/|api/|favicon|manifest|apple-touch|version\\.json|\\.well-known/).*)","destination":"/index.html"}],"headers":[{"source":"/_expo/static/(.*)","headers":[{"key":"Cache-Control","value":"public, max-age=31536000, immutable"}]},{"source":"/(.*)","headers":[{"key":"Strict-Transport-Security","value":"max-age=63072000; includeSubDomains"},{"key":"X-Content-Type-Options","value":"nosniff"},{"key":"X-Frame-Options","value":"DENY"},{"key":"Referrer-Policy","value":"strict-origin-when-cross-origin"},{"key":"Permissions-Policy","value":"camera=(), microphone=(), geolocation=(), payment=()"}]},{"source":"/.well-known/assetlinks.json","headers":[{"key":"Content-Type","value":"application/json"}]}]}' > vercel.json
[ -f .well-known/assetlinks.json ] || { echo "assetlinks.json missing from the export" >&2; exit 1; }
vercel deploy --prod --yes --scope team_gwapD8j8P5T3NxIU746NjNxe
echo "deployed $NET build of $COMMIT from $OUT (play.clashy.fun/version.json)"
# post-deploy (judge 3 round 6, N6-L1): do the docs still say what is live? After a deploy of a new commit they don't
# until `node scripts/check-live-commits.mjs --write` is run and committed; on mainnet the hosts differ, so devnet only
if [ "$NET" = devnet ]; then
  sleep 5 # Vercel's alias moves a moment after the deploy returns
  node "$ROOT/scripts/check-live-commits.mjs" || echo "!! update the docs: node scripts/check-live-commits.mjs --write, then commit" >&2
fi
