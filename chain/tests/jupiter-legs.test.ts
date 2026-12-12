// MIT · Copyright (c) 2026 Nivesh Gajengi
// Mainnet Lite's Jupiter Perps legs, replayed on REAL mainnet transactions (scripts/mainnet-lite/jupiter-fixtures.ts ->
// tests/fixtures/jupiter-legs.json, recorded read-only on Dec 12, 2026): other traders' instant SOL round trips and
// market requests a Jupiter keeper executed. Nothing is mocked; the request histories are the chain's own lists.
//   npx tsx --test tests/jupiter-legs.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { LiteError, MAINNET_GENESIS, type RawTx } from '../scripts/mainnet-lite/legs.ts';
import { jupiterEvents, readJupiterFill, requestCreated } from '../scripts/mainnet-lite/jupiter-legs.ts';
import { acceptLeg, admit, newClash, score, seatReturn, type Clash } from '../scripts/mainnet-lite/clash.ts';

const J = JSON.parse(readFileSync(new URL('./fixtures/jupiter-legs.json', import.meta.url), 'utf8')) as {
  sigs: Record<string, string>; txs: Record<string, RawTx>; histories: Record<string, { signature: string; err: unknown }[]> };
const P = JSON.parse(readFileSync(new URL('./fixtures/mainnet-lite-fork.json', import.meta.url), 'utf8'));
const tx = (k: string) => J.txs[J.sigs[k]];
const owner = (k: string) => String(jupiterEvents(tx(k))[0]?.owner ?? requestCreated(tx(k))!.owner);
const get = async (sig: string) => J.txs[sig] ?? null;
const history = async (address: string) => J.histories[address] ?? [];
const read = (k: string, o: { wallet?: string; market?: string } = {}) =>
  readJupiterFill(J.sigs[k], tx(k), { wallet: o.wallet ?? owner(k), market: o.market ?? 'SOL', get, history });
const refused = async (p: Promise<unknown> | (() => unknown), code: string) => {
  const check = (e: unknown) => e instanceof LiteError && e.code === code;
  if (typeof p === 'function') assert.throws(p as () => unknown, check, `expected a ${code} refusal`);
  else await assert.rejects(p, check, `expected a ${code} refusal`);
};
const LONG = owner('longOpen'), SHORT = owner('shortOpen');
const t = (k: string) => tx(k).blockTime!;
// The two round trips are different traders' real trades, an hour apart; this clash's window is set wide enough to
// hold both (the server's own windows are 1-15 minutes), so the reading and the arithmetic are what's tested here.
const clash = (seats: Clash['seats'] = [{ wallet: LONG, side: 'long' }, { wallet: SHORT, side: 'short' }]): Clash => ({
  id: 'jup1', genesis: MAINNET_GENESIS, cluster: 'mainnet', venue: 'jupiter', market: 'SOL', usd: 10, windowSecs: 900,
  graceSecs: t('longClose') - t('shortOpen'), createdAt: t('longOpen') - 5, startsAt: t('longOpen'), endsAt: t('shortOpen'),
  seats, result: null, receipts: [] });

test('instant Jupiter legs are read from the chain: the owner signed, the fill is the program event, long buys and short sells', async () => {
  const lo = await read('longOpen'), so = await read('shortOpen');
  assert.equal(lo.via, 'jupiter-instant');
  assert.equal(lo.venue, 'jupiter');
  assert.equal(lo.direction, 'bought');
  assert.equal(so.direction, 'sold');
  assert.equal(lo.positionSizeAfter, lo.quoteLots, 'opened from zero');
  const lc = await read('longClose');
  assert.equal(lc.direction, 'sold');
  assert.equal(lc.position, lo.position);
  assert.equal(lc.positionSizeAfter, '0');
  assert.equal(lc.fillSignature, J.sigs.longClose);
  assert.equal(tx('longOpen').transaction.signatures[0], J.sigs.longOpen);
});

test("a Jupiter clash scores what each position's collateral actually gained or lost, fees included", async () => {
  const c = clash();
  acceptLeg(c, 'open', await read('longOpen'));
  acceptLeg(c, 'open', await read('shortOpen'));
  acceptLeg(c, 'close', await read('longClose'));
  acceptLeg(c, 'close', await read('shortClose'));
  for (const [s, open, close] of [[c.seats[0], 'longOpen', 'longClose'], [c.seats[1], 'shortOpen', 'shortClose']] as const) {
    // the collateral the owner put in and took out, from the same two events: out - in = P&L - both fees, to the micro-dollar
    const paidIn = BigInt(String(jupiterEvents(tx(open))[0].collateralUsdDelta));
    const paidOut = BigInt(String(jupiterEvents(tx(close))[0].transferAmountUsd));
    assert.equal(seatReturn(s)!.pnl, paidOut - paidIn, `${s.side}: scored P&L equals the collateral's change`);
  }
  assert.equal(seatReturn(c.seats[0])!.pnl, 4_730_733n); // +$4.73 on $14,924.63 long
  assert.equal(seatReturn(c.seats[1])!.pnl, -703_830_063n); // -$703.83 on $169,411.68 short
  const r = score(c, t('longClose') + 1)!;
  assert.equal(r.state, 'scored');
  assert.equal(r.winner, LONG);
  assert.equal(r.why, 'Better % return');
});

