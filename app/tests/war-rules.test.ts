// A war trade card says "Passed · fire it" only when the round-5 program's execute_proposal would accept the trade
// (src/chain/war-rules.ts): ticket majority, two different yes voters once two or more members are enlisted, inside its
// 120 s window, before the war's last call, one direction per coin, at most 10 positions and one full-size 20× trade.
// Run: node --test --experimental-strip-types tests/war-rules.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as ns from '../src/chain/war-rules.ts';

const W = ((ns as { default?: typeof ns }).default ?? ns) as typeof ns;
const USDC = 1_000_000;

// a 1-hour war that started 10 minutes ago; side A: two members enlisted $3 and $2 ($5 in all)
const T0 = 1_796_900_000;
const base: ns.WarTradeInput = {
  now: T0 + 600, deadline: T0 + 660, endTs: T0 + 3600, duration: 3600,
  yes: 0, sideEnlisted: 5 * USDC, sideHolders: 2, yesVoters: 0,
  coin: 0, dir: 1, lev: 10, sizeBps: 5000, capital: 40 * USDC, open: [],
};
const at = (o: Partial<ns.WarTradeInput>) => W.warTradeState({ ...base, ...o });

test('the constants are the program’s (constants.rs)', () => {
  const rs = readFileSync(new URL('../../chain/programs/clashy/src/constants.rs', import.meta.url), 'utf8');
  const c = (name: string) => Number(new RegExp(`pub const ${name}: \\w+ = (\\d+);`).exec(rs)?.[1]);
  assert.equal(c('WAR_LAST_CALL_SECS'), W.WAR_LAST_CALL_SECS);
  assert.equal(c('WAR_EXECUTE_SECS'), W.WAR_EXECUTE_SECS);
  assert.equal(c('WAR_MAX_POSITIONS'), W.WAR_MAX_POSITIONS);
  assert.equal(c('MAX_CLAN_LEV'), W.WAR_MAX_EXPOSURE_X);
});

test('a ticket majority is yes over half of the side’s enlisted USDC, never "more yes than no"', () => {
  assert.equal(W.warQuorum(2.5 * USDC, 5 * USDC), false, 'exactly half is not a majority');
  assert.equal(W.warQuorum(2.5 * USDC + 1, 5 * USDC), true);
  assert.deepEqual(at({ yes: 2 * USDC, yesVoters: 1 }), { kind: 'voting', yesShare: 0.4 });
});

test('the whale alone: a majority from one member of a two-member side is not a pass (NeedTwoVoters)', () => {
  // the $3 holder says yes alone: 60% of tickets, but the program refuses execute_proposal with one yes vote
  assert.deepEqual(at({ yes: 3 * USDC, yesVoters: 1 }), { kind: 'needs-second' });
  assert.match(W.warTradeLine(at({ yes: 3 * USDC, yesVoters: 1 }))!, /one more member/);
  // the $2 holder joins: two different voters and the majority, so it can fire
  assert.deepEqual(at({ yes: 5 * USDC, yesVoters: 2 }), { kind: 'ready' });
  assert.equal(W.warTradeLine({ kind: 'ready' }), null);
});

test('a side with a single enlisted member needs only that member (pool.tickets < 2)', () => {
  assert.deepEqual(at({ sideHolders: 1, sideEnlisted: 3 * USDC, yes: 3 * USDC, yesVoters: 1 }), { kind: 'ready' });
});

test('two yes votes from the same wallet count once', () => {
  assert.equal(W.yesVoterCount([{ voter: 'a', yes: true }, { voter: 'a', yes: true }, { voter: 'b', yes: false }]), 1);
  assert.equal(W.yesVoterCount([{ voter: 'a', yes: true }, { voter: 'b', yes: true }]), 2);
});

test('expired: past its deadline (VotingClosed), the deadline itself still fires, and never after the bell', () => {
  assert.deepEqual(at({ yes: 5 * USDC, yesVoters: 2, now: base.deadline }), { kind: 'ready' });
  assert.deepEqual(at({ yes: 5 * USDC, yesVoters: 2, now: base.deadline + 1 }), { kind: 'expired' });
  assert.deepEqual(at({ yes: 5 * USDC, yesVoters: 2, deadline: T0 + 4000, now: T0 + 3600 }), { kind: 'expired' });
});

