// A network that can't reach the backend host still gets a working app: one probe, then every call through play.clashy.fun.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as ns from '../src/chain/backend-route.ts';

const { forwardedUrl, routedFetch } = ((ns as { default?: typeof ns }).default ?? ns) as typeof ns;

const R: [string, string][] = [['https://relay.example', 'relay'], ['https://social.example', 'social']];
const server = async (name: string) => {
  const hits: string[] = [];
  const s = http.createServer((q, r) => { hits.push(`${q.method} ${q.url}`); r.end(JSON.stringify({ from: name })); });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  return { base: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, hits, close: () => s.close() };
};

test('only Clashy backend URLs are forwarded, with path and query kept', () => {
  assert.equal(forwardedUrl('https://relay.example/mkt/x?a=1', 'https://play.clashy.fun', R), 'https://play.clashy.fun/x/relay/mkt/x?a=1');
  assert.equal(forwardedUrl('https://social.example/v1/events', 'https://p', R), 'https://p/x/social/v1/events');
  assert.equal(forwardedUrl('https://relay.example.evil.com/x', 'https://p', R), null);
  assert.equal(forwardedUrl('https://perp-api.phoenix.trade/v1', 'https://p', R), null);
});

test('a reachable backend is called directly, with one probe for the session', async () => {
  const relay = await server('relay'), play = await server('play');
  const f = routedFetch(fetch, play.base, [[relay.base, 'relay']]);
  const [a, b] = await Promise.all([f(`${relay.base}/info`), f(`${relay.base}/send`, { method: 'POST', body: '{}' })]);
  assert.deepEqual([await a.json(), await b.json()], [{ from: 'relay' }, { from: 'relay' }]);
  assert.equal(relay.hits.filter((h) => h === 'GET /health').length, 1);
  assert.deepEqual(play.hits, []);
  relay.close(); play.close();
});

test('an unreachable backend goes through play, and a POST is sent once', async () => {
  const gone = await server('gone'); gone.close();
  const play = await server('play');
  const f = routedFetch(fetch, play.base, [[gone.base, 'relay']], 500);
  const r = await f(`${gone.base}/send`, { method: 'POST', body: '{}' });
  assert.deepEqual(await r.json(), { from: 'play' });
  await f(`${gone.base}/info`);
  assert.deepEqual(play.hits, ['POST /x/relay/send', 'GET /x/relay/info']);
  play.close();
});

test('a backend that hangs is treated as unreachable after the probe limit', async () => {
  const s = http.createServer(() => { /* never answers */ });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  const play = await server('play');
  const f = routedFetch(fetch, play.base, [[`http://127.0.0.1:${(s.address() as AddressInfo).port}`, 'relay']], 300);
  const t0 = Date.now();
  await f(`http://127.0.0.1:${(s.address() as AddressInfo).port}/info`);
  assert.ok(Date.now() - t0 < 1500);
  assert.deepEqual(play.hits, ['GET /x/relay/info']);
  s.closeAllConnections(); s.close(); play.close();
});

test('the rollup is probed on its own: unreachable there never moves the backend, and the other way round', async () => {
  const relay = await server('relay'), play = await server('play'), er = await server('er'); er.close();
  const f = routedFetch(fetch, play.base, [[relay.base, 'relay'], [er.base, 'er']], 500);
  const [a, b] = await Promise.all([f(`${relay.base}/info`), f(er.base, { method: 'POST', body: '{"method":"getAccountInfo"}' })]);
  assert.deepEqual([await a.json(), await b.json()], [{ from: 'relay' }, { from: 'play' }]);
  assert.deepEqual(play.hits, ['POST /x/er']);
  relay.close(); play.close();
});

test('a reachable rollup is probed with one JSON-RPC getHealth and then called directly', async () => {
  const er = await server('er'), play = await server('play');
  const f = routedFetch(fetch, play.base, [[er.base, 'er']]);
  await f(er.base, { method: 'POST', body: '{}' });
  await f(er.base, { method: 'POST', body: '{}' });
  assert.deepEqual(er.hits, ['POST /', 'POST /', 'POST /']);
  assert.deepEqual(play.hits, []);
  er.close(); play.close();
});

test('"through play" is remembered for a day, and a remembered visit sends no probe', async () => {
  const kept = new Map<string, string>();
  const memory = { get: (k: string) => kept.get(k) ?? null, set: (k: string, v: string) => void kept.set(k, v) };
  const er = await server('er'), play = await server('play');
  kept.set('clashy:via-play:er', String(Date.now() + 1000));
  await routedFetch(fetch, play.base, [[er.base, 'er']], 500, memory)(er.base, { method: 'POST', body: '{}' });
  assert.deepEqual(er.hits, []);
  kept.set('clashy:via-play:er', String(Date.now() - 1000));
  await routedFetch(fetch, play.base, [[er.base, 'er']], 500, memory)(er.base, { method: 'POST', body: '{}' });
  assert.deepEqual(er.hits, ['POST /', 'POST /']);
  er.close();
  await routedFetch(fetch, play.base, [[er.base, 'er']], 500, memory)(er.base, { method: 'POST', body: '{}' });
  assert.ok(Number(kept.get('clashy:via-play:er')) > Date.now() + 23 * 3600_000);
  play.close();
});
