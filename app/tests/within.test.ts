// A price answer that stalls halfway (a lift, Wi-Fi to mobile) must not stop prices for good: a real local server sends the
// start of an answer and nothing more. Run: node --test --experimental-strip-types tests/within.test.ts
import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { whileWatched, within } from '../src/chain/within.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Answers in full, except the calls `stall` names: those get the headers and half a body. */
async function server(stall: (n: number) => boolean) {
  let n = 0, cancelled = 0;
  const s = http.createServer((_, res) => {
    n += 1; res.writeHead(200, { 'content-type': 'application/json' });
    if (!stall(n)) { res.end('{"price":1}'); return; }
    res.write('{"pri'); res.on('close', () => { cancelled += 1; });
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, calls: () => n, cancelled: () => cancelled, stop: () => { s.closeAllConnections(); s.close(); } };
}

test('an answer that starts and then stalls is dropped at the limit, and its request is cancelled', async () => {
  const s = await server(() => true);
  try {
    const t = Date.now();
    await assert.rejects(within(300, async (signal) => (await fetch(s.url, { signal })).json()), /No answer in 0\.3 s/);
    assert.ok(Date.now() - t < 1000);
    await sleep(100); assert.equal(s.cancelled(), 1);
  } finally { s.stop(); }
});
test('an answer in time comes back as it is, and a job that ignores the signal still ends at the limit', async () => {
  const s = await server(() => false);
  try { assert.deepEqual(await within(1000, async (signal) => (await fetch(s.url, { signal })).json()), { price: 1 }); } finally { s.stop(); }
  await assert.rejects(within(50, () => new Promise(() => undefined)), /No answer/);
});
test('one stalled answer holds the prices up for one limit, then they come back', async () => {
  const s = await server((n) => n === 2); const got: number[] = [];
  const stop = whileWatched(() => within(200, async (signal) => { got.push(((await (await fetch(s.url, { signal })).json()) as { price: number }).price); }), 20, 400)();
  try { await sleep(900); assert.ok(got.length > 5, `${got.length} prices`); } finally { stop(); s.stop(); }
});
test('screens that come and go quickly leave one loop behind, and nobody watching means no reads', async () => {
  let reads = 0;
  const watch = whileWatched(async () => { reads += 1; await sleep(30); }, 10, 500);
  let stop = watch();
  for (let i = 0; i < 20; i++) { await sleep(7); stop(); stop(); stop = watch(); }
  await sleep(80); let at = reads; await sleep(400);
  assert.ok(reads - at >= 5 && reads - at <= 11, `${reads - at} reads in 400 ms, one loop makes about 10`);
  stop(); await sleep(60); at = reads; await sleep(120); assert.equal(reads, at);
});
