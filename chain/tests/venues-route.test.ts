// MIT · Copyright (c) 2026 Nivesh Gajengi
// Routing every game trade to a real Solana venue (scripts/venues/route.ts) against Phoenix's LIVE market list, no mocks.
//   npx tsx --test tests/venues-route.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { perpMarkets } from '../scripts/phoenix/venue.ts';
import { KIND, SIDE } from '../scripts/phoenix/hedge.ts';
import { insideDelta, routeFor, routeWithBook, type RouteContext } from '../scripts/venues/route.ts';
import { markets as pacificaMarkets } from '../scripts/venues/pacifica.ts';

const desk = JSON.parse(readFileSync(new URL('../markets.json', import.meta.url), 'utf8')).markets;
const { spotMints } = JSON.parse(readFileSync(new URL('../venues.json', import.meta.url), 'utf8'));
const phoenix = (await perpMarkets()) as any;
const pacifica = await pacificaMarkets();
const now = Date.now();
const ctx: RouteContext = { desk, phoenix, pacifica, spotMints, sigma60Bps: 9, now, startedAt: now - 55_000,
  rounds: [{ market: 'btc-5m', asset: 'BTC', minutes: 5, opensAt: now - 60_000, closesAt: now + 240_000, upOutcome: 'UP', downOutcome: 'DOWN' }] };
const at = (sym: string) => desk.findIndex((m: any) => m.sym === sym);
const t = (sym: string, kind: number, side: number, lev = 1, stakeUsd = 5, extra: any = {}) =>
  ({ kind, side, lev, stake: stakeUsd * 1e6, multBps: extra.multBps ?? 0, offsetBps: extra.offsetBps ?? 0, lenSecs: extra.lenSecs ?? 60, market: at(sym) });

test('perps on markets Phoenix lists go to the Phoenix order book', () => {
  const r = routeFor(t('SOL', KIND.PERP, SIDE.LONG, 10), ctx);
  assert.equal(r.venue, 'phoenix-perp');
  if (r.venue === 'phoenix-perp') assert.equal(r.notionalUsd, 50);
  assert.equal(routeFor(t('NVDA', KIND.PERP, SIDE.SHORT, 3), ctx).venue, 'phoenix-perp');
});

test('a meme Phoenix does not list: the long is bought as spot on Jupiter, the short goes to Pacifica perps', () => {
  for (const sym of ['WIF', 'TRUMP', 'PENGU', 'USELESS']) {
    const r = routeFor(t(sym, KIND.PERP, SIDE.LONG, 5), ctx);
    assert.equal(r.venue, 'jupiter-spot', sym);
    if (r.venue === 'jupiter-spot') { assert.equal(r.mint, spotMints[sym]); assert.equal(r.notionalUsd, 25); }
    const s = routeFor(t(sym, KIND.PERP, SIDE.SHORT, 5), ctx);
    assert.equal(s.venue, 'pacifica-perp', sym);
    if (s.venue === 'pacifica-perp') { assert.equal(s.side, 'short'); assert.equal(s.notionalUsd, 25); }
    // under Pacifica's 10 USD minimum order: paper, with the reason
    const tiny = routeFor(t(sym, KIND.PERP, SIDE.SHORT, 1, 5), ctx);
    assert.ok(tiny.venue === 'paper' && /minimum/.test(tiny.reason));
  }
});

test('a 5-minute "BTC ends above its start" call buys the same outcome in the live Up/Down round', () => {
  const yes = routeFor(t('BTC', KIND.ABOVE, SIDE.LONG, 1, 5, { multBps: 19400, lenSecs: 300 }), ctx);
  assert.equal(yes.venue, 'jupiter-prediction');
  if (yes.venue === 'jupiter-prediction') { assert.equal(yes.outcome, 'UP'); assert.equal(yes.shares, 9.7); }
  const no = routeFor(t('BTC', KIND.ABOVE, SIDE.SHORT, 1, 5, { multBps: 19400, lenSecs: 300 }), ctx);
  assert.ok(no.venue === 'jupiter-prediction' && no.outcome === 'DOWN');
  // a 60-second round or an offset strike has no matching market: Phoenix delta hedge
  assert.equal(routeFor(t('BTC', KIND.ABOVE, SIDE.LONG, 1, 5, { multBps: 19400, lenSecs: 60 }), { ...ctx, sigma60Bps: 6 }).venue, 'phoenix-perp');
  assert.equal(routeFor(t('BTC', KIND.ABOVE, SIDE.LONG, 1, 5, { multBps: 21000, offsetBps: 5, lenSecs: 300 }), { ...ctx, sigma60Bps: 6 }).venue, 'phoenix-perp');
  // a game round that didn't start with the window is a different bet (different strike)
  assert.equal(routeFor(t('BTC', KIND.ABOVE, SIDE.LONG, 1, 5, { multBps: 19400, lenSecs: 300 }), { ...ctx, startedAt: now, sigma60Bps: 6 }).venue, 'phoenix-perp');
  // a round that is about to close is not used
  const late = { ...ctx, rounds: [{ ...ctx.rounds[0], closesAt: now + 10_000 }], sigma60Bps: 6 };
  assert.equal(routeFor(t('BTC', KIND.ABOVE, SIDE.LONG, 1, 5, { multBps: 19400, lenSecs: 300 }), late).venue, 'phoenix-perp');
});

