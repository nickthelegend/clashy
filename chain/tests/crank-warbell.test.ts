// The crank's war bell (scripts/war-bells.ts; judge 3 round 5, N5-L3): at a squad war's end the crank pushes a fresh
// base price, marks every war position still open at it (only the crank may, only inside the bell window) and settles
// the war; the live-war scan asks the RPC only for LIVE wars (a memcmp filter on the status byte).
// Round 5 (judge 2, R5-1/R5-3): during the war the crank prices each war trade's entry from a push published after its
// execution, and at the bell it marks positions in slices of 8.
//   - No chain: the filter's offset is where the IDL puts War.status.
//   - Local stack: a trade placed right after a war starts is priced in time (Dec 23: it used to wait for the 30 s listing).
//   - Local stack (bash scripts/localnet.sh): a real 90 s war with a position on each side (A long SOL, B short SOL),
//     entries priced, marked and settled by the routine the crank runs, signed with the crank key, nothing by hand;
//     and the judge's PoC-T: a side tries 20 positions (10 open, the 11th refused), 20 positions in all are marked in
//     3 transactions and the war settles (round 4's one-transaction mark overflowed at about 19 and the war voided).
// Round 6 (judge 2, R6-1/R6-4): the judge's PoC-V: a losing position on a coin whose feed is dead at the bell no longer
//   voids the war (it closes at the coin's last price), and a late entry no longer reverts the batch it is in.
// Run: npx tsx --test --test-concurrency=1 tests/crank-warbell.test.ts
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import * as anchor from '@coral-xyz/anchor';
import bs58 from 'bs58';
import {
  BN, COINS, Keypair, P, PublicKey, USDC, USDC_MINT, authority, base, baseProgram, crank as crankKey, ensureSetup, programFor, pushBasePrices,
  sleep, sponsor, tokenBalance, usdcAta, usdcPlayer,
} from './common.ts';
import { chainNow, squadRules, untilChain } from './squad-rules.ts';
import {
  acceptWar, claimAll, closeUnmarked, declareWar, enlist, executeWarTrade, markEntries, openPositionsOf, proposeWarTrade, ringBell, settleWar, sharesOf, voidWar, voteWarTrade,
} from './wars.ts';
import { WAR_BELL_RUNG, W_DECLARED, W_LIVE, WAR_STATUS_OFFSET, warBells, warStatusFilter } from '../scripts/war-bells.ts';

/** An all-zero value of an IDL type (enough for the War account's fields). */
type IdlType = string | { array: [IdlType, number] } | { option: IdlType } | { defined: { name: string } };
const zero = (t: IdlType): unknown => typeof t === 'string'
  ? (t === 'pubkey' ? PublicKey.default : t === 'bool' ? false : /^[ui](64|128)$/.test(t) ? new BN(0) : 0)
  : 'array' in t ? Array.from({ length: t.array[1] }, () => zero(t.array[0])) : null;
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const pay = { payer: sponsor.publicKey };
const COIN_COUNT = COINS.length;

describe('war bell scan: the filter (no chain)', () => {
  test('the memcmp offset is where the IDL lays out War.status', async () => {
    const warType = baseProgram.idl.types!.find((t) => t.name === 'war')!.type as { fields: { name: string; type: IdlType }[] };
    const blank = Object.fromEntries(warType.fields.map((f) => [camel(f.name), zero(f.type)]));
    for (const status of [W_DECLARED, W_LIVE, 2, 3]) {
      const buf = await baseProgram.coder.accounts.encode('war', { ...blank, status, nonce: new BN('ffffffffffffffff', 16), endTs: new BN(0x7fffffff) });
      assert.equal(buf[WAR_STATUS_OFFSET], status, `status byte at ${WAR_STATUS_OFFSET}`);
      assert.deepEqual([...bs58.decode(warStatusFilter(status).memcmp.bytes)], [status]);
      assert.equal(baseProgram.coder.accounts.decode('war', buf).status, status);
    }
  });
});

