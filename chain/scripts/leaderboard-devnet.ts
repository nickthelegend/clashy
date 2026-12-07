// The daily CoinGecko leaderboard end to end on Solana devnet and live CoinGecko data (no mocks):
//   1. a player commits a Fresh Pool call and a Pick the Pump call before their minute (memos it signs; the sponsor
//      key pays the fee, as the relay does);
//   2. a second player commits two opposite Fresh Pool calls for the same minute;
//   3. a third player commits a call after its minute has begun;
// then the server's own code (server/src/leaderboard.ts) verifies and scores each from the devnet transactions and
// CoinGecko candles, and records the scored ones in a fresh SQLite store whose table it prints.
//   CLASHY_SPONSOR=<devnet fee payer keypair> COINGECKO_API_KEY=… COINGECKO_PLAN=demo npx tsx scripts/leaderboard-devnet.ts
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, sendAndConfirmTransaction } from '@solana/web3.js';
import { solanaPools, candlesOf, planOf } from '../../server/src/coingecko.ts';
import { verifyCall, MEMO } from '../../server/src/leaderboard.ts';
import { Store } from '../../server/src/db.ts';

const RPC = process.env.CLASHY_RECEIPT_RPC || 'https://api.devnet.solana.com';
if (!process.env.CLASHY_SPONSOR) throw new Error('Setup required: CLASHY_SPONSOR (a devnet keypair with a little SOL for fees)');
const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.env.CLASHY_SPONSOR, 'utf8'))));
const conn = new Connection(RPC, 'confirmed');
const MINUTE = 60_000;
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function memo(player: Keypair, body: object) {
  const ix = new TransactionInstruction({ programId: new PublicKey(MEMO), keys: [{ pubkey: player.publicKey, isSigner: true, isWritable: false }], data: Buffer.from(JSON.stringify(body)) });
  return sendAndConfirmTransaction(conn, new Transaction().add(ix), [payer, player], { commitment: 'confirmed' });
}

log('plan', planOf().plan, '· onchain', planOf().onchainSource, '· devnet', new URL(RPC).host, '· fee payer', payer.publicKey.toBase58());
const { fresh } = await solanaPools();
const busy = [...fresh].filter((p) => (p.trades1h ?? 0) > 0).sort((a, b) => (b.trades1h ?? 0) - (a.trades1h ?? 0));
if (busy.length < 3) throw new Error(`only ${busy.length} fresh pools are trading; run again in a few minutes`);
const lineup = busy.slice(0, 3);
log('pools', lineup.map((p) => `${p.name} ${p.address} (${p.trades1h} trades/h)`).join(' | '));

const target = (Math.floor((Date.now() + 8_000) / MINUTE) + 1) * MINUTE;
const min = target / 1000;
const src = planOf().onchainSource === 'CoinGecko' ? 'coingecko' : 'geckoterminal';
const [p1, p2, p3] = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
log('minute', new Date(target).toISOString(), '· players', p1.publicKey.toBase58(), p2.publicKey.toBase58(), p3.publicKey.toBase58());

const calls: Record<string, string> = {};
calls['p1 Fresh Pool up'] = await memo(p1, { app: 'clashy', v: 1, k: 'call', m: 'fp', src, pool: lineup[0]!.address, call: 'up', min });
calls['p1 Pick the Pump #2'] = await memo(p1, { app: 'clashy', v: 1, k: 'call', m: 'pp', src, pools: lineup.map((p) => p.address), pick: 1, min });
calls['p2 Fresh Pool up'] = await memo(p2, { app: 'clashy', v: 1, k: 'call', m: 'fp', src, pool: lineup[0]!.address, call: 'up', min });
calls['p2 Fresh Pool down (same minute)'] = await memo(p2, { app: 'clashy', v: 1, k: 'call', m: 'fp', src, pool: lineup[0]!.address, call: 'down', min });
for (const [k, s] of Object.entries(calls)) log('committed', k, s);
const landed = await conn.getBlockTime((await conn.getTransaction(calls['p1 Fresh Pool up']!, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }))!.slot);
log('p1 call landed', new Date(landed! * 1000).toISOString(), `(${Math.round(target / 1000 - landed!)} s before its minute)`);

await sleep(Math.max(0, target - Date.now() + 2_000));
calls['p3 Fresh Pool up (after the minute began)'] = await memo(p3, { app: 'clashy', v: 1, k: 'call', m: 'fp', src, pool: lineup[0]!.address, call: 'up', min });
log('committed', 'p3 Fresh Pool up (after the minute began)', calls['p3 Fresh Pool up (after the minute began)']);

await sleep(Math.max(0, target + MINUTE + 100_000 - Date.now()));
for (const p of lineup) {
  const bar = (await candlesOf(p.address)).find((c) => c.t === target);
  log('CoinGecko candle', p.name, bar ? `o ${bar.o} c ${bar.c} vol ${bar.v}` : 'no traded candle in the minute');
}

const store = await Store.open({ file: join(mkdtempSync(join(tmpdir(), 'clashy-lb-')), 'lb.db') });
const results: Record<string, string> = {};
for (const [label, signature] of Object.entries(calls)) {
  try {
    const scored = await verifyCall(signature);
    await store.recordRound(scored);
    results[label] = `SCORED ${scored.outcome}`;
  } catch (e) { results[label] = `REFUSED ${(e as Error).message}`; }
  log(label, '→', results[label]);
}
const day = new Date(target).toISOString().slice(0, 10);
log('leaderboard', day, JSON.stringify(await store.leaderboard(day)));
await store.close();

const expect = [
  results['p1 Fresh Pool up']!.startsWith('SCORED'), results['p1 Pick the Pump #2']!.startsWith('SCORED'),
  /2 calls/.test(results['p2 Fresh Pool up']!), /2 calls/.test(results['p2 Fresh Pool down (same minute)']!),
  /after its minute began/.test(results['p3 Fresh Pool up (after the minute began)']!),
];
log(`checks ${expect.filter(Boolean).length}/${expect.length}`);
if (!expect.every(Boolean)) process.exitCode = 1;