test("the request path: the owner's market request, then the keeper's fill found in the request account's history", async () => {
  const inc = await read('requestIncrease', { market: 'BTC' });
  assert.equal(inc.via, 'jupiter-keeper');
  assert.equal(inc.signature, J.sigs.requestIncrease, "the leg is the player's own transaction");
  assert.notEqual(inc.fillSignature, J.sigs.requestIncrease, "the fill is the keeper's");
  assert.ok(jupiterEvents(J.txs[inc.fillSignature!]).some(e => e.name === 'IncreasePositionEvent'));
  assert.equal(inc.direction, 'bought');
  const dec = await read('requestDecrease', { market: 'BTC' });
  assert.equal(dec.via, 'jupiter-keeper');
  assert.equal(dec.direction, 'bought', 'a short decreasing buys back');
  assert.equal(dec.baseLots, '0', 'this real request moved collateral only: no size, so it can never close a clash leg');
});

test('Jupiter legs get the same refusals as Phoenix legs', async () => {
  await refused(read('longOpen', { wallet: SHORT }), 'signer');
  await refused(read('longOpen', { market: 'ETH' }), 'market');
  await refused(read('requestIncrease'), 'market'); // a BTC position offered to a SOL clash
  await refused(readJupiterFill(J.sigs.longOpen, null, { wallet: LONG, market: 'SOL', get, history }), 'not-found');
  await refused(readJupiterFill(J.sigs.shortOpen, tx('longOpen'), { wallet: LONG, market: 'SOL', get, history }), 'input');
  // the keeper hasn't executed it yet: the request account's history holds only the player's own transaction
  await refused(readJupiterFill(J.sigs.requestIncrease, tx('requestIncrease'),
    { wallet: owner('requestIncrease'), market: 'BTC', get, history: async () => [{ signature: J.sigs.requestIncrease, err: null }] }), 'not-found');
  // a Phoenix transaction (the fork proof's, signed by its player) is not a Jupiter leg
  const ph = P.txs.openA as { signature: string; raw: RawTx };
  await refused(readJupiterFill(ph.signature, ph.raw, { wallet: P.clash.seats[0].wallet, market: 'SOL', get, history }), 'program');

  const lo = await read('longOpen');
  await refused(() => acceptLeg(clash([{ wallet: LONG, side: 'short' }, { wallet: SHORT, side: 'long' }]), 'open', lo), 'side');
  await refused(() => acceptLeg({ ...clash(), startsAt: t('longOpen') + 60 }, 'open', lo), 'window');
  await refused(() => acceptLeg({ ...clash(), venue: 'phoenix' }, 'open', lo), 'venue');
  const addOn = await read('addOn'); // a real SOL long added to a position that already held size
  await refused(() => acceptLeg({ ...clash([{ wallet: owner('addOn'), side: 'long' }, { wallet: SHORT, side: 'short' }]), endsAt: t('addOn') }, 'open', addOn), 'size');
  const c = clash();
  await refused(() => acceptLeg(c, 'close', lo), 'side');
  acceptLeg(c, 'open', lo);
  await refused(() => acceptLeg(c, 'open', lo), 'state');
  const used = { [J.sigs.longOpen]: 'clash jup1 open' };
  await refused(() => admit({ signature: J.sigs.longOpen, claimedGenesis: MAINNET_GENESIS, clashGenesis: MAINNET_GENESIS, serverGenesis: MAINNET_GENESIS, used }), 'replay');
  await refused(() => admit({ signature: J.sigs.longOpen, claimedGenesis: P.genesis, clashGenesis: MAINNET_GENESIS, serverGenesis: MAINNET_GENESIS, used: {} }), 'genesis');
});

test('a Jupiter clash is chosen at creation; an unknown venue is refused', () => {
  const base = { id: 'x', genesis: MAINNET_GENESIS, cluster: 'mainnet' as const, market: 'SOL', usd: 10, windowSecs: 120, wallet: LONG, side: 'long' as const, now: 1 };
  assert.equal(newClash(base).venue, 'phoenix');
  assert.equal(newClash({ ...base, venue: 'jupiter' }).venue, 'jupiter');
  assert.throws(() => newClash({ ...base, venue: 'drift' as never }), (e: unknown) => e instanceof LiteError && e.code === 'venue');
});
