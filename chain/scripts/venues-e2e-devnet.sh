#!/usr/bin/env bash
# Every venue route end to end on Solana devnet + MagicBlock's TEE rollup: the hedger (simulate mode: each order is
# built and run through simulateTransaction on mainnet, nothing sent) watches while tests/venues-e2e.test.ts plays one
# real game trade per route. No local validator, so no chain lock.
#   CLASHY_PHOENIX_RPC=<mainnet RPC> CLASHY_TEST_USDC_FROM=.keys/devnet-deployer.json bash scripts/venues-e2e-devnet.sh
#   -> docs/proof/venues-e2e-devnet.json, chain/evidence/venues-e2e-devnet-<date>.log
set -euo pipefail
cd "$(dirname "$0")/.."
: "${CLASHY_PHOENIX_RPC:?Setup required: CLASHY_PHOENIX_RPC (a Solana mainnet RPC)}"
source .devnet.env; unset CLASHY_FAUCET
LOG="evidence/venues-e2e-devnet-$(date -u +%b%d | tr 'A-Z' 'a-z').log"
mkdir -p .phoenix-run .phoenix
node_modules/.bin/esbuild scripts/phoenix-hedger.ts --bundle --platform=node --format=esm --packages=external --outfile=.phoenix-run/hedger.mjs --log-level=warning
node_modules/.bin/esbuild tests/venues-e2e.test.ts --bundle --platform=node --format=esm --packages=external --outfile=.phoenix-run/venues-e2e.test.mjs --log-level=warning
[ -n "${KEEP_JOURNAL:-}" ] || mv -f .phoenix/hedges.json ".phoenix/hedges-$(date +%s).json" 2>/dev/null || true
: "${CLASHY_PHOENIX_SIM_AS:?Setup required: CLASHY_PHOENIX_SIM_AS (a funded public Phoenix trader, the simulation stand-in)}"
CLASHY_PHOENIX_MODE=simulate node .phoenix-run/hedger.mjs > .phoenix-run/hedger-devnet.log 2>&1 &
HEDGER=$!
trap 'kill $HEDGER 2>/dev/null || true' EXIT
for i in $(seq 1 90); do curl -sf localhost:8792/status | grep -q '"setupRequired":null' && break; sleep 2; done
exec > >(tee -a "$LOG") 2>&1
echo "== $(date -u +%FT%TZ) devnet, hedger $(curl -s localhost:8792/status | python3 -c 'import json,sys;d=json.load(sys.stdin);print(d["mode"],"as",d["simulateAs"])')"
node --test --test-concurrency=1 ${E2E_ONLY:+--test-name-pattern="$E2E_ONLY"} .phoenix-run/venues-e2e.test.mjs || echo "!! suite exited non-zero"
sleep 8
python3 - <<'PY'
import json, urllib.request, datetime
s = json.load(urllib.request.urlopen('http://127.0.0.1:8792/status'))
j = json.load(open('.phoenix/hedges.json'))
rows = sorted(j.values(), key=lambda e: e['at'])
out = {'kind': 'Every venue route end to end: real game trades on Solana devnet + MagicBlock TEE rollup; each routed order simulated on Solana mainnet (nothing sent)',
       'at': datetime.datetime.now(datetime.UTC).isoformat(), 'mode': s['mode'], 'rpc': s['rpc'], 'simulateAs': s['simulateAs'],
       'byVenue': {v: sum(1 for e in rows if e.get('venue') == v) for v in ('phoenix-perp', 'jupiter-spot', 'jupiter-prediction', 'paper')},
       'byState': {k: sum(1 for e in rows if e['state'] == k) for k in ('closed', 'open', 'skipped', 'failed', 'waiting')}, 'hedges': rows}
json.dump(out, open('../docs/proof/venues-e2e-devnet.json', 'w'), indent=2)
print('venues:', out['byVenue'], 'states:', out['byState'])
for e in rows: print(' ', e['trade'][:8], e.get('venue'), e['state'], e.get('symbol'), e.get('side'), e.get('reason', '')[:80])
PY
echo "== done $(date -u +%FT%TZ)"
