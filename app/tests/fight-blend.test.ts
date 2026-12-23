import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Blend, leaning, STALE_MS } from '../src/fight/blend.ts';

const near = (a: number | null, b: number, e = 1e-9) => assert.ok(a !== null && Math.abs(a / b - 1) < e, `${a} is not ${b}`);
test('a price leans towards the thin side of the book, and never leaves the spread', () => {
  near(leaning({ bid: 100, bidSize: 30, ask: 101, askSize: 10 }), 100.75); near(leaning({ bid: 100, bidSize: 1, ask: 101, askSize: 1 }), 100.5);
  near(leaning({ bid: 100, bidSize: 0, ask: 101, askSize: 5 }), 100.5);
  for (const bad of [{ bid: 0, ask: 1 }, { bid: 5, ask: 4 }, { bid: NaN, ask: 1 }, { bid: 1, ask: Infinity }]) assert.equal(leaning({ ...bad, bidSize: 1, askSize: 1 }), null);
});
test('one venue alone is exactly its own price', () => { const b = new Blend(); for (const p of [100, 101, 99.5]) near(b.put('a', p, 0), p); });
test('a venue that joins, leaves or comes back never makes a jump', () => {
  const b = new Blend(); b.put('a', 100, 0); near(b.put('b', 103, 10), 100); near(b.put('b', 103 * 1.01, 20), 100 * Math.sqrt(1.01));
  const p = b.price!; b.drop('b'); near(b.price, p); near(b.put('b', 50, 30), p);
  near(b.put('a', 300, STALE_MS + 1), p); near(b.put('a', 303, STALE_MS + 2), p * Math.sqrt(1.01), 1e-6);
});
test('the same move on every venue is that move, whatever their price levels', () => { const b = new Blend(); ['a', 'b', 'c'].forEach((v, i) => b.put(v, 100 + i, 0)); ['a', 'b', 'c'].forEach((v, i) => b.put(v, (100 + i) * 1.02, 5)); near(b.price, 102); });
test('nonsense from a venue changes nothing', () => { const b = new Blend(); b.put('a', 100, 0); for (const p of [0, -1, NaN, Infinity]) near(b.put('a', p, 1), 100); });
