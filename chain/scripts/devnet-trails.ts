// MIT · Copyright (c) 2026 Nivesh Gajengi
// Every transaction that touched each given game trade or duel, on Solana devnet and on MagicBlock's rollup, with the
// instruction names (from the program's logs) and who paid the fee. Per account it prints a summary: what settled it and
// who sent that, whether any player-side transaction (paid by a Clashy relay sponsor) ran a crank-only check (round 3:
// check_trade / check_duel / resolve_round belong to the price crank), and how many failed MagicBlock scheduler (Hydra)
// runs came after it went home.
//   source .devnet.env && npx tsx scripts/devnet-trails.ts <trade or duel address>…
import { Connection, PublicKey } from '@solana/web3.js';
import { BASE_URL, ER_URL } from '../tests/common.ts';

type Raw = { blockTime?: number; meta?: { err: unknown; logMessages?: string[] }; transaction?: { message?: { accountKeys?: (string | { pubkey: string })[] } } };
async function rawTx(conn: Connection, sig: string): Promise<Raw | null> {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(conn.rpcEndpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: [sig, { maxSupportedTransactionVersion: 1, encoding: 'json', commitment: 'confirmed' }] }) }).catch(() => null);
    if (r?.ok) return ((await r.json()) as { result?: Raw }).result ?? null;
    await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
  }
  return null;
}
const base = new Connection(BASE_URL, 'confirmed');
const erHost = ER_URL.replace(/\?.*$/, '');
const rollup = new Connection(erHost, 'confirmed');
const PAYERS: Record<string, string> = {
  AjdLmw9hedd9o1ATPRRQgxQKUDRop2Lmz79krZLEP4Hz: 'Clashy sponsor (loopback relay)',
  '6bhtfRbU979jnRLy7TipuNbqaqi8FmUfKUveRu3A7X2M': 'Clashy sponsor (hosted relay)',
  MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo: 'TEE validator',
};
const SPONSORS = new Set(['AjdLmw9hedd9o1ATPRRQgxQKUDRop2Lmz79krZLEP4Hz', '6bhtfRbU979jnRLy7TipuNbqaqi8FmUfKUveRu3A7X2M']);
const CRANK_ONLY = /\b(CheckTrade|CheckDuel|ResolveRound)\b/;
const link = (sig: string, onEr: boolean) => `https://explorer.solana.com/tx/${sig}?cluster=${onEr ? `custom&customUrl=${encodeURIComponent(erHost)}` : 'devnet'}`;

type Row = { t: number; layer: 'Solana' | 'rollup'; ix: string; sig: string; err: boolean; payer: string };
let totalFailedAfter = 0;
for (const arg of process.argv.slice(2)) {
  const acc = new PublicKey(arg);
  const rows: Row[] = [];
  for (const [conn, layer] of [[base, 'Solana'], [rollup, 'rollup']] as const) {
    const sigs = await conn.getSignaturesForAddress(acc, { limit: 1000 }).catch(() => []);
    for (const s of sigs) {
      const tx = await rawTx(conn, s.signature);
      const logs = tx?.meta?.logMessages ?? [];
      const names = logs.filter((l) => l.startsWith('Program log: Instruction: ')).map((l) => l.slice(26));
      const ix = names.length ? [...new Set(names)].join(' + ')
        : logs.some((l) => /eHyd5BU8/.test(l)) ? 'MagicBlock scheduler run'
          : logs.some((l) => /MagicRoot|CloneAccount/.test(l)) ? 'validator account sync'
            : logs.some((l) => /DELeGG/.test(l)) ? 'MagicBlock delegation program' : '(no log)';
      const k0 = tx?.transaction?.message?.accountKeys?.[0];
      const payer = typeof k0 === 'string' ? k0 : k0?.pubkey ?? '?';
      rows.push({ t: s.blockTime ?? tx?.blockTime ?? 0, layer, ix, sig: s.signature, err: !!s.err, payer });
    }
  }
  rows.sort((a, b) => a.t - b.t);
  const settle = rows.find((r) => r.layer === 'Solana' && !r.err && /Settle(Trade|Duel)|ProcessUndelegation/.test(r.ix));
  const home = settle?.t ?? Infinity;
  const failedAfter = rows.filter((r) => r.layer === 'rollup' && r.err && r.t >= home);
  totalFailedAfter += failedAfter.length;
  const playerChecks = rows.filter((r) => CRANK_ONLY.test(r.ix) && SPONSORS.has(r.payer));
  const counts = new Map<string, number>();
  for (const r of rows) {
    const k = `${r.layer} ${r.err ? 'FAILED ' : ''}${r.ix} · ${PAYERS[r.payer] ?? `${r.payer.slice(0, 6)}…`}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  console.log(`\n== ${arg} · ${rows.length} transactions (${rows.filter((r) => r.layer === 'rollup').length} on the rollup)`);
  for (const [k, n] of counts) console.log(`  ${String(n).padStart(4)} × ${k}`);
  console.log(`  settled by: ${settle ? `${settle.ix} · fee payer ${PAYERS[settle.payer] ?? settle.payer} · ${new Date(settle.t * 1000).toISOString()} · ${link(settle.sig, false)}` : 'NOT SETTLED ON SOLANA'}`);
  console.log(`  crank-only checks sent through a Clashy relay: ${playerChecks.length ? playerChecks.map((r) => r.sig).join(', ') : 'none'}`);
  console.log(`  failed scheduler runs after it went home: ${failedAfter.length}${failedAfter.length ? `, last ${Math.max(...failedAfter.map((r) => r.t)) - home} s after` : ''}`);
}
console.log(`\nfailed rollup runs after going home, all accounts: ${totalFailedAfter}`);
