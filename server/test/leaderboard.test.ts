// The leaderboard's own rules: which memos are calls, and how a call is scored from closed candles. The devnet path
// (a real committed call, a duplicate, a late call) runs in scripts/leaderboard-devnet.ts against Solana and CoinGecko.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GRACE, budget, parseCall, scoreCall } from '../src/leaderboard.ts';

const A = 'So11111111111111111111111111111111111111112', B = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', C = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
const min = 1796637780; // a whole UTC minute, in seconds
const t = min * 1000, end = t + 60_000;
const bar = (o: number, c: number, v = 5, at = t) => ({ t: at, o, c, v });

test('only well-formed Clashy call memos parse', () => {
  assert.deepEqual(parseCall(JSON.stringify({ app: 'clashy', v: 1, k: 'call', m: 'fp', src: 'coingecko', pool: A, call: 'up', min })), { k: 'call', m: 'fp', pool: A, call: 'up', min });
  assert.equal(parseCall(JSON.stringify({ app: 'clashy', v: 1, k: 'call', m: 'pp', pools: [A, B, C], pick: 2, min })).m, 'pp');
  for (const bad of [
    'not json', { app: 'other', v: 1, k: 'call', m: 'fp', pool: A, call: 'up', min },
    { app: 'clashy', v: 1, m: 'fp', pool: A, call: 'up', min }, // a result receipt, not a call
    { app: 'clashy', v: 1, k: 'call', m: 'fp', pool: A, call: 'sideways', min },
    { app: 'clashy', v: 1, k: 'call', m: 'fp', pool: A, call: 'up', min: min + 7 },
    { app: 'clashy', v: 1, k: 'call', m: 'pp', pools: [A, A, C], pick: 0, min },
    { app: 'clashy', v: 1, k: 'call', m: 'pp', pools: [A, B, C], pick: 3, min },
  ]) assert.throws(() => parseCall(typeof bad === 'string' ? bad : JSON.stringify(bad)));
});

test('Fresh Pool calls score on their own minute’s traded candle; a missing one waits, then voids', () => {
  const up = parseCall(JSON.stringify({ app: 'clashy', v: 1, k: 'call', m: 'fp', pool: A, call: 'up', min }));
  assert.equal(scoreCall(up, [[bar(1, 2)]], end - 1).kind, 'wait');
  assert.deepEqual(scoreCall(up, [[bar(1, 2)]], end), { kind: 'scored', outcome: 'won', moves: [1] });
  assert.equal((scoreCall(up, [[bar(2, 1)]], end) as { outcome: string }).outcome, 'lost');
  assert.equal((scoreCall(up, [[bar(2, 2)]], end) as { outcome: string }).outcome, 'push');
  assert.equal(scoreCall(up, [[bar(1, 2, 0), bar(1, 2, 5, t - 60_000)]], end + 1).kind, 'wait', 'no volume, or another minute, is no candle');
  assert.equal((scoreCall(up, [[]], end + GRACE.fp + 1) as { outcome: string }).outcome, 'void');
});

test('Pick the Pump calls score the biggest gain, with untraded pools at 0%', () => {
  const pick = (p: number) => parseCall(JSON.stringify({ app: 'clashy', v: 1, k: 'call', m: 'pp', pools: [A, B, C], pick: p, min }));
  const tapes = [[bar(1, 1.05)], [bar(2, 2.2)], [bar(4, 3.9)]];
  assert.equal((scoreCall(pick(1), tapes, end) as { outcome: string }).outcome, 'won');
  assert.equal((scoreCall(pick(0), tapes, end) as { outcome: string }).outcome, 'lost');
  assert.equal((scoreCall(pick(0), [[bar(1, 1.1)], [bar(2, 2.2)], []], end + GRACE.pp + 1) as { outcome: string }).outcome, 'push');
  assert.equal(scoreCall(pick(2), [[bar(1, 0.9)], [], [bar(4, 3.9)]], end + 1).kind, 'wait');
  assert.equal((scoreCall(pick(1), [[bar(1, 0.9)], [], [bar(4, 3.9)]], end + GRACE.pp + 1) as { outcome: string }).outcome, 'won');
  assert.equal((scoreCall(pick(1), [[], [], []], end + GRACE.pp + 1) as { outcome: string }).outcome, 'void');
});

test('leaderboard checks share a per-minute budget', () => {
  const now = Date.now() + 10 * 60_000; // a window no other test touched
  for (let i = 0; i < 20; i++) budget(20, now);
  assert.throws(() => budget(20, now), /Retry in a minute/);
  budget(20, now + 61_000);
});
