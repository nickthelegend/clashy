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
  const x = { rival: 'night owls', status: 0, ...called, weCalled: false, captain: false, ticket: false, enlisted: [USDC, USDC] as [number, number], pool: 0, won: null, owed: 0 };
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
  const x = { rival: 'owls', now: T0 + 3 * DAY, status: 0, ...called, captain: true, enlisted: [0, 0] as [number, number], pool: 0, won: null, owed: 0 };
  assert.equal(W.warNews({ ...x, weCalled: false, ticket: false }), null);
  assert.equal(W.warNews({ ...x, weCalled: true, ticket: false })!.action, 'Clear');
  assert.equal(W.warNews({ ...x, weCalled: false, ticket: true })!.line, 'Clear it to get your money');
});

test('money left in a finished war is announced to whoever holds the ticket, and to nobody else', () => {
  const x = { rival: 'owls', now: T0 + 3 * DAY, ...called, weCalled: true, captain: true, enlisted: [USDC, USDC] as [number, number], owed: 1_960_000 };
  assert.deepEqual(W.warNews({ ...x, status: 2, ticket: true, pool: 2, won: true }), { title: 'You beat owls', line: 'Collect $1.96', action: 'Claim' });
  assert.deepEqual(W.warNews({ ...x, status: 2, ticket: true, pool: 2, won: false, owed: 0 }), { title: 'owls won', line: 'Your stake is lost', action: 'Open' }, 'nothing to claim, so no Claim button');
  assert.equal(W.warNews({ ...x, status: 2, ticket: true, pool: 2, won: false })!.title, 'owls won');
  assert.equal(W.warNews({ ...x, status: 2, ticket: true, pool: 2, won: null })!.title, 'Tied with owls');
  assert.equal(W.warNews({ ...x, status: 3, ticket: true, pool: 3, won: null })!.title, 'War with owls called off');
  assert.equal(W.warNews({ ...x, status: 2, ticket: false, pool: 2, won: true }), null);
});

test('a notice reads as a length, not a countdown', () => {
  assert.deepEqual([DAY, 2 * DAY, H, 12 * H, 90].map(W.fmtSpan), ['1 day', '2 days', '1 hour', '12 hours', '1:30']);
});

test('a trade can be suggested only when propose would take it', () => {
  const rs = readFileSync(new URL('../../chain/programs/clashy/src/constants.rs', import.meta.url), 'utf8');
  for (const name of ['MIN_VOTE_SECS', 'MIN_PROPOSE_BPS'] as const) assert.equal(Number(new RegExp(`pub const ${name}: \\w+ = (\\d+);`).exec(rs)?.[1]), W[name]);
  assert.match(lib, /now \+ vote_secs <= war_trades_close\(w\)/);
  const war = { endTs: T0 + H, duration: H }, x = { now: T0, war, ticket: true, shares: 0, allShares: 100, captain: false };
  assert.equal(W.suggestBlock(x), null, 'the ticket counts in a war, not the chest');
  assert.match(W.suggestBlock({ ...x, ticket: false, shares: 100, captain: true })!, /enlisted/, 'even the captain needs a ticket');
  assert.match(W.suggestBlock({ ...x, war: null })!, /Add money/);
  assert.match(W.suggestBlock({ ...x, war: null, shares: 1, allShares: 101 })!, /1%/);
  assert.equal(W.suggestBlock({ ...x, war: null, shares: 1, allShares: 101, captain: true }), null);
  assert.equal(W.suggestBlock({ ...x, war: null, shares: 1 }), null, 'exactly 1% is enough');
});

test('near a war’s end the vote gets shorter, and stops before the program would refuse it', () => {
  const war = { endTs: T0 + H, duration: H }, close = W.warTradesClose(war.endTs, war.duration);
  assert.equal(W.voteSecs(T0, war), W.VOTE_SECS);
  assert.equal(W.voteSecs(T0, null), W.VOTE_SECS);
  for (let now = close - 90; now < close; now += 0.5) {
    const secs = W.voteSecs(now, war), open = W.suggestBlock({ now, war, ticket: true, shares: 0, allShares: 0, captain: false }) === null;
    assert.equal(open, secs >= W.MIN_VOTE_SECS);
    if (open) assert.ok(Number.isInteger(secs) && now + 3 + secs <= close, `a vote sent at ${close - now} s to go still fits`);
  }
  assert.match(W.suggestBlock({ now: close - 34, war, ticket: true, shares: 0, allShares: 0, captain: false })!, /Too late/);
});