test('last call: no war trade in the final minute, or the final quarter of a war under four minutes', () => {
  assert.equal(W.warTradesClose(T0 + 3600, 3600), T0 + 3540);
  assert.equal(W.warTradesClose(T0 + 120, 120), T0 + 90, 'a 2-minute war closes trades 30 s before the bell');
  assert.deepEqual(at({ yes: 5 * USDC, yesVoters: 2, now: T0 + 3539, deadline: T0 + 3599 }), { kind: 'ready' });
  assert.deepEqual(at({ yes: 5 * USDC, yesVoters: 2, now: T0 + 3540, deadline: T0 + 3599 }), { kind: 'last-call', secs: 60 });
  const short = W.warTradeState({ ...base, endTs: T0 + 120, duration: 120, now: T0 + 95, deadline: T0 + 119, yes: 5 * USDC, yesVoters: 2 });
  assert.deepEqual(short, { kind: 'last-call', secs: 30 });
  assert.match(W.warTradeLine({ kind: 'last-call', secs: 60 })!, /final minute/);
  assert.match(W.warTradeLine(short)!, /last 30 s/);
});

test('the side’s book: one direction per coin, at most 10 open, at most one full-size 20× trade in all', () => {
  const pos = (coin: number, side: number, lev = 1, notional = USDC) => ({ coin, side, lev, notional });
  const passed = { yes: 5 * USDC, yesVoters: 2 };
  assert.deepEqual(at({ ...passed, open: [pos(0, 2)] }), { kind: 'opposite' });
  assert.deepEqual(at({ ...passed, open: [pos(0, 1)] }), { kind: 'ready' }, 'adding to the same direction is fine');
  assert.deepEqual(at({ ...passed, open: Array.from({ length: 10 }, () => pos(1, 1)) }), { kind: 'cap', why: 'positions' });
  // capital $40: the cap is $800 of exposure. 50% at 10x = $200; an open $20 x 20x = $400 already: $600, fine
  assert.deepEqual(at({ ...passed, open: [pos(1, 1, 20, 20 * USDC)] }), { kind: 'ready' });
  // 100% at 20x = $800 on top of anything open is past the cap
  assert.deepEqual(at({ ...passed, sizeBps: 10_000, lev: 20, open: [pos(1, 1, 1, USDC)] }), { kind: 'cap', why: 'exposure' });
  assert.deepEqual(at({ ...passed, sizeBps: 10_000, lev: 20 }), { kind: 'ready' }, 'exactly one full-size 20x trade is allowed');
});

/* ---------- before the war ---------- */
const H = 3600, DAY = 86_400;
// called at T0 with a day's notice, as on devnet: enlisting 12 h, roster closed 12 h, then a day to start it
const called = { startTs: T0, endTs: T0 + DAY + DAY };
const lib = readFileSync(new URL('../../chain/programs/clashy/src/lib.rs', import.meta.url), 'utf8');