test('inside-the-band calls get a dynamic Phoenix delta hedge; gold and silver go to Pacifica', () => {
  const r = routeFor(t('BTC', KIND.INSIDE, SIDE.LONG, 1, 5, { multBps: 19000 }), ctx);
  assert.equal(r.venue, 'phoenix-delta');
  if (r.venue === 'phoenix-delta') { assert.equal(r.symbol, 'BTC'); assert.equal(r.payoutUsd, 9.5); assert.equal(r.capUsd, 95); }
  for (const [sym, pac] of [['XAU', 'XAU'], ['XAG', 'XAG']]) {
    const g = routeFor(t(sym, KIND.PERP, SIDE.LONG, 10), ctx);
    assert.ok(g.venue === 'pacifica-perp' && g.symbol === pac, `${sym}: ${JSON.stringify(g)}`);
  }
});

test('the band call\'s delta: zero in the middle, long below it, short above it, fading far outside', () => {
  const [lo, hi, sigma] = [99.9, 100.1, 0.001];
  assert.ok(Math.abs(insideDelta(10, 100, lo, hi, sigma)) < 1e-9);
  assert.ok(insideDelta(10, 99.95, lo, hi, sigma) > 0);
  assert.ok(insideDelta(10, 100.05, lo, hi, sigma) < 0);
  assert.ok(Math.abs(insideDelta(10, 105, lo, hi, sigma)) < 1e-6);
});

test('every desk market reaches a real Solana venue, long and short', () => {
  for (const side of [SIDE.LONG, SIDE.SHORT]) {
    const paper = desk.filter((_: any, i: number) => routeFor({ ...t('SOL', KIND.PERP, side, 5), market: i }, ctx).venue === 'paper').map((m: any) => m.sym);
    console.log(`${side === SIDE.LONG ? 'long' : 'short'} 5x perp: ${desk.length - paper.length}/${desk.length} on a real venue${paper.length ? `; paper: ${paper.join(', ')}` : ''}`);
    assert.deepEqual(paper, []);
  }
});

test('SOL, ETH and BTC perps honor the Jupiter preference, stake and notional cap', async testContext => {
  const original = process.env.CLASHY_PERPS_VENUE;
  process.env.CLASHY_PERPS_VENUE = 'jupiter';
  testContext.after(() => {
    if (original === undefined) delete process.env.CLASHY_PERPS_VENUE;
    else process.env.CLASHY_PERPS_VENUE = original;
  });
  const preferred: RouteContext = { ...ctx, maxNotionalUsd: 40 };
  for (const symbol of ['SOL', 'ETH', 'BTC']) {
    for (const side of [SIDE.LONG, SIDE.SHORT]) {
      const r = await routeWithBook(t(symbol, KIND.PERP, side, 10), preferred);
      assert.equal(r.venue, 'jupiter-perps');
      assert.equal(r.symbol, symbol);
      assert.equal(r.side, side === SIDE.LONG ? 'long' : 'short');
      assert.equal(r.notionalUsd, 40);
      assert.equal(r.collateralUsd, 4);
      assert.equal(r.approx, true);
    }
  }
  assert.equal((await routeWithBook(t('NVDA', KIND.PERP, SIDE.SHORT, 5), preferred)).venue, 'phoenix-perp');
  assert.equal((await routeWithBook(t('SOL', KIND.ABOVE, SIDE.SHORT, 1, 5, { multBps: 19400 }), preferred)).venue, 'phoenix-perp');
});

test('live Phoenix bids and asks keep ordinary SOL orders and route sizes beyond the book to Jupiter', async () => {
  for (const side of [SIDE.LONG, SIDE.SHORT]) {
    const testContext: RouteContext = { ...ctx, perpsVenue: 'phoenix', maxNotionalUsd: 1e11 };
    assert.equal((await routeWithBook(t('SOL', KIND.PERP, side, 5), testContext)).venue, 'phoenix-perp');
    assert.equal((await routeWithBook(t('SOL', KIND.PERP, side, 100, 1e9), testContext)).venue, 'jupiter-perps');
  }
});
