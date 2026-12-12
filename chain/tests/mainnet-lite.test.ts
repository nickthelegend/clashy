// MIT · Copyright (c) 2026 Nivesh Gajengi
// Mainnet Lite's scoring and refusals, replayed on REAL transactions: every leg below is a raw getTransaction record
// from the local mainnet fork run (scripts/mainnet-lite/fork-proof.sh -> tests/fixtures/mainnet-lite-fork.json), signed
// by throwaway players' own keys on Phoenix's real program. Nothing is mocked; no network is needed to replay them.
//   npx tsx --test tests/mainnet-lite.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { LiteError, MAINNET_GENESIS, memosSignedBy, readFill, type RawTx } from '../scripts/mainnet-lite/legs.ts';
import * as appLiteNs from '../../app/src/chain/mainnet-lite.ts';
// the app package is CommonJS to Node, so its module arrives as the default export here (as in markets.test.ts)
const appLite = ((appLiteNs as unknown as { default?: typeof appLiteNs }).default ?? appLiteNs) as typeof appLiteNs;
import { START_ELO, TROPHIES, acceptLeg, admit, clashMemo, rate, score, seatReturn, squadMemo, tallyVotes, voteMessage, type Clash, type Rating } from '../scripts/mainnet-lite/clash.ts';

const F = JSON.parse(readFileSync(new URL('./fixtures/mainnet-lite-fork.json', import.meta.url), 'utf8'));
const [A, B] = F.clash.seats.map((s: { wallet: string }) => s.wallet) as [string, string];
const C = (F.squad.input.members as string[]).find(w => w !== A && w !== B)!;
const raw = (label: string) => F.txs[label] as { signature: string; raw: RawTx };
const fill = (label: string, wallet: string, o: { bind?: string; market?: string } = {}) =>
  readFill(raw(label).signature, raw(label).raw, { wallet, market: o.market ?? 'SOL', markets: F.markets, bind: o.bind ?? clashMemo(F.clash.id) });
const refused = (fn: () => unknown, code: string) => assert.throws(fn, (e: unknown) => e instanceof LiteError && e.code === code, `expected a ${code} refusal`);
const replay = (): Clash => ({ id: F.clash.id, genesis: F.genesis, cluster: 'fork', venue: 'phoenix', market: 'SOL', usd: F.clash.usd, windowSecs: F.clash.windowSecs,
  graceSecs: F.clash.graceSecs, createdAt: F.clash.startsAt - 10, startsAt: F.clash.startsAt, endsAt: F.clash.endsAt,
  seats: [{ wallet: A, side: 'long' }, { wallet: B, side: 'short' }], result: null, receipts: [] });
const played = () => {
  const c = replay();
  acceptLeg(c, 'open', fill('openA', A));
  acceptLeg(c, 'open', fill('openB', B));
  acceptLeg(c, 'close', fill('closeA', A));
  acceptLeg(c, 'close', fill('closeB', B));
  return c;
};

test('the four real legs are read from the chain and score the clash exactly as the server did', () => {
  const c = played();
  assert.equal(c.seats[0].open!.direction, 'bought');
  assert.equal(c.seats[1].open!.direction, 'sold');
  assert.equal(c.seats[0].close!.baseLots, c.seats[0].open!.baseLots);
  const r = score(c, F.clash.endsAt + 1)!;
  assert.equal(r.state, 'scored');
  assert.equal(r.winner, F.clash.result.winner);
  assert.equal(r.tie, F.clash.result.tie);
  assert.deepEqual(r.returns, F.clash.result.returns);
});

test("each player's P&L (fills less the Flight builder fees) equals the change in their Phoenix collateral", () => {
  const c = played();
  for (const [i, k] of [[0, 'a'], [1, 'b']] as const) {
    const s = c.seats[i];
    // Flight routed every leg with Clashy's builder code, and Flight logged the fee it charged on each
    assert.ok(BigInt(s.open!.builderFeeQuoteLots) > 0n && BigInt(s.close!.builderFeeQuoteLots) > 0n);
    const { pnl } = seatReturn(s)!;
    assert.equal(pnl, BigInt(F.collateral[k].after) - BigInt(F.collateral[k].before));
  }
});

test('a leg opened before the window is refused', () => {
  const early = fill('earlyOpenA', A);
  const waiting = { ...replay(), startsAt: null, endsAt: null };
  refused(() => acceptLeg(waiting, 'open', early), 'window');
  refused(() => acceptLeg(replay(), 'open', early), 'window');
});

test('a leg on the wrong side is refused', () => {
  refused(() => acceptLeg(replay(), 'open', fill('wrongSideA', A)), 'side');
  // and a close must go the other way from the open
  const c = replay();
  acceptLeg(c, 'open', fill('openA', A));
  refused(() => acceptLeg(c, 'close', fill('openB', B)), 'side');
});

test('a leg on the wrong market is refused (the market account is read from the chain)', () => {
  refused(() => fill('wrongMarketB', B), 'market');
  assert.equal(fill('wrongMarketB', B, { market: 'ETH' }).market, 'ETH');
});

test('a transaction not signed by the registered wallet is refused', () => {
  refused(() => fill('notSignedByB', B), 'signer');
  refused(() => fill('openA', B), 'signer');
});

test('an order without this clash’s memo signed by the wallet is refused', () => {
  refused(() => fill('earlyCloseA', A), 'binding');
  refused(() => fill('squadOpenA', A), 'binding');
  refused(() => fill('openA', A, { bind: clashMemo('another') }), 'binding');
});

