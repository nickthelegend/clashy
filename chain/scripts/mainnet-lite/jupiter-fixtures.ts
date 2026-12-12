// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * Records the real Jupiter Perps mainnet transactions the Jupiter-leg tests replay (tests/jupiter-legs.test.ts).
 * Read only: getTransaction and getSignaturesForAddress against a mainnet RPC; nothing is signed or sent.
 *
 *   CLASHY_LITE_RPC=<mainnet RPC> npx tsx scripts/mainnet-lite/jupiter-fixtures.ts
 *
 * The signatures were found on Dec 12, 2026 by scanning Jupiter Perps' recent history: SOL positions that were opened
 * from zero and fully closed with instant orders (one long, one short), two market requests a keeper executed (several
 * keepers race on a request; one fill succeeds), and an add-on to an open SOL long for the size refusal.
 */
import { writeFileSync } from 'node:fs';
import { getTx, rpc, type RawTx } from './legs.ts';

const url = process.env.CLASHY_LITE_RPC || process.env.CLASHY_PHOENIX_RPC;
if (!url) { console.error('Setup required: CLASHY_LITE_RPC or CLASHY_PHOENIX_RPC (a Solana mainnet RPC; read only)'); process.exit(1); }

export const JUPITER_FIXTURE_SIGS = {
  // SOL long: opened from zero, then fully closed, both instant (owner + Jupiter's attester + relay keeper signed)
  longOpen: '5A53FmCyDKzVs2Ugt6BpKRzUA8WpVykwH1g579VTnmu3iDiYwz1KrFdT1W7et5GPpJPihZWrweNT8YRb8hoexqPf',
  longClose: '2dfyK7YssncjJztzzhxk7rBBt6779pJKBkrwCysYt3XwXmNBMtduuWZb9wdGJnLtFkunjvEiq7Vr3kEZYiWynX2o',
  // SOL short, same shape
  shortOpen: '5Lfkb5pKdKNnPY2nptHx1xU3Hu4gePSFxYYGaZNyoHNY4xAewLXEgTJRXpPDYKexTyGjpW2mc1AeqMfJbQjf6cDw',
  shortClose: '8WCEyKkhxMpDH3j3TFi1NrEwho6HLDuuJUxqEEu89HcwsYJdYKkwVRAq3DhcAvV257sqB1GZaRLtBYybo7YTTmi',
  // a SOL long added to a position that already held size (not a fresh open: the size refusal)
  addOn: '5HKbLAjXqv9Adp5HtD5Vy78FHqQW23M9juZqYW8tBJRENo68PpyXj1qu7YYyxJvn2fy2fb8qcuiW5FDb9NGCbQ1t',
  // the request path: the owner's createIncreasePositionMarketRequest (BTC long), then the keeper's increase
  requestIncrease: 'bQvDPy94VnGmuaREVc9FGjrTG9pMjFTAEko9Ng5RcUvBKRtkqAu8bMpYnhmMujb1BLvW9PpiV3XSvg4XWMxKxdc',
  // the owner's createDecreasePositionMarketRequest (BTC short), then the keeper's decrease
  requestDecrease: '57cgYUQLypdeXVDLQWHWPiW2ff1X6qGb9LQSH4gJEj6C8swVSCGJSrGdr5BcQWLYF7KQw5Tge7Bwb1Zc44NKpiZi',
};

const pause = () => new Promise(r => setTimeout(r, 200));
const txs: Record<string, RawTx> = {};
const histories: Record<string, { signature: string; err: unknown }[]> = {};
async function keep(sig: string) {
  await pause();
  const tx = await getTx(url!, sig, 1);
  if (!tx) throw new Error(`not found on this RPC: ${sig}`);
  txs[sig] = tx;
  return tx;
}

for (const sig of Object.values(JUPITER_FIXTURE_SIGS)) await keep(sig);
// the request path reads the request account's history, then each listed transaction (the racing keepers' too)
const { requestCreated } = await import('./jupiter-legs.ts');
for (const k of ['requestIncrease', 'requestDecrease'] as const) {
  const req = requestCreated(txs[JUPITER_FIXTURE_SIGS[k]]);
  if (!req) throw new Error(`${k} creates no market request`);
  const h = await rpc<{ signature: string; err: unknown }[]>(url!, 'getSignaturesForAddress', [req.request, { limit: 25, commitment: 'confirmed' }]);
  histories[req.request] = h.map(x => ({ signature: x.signature, err: x.err }));
  for (const x of h) if (!x.err && !txs[x.signature]) await keep(x.signature);
}

writeFileSync(new URL('../../tests/fixtures/jupiter-legs.json', import.meta.url), JSON.stringify({
  recordedAt: new Date().toISOString(), program: 'PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu', sigs: JUPITER_FIXTURE_SIGS, txs, histories }) + '\n');
console.log(`recorded ${Object.keys(txs).length} transactions and ${Object.keys(histories).length} request histories`);