test('the pre-war windows are the program’s (enlist_closes, roster_closes, accept_war)', () => {
  const rs = readFileSync(new URL('../../chain/programs/clashy/src/constants.rs', import.meta.url), 'utf8');
  const c = (name: string) => Number(new RegExp(`pub const ${name}: \\w+ = ([\\d_]+);`).exec(rs)?.[1].replaceAll('_', ''));
  assert.equal(c('WAR_ACCEPT_SECS'), W.WAR_ACCEPT_SECS);
  assert.equal(c('MIN_STAKE'), W.WAR_MIN_SIDE);
  assert.match(lib, /fn roster_closes\(w: &War\) -> i64 \{\s*w\.end_ts - WAR_ACCEPT_SECS/);
  assert.match(lib, /close - \(close - w\.start_ts\)\.max\(0\) \/ 2/);
  assert.match(lib, /w\.end_ts = now \+ notice \+ WAR_ACCEPT_SECS/);
  const at = (t: number) => W.declaredPhase(T0 + t, called.startTs, called.endTs);
  assert.deepEqual(at(0), { kind: 'enlist', secs: 12 * H });
  assert.deepEqual(at(12 * H - 1), { kind: 'enlist', secs: 1 });
  assert.deepEqual(at(12 * H), { kind: 'roster', secs: 12 * H }, 'enlist_war needs now < enlist_closes');
  assert.deepEqual(at(24 * H - 1), { kind: 'roster', secs: 1 });
  assert.deepEqual(at(24 * H), { kind: 'accept', secs: 24 * H }, 'accept_war needs now >= roster_closes');
  assert.deepEqual(at(48 * H), { kind: 'accept', secs: 0 }, 'and now <= end_ts');
  assert.deepEqual(at(48 * H + 1), { kind: 'expired' });
});

test('a war from before accept-by times (end_ts 0) can only be cleared', () => {
  assert.deepEqual(W.declaredPhase(T0, T0 - DAY, 0), { kind: 'expired' });
});

test('a founder can call a war at once; a captain who took over waits out the tenure', () => {
  assert.match(lib, /if term\.owner != &crate::ID \|\| term\.data_is_empty\(\) \{\s*return Ok\(0\);/);
  assert.equal(W.captainReadyAt(null, 3 * DAY), 0);
  assert.equal(W.captainReadyAt(T0, 3 * DAY), T0 + 3 * DAY);
});

test('Start is offered only when accept_war would take it, and otherwise says why', () => {
  const ok = { now: T0, readyAt: 0, enlisted: [USDC, 2 * USDC] as [number, number], otherWar: false, openTrades: 0 };
  assert.equal(W.acceptBlock(ok), null);
  assert.match(W.acceptBlock({ ...ok, enlisted: [USDC - 1, 2 * USDC] })!, /Too few/);
  assert.equal(W.acceptBlock({ ...ok, readyAt: T0 + 2 * DAY + 4 * H }), 'New captains wait. 2d 4h left.');
  assert.match(W.acceptBlock({ ...ok, otherWar: true })!, /other war/);
  assert.match(W.acceptBlock({ ...ok, openTrades: 1 })!, /close their trades/);
});

test('the squad that was challenged is told, and told what to do next', () => {
  const x = { rival: 'night owls', status: 0, ...called, weCalled: false, captain: false, ticket: false, enlisted: [USDC, USDC] as [number, number], pool: 0, won: null };
  const at = (t: number, o = {}) => W.warNews({ ...x, now: T0 + t, ...o });
  assert.deepEqual(at(H), { title: 'night owls wants a war', line: 'Enlist within 11h 0m', action: 'Enlist' });
  assert.deepEqual(at(H, { ticket: true }), { title: 'night owls wants a war', line: 'You’re in', action: 'Open' });
  assert.equal(at(13 * H)!.line, 'Can start in 11h 0m');
  assert.deepEqual(at(25 * H, { captain: true }), { title: 'night owls wants a war', line: '23h 0m left to start it', action: 'Start' });
  assert.equal(at(25 * H)!.line, 'Your captain has 23h 0m to start');
  assert.equal(at(25 * H, { weCalled: true, captain: true })!.line, 'They have 23h 0m to start', 'only the challenged squad starts it');
  assert.equal(at(25 * H, { captain: true, enlisted: [USDC, 0] })!.action, 'Open', 'no Start button the program would refuse');
});

test('a lapsed challenge goes away for the squad it was sent to, and stays for whoever it still ties up', () => {
  const x = { rival: 'owls', now: T0 + 3 * DAY, status: 0, ...called, captain: true, enlisted: [0, 0] as [number, number], pool: 0, won: null };
  assert.equal(W.warNews({ ...x, weCalled: false, ticket: false }), null);
  assert.equal(W.warNews({ ...x, weCalled: true, ticket: false })!.action, 'Clear');
  assert.equal(W.warNews({ ...x, weCalled: false, ticket: true })!.line, 'Clear it to get your money');
});

test('money left in a finished war is announced to whoever holds the ticket, and to nobody else', () => {
  const x = { rival: 'owls', now: T0 + 3 * DAY, ...called, weCalled: true, captain: true, enlisted: [USDC, USDC] as [number, number] };
  assert.deepEqual(W.warNews({ ...x, status: 2, ticket: true, pool: 2, won: true }), { title: 'You beat owls', line: 'Your share is waiting', action: 'Claim' });
  assert.equal(W.warNews({ ...x, status: 2, ticket: true, pool: 2, won: false })!.title, 'owls won');
  assert.equal(W.warNews({ ...x, status: 2, ticket: true, pool: 2, won: null })!.title, 'Tied with owls');
  assert.equal(W.warNews({ ...x, status: 3, ticket: true, pool: 3, won: null })!.title, 'War with owls called off');
  assert.equal(W.warNews({ ...x, status: 2, ticket: false, pool: 2, won: true }), null);
});

test('a notice reads as a length, not a countdown', () => {
  assert.deepEqual([DAY, 2 * DAY, H, 12 * H, 90].map(W.fmtSpan), ['1 day', '2 days', '1 hour', '12 hours', '1:30']);
});
