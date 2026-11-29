// MIT · Copyright (c) 2026 Nivesh Gajengi
// Routing every game trade to a real Solana venue (scripts/venues/route.ts) against Phoenix's LIVE market list, no mocks.
//   npx tsx --test tests/venues-route.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { perpMarkets } from '../scripts/phoenix/venue.ts';
import { KIND, SIDE } from '../scripts/phoenix/hedge.ts';
import { routeFor, type RouteContext } from '../scripts/venues/route.ts';

const desk = JSON.parse(readFileSync(new URL('../markets.json', import.meta.url), 'utf8')).markets;
const { spotMints } = JSON.parse(readFileSync(new URL('../venues.json', import.meta.url), 'utf8'));
const phoenix = (await perpMarkets()) as any;
const now = Date.now();
const ctx: RouteContext = { desk, phoenix, spotMints, sigma60Bps: 9, now, startedAt: now - 55_000,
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

test('a long on a meme Phoenix does not list is bought as spot on Jupiter; the short stays paper', () => {
  for (const sym of ['WIF', 'TRUMP', 'PENGU', 'USELESS']) {
    const r = routeFor(t(sym, KIND.PERP, SIDE.LONG, 5), ctx);
    assert.equal(r.venue, 'jupiter-spot', sym);
    if (r.venue === 'jupiter-spot') { assert.equal(r.mint, spotMints[sym]); assert.equal(r.notionalUsd, 25); }
    const s = routeFor(t(sym, KIND.PERP, SIDE.SHORT, 5), ctx);
    assert.equal(s.venue, 'paper');
    if (s.venue === 'paper') assert.match(s.reason, /spot can only mirror a long/);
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

test('inside-the-band calls and isolated-only metals stay paper, with the reason', () => {
  const r = routeFor(t('BTC', KIND.INSIDE, SIDE.LONG, 1, 5, { multBps: 19000 }), ctx);
  assert.ok(r.venue === 'paper' && /band/.test(r.reason));
  const g = routeFor(t('XAU', KIND.PERP, SIDE.LONG, 10), ctx);
  assert.ok(g.venue === 'paper' && /isolated/.test(g.reason));
});

test('every desk market has a route for a 5x long perp, and most go to a real venue', () => {
  const real = desk.filter((_: any, i: number) => routeFor({ ...t('SOL', KIND.PERP, SIDE.LONG, 5), market: i }, ctx).venue !== 'paper').length;
  console.log(`desk markets with a real venue for a long perp: ${real}/${desk.length}`);
  assert.ok(real >= 34);
});
