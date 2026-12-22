import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stakeLeft } from '../src/chain/limits.ts';

const DAY = 86_400, now = 20_000 * DAY + 3_600;
const p = { dailyLimit: 50, pendingLimit: 0, pendingAt: 0, stakedToday: 42, day: 20_000, breakUntil: 0 };

test('what is left to stake today follows the program: limit less today, a new UTC day starts again', () => {
  assert.equal(stakeLeft(p, now), 8);
  assert.equal(stakeLeft({ ...p, stakedToday: 60 }, now), 0);
  assert.equal(stakeLeft(p, now + DAY), 50);
});

test('a raised limit counts only once its 24 hours are up', () => {
  const raised = { ...p, pendingLimit: 100, pendingAt: now + 10 };
  assert.equal(stakeLeft(raised, now), 8);
  assert.equal(stakeLeft(raised, now + 10), 58);
});

test('a break allows nothing until it ends', () => {
  assert.equal(stakeLeft({ ...p, breakUntil: now + 1 }, now), 0);
  assert.equal(stakeLeft({ ...p, breakUntil: now }, now), 8);
});
