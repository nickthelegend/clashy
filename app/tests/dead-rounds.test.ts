// Royale on a market that stands still (a US stock at night): nobody can lose a heart, so the round has to move on or end.
// Run: node --test --experimental-strip-types tests/dead-rounds.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { afterDeadRounds } from '../src/games/kit/dead.ts';

test('two dead rounds move the game to another market, and six give the stake back', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((n) => afterDeadRounds(n, 5)), ['stay', 'move', 'stay', 'move', 'stay', 'stop', 'stop']);
});
test('with no other market to go to it plays on, and still ends', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => afterDeadRounds(n, 0)), ['stay', 'stay', 'stay', 'stay', 'stay', 'stop']);
});
