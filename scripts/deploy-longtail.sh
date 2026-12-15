#!/usr/bin/env bash
# Build the Long Tail edition web app (devnet, app/env/longtail.env) and deploy it to its own Vercel project,
# clashy-longtail (clashy-longtail.vercel.app). play.clashy.fun stays on scripts/deploy-web.sh.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/app"
DIRTY="$(git status --porcelain -- . ../scripts/deploy-longtail.sh)"
[ -z "$DIRTY" ] || { printf 'refusing to deploy uncommitted changes in app/:\n%s\n' "$DIRTY" >&2; exit 1; }
COMMIT="$(git rev-parse HEAD)"
OUT="$(mktemp -d)/clashy-longtail"
(set -a; . env/longtail.env; set +a; EXPO_PUBLIC_CLASHY_COMMIT="$COMMIT" npx expo export -p web --output-dir "$OUT")
cd "$OUT"
printf '{"commit":"%s","net":"devnet","edition":"longtail","builtAt":"%s"}\n' "$COMMIT" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > version.json
if [ -d assets/node_modules ]; then
  mv assets/node_modules assets/nm
  grep -rl "assets/node_modules/" _expo index.html | while read -r f; do sed -i.bak 's#assets/node_modules/#assets/nm/#g' "$f" && rm "$f.bak"; done
fi
cat > vercel.json <<'JSON'
{
  "cleanUrls": false,
  "rewrites": [{ "source": "/((?!_expo/|assets/|favicon|manifest|apple-touch|version\\.json|\\.well-known/).*)", "destination": "/index.html" }],
  "headers": [
    { "source": "/_expo/static/(.*)", "headers": [{ "key": "Cache-Control", "value": "public, max-age=31536000, immutable" }] },
    { "source": "/(.*)", "headers": [
      { "key": "Strict-Transport-Security", "value": "max-age=63072000; includeSubDomains" },
      { "key": "X-Content-Type-Options", "value": "nosniff" },
      { "key": "Referrer-Policy", "value": "strict-origin-when-cross-origin" }
    ] }
  ]
}
JSON
vercel deploy --prod --yes --scope team_gwapD8j8P5T3NxIU746NjNxe
echo "deployed the Long Tail edition $COMMIT from $OUT"
