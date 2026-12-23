// Coming back to the app (from the wallet, or through a link) cancels what is in flight and asks again. The stand-in for
// Expo's Android fetch (58.0.26) below keeps its one trap: cancel a request whose answer is already in, and reading the
// body never returns. Run: node --test --experimental-strip-types tests/deadline-fetch.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deadlineFetch } from '../src/chain/deadline-fetch.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Answers natively after `native` ms; JavaScript hears of it `late` ms after that (it was busy drawing a screen). */
function expoAndroid(native: number, late: number) {
  let calls = 0;
  const f = ((_: string, init: RequestInit) => new Promise((yes, no) => {
    const n = ++calls; let state = 'started';
    const signal = init.signal!;
    setTimeout(() => { if (state !== 'started') return; state = 'completed'; setTimeout(() => yes({ ok: true, json: () => (state === 'completed' ? Promise.resolve({ n }) : new Promise(() => undefined)) }), late); }, native);
    signal.addEventListener('abort', () => { const was = state; state = 'error'; if (was === 'started') no(new Error('Canceled')); });
  })) as unknown as typeof fetch;
  return { f, calls: () => calls };
}
const phone = () => { let cb = (_: string) => {}; return { on: (f: (s: string) => void) => { cb = f; }, back: () => { cb('background'); cb('active'); } }; };
const or = <T,>(p: Promise<T>, ms: number) => Promise.race([p, sleep(ms).then(() => 'never came')]);

test('an answer that was already in when the app came back is asked for again, not waited for', async () => {
  const x = expoAndroid(10, 40), p = phone(), go = deadlineFetch(x.f, 'https://relay', p.on);
  const got = go('https://a/prices').then((r) => r.json());
  await sleep(25); p.back(); // in on the native side, not yet told to JavaScript
  assert.deepEqual(await or(got, 500), { n: 2 });
});
test('without the check the body never comes: the stand-in really has the trap', async () => {
  const x = expoAndroid(10, 40), c = new AbortController();
  const got = x.f('https://a/prices', { signal: c.signal }).then((r) => r.json());
  await sleep(25); c.abort();
  assert.equal(await or(got, 300), 'never came');
});
test('a request still on its way is sent again too, at most twice, and then it fails', async () => {
  const x = expoAndroid(60, 0), p = phone(), go = deadlineFetch(x.f, 'https://relay', p.on);
  const got = go('https://a/x').then((r) => r.json());
  await sleep(20); p.back();
  assert.deepEqual(await or(got, 500), { n: 2 });
  const y = expoAndroid(60, 0), q = phone(), go2 = deadlineFetch(y.f, 'https://relay', q.on);
  const bad = go2('https://a/x').then(() => 'came', () => 'failed');
  for (let i = 0; i < 4; i++) { await sleep(20); q.back(); }
  assert.equal(await or(bad, 500), 'failed'); assert.equal(y.calls(), 3);
});
test("the caller's own cancel is passed on and not retried", async () => {
  const x = expoAndroid(60, 0), p = phone(), go = deadlineFetch(x.f, 'https://relay', p.on), c = new AbortController();
  const got = go('https://a/x', { signal: c.signal }).then(() => 'came', () => 'failed');
  await sleep(20); c.abort();
  assert.equal(await or(got, 300), 'failed'); assert.equal(x.calls(), 1);
});