const math = readFileSync(new URL('../../chain/programs/clashy/src/math.rs', import.meta.url), 'utf8');

test('the live score is what the program would book at this price', () => {
  assert.match(math, /price as i128 - entry as i128\) \* BPS as i128 \* lev as i128\) \/ entry as i128/);
  assert.match(math, /\(score_now - score_start\) as i128 \* BPS as i128\) \/ chest_start as i128/);
  // the war played on the local chain on Dec 23: both squads long SOL 10x from 60.49, marked at 60.58
  const fox = W.tradePnl({ side: 1, lev: 10, notional: 10 * USDC, entry: 60.49 }, 60.58), owl = W.tradePnl({ side: 1, lev: 10, notional: 12.5 * USDC, entry: 60.49 }, 60.58);
  assert.equal(fox, 148_000);
  assert.equal(W.returnNow(0, fox, 20 * USDC), 74);
  assert.equal(W.returnNow(0, owl, 25 * USDC), 74, 'a tie, as the chain settled it (+0.74% each)');
  assert.equal(W.tradePnl({ side: 2, lev: 10, notional: 10 * USDC, entry: 60.49 }, 60.58), -148_000, 'a short loses what the long makes');
  assert.equal(W.tradePnl({ side: 1, lev: 20, notional: USDC, entry: 100 }, 90), -USDC, 'never past the whole size');
  assert.equal(W.tradePnl({ side: 1, lev: 20, notional: USDC, entry: 0 }, 90), 0, 'no entry price yet');
  assert.equal(W.tradePnl({ side: 1, lev: 20, notional: USDC, entry: 100 }, null), 0, 'no price now');
  assert.equal(W.returnNow(USDC, USDC, 0), 0);
});

test('a ticket is told exactly what claim_war will pay it', () => {
  assert.match(lib, /if pool\.tickets\[s\] == 1 \{ total - pool\.paid\[s\] \}/);
  const settled = { state: 2, payout: 10 * USDC, enlisted: 10 * USDC, paid: 0, tickets: 2 };
  assert.equal(W.ticketShare(settled, 5 * USDC), 5 * USDC, 'Ana after the tie');
  assert.equal(W.ticketShare({ ...settled, paid: 5 * USDC, tickets: 1 }, 5 * USDC), 5 * USDC);
  assert.equal(W.ticketShare({ ...settled, payout: 0 }, 5 * USDC), 0, 'a side that risked everything and lost');
  assert.equal(W.ticketShare({ state: 3, payout: 0, enlisted: 7 * USDC, paid: 0, tickets: 2 }, 2 * USDC), 2 * USDC, 'called off: it all comes back');
  // whatever the split, a side's tickets together get exactly its payout
  let pool = { state: 2, payout: 9_999_999, enlisted: 7_000_001, paid: 0, tickets: 3 }, sum = 0;
  for (const amount of [1_000_000, 2_500_000, 3_500_001]) { const s = W.ticketShare(pool, amount); sum += s; pool = { ...pool, paid: pool.paid + s, tickets: pool.tickets - 1 }; }
  assert.equal(sum, 9_999_999);
});

test('a war trade that never got its entry price says so, instead of "$0.00 → $60.59"', () => {
  const rs = readFileSync(new URL('../../chain/programs/clashy/src/constants.rs', import.meta.url), 'utf8');
  assert.equal(Number(/pub const WAR_ENTRY_PRICE_SECS: \w+ = (\d+);/.exec(rs)?.[1]), W.WAR_ENTRY_PRICE_SECS);
  const t = { entry: 0, open: true, openedAt: T0 };
  assert.equal(W.missedEntry(t, T0 + 5), false, 'still waiting for its price');
  assert.equal(W.missedEntry(t, T0 + 21), true);
  assert.equal(W.missedEntry({ ...t, open: false }, T0 + 5), true, 'closed without one');
  assert.equal(W.missedEntry({ ...t, entry: 60.5 }, T0 + 500), false);
});
