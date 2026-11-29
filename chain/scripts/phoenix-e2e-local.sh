#!/usr/bin/env bash
# Phoenix hedge end to end on the local MagicBlock stack: real game trades (tests/trades.test.ts: the Clashy program,
# MagicBlock's validator as the rollup, VRF oracle, USDC stakes) while the hedger watches in simulate mode, so each
# live trade gets its Phoenix order built and simulated on mainnet (signatures off, nothing sent) and closed with it.
#
#   CLASHY_PHOENIX_RPC=<mainnet RPC> [CLASHY_PHOENIX_SIM_AS=<public Phoenix trader>] bash scripts/phoenix-e2e-local.sh
#   -> docs/proof/phoenix-hedger-local.json, chain/evidence/phoenix-e2e-local-<date>.log
# Takes the machine-wide chain lock (one validator at a time) and stops everything it started.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${CLASHY_PHOENIX_RPC:?Setup required: CLASHY_PHOENIX_RPC (a Solana mainnet RPC)}"
LOCK="/Volumes/Extreme SSD/Projects/grokbot/.locks/chain"
OUT=../docs/proof/phoenix-hedger-local.json
LOG="evidence/phoenix-e2e-local-$(date -u +%b%d | tr 'A-Z' 'a-z').log"
until mkdir "$LOCK" 2>/dev/null; do echo "waiting for the chain lock ($(cat "$LOCK/owner" 2>/dev/null))"; sleep 30; done
echo "grokbot-new phoenix-e2e $(date -u +%FT%TZ)" > "$LOCK/owner"
HEDGER=""
cleanup() {
  [ -n "$HEDGER" ] && kill "$HEDGER" 2>/dev/null || true
  for p in 8999 7799; do lsof -nP -iTCP:$p -sTCP:LISTEN -t 2>/dev/null | xargs kill 2>/dev/null || true; done
  pkill -f "vrf-oracle --rpc-url http://127.0.0.1:8999" 2>/dev/null || true
  rm -rf "$LOCK"
}
trap cleanup EXIT
exec > >(tee "$LOG") 2>&1
echo "== $(date -u +%FT%TZ) local MagicBlock stack"
bash scripts/localnet.sh
# bundled so a process sweep that matches "tsx" can't stop the run part-way
mkdir -p .phoenix-run
node_modules/.bin/esbuild scripts/phoenix-hedger.ts --bundle --platform=node --format=esm --packages=external --outfile=.phoenix-run/hedger.mjs --log-level=warning
node_modules/.bin/esbuild tests/trades.test.ts --bundle --platform=node --format=esm --packages=external --outfile=.phoenix-run/trades.test.mjs --log-level=warning
rm -f .phoenix/hedges.json
echo "== hedger (simulate mode) on :8792"
CLASHY_PHOENIX_MODE=simulate node .phoenix-run/hedger.mjs > .phoenix-run/hedger.log 2>&1 &
HEDGER=$!
for i in $(seq 1 60); do curl -sf localhost:8792/status >/dev/null && break; sleep 2; done
curl -s localhost:8792/status | python3 -c "import json,sys;d=json.load(sys.stdin);print('hedger:', d['mode'], 'setupRequired=', d['setupRequired'], 'simulateAs=', d['simulateAs'])"
echo "== game trades on chain"
node --test --test-concurrency=1 .phoenix-run/trades.test.mjs || echo "!! trades suite exited non-zero"
echo "== letting the hedger close the finished trades"
for i in $(seq 1 30); do
  open=$(curl -s localhost:8792/status | python3 -c "import json,sys;print(json.load(sys.stdin)['open'])")
  [ "$open" = 0 ] && break; sleep 4
done
curl -s localhost:8792/status > /dev/null
python3 - "$OUT" <<'EOF'
import json, sys, datetime
j = json.load(open('.phoenix/hedges.json'))
s = json.load(__import__('urllib.request').request.urlopen('http://127.0.0.1:8792/status'))
rows = sorted(j.values(), key=lambda e: e['at'])
out = {'kind': 'Phoenix hedge of real game trades on the local MagicBlock stack (orders simulated on Solana mainnet, nothing sent)',
       'at': datetime.datetime.utcnow().isoformat() + 'Z', 'mode': s['mode'], 'simulateAs': s['simulateAs'], 'rpc': s['rpc'],
       'summary': {k: sum(1 for e in rows if e['state'] == k) for k in ('closed', 'open', 'skipped', 'failed', 'waiting')}, 'hedges': rows}
json.dump(out, open(sys.argv[1], 'w'), indent=2); open(sys.argv[1], 'a').write('\n')
print('hedges:', out['summary'])
for e in rows: print(' ', e['trade'][:8], e['state'], e.get('symbol'), e.get('side'), e.get('lots'), e.get('reason', ''), 'open ok' if (e.get('open') or {}).get('ok') else '', 'close ok' if (e.get('close') or {}).get('ok') else '')
EOF
tail -20 .phoenix-run/hedger.log
echo "== done $(date -u +%FT%TZ)"
