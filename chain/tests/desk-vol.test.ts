// The volatility behind the desk's odds (scripts/desk-vol.ts), no chain and no network. Audit R6-7.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MIN_MINUTES, sd60, volFrom } from '../scripts/desk-vol.ts';

/** A repeatable random walk of `n` minutes at `bps` a minute. */
function walk(n: number, bps: number, seed = 7): number[] {
  let s = seed;
  const u = () => (s = (s * 48271) % 2147483647) / 2147483647;
  const z = () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
  const out = [100];
  for (let i = 1; i < n; i++) out.push(out[i - 1]! * Math.exp((z() * bps) / 1e4));
  return out;
}

test('a real walk reads as its own volatility', () => {
  for (const bps of [7, 10, 30]) assert.ok(Math.abs(volFrom(walk(1440, bps)) - bps) <= 1, `${bps} read as ${volFrom(walk(1440, bps))}`);
});

test("R6-7: a calm coin whose close hops between bid and ask gives no odds, instead of twenty times its volatility", () => {
  const jup = walk(1440, 9.5).map((p, i) => p * (i % 2 ? 1.01 : 0.99));
  assert.ok(sd60(jup) > 150, 'the old measure would have set this');
  assert.equal(volFrom(jup), 0);
});

test('too few minutes, a bad price or a flat line give no odds; a very calm coin gets the 5 bps floor', () => {
  assert.equal(volFrom(walk(MIN_MINUTES - 1, 10)), 0);
  assert.equal(volFrom([...walk(1440, 10), 0]), 0);
  assert.equal(volFrom(Array(1440).fill(100)), 0);
  assert.equal(volFrom(walk(1440, 2)), 5);
});
