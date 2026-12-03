import assert from 'node:assert/strict';
import { test } from 'node:test';
import { POOLS } from '../src/games/market-pools.ts';
import { MINUTE, nextMinute, scorePoolMinute } from '../src/games/pool-minute.ts';
import { coinIds } from '../../server/src/gecko-markets.ts';

test('each catalog coin, stock and index has one distinct CoinGecko ID', () => {
  const symbols = new Set([...POOLS.majors, ...POOLS.alts, ...POOLS.memes, ...POOLS.stocks, ...POOLS.indexes]);
  assert.deepEqual(Object.keys(coinIds).sort(), [...symbols].sort());
  assert.equal(new Set(Object.values(coinIds)).size, symbols.size);
});

const target = Date.UTC(2026, 11, 3, 12);
const close = target + MINUTE;
// Local game-rule inputs exercise time and payouts independently of any API.
const bar = { t: target, o: 2, h: 3, l: 1, c: 3, v: 1 };

test('locking on a UTC minute boundary still selects a future full minute', () => {
  assert.equal(nextMinute(target - 1), target);
  assert.equal(nextMinute(target), close);
});

test('a pool call only accepts trades in its own completed minute', () => {
  assert.equal(scorePoolMinute(target, 'up', close - 1, [bar]).kind, 'wait');
  assert.equal(scorePoolMinute(target, 'up', close, [{ ...bar, t: target - MINUTE }, { ...bar, t: close }, { ...bar, v: 0 }]).kind, 'wait');
  assert.equal(scorePoolMinute(target, 'up', close + 90_001, [bar]).kind, 'refund');
});

test('up, down and flat pool rounds pay the stated practice multiples', () => {
  for (const [side, c, expected] of [['up', 3, 2], ['down', 1, 2], ['up', 1, 0], ['down', 3, 0], ['up', 2, 1]] as const) {
    const result = scorePoolMinute(target, side, close, [{ ...bar, c }]);
    assert.equal(result.kind, 'settled');
    assert.equal(result.multiplier, expected);
  }
});
