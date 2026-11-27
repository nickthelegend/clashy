# Copies chain/markets.json (the desk's market list) into the app's trade-call.ts between its generated markers.
#   python3 chain/scripts/sync-markets.py   (from the repo root)
import json, re
d = json.load(open('chain/markets.json'))
p = 'app/src/games/kit/trade-call.ts'
s = open(p).read()
block = "// <markets> generated from chain/markets.json by chain/scripts/sync-markets.py; do not edit by hand\nconst MARKETS: TradeMarket[] = " + json.dumps(d["markets"], indent=1) + ";\n// </markets>"
s, n = re.subn(r"// <markets>.*?// </markets>", lambda _: block, s, flags=re.S)
if n == 0:
    s = s.replace("import { MARKETS } from '../../chain/markets.ts';", block)
open(p, 'w').write(s)
print('synced', len(d['markets']), 'markets')
