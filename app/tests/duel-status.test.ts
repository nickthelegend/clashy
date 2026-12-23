// A clash that ended without a score gives both stakes back; nobody may be told they lost it.
// Run: node --test --experimental-strip-types tests/duel-status.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REFUNDED, SETTLED, duelStatusOf } from '../src/chain/duel-status.ts';

test('settled with no winner is a refund; a win, a tie and every other status stay what they are', () => {
  assert.equal(duelStatusOf({ status: SETTLED, winner: 0 }), REFUNDED);
  for (const winner of [1, 2, 3]) assert.equal(duelStatusOf({ status: SETTLED, winner }), SETTLED, `winner ${winner}`);
  for (const status of [0, 1, 2, 3, 4, 6]) assert.equal(duelStatusOf({ status, winner: 0 }), status, `status ${status}`);
});
