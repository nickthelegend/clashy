// MIT · Copyright (c) 2026 Nivesh Gajengi
// The house hedge's sizing (scripts/phoenix/hedge.ts) against Phoenix's LIVE market list (perp-api.phoenix.trade),
// no mocks: which desk markets Phoenix lists, and the order each kind of game trade becomes.
//   npx tsx --test tests/phoenix-hedge.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { perpMarkets, lotsFor } from '../scripts/phoenix/venue.ts';
import { KIND, SIDE, hedgeFor, phoenixSymbol, type DeskMarket } from '../scripts/phoenix/hedge.ts';

const DESK = JSON.parse(readFileSync(new URL('../markets.json', import.meta.url), 'utf8')).markets as DeskMarket[];
const rows = await perpMarkets();
const at = (sym: string) => DESK.findIndex((m) => m.sym === sym);
const trade = (sym: string, kind: number, side: number, lev: number, stakeUsd: number, extra: Partial<{ multBps: number; offsetBps: number }> = {}) =>
  ({ kind, side, lev, stake: stakeUsd * 1e6, multBps: extra.multBps ?? 0, offsetBps: extra.offsetBps ?? 0, lenSecs: 60, market: at(sym) });

test('Phoenix lists the majors, a stock, gold and the k-memes under their own names', () => {
  assert.ok(rows.length >= 50, `only ${rows.length} Phoenix markets`);
  assert.equal(phoenixSymbol(DESK[at('SOL')], rows), 'SOL');
  assert.equal(phoenixSymbol(DESK[at('NVDA')], rows), 'NVDA');
  assert.equal(phoenixSymbol(DESK[at('XAU')], rows), 'GOLD');
  assert.equal(phoenixSymbol(DESK[at('BONK')], rows), 'kBONK');
  const covered = DESK.filter((m) => phoenixSymbol(m, rows)).length;
  console.log(`desk markets Phoenix lists: ${covered}/${DESK.length}`);
  assert.ok(covered >= 25);
});

test('a perp is mirrored at stake x leverage, on the player side', () => {
  const h = hedgeFor(trade('SOL', KIND.PERP, SIDE.LONG, 10, 5), DESK, rows);
  assert.ok(h.hedge);
  if (h.hedge) { assert.equal(h.side, 'long'); assert.equal(h.notionalUsd, 50); assert.equal(h.approx, false); }
  const s = hedgeFor(trade('BTC', KIND.PERP, SIDE.SHORT, 5, 5), DESK, rows);
  assert.ok(s.hedge && s.side === 'short' && s.notionalUsd === 25);
});

test('a yes/no "above" call is hedged by its delta, capped per trade', () => {
  const near = hedgeFor(trade('SOL', KIND.ABOVE, SIDE.LONG, 1, 5, { multBps: 21000, offsetBps: 5 }), DESK, rows, 9, 250);
  assert.ok(near.hedge && near.approx && near.side === 'long');
  if (near.hedge) assert.ok(near.notionalUsd > 5 && near.notionalUsd <= 250, String(near.notionalUsd));
  const no = hedgeFor(trade('SOL', KIND.ABOVE, SIDE.SHORT, 1, 5, { multBps: 21000, offsetBps: 5 }), DESK, rows, 9, 250);
  assert.ok(no.hedge && no.side === 'short');
  // never more than 10x the payout (10.5 USDC here)
  if (near.hedge) assert.ok(near.notionalUsd <= 105 + 1e-9, String(near.notionalUsd));
  // far from the strike the delta (and so the hedge) shrinks: a 30-minute call 1.5% out of the money is under the cap, the at-the-money one is capped
  const slow = (offsetBps: number) => hedgeFor({ ...trade('SOL', KIND.ABOVE, SIDE.LONG, 1, 5, { multBps: 21000, offsetBps }), lenSecs: 1800 }, DESK, rows, 9, 1e9);
  const atm = slow(0), otm = slow(150);
  assert.ok(atm.hedge && otm.hedge && otm.notionalUsd < atm.notionalUsd, `${JSON.stringify(atm)} ${JSON.stringify(otm)}`);
  assert.equal(hedgeFor(trade('SOL', KIND.ABOVE, SIDE.LONG, 1, 5, { multBps: 21000 }), DESK, rows, 0).hedge, false);
});

test('an "inside the band" call and an unlisted market place no order, with the reason', () => {
  const inside = hedgeFor(trade('BTC', KIND.INSIDE, SIDE.LONG, 1, 5, { multBps: 19000 }), DESK, rows);
  assert.equal(inside.hedge, false);
  const unlisted = DESK.findIndex((m) => !phoenixSymbol(m, rows));
  if (unlisted >= 0) {
    const h = hedgeFor({ ...trade('SOL', KIND.PERP, SIDE.LONG, 2, 5), market: unlisted }, DESK, rows);
    assert.equal(h.hedge, false);
    if (!h.hedge) assert.match(h.reason, /doesn't list/);
  }
});

test('hedge sizes turn into whole Phoenix lots on the live mark', async () => {
  const { lots, baseUnits, market } = await lotsFor('SOL', 50);
  assert.ok(lots > 0n);
  assert.ok(Math.abs(baseUnits * market.markPrice! - 50) < market.markPrice! * 10 ** -market.baseLotsDecimals + 1e-6);
});
