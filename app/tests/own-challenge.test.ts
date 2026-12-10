// A perps clash between two people (src/chain/own-challenge.ts): the link round-trips the sharer's trade, junk links
// are no challenge, and the score is return on SIZE, so leverage can't buy the win.
// Run: node --test --experimental-strip-types tests/own-challenge.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as ns from '../src/chain/own-challenge.ts';

const O = ((ns as { default?: typeof ns }).default ?? ns) as typeof ns;

test('a challenge round-trips through the link', () => {
  const vs = O.encodeChallenge({ side: 'long', lev: 10, ros: 0.0342, roi: 0.34 });
  assert.equal(vs, 'l.10.0.0342.0.34');
  assert.deepEqual(O.decodeChallenge('SOL', vs, 'nick'), { coin: 'SOL', side: 'long', lev: 10, ros: 0.0342, roi: 0.34, from: 'nick' });
  assert.deepEqual(O.decodeChallenge('ETH', O.encodeChallenge({ side: 'short', lev: 50, ros: -0.1234, roi: -6.17 }), 'g-fx058hvgk6'),
    { coin: 'ETH', side: 'short', lev: 50, ros: -0.1234, roi: -6.17, from: 'g-fx058hvgk6' });
});

test('malformed or out-of-range links are no challenge', () => {
  for (const [c, v] of [['DOGE', 'l.10.0.1.1'], ['SOL', 'x.10.0.1.1'], ['SOL', 'l.0.0.1.1'], ['SOL', 'l.99.0.1.1'], ['SOL', 'l.10.500.1'], ['SOL', ''], [null, 'l.10.0.1.1']] as const) {
    assert.equal(O.decodeChallenge(c, v, 'nick'), null, `${c} ${v}`);
  }
  assert.equal(O.decodeChallenge('SOL', 'l.10.0.1.1', '<script>')?.from, undefined, 'a bad ref is dropped, not shown');
});

test('scored on size: same side, same move, different leverage is a dead heat', () => {
  // a 0.10% move on a long, taker 0.05% in and out (0.10% of size in fees): 2x on $10 vs 50x on $10
  const net = (size: number) => size * 0.001 - size * 0.001;
  assert.equal(O.winnerOf(O.returnOnSize(net(20), 20), O.returnOnSize(net(500), 500)), 'tie');
  const net2 = (size: number) => size * 0.003 - size * 0.001;
  assert.ok(Math.abs(O.returnOnSize(net2(20), 20) - O.returnOnSize(net2(500), 500)) < 1e-12);
  // on margin the 50x side would have won by 25 times as much; on size it can't
  assert.equal(O.winnerOf(0.2, 0.19), 'you');
  assert.equal(O.winnerOf(-0.05, 0.01), 'rival');
});

test('names: a handle shows as @handle, a guest code as "A friend"', () => {
  assert.equal(O.challengerName('nick'), '@nick');
  assert.equal(O.challengerName('g-fx058hvgk6'), 'A friend');
  assert.equal(O.challengerName(undefined), 'A friend');
  assert.equal(O.fmtScore(0.0342), '+0.034%');
  assert.equal(O.fmtScore(-1.5), '−1.50%');
});
