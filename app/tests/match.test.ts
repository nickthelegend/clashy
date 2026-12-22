// "Find a rival" (src/chain/match.ts): a player joins the clash that has waited longest with exactly their settings,
// and of two clashes opened at the same moment only the later one moves.
// Run: node --test --experimental-strip-types tests/match.test.ts
import { challengeIn, challengeText } from '../src/chain/challenge-msg.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as ns from '../src/chain/match.ts';

const M = ((ns as { default?: typeof ns }).default ?? ns) as typeof ns;
const T = 1_790_000_000_000, now = T / 1000;
const w = (id: string, o: Partial<ns.Waiting> & { ago?: number; lev?: number; wait?: number } = {}): ns.Waiting => {
  const { ago = 10, lev, wait = M.QUICK_SECS, ...rest } = o, at = T - ago * 1000;
  return { id, creator: `p-${id}`, nonce: lev ? at * 1000 + lev : at, stake: 5e6, mask: 7, secs: 60, expiresAt: at / 1000 + wait, ...rest };
};
const want: ns.Want = { me: 'me', stake: 5e6, mask: 7, secs: 60, lev: 1, now };
const ids = (a: ns.Waiting[]) => a.map((d) => d.id);

test('joins the clash that has waited longest', () => {
  assert.deepEqual(ids(M.rivalsFor([w('new', { ago: 5 }), w('old', { ago: 300 }), w('mid', { ago: 60 })], want)), ['old', 'mid', 'new']);
});

test('only the same stake, coins, length and leverage match, and never my own clash', () => {
  const board = [w('stake', { stake: 10e6 }), w('coins', { mask: 248 }), w('hour', { secs: 3600 }), w('perp', { lev: 10 }), w('mine', { creator: 'me' })];
  assert.deepEqual(M.rivalsFor(board, want), []);
  assert.deepEqual(ids(M.rivalsFor(board, { ...want, lev: 10 })), ['perp']);
  assert.deepEqual(M.rivalsFor([w('p25', { lev: 25 })], { ...want, lev: 10 }), []);
});

test('a clash opened for a friend, one about to expire, one already lost and a hidden creator are left alone', () => {
  const board = [w('friend', { wait: M.INVITE_SECS }), w('squadChat', { wait: 1800 }), w('perpFriend', { wait: M.INVITE_SECS, lev: 10 }), w('ending', { ago: 890 }), w('lost'), w('bot'), w('ok')];
  assert.deepEqual(ids(M.rivalsFor(board, want, (c) => c !== 'p-bot', new Set(['lost']))), ['ok']);
  assert.deepEqual(M.rivalsFor(board, { ...want, lev: 10 }), []);
});

test('two clashes opened at once: exactly one player moves, also on the same millisecond', () => {
  for (const [a, b] of [[w('a', { ago: 8 }), w('b', { ago: 7 })], [w('a'), w('b')], [w('a', { ago: 8, lev: 10 }), w('b', { ago: 7, lev: 10 })]] as const) {
    assert.equal(M.moveTo(a, [a, b], now), null);
    assert.equal(M.moveTo(b, [a, b], now)?.id, 'a');
  }
});

test('someone waiting for a friend is never moved', () => {
  assert.equal(M.moveTo(w('friend', { ago: 5, wait: M.INVITE_SECS }), [w('old', { ago: 60 })], now), null);
});

test('a chat message that is only a challenge becomes a card; anything else stays words', () => {
  const key = '5VMwT5MiHhW2N8q4KHxgEkV4YC3cLwZX2xFFy6Bmrwtt';
  const link = `https://www.clashy.fun/c/${key}`;
  assert.equal(challengeIn(challengeText('5 test USDC', link)), key);
  assert.equal(challengeIn(`${link}?ref=ana_1`), key);
  assert.equal(challengeIn(`https://play.clashy.fun/c/${key}`), key);
  assert.equal(challengeIn(`look at this ${link}`), null);
  assert.equal(challengeIn(`https://www.clashy.fun.evil.com/c/${key}`), null);
  assert.equal(challengeIn('https://www.clashy.fun/c/ana'), null);
});
