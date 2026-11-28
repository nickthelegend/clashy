// Read-only mainnet readiness check. It signs nothing and sends nothing: it reads Solana mainnet and MagicBlock's
// mainnet rollups and confirms every address the mainnet deploy depends on, then writes docs/proof/mainnet-checks.json.
//   npx tsx scripts/mainnet-check.ts            (CLASHY_MAINNET_RPC overrides the public mainnet RPC)
import { Connection, PublicKey } from '@solana/web3.js';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';

const RPC = process.env.CLASHY_MAINNET_RPC ?? 'https://api.mainnet-beta.solana.com';
const TEE = 'https://mainnet-tee.magicblock.app';
const sol = new Connection(RPC, 'confirmed');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Row = { check: string; ok: boolean; detail: string; source?: string };
const rows: Row[] = [];
const add = (check: string, ok: boolean, detail: string, source?: string) => { rows.push({ check, ok, detail, source }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${check}: ${detail}`); };

async function rpc(url: string, method: string, params: unknown[] = []) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = (await r.json()) as { result?: unknown; error?: { message: string } };
  if (j.error) throw new Error(j.error.message);
  return j.result as Record<string, unknown> & { value?: { data: [string, string]; owner: string } | null };
}
const DOCS = 'https://docs.magicblock.gg/pages/get-started/how-integrate-your-program/local-setup';

// 1. the program addresses on Solana mainnet
const PROGRAM = new PublicKey(JSON.parse(readFileSync(new URL('../target/idl/clashy.json', import.meta.url), 'utf8')).address);
const taken = await sol.getAccountInfo(PROGRAM);
add('Clashy program id is free on mainnet', !taken, taken ? `already exists, owner ${taken.owner.toBase58()}` : `${PROGRAM.toBase58()} has no account yet (the deploy creates it)`);
const so = new URL('../target/deploy/clashy.so', import.meta.url);
const size = statSync(so).size;
const sha = createHash('sha256').update(readFileSync(so)).digest('hex');
const rent = await sol.getMinimumBalanceForRentExemption(size + 45);
add('Program rent at mainnet rates', true, `${size} bytes (sha256 ${sha.slice(0, 16)}…): ${(rent / 1e9).toFixed(4)} SOL for the program data`);
for (const [name, key, src] of [
  ['MagicBlock delegation program', 'DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh', DOCS],
  ['MagicBlock VRF program', 'Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz', 'https://docs.magicblock.gg/pages/verifiable-randomness-functions-vrfs/introduction/technical-details'],
  ['Session keys program', 'KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5', 'https://docs.magicblock.gg/pages/tools/session-keys/introduction'],
] as const) {
  const a = await sol.getAccountInfo(new PublicKey(key));
  add(name, !!a?.executable, a?.executable ? `${key} is executable on mainnet` : `${key} missing or not executable`, src);
}
const queue = new PublicKey('Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh');
const q = await sol.getAccountInfo(queue);
const qs = await sol.getSignaturesForAddress(queue, { limit: 5 });
const last = qs[0]?.blockTime ? new Date(qs[0].blockTime * 1000).toISOString() : 'never';
add('VRF base queue served on mainnet', !!q && qs.length > 0, `${queue.toBase58()} exists; last request ${last}`, 'https://docs.magicblock.gg/pages/verifiable-randomness-functions-vrfs/introduction/technical-details');
const usdc = await sol.getParsedAccountInfo(new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'));
const dec = (usdc.value?.data as { parsed?: { info?: { decimals?: number } } })?.parsed?.info?.decimals;
add('USDC mint', dec === 6, `EPjFWdd5…Dt1v, ${dec} decimals`, 'https://solscan.io/token/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');

// 2. MagicBlock's mainnet rollups: identities and versions
const ERS: [string, string][] = [
  [TEE, 'MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo'],
  ['https://as.magicblock.app', 'MAS1Dt9qreoRMQ14YQuhg8UTZMMzDdKhmkZMECCzk57'],
  ['https://eu.magicblock.app', 'MEUGGrYPxKk17hCr7wpT6s8dtNokZj5U2L57vjYMS8e'],
  ['https://us.magicblock.app', 'MUS3hc9TCw4cGC12vHNoYcCGzJG1txjgQLZWVoeNHNd'],
];
for (const [url, want] of ERS) {
  try {
    const id = (await rpc(url, 'getIdentity')).identity as string;
    const v = (await rpc(url, 'getVersion'))['magicblock-core'] ?? (await rpc(url, 'getVersion'))['solana-core'];
    add(`Rollup ${new URL(url).host}`, id === want, `identity ${id}, core ${v}`, url === TEE ? 'https://docs.magicblock.gg/pages/private-ephemeral-rollups-pers/how-to-guide/quickstart' : DOCS);
  } catch (e) { add(`Rollup ${new URL(url).host}`, false, (e as Error).message); }
}

// 3. every desk market's price account on the mainnet TEE rollup: present, and updating (two reads 3 s apart)
const { markets } = JSON.parse(readFileSync(new URL('../markets.json', import.meta.url), 'utf8')) as { markets: { sym: string; source: string; account: string }[] };
const read = async () => Promise.all(markets.map((m) => rpc(TEE, 'getAccountInfo', [m.account, { encoding: 'base64' }]).then((r) => r.value?.data[0] ?? null, () => null)));
const a = await read();
await sleep(3000);
const b = await read();
const live: string[] = [], stale: string[] = [], missing: string[] = [], clashy: string[] = [];
markets.forEach((m, i) => {
  if (m.source === 'clashy') clashy.push(m.sym);
  else if (!a[i]) missing.push(m.sym);
  else if (a[i] !== b[i]) live.push(m.sym);
  else stale.push(m.sym);
});
add('MagicBlock oracle feeds live on mainnet-tee', missing.length === 0, `${live.length} updating (${live.join(' ')}); ${stale.length} unchanged in 3 s (${stale.join(' ') || 'none'}); ${missing.length} missing (${missing.join(' ') || 'none'}); ${clashy.length} Clashy feeds made at deploy (${clashy.join(' ')})`, 'https://docs.magicblock.gg/pages/tools/oracle/implementation');

// 4. today's SOL price for the budget
const px = (await (await fetch('https://api.coinbase.com/v2/prices/SOL-USD/spot')).json()) as { data: { amount: string } };
add('SOL price', true, `$${px.data.amount} (Coinbase spot)`, 'https://api.coinbase.com/v2/prices/SOL-USD/spot');

const out = new URL('../../docs/proof/mainnet-checks.json', import.meta.url);
mkdirSync(new URL('.', out), { recursive: true });
writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), rpc: RPC.replace(/api-key=[^&]+/, 'api-key=…'), program: PROGRAM.toBase58(), programBytes: size, programSha256: sha, programRentLamports: rent, solUsd: Number(px.data.amount), markets: { live, stale, missing, clashy }, rows }, null, 2) + '\n');
const fails = rows.filter((r) => !r.ok).length;
console.log(`${rows.length - fails}/${rows.length} checks pass · wrote docs/proof/mainnet-checks.json`);
process.exit(fails ? 1 : 0);
