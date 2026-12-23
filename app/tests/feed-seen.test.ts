import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addPrice, seenFor, type Seen } from '../src/chain/feed-seen.ts';

const start: Seen = { coin: 'SOL', last: null, seen: [] };
test('after a switch the old coin\'s price is no price, until the new coin has one', () => {
  const sol = addPrice(start, 'SOL', { price: 58.4, at: 100 });
  assert.equal(seenFor(sol, 'SOL').last?.price, 58.4);
  assert.deepEqual(seenFor(sol, 'BTC'), { coin: 'BTC', last: null, seen: [] });          // this opened a BTC round at $58 and paid it out at +80,528%
  const btc = addPrice(sol, 'BTC', { price: 47_063, at: 101 });
  assert.deepEqual(btc, { coin: 'BTC', last: { price: 47_063, at: 101 }, seen: [{ t: 101, p: 47_063 }] });
  assert.equal(seenFor(btc, 'SOL').last, null);
});
test('the same publish read twice is one point, and the line keeps its last 600', () => {
  let g = addPrice(addPrice(start, 'SOL', { price: 58, at: 1 }), 'SOL', { price: 58, at: 1 }); assert.equal(g.seen.length, 1);
  for (let i = 2; i < 700; i++) g = addPrice(g, 'SOL', { price: 58, at: i });
  assert.equal(g.seen.length, 600); assert.equal(g.seen[599]!.t, 699);
});