describe('the crank prices war entries, marks the war at the bell and settles it (local stack)', () => {
  async function newPlayer() {
    const kp = await usdcPlayer(100 * USDC);
    await programFor(kp).methods.initPlayer().accountsPartial({ owner: kp.publicKey, ...pay }).rpc();
    const name = `t_${kp.publicKey.toBase58().slice(0, 10).toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
    await programFor(kp).methods.createProfile(name, 0).accountsPartial({ owner: kp.publicKey, ...pay, handle: P.handle(name) }).rpc();
    return kp;
  }

  /** Two fresh squads at war for `secs`, each with its captain as the only ticket holder (25% of a 20 USDC chest). */
  async function liveWar(tag: string, secs: number, beforeStart: () => Promise<unknown> = async () => {}) {
    const { tenure, notice } = await squadRules();
    const [capA, capB] = [await newPlayer(), await newPlayer()];
    const [nameA, nameB] = [`${tag}-a-${Date.now().toString(36)}`, `${tag}-b-${Date.now().toString(36)}`];
    const [clanA, clanB] = [P.clan(nameA), P.clan(nameB)];
    await programFor(capA).methods.createClan(nameA, 0).accountsPartial({ founder: capA.publicKey, ...pay, clan: clanA, chest: P.chest(clanA), member: P.member(clanA, capA.publicKey), usdcMint: USDC_MINT }).rpc();
    await programFor(capB).methods.createClan(nameB, 0).accountsPartial({ founder: capB.publicKey, ...pay, clan: clanB, chest: P.chest(clanB), member: P.member(clanB, capB.publicKey), usdcMint: USDC_MINT }).rpc();
    for (const [kp, clan] of [[capA, clanA], [capB, clanB]] as const) {
      await programFor(kp).methods.depositChest(new BN(20 * USDC))
        .accountsPartial({ wallet: kp.publicKey, clan, member: P.member(clan, kp.publicKey), chest: P.chest(clan), walletUsdc: usdcAta(kp.publicKey) }).rpc();
    }
    // a new captain waits out the tenure before declaring
    await untilChain((await chainNow()) + tenure + 1);
    const war = P.war(clanA, clanB, 1);
    await declareWar(capA, clanA, clanB, 1, 5 * USDC, secs).rpc();
    await enlist(capA, clanA, war, (await sharesOf(capA, clanA)).divn(4)).rpc();
    await enlist(capB, clanB, war, (await sharesOf(capB, clanB)).divn(4)).rpc();
    await untilChain((await baseProgram.account.war.fetch(war)).startTs.toNumber() + notice);
    await beforeStart();
    await (await acceptWar(capB, war)).rpc();
    return { capA, capB, clanA, clanB, war };
  }

  /** `dead`: coins whose base feed gets no more pushes (their price source is down) while the list holds them; `at`:
   *  fixed prices to push instead of the live ones, so a market move can't decide a test. */
  function crankRoutine(dead: number[] = [], at: { px?: bigint[] } = {}) {
    const crankProgram = new anchor.Program(baseProgram.idl, new anchor.AnchorProvider(base, new anchor.Wallet(crankKey), { commitment: 'confirmed' })) as unknown as typeof baseProgram;
    const lines: string[] = [];
    const st = { pushes: 0 };
    return { crankProgram, lines, st, make: (treasury: PublicKey) => warBells({
      program: crankProgram, base, crank: crankKey, treasury, P, pushBasePrices: () => pushBasePrices(at.px, dead), voidGraceSecs: 120, coinCount: COIN_COUNT,
      onPush: () => { st.pushes++; }, log: (l) => { lines.push(l); console.log(`  crank: ${l}`); },
    }) };
  }

  /** Runs the crank's routine every second in the background (as crank.ts does) until stopped. */
  function runCrank(tick: (now: number) => Promise<number>) {
    let stop = false;
    const done = (async () => { while (!stop) { await tick(await chainNow()).catch((e) => console.log(`  crank tick: ${(e as Error).message.split('\n')[0]}`)); await sleep(1_000); } })();
    return async () => { stop = true; await done; };
  }

  test('a trade placed seconds after a war starts gets its entry price: the crank knew the war while it was only declared', { timeout: 5 * 60_000 }, async (ctx) => {
    if (!(await base.getAccountInfo(P.config).catch(() => null))) return ctx.skip('needs the local stack (bash scripts/localnet.sh)');
    const cfg = await ensureSetup(authority.publicKey);
    const { lines, make } = crankRoutine();
    const tick = make(cfg.treasury);
    // the crank's own clock stands still after this listing, so its next one (30 s later) never comes to the rescue
    let listed = 0;
    const { capA, clanA, war } = await liveWar('early', 60, async () => { listed = await chainNow(); await tick(listed); });
    await pushBasePrices();
    await proposeWarTrade(capA, clanA, war, 0, 0, 1, 5, 5000, 30).rpc();
    await voteWarTrade(capA, clanA, war, 0, true).rpc();
    await (await executeWarTrade(capA, clanA, war, 0, 0)).rpc();
    const opened = Number((await baseProgram.account.clanPosition.fetch(P.position(clanA, 0))).openedAt);
    while ((await chainNow()) <= opened + 10) { await tick(listed + 1); await sleep(1_000); }
    const pos = await baseProgram.account.clanPosition.fetch(P.position(clanA, 0));
    assert.ok(Number(pos.entryPrice) > 0, `priced inside its 10 s window (crank log: ${lines.join(' | ') || 'nothing'})`);
    // and it counts: the war runs to its bell and settles, so nothing is left for the next test
    const deadline = Date.now() + 150_000;
    while (Date.now() < deadline && (await baseProgram.account.war.fetch(war)).status === W_LIVE) { await tick(listed + 1); await sleep(1_000); }
    assert.equal((await baseProgram.account.war.fetch(war)).status, 2, `settled (crank log: ${lines.join(' | ')})`);
    assert.ok(Number((await baseProgram.account.clanPosition.fetch(P.position(clanA, 0))).exitPrice) > 0, 'marked at the bell');
  });

  test('a 90 s war, one position each side: entries priced after execution, both marked at a price published after the end, then settled, by the crank key', { timeout: 10 * 60_000 }, async (ctx) => {
    if (!(await base.getAccountInfo(P.config).catch(() => null))) return ctx.skip('needs the local stack (bash scripts/localnet.sh)');
    const cfg = await ensureSetup(authority.publicKey);
    const { crankProgram, lines, st, make } = crankRoutine();
    const tick = make(cfg.treasury);
    const { capA, capB, clanA, clanB, war } = await liveWar('bell', 90);
    const live = await baseProgram.account.war.fetch(war);
    assert.equal(live.status, W_LIVE);
    // the scan sees it through the filter
    assert.ok((await crankProgram.account.war.all([warStatusFilter(W_LIVE)])).some((w) => w.publicKey.equals(war)), 'the LIVE filter lists the war');
    assert.equal(await tick(await chainNow()), 0, 'nothing to do before a trade');
    assert.equal(st.pushes, 0);

    // a war trade on each side, proposed, voted and executed by the side's only ticket holder: A long SOL 5x, B short
    await pushBasePrices();
    const stopCrank = runCrank(tick);
    for (const [kp, clan, dir] of [[capA, clanA, 1], [capB, clanB, 2]] as const) {
      await proposeWarTrade(kp, clan, war, 0, 0, dir, 5, 5000, 30).rpc();
      await voteWarTrade(kp, clan, war, 0, true).rpc();
      await (await executeWarTrade(kp, clan, war, 0, 0)).rpc();
      const pos = await baseProgram.account.clanPosition.fetch(P.position(clan, 0));
      assert.ok(pos.open && Number(pos.entryPrice) === 0, 'opened with no entry price yet (R5-1: never the price the executor saw)');
    }
    // the crank prices each entry from a push published 1-10 s after the execution
    const until = Date.now() + 30_000;
    let entries = [0, 0];
    while (Date.now() < until && entries.some((e) => e === 0)) {
      await sleep(1_000);
      entries = await Promise.all([clanA, clanB].map(async (c) => Number((await baseProgram.account.clanPosition.fetch(P.position(c, 0))).entryPrice)));
    }
    for (const c of [clanA, clanB]) {
      const pos = await baseProgram.account.clanPosition.fetch(P.position(c, 0));
      assert.ok(Number(pos.entryPrice) > 0, `entry priced (crank log: ${lines.join(' | ')})`);
    }
    assert.ok(lines.some((l) => /entr(y|ies) priced/.test(l)));

    // from the end, the crank's routine until the war is settled (it re-lists every 30 s, sooner after an error)
    await untilChain(live.endTs.toNumber());
    const usdcA0 = await tokenBalance(usdcAta(capA.publicKey));
    const deadline = Date.now() + 150_000;
    let settled = false;
    while (Date.now() < deadline && !settled) {
      settled = (await baseProgram.account.war.fetch(war)).status === 2;
      if (!settled) await sleep(1_000);
    }
    await stopCrank();
    assert.ok(settled, `the war was settled by the crank (log: ${lines.join(' | ') || 'none'})`);
    assert.ok(lines.some((l) => l.includes('2 position(s) marked at the bell in 1 transaction(s)')), 'both positions marked in one slice');
    assert.ok(lines.some((l) => l.includes('settled')));

    // both positions closed at a price published after the end, by the crank
    const w = await baseProgram.account.war.fetch(war);
    for (const clan of [clanA, clanB]) {
      const pos = await baseProgram.account.clanPosition.fetch(P.position(clan, 0));
      assert.equal(pos.open, false);
      assert.ok(Number(pos.exitPrice) > 0 && pos.closedAt.toNumber() >= w.endTs.toNumber(), 'marked at a price after the end');
    }
    const [a, b] = [await baseProgram.account.clan.fetch(clanA), await baseProgram.account.clan.fetch(clanB)];
    assert.equal(a.positionsOpen, 0);
    assert.equal(b.positionsOpen, 0);
    assert.ok(a.war.equals(PublicKey.default) && b.war.equals(PublicKey.default), 'both chests unlocked');
    console.log(`  war returns ${w.returnBps.map(String)} bps → winner ${w.winner === 1 ? 'A (long)' : w.winner === 2 ? 'B (short)' : 'tie'}`);

    // the tickets pay out as settled; nothing is left in the war's vault
    const swept = await claimAll(war, cfg.treasury);
    assert.ok(swept.vaultClosed && swept.poolClosed);
    if (w.winner === 1) assert.ok((await tokenBalance(usdcAta(capA.publicKey))) > usdcA0, 'the winner was paid');
    // a further tick has nothing to do for this war
    assert.ok(!(await crankProgram.account.war.all([warStatusFilter(W_LIVE)])).some((x) => x.publicKey.equals(war)));
  });

  test("the judge's PoC-T: a side's 11th war position is refused; 20 positions are marked at the bell in slices and the war settles (no void)", { timeout: 15 * 60_000 }, async (ctx) => {
    if (!(await base.getAccountInfo(P.config).catch(() => null))) return ctx.skip('needs the local stack (bash scripts/localnet.sh)');
    const cfg = await ensureSetup(authority.publicKey);
    const { lines, make } = crankRoutine();
    const tick = make(cfg.treasury);
    const { capA, capB, clanA, clanB, war } = await liveWar('slice', 240);
    const live = await baseProgram.account.war.fetch(war);
    await pushBasePrices();
    const stopCrank = runCrank(tick);
    // PoC-T: each side opens tiny positions (1% at 1x), A long SOL, B short SOL, up to the cap
    for (let id = 0; id < 10; id++) {
      for (const [kp, clan, dir] of [[capA, clanA, 1], [capB, clanB, 2]] as const) {
        await proposeWarTrade(kp, clan, war, id, 0, dir, 1, 100, 30).rpc();
        await voteWarTrade(kp, clan, war, id, true).rpc();
        await (await executeWarTrade(kp, clan, war, id, 0)).rpc();
      }
    }
    assert.equal((await openPositionsOf(clanB)).length, 10);
    await proposeWarTrade(capB, clanB, war, 10, 0, 2, 1, 100, 30).rpc();
    await voteWarTrade(capB, clanB, war, 10, true).rpc();
    await assert.rejects(async () => (await executeWarTrade(capB, clanB, war, 10, 0)).rpc(), /WarPositionCap/, 'the 11th is refused (R5-3)');
    // leaving a position out of the list (to dodge the cap or the direction check) is refused too
    const nine = (await openPositionsOf(clanB)).slice(1).map((p) => p.key);
    await assert.rejects(async () => (await executeWarTrade(capB, clanB, war, 10, 0, { positions: nine })).rpc(), /WarPositionCap|WarPositionsList/);
    // the bell: 20 open positions, more than round 4's one transaction could carry
    await untilChain(live.endTs.toNumber());
    const deadline = Date.now() + 150_000;
    let settled = false;
    while (Date.now() < deadline && !settled) {
      settled = (await baseProgram.account.war.fetch(war)).status === 2;
      if (!settled) await sleep(1_000);
    }
    await stopCrank();
    assert.ok(settled, `settled, not voided (log: ${lines.join(' | ')})`);
    assert.ok(lines.some((l) => l.includes('20 position(s) marked at the bell in 3 transaction(s)')), '20 positions in slices of 8');
    const pool = await baseProgram.account.warPool.fetch(P.warPool(war));
    assert.equal(pool.state, 2, 'the pool is settled (PoC-T got a refund: state 3)');
    const w = await baseProgram.account.war.fetch(war);
    console.log(`  PoC-T: 20 positions marked in 3 slices; returns ${w.returnBps.map(String)} bps, winner ${w.winner}`);
    await claimAll(war, cfg.treasury);
  });

  test("R6-1 / R6-4: one coin's feed dies before the bell: the war is never voided, its position closes at the coin's last price and the war settles; one late entry doesn't hold up the others", { timeout: 12 * 60_000 }, async (ctx) => {
    if (!(await base.getAccountInfo(P.config).catch(() => null))) return ctx.skip('needs the local stack (bash scripts/localnet.sh)');
    const cfg = await ensureSetup(authority.publicKey);
    const dead: number[] = [], at: { px?: bigint[] } = {};
    const { lines, make } = crankRoutine(dead, at);
    const { capA, capB, clanA, clanB, war } = await liveWar('dead', 100);
    const live = await baseProgram.account.war.fetch(war);
    const trade = async (kp: Keypair, clan: PublicKey, id: number, coin: number, dir: number) => {
      await proposeWarTrade(kp, clan, war, id, coin, dir, 5, 5000, 30).rpc();
      await voteWarTrade(kp, clan, war, id, true).rpc();
      await pushBasePrices();
      await (await executeWarTrade(kp, clan, war, id, coin)).rpc();
      return P.position(clan, id);
    };

    // R6-4: A's first trade misses its entry window (nobody prices it for 10 s); its second is priced in the same batch
    const late = await trade(capA, clanA, 0, 0, 1);
    const lateAt = (await baseProgram.account.clanPosition.fetch(late)).openedAt.toNumber();
    // a price is stamped with this machine's clock, which can be a second behind the chain's: wait for both
    await untilChain(lateAt + 11);
    while (Date.now() / 1000 < lateAt + 11.5) await sleep(200);
    await pushBasePrices();
    const stamped = (await baseProgram.account.priceFeed.fetch(P.baseFeed(0))).updatedAt.toNumber();
    assert.ok(stamped > lateAt + 10, `the only price around was published ${stamped - lateAt} s after the trade, past its window`);
    await assert.rejects(async () => (await markEntries(war, [late])).rpc(), /NoEntryPending/, 'nothing left to price in it');
    const good = await trade(capA, clanA, 1, 0, 1);
    // B goes long the coin whose feed will die
    const doomed = await trade(capB, clanB, 0, 1, 1);
    let px: bigint[] = [];
    for (let i = 0; i < 6; i++) {
      await sleep(1_100);
      px = await pushBasePrices();
      if (await (await markEntries(war, [late, good, doomed])).rpc().then(() => true, () => false)) break;
    }
    const entry = async (k: PublicKey) => Number((await baseProgram.account.clanPosition.fetch(k)).entryPrice);
    assert.equal(await entry(late), 0, 'the late one stays unpriced');
    assert.ok((await entry(good)) > 0 && (await entry(doomed)) > 0, 'the late one no longer reverts the batch (R6-4)');

    // B's coin falls about 0.2%, then its feed dies; A's coin stays where it was
    await sleep(3_000);
    await pushBasePrices(px.map((p, i) => (i === 1 ? (p * 998n) / 1000n : p)));
    const last = await baseProgram.account.priceFeed.fetch(P.baseFeed(1));
    dead.push(1);
    at.px = px;

    // the bell must ring in its window, and not before
    await assert.rejects(ringBell(war, 0).rpc(), /WarBell/, 'no ring during the war');
    await untilChain(live.endTs.toNumber());
    const stopCrank = runCrank(make(cfg.treasury));
    const settledBy = async (ms: number) => { const t = Date.now() + ms; while (Date.now() < t) { if ((await baseProgram.account.war.fetch(war)).status !== W_LIVE) return true; await sleep(1_000); } return false; };
    assert.equal(await settledBy(40_000), false, 'it waits for the marking window');
    await stopCrank();
    const mid = await baseProgram.account.war.fetch(war);
    assert.equal(mid.winner, WAR_BELL_RUNG, `the bell was rung (log: ${lines.join(' | ')})`);
    const pos = (k: PublicKey) => baseProgram.account.clanPosition.fetch(k);
    assert.ok(!(await pos(good)).open && !(await pos(late)).open, 'the coin with a price was marked');
    assert.equal((await pos(late)).pnl.toNumber(), 0, 'the never-priced one closed flat');
    assert.ok((await pos(doomed)).open, 'the dead coin waits');
    await assert.rejects(async () => (await closeUnmarked(war, [doomed])).rpc(), /WarNotOver/, 'not inside the marking window');
    await assert.rejects(async () => (await settleWar(war, cfg.treasury)).rpc(), /PositionsOpen/);

    // past the window: the judge's PoC-V asked for its refund here. Refused; the last price scores it, whoever sends it
    await untilChain(live.endTs.toNumber() + 121);
    await assert.rejects(async () => (await voidWar(war, clanB, 0)).rpc(), /WarBellRung/, 'no refund for the side that is behind');
    const stopAgain = runCrank(make(cfg.treasury));
    const done = await settledBy(45_000);
    await stopAgain();
    assert.ok(done, `settled (log: ${lines.join(' | ')})`);
    const closed = await pos(doomed);
    assert.ok(!closed.open && closed.exitPrice.eq(last.price), "closed at the coin's last price");
    assert.ok(closed.pnl.toNumber() < 0, 'its loss counts');
    const w = await baseProgram.account.war.fetch(war), pool = await baseProgram.account.warPool.fetch(P.warPool(war));
    assert.equal(w.status, 2, 'settled, not cancelled');
    assert.equal(pool.state, 2, 'the pot was paid, not refunded');
    assert.equal(w.winner, 1, `the side with the dead coin lost (returns ${w.returnBps.map(String)} bps)`);
    console.log(`  PoC-V: returns ${w.returnBps.map(String)} bps, winner A; ${lines.filter((l) => /last price|rung/.test(l)).join(' | ')}`);
    await claimAll(war, cfg.treasury);
  });
});
