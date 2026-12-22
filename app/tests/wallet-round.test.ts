import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GAMES } from '../src/games/catalog.ts';
import { WALLET_NOTE, finePx, needWords, needsOdds, settledWords, startOf, walletKind, walletNote, walletPool } from '../src/games/kit/wallet-round.ts';
import { TRADE_COINS } from '../src/games/kit/trade-call.ts';

const engine = (e: string) => readFileSync(new URL(`../src/games/engines/${e}.tsx`, import.meta.url), 'utf8');

test('a game that never opens a desk trade never offers the wallet', () => {
  for (const e of ['mines', 'whochart', 'tapgrid', 'bracket', 'podium', 'candle', 'bingo', 'sync', 'rewind', 'compare', 'capguess', 'drawline', 'race', 'picks', 'snipe', 'royale']) assert.equal(walletKind({ engine: e }), null, e);
  assert.equal(walletKind({ engine: 'guess', p: { mode: 'peak' } }), null);
});

test('a game whose trade only approximates it always tells the player before the tap', () => {
  for (const e of ['roulette', 'path', 'survive', 'touch', 'ko', 'cashout', 'timer', 'addonce', 'flip']) {
    assert.match(engine(e), /approx: true/, e);
    assert.ok(WALLET_NOTE[walletKind({ engine: e })!], e);
  }
  for (const e of ['streak', 'tower']) assert.equal(walletKind({ engine: e }), 'first');
  assert.equal(walletKind({ engine: 'range', p: { mode: 'stay' } }), 'ends');
  assert.equal(walletKind({ engine: 'range', p: { mode: 'bell' } }), 'bell');
  assert.doesNotMatch(engine('updown'), /approx: true/);
});

test('the result says which prices on Solana decided it', () => {
  const v = { kind: 1, side: 1, entry: 100, exit: 99, strikeLo: 100, strikeHi: 0, ko: false, voided: false };
  const px = (n: number) => n.toFixed(1);
  assert.equal(settledWords(v, 'WIF', px), 'WIF ended at 99.0. You needed above 100.0.');
  assert.equal(settledWords({ ...v, side: 2 }, 'WIF', px), 'WIF ended at 99.0. You needed below 100.0.');
  assert.equal(settledWords({ ...v, kind: 2, side: 2, strikeLo: 95, strikeHi: 105 }, 'WIF', px), 'WIF ended at 99.0. You needed outside 95.0 – 105.0.');
  assert.equal(settledWords({ ...v, kind: 0, ko: true }, 'SOL', px), 'SOL went from 100.0 to 99.0. Knocked out.');
  assert.equal(settledWords({ ...v, exit: 100 }, 'WIF', px), 'WIF ended exactly on your line, 100.0.');
  assert.equal(needWords({ ...v, side: 2 }, px), 'You need below 100.0');
  assert.equal(needWords({ ...v, kind: 0 }, px), 'Long from 100.0');
  assert.equal(settledWords({ ...v, voided: true }, 'SOL', px), 'No fair price at the bell. Your stake is back.');
});

test('two prices a hair apart never read the same', () => {
  for (const [a, b] of [[0.103149, 0.103151], [56.9941, 56.9943], [76_143.21, 76_143.22]] as const) assert.notEqual(finePx(a), finePx(b));
});

test('a wallet round only rolls markets the desk can price', () => {
  const vol = TRADE_COINS.map(() => 100);
  const same = (s: string) => s;
  assert.deepEqual(walletPool(['SOL', 'NOFEED', 'BTC'], vol, same), ['SOL', 'BTC']);
  assert.deepEqual(walletPool(['1000SHIB', '1000BONK'], vol, same), ['1000SHIB', '1000BONK'], 'the same coin, quoted per 1,000');
  assert.deepEqual(walletPool(['SOL', 'BTC'], vol.map((v, i) => (TRADE_COINS[i] === 'BTC' ? 0 : v)), same), ['SOL']);
  assert.deepEqual(walletPool(['SOL', 'AAPL'], vol, same, true, (s) => s !== 'AAPL'), ['SOL']);
});

test('a long or short runs on markets without odds; a yes/no call does not', () => {
  const vol = TRADE_COINS.map((c) => (c === 'SOL' ? 9 : 0)); // stocks and metals have none on the desk
  const same = (s: string) => s;
  const pump = { engine: 'updown' }, gold = { engine: 'cashout', p: { lev: 400 } };
  assert.deepEqual(walletPool(['SOL', 'NVDA', 'XAU'], vol, same, needsOdds(pump)), ['SOL']);
  assert.deepEqual(walletPool(['SOL', 'NVDA', 'XAU', 'NOFEED'], vol, same, needsOdds(gold)), ['SOL', 'NVDA', 'XAU']);
});

test('every Knockout game is above 100x, so its trade is a yes/no call', () => {
  for (const g of GAMES.filter((x) => x.engine === 'ko')) assert.ok((g.p as { levs: number[] }).levs.every((l) => l > 100), g.id);
});

test('a game above 100x says what the trade runs at', () => {
  assert.equal(walletNote({ engine: 'cashout', p: { lev: 500 } }), 'Your USDC trades at 100× until the bell.');
  assert.equal(walletNote({ engine: 'cashout', p: { lev: 100 } }), WALLET_NOTE.open);
  assert.equal(walletNote({ engine: 'race' }), undefined);
});

test("a round starts at its trade's entry and bell; without one, where the player tapped", () => {
  assert.deepEqual(startOf(true, 10, 1_000, 60), { p: 10, t: 1_000, t0: 1_000, endsAt: 61_000 });
  // tapped at 1 s at a price of 10; the trade was entered at 11 and its bell is at 66 s
  assert.deepEqual(startOf({ entry: 11, endsAt: 66_000 }, 10, 1_000, 60, 7_000), { p: 11, t: 7_000, t0: 6_000, endsAt: 66_000 });
});