test('a replayed signature is refused', () => {
  const used = { [raw('openA').signature]: `clash ${F.clash.id} open` };
  refused(() => admit({ signature: raw('openA').signature, claimedGenesis: F.genesis, clashGenesis: F.genesis, serverGenesis: F.genesis, used }), 'replay');
  assert.equal(admit({ signature: raw('closeA').signature, claimedGenesis: F.genesis, clashGenesis: F.genesis, serverGenesis: F.genesis, used }), raw('closeA').signature);
});

test('a genesis mismatch is refused', () => {
  const sig = raw('closeA').signature;
  refused(() => admit({ signature: sig, claimedGenesis: MAINNET_GENESIS, clashGenesis: F.genesis, serverGenesis: F.genesis, used: {} }), 'genesis');
  refused(() => admit({ signature: sig, claimedGenesis: F.genesis, clashGenesis: MAINNET_GENESIS, serverGenesis: F.genesis, used: {} }), 'genesis');
  refused(() => admit({ signature: sig, claimedGenesis: MAINNET_GENESIS, clashGenesis: MAINNET_GENESIS, serverGenesis: F.genesis, used: {} }), 'genesis');
});

test('a squad vote passes on its members’ real signatures; a forged vote, a minority and an expired call are refused', () => {
  const at = F.squad.createdAt;
  assert.deepEqual(tallyVotes(F.squad.input, F.squad.votes, at), { yes: 2, no: 1, members: 3 });
  refused(() => tallyVotes(F.squad.input, [F.squad.votes[0], F.squad.votes[1], F.squad.forged], at), 'vote');
  refused(() => tallyVotes(F.squad.input, F.squad.failing, at), 'vote');
  refused(() => tallyVotes({ ...F.squad.input, usd: F.squad.input.usd + 1 }, F.squad.votes, at), 'vote');
  refused(() => tallyVotes(F.squad.input, F.squad.votes, F.squad.input.expires + 1), 'vote');
});

test('each squad member’s copy is that member’s own signed order on the call’s side', () => {
  for (const [label, w] of [['squadOpenA', A], ['squadOpenB', B], ['squadOpenC', C]] as const) {
    const f = fill(label, w, { bind: squadMemo(F.squad.id) });
    assert.equal(f.direction, F.squad.input.side === 'long' ? 'bought' : 'sold');
    refused(() => fill(label, w === A ? B : A, { bind: squadMemo(F.squad.id) }), 'signer');
  }
});

test('the receipt is an SPL Memo signed by the player that links all four venue transactions', () => {
  const memo = F.receipts.clash as string;
  assert.ok(memosSignedBy(raw('receiptA').raw, A).includes(memo));
  assert.deepEqual(memosSignedBy(raw('receiptA').raw, B), []);
  for (const label of ['openA', 'closeA', 'openB', 'closeB']) assert.ok(memo.includes(raw(label).signature), label);
  assert.ok(memosSignedBy(raw('squadReceiptA').raw, A).includes(F.receipts.squad));
});

test('Elo and trophies: a win moves 16 Elo between equals, a tie moves none, a void clash changes nothing', () => {
  const r: Record<string, Rating> = {};
  rate(r, { state: 'scored', at: 0, winner: 'w', tie: false, why: '', returns: [{ wallet: 'w', side: 'long', pnlQuoteLots: '1', notionalQuoteLots: '1', returnBps: 1 }, { wallet: 'l', side: 'short', pnlQuoteLots: '0', notionalQuoteLots: '1', returnBps: 0 }] });
  assert.deepEqual(r.w, { elo: START_ELO + 16, trophies: TROPHIES.win, wins: 1, losses: 0, ties: 0 });
  assert.deepEqual(r.l, { elo: START_ELO - 16, trophies: 0, wins: 0, losses: 1, ties: 0 });
  const t: Record<string, Rating> = {};
  rate(t, { state: 'scored', at: 0, winner: null, tie: true, why: '', returns: [{ wallet: 'x', side: 'long', pnlQuoteLots: '0', notionalQuoteLots: '1', returnBps: 0 }, { wallet: 'y', side: 'short', pnlQuoteLots: '0', notionalQuoteLots: '1', returnBps: 0 }] });
  assert.equal(t.x.elo, START_ELO); assert.equal(t.x.trophies, TROPHIES.tie);
  const v: Record<string, Rating> = {};
  rate(v, { state: 'void', at: 0, winner: null, tie: false, why: '', returns: [] });
  assert.deepEqual(v, {});
});

test('past the window and grace: the only player who closed wins; with nobody closed the clash is void', () => {
  const c = replay();
  acceptLeg(c, 'open', fill('openA', A));
  acceptLeg(c, 'close', fill('closeA', A));
  assert.equal(score(c, F.clash.endsAt + F.clash.graceSecs), null);
  assert.equal(score(c, F.clash.endsAt + F.clash.graceSecs + 1)!.winner, A);
  assert.equal(score(replay(), F.clash.endsAt + F.clash.graceSecs + 1)!.state, 'void');
});

test("the app signs the server's exact vote text (app/src/chain/mainnet-lite.ts mirrors clash.ts)", () => {
  for (const v of ['yes', 'no'] as const) assert.equal(appLite.voteMessage(F.squad.input, v), voteMessage(F.squad.input, v));
});
