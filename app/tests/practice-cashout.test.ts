// The practice clash's one mid-round decision: cash out early for half the result at the live price, only between
// 10 s after the start and 10 s before the bell (src/chain/clash-rules.ts).
// Run: node --test --experimental-strip-types tests/practice-cashout.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as rulesNs from '../src/chain/clash-rules.ts';

const R = ((rulesNs as { default?: typeof rulesNs }).default ?? rulesNs) as typeof rulesNs;
const c = { entry: 100, stake: 10, call: 'up' as const, botCall: 'down' as const };

test('classic: cashing out ahead keeps half the stake; behind loses half', () => {
  assert.deepEqual(R.cashOut({ ...c, lev: 1 }, 100.02), { pnl: 5, result: 'won' });
  assert.deepEqual(R.cashOut({ ...c, lev: 1 }, 99.98), { pnl: -5, result: 'lost' });
  assert.deepEqual(R.cashOut({ ...c, lev: 1 }, 100), { pnl: 0, result: 'tie' });
});
test('perps: half of the leveraged result, rounded to the cent', () => {
  // 0.5% at 10x is 0.50 of a 10 stake; cashing out keeps 0.25
  assert.deepEqual(R.cashOut({ ...c, lev: 10 }, 100.5), { pnl: 0.25, result: 'won' });
  assert.deepEqual(R.cashOut({ ...c, lev: 10 }, 99.5), { pnl: -0.25, result: 'lost' });
});
test('open only from 10 s in until 10 s before the bell', () => {
  const r = { startedAt: 0, endsAt: 60_000 };
  assert.equal(R.canCashOut(r, 9_999), false);
  assert.equal(R.canCashOut(r, 10_000), true);
  assert.equal(R.canCashOut(r, 50_000), true);
  assert.equal(R.canCashOut(r, 50_001), false);
});
