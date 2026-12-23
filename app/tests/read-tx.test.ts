// The wallet's history and a war's trail are read from Solana. The fixture is a real clash on devnet (Dec 23): the winner
// joining (legacy) and being paid by MagicBlock (version 1), which @solana/web3.js 1.x can't read.
// Run: node --test --experimental-strip-types tests/read-tx.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { explorerUrl } from '../src/chain/explorer.ts';
import { keysOf, readTxs, tokenMove } from '../src/chain/read-tx.ts';

type Row = { id: number; result: { version: number | 'legacy'; transaction: { signatures: string[] } } | null; error?: { message: string } };
const real = JSON.parse(readFileSync(new URL('./fixtures/clash-join-and-payout.json', import.meta.url), 'utf8')) as Row[];
const sigs = real.map((r) => r.result!.transaction.signatures[0]!);
const BEN = 'ACxEEP'; // the winner's USDC account starts with this

async function rpc<T>(answer: (body: { params: [string, { maxSupportedTransactionVersion: number }] }[], res: ServerResponse) => void, use: (url: string) => Promise<T>) {
  const s = createServer((req: IncomingMessage, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => answer(JSON.parse(b), res)); });
  await new Promise<void>((go) => { s.listen(0, '127.0.0.1', go); });
  try { return await use(`http://127.0.0.1:${(s.address() as AddressInfo).port}`); } finally { s.closeAllConnections(); s.close(); }
}

test("a win paid in a version 1 transaction is read, with the stake that went in before it", async () => {
  assert.deepEqual(real.map((r) => r.result!.version), ['legacy', 1]);
  const txs = await rpc((body, res) => {
    assert.ok(body.every((b) => b.params[1].maxSupportedTransactionVersion === 1));
    res.end(JSON.stringify([...real].reverse())); // a batch may come back in any order
  }, (url) => readTxs(url, sigs));
  assert.deepEqual(txs.map((t) => t!.transaction.signatures[0]), sigs);
  const account = keysOf(txs[1]!).find((k) => k.startsWith(BEN))!;
  assert.deepEqual(txs.map((t) => tokenMove(t!, account)), [-5_000_000, 10_000_000]);
  assert.equal(tokenMove(txs[1]!, 'someone-else'), 0);
});
test('a transaction that can’t be read is an error, never a gap in the list', async () => {
  await assert.rejects(rpc((_, res) => res.end(JSON.stringify([real[0], { id: 1, error: { message: 'node is behind' } }])), (url) => readTxs(url, sigs)), /node is behind/);
  await assert.rejects(rpc((_, res) => res.end(JSON.stringify([real[0]])), (url) => readTxs(url, sigs)), /left a transaction out/);
  await assert.rejects(rpc((_, res) => { res.statusCode = 503; res.end(); }, (url) => readTxs(url, sigs)), /503/);
});
test('a busy node is asked again', async () => {
  let n = 0;
  const txs = await rpc((_, res) => { if (++n === 1) { res.statusCode = 429; res.end(); } else res.end(JSON.stringify(real)); }, (url) => readTxs(url, sigs));
  assert.equal(n, 2); assert.equal(txs.length, 2);
});
test('explorer links name their network', () => {
  assert.equal(explorerUrl('tx', 'abc', 'https://rpc.magicblock.app/devnet'), 'https://explorer.solana.com/tx/abc?cluster=devnet');
  assert.equal(explorerUrl('address', 'abc', 'https://api.mainnet-beta.solana.com'), 'https://explorer.solana.com/address/abc');
  assert.match(explorerUrl('tx', 'abc', 'https://devnet-tee.magicblock.app', true), /cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee/);
  assert.match(explorerUrl('tx', 'abc', 'http://127.0.0.1:8999'), /cluster=custom/);
});
