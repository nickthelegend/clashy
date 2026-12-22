// Attack tests for the Dec 9 contracts audit (docs/AUDIT.md, research judge-2). Each test replays an attack the judge
// found and shows the program refusing it, on the real program on the local stack (Solana side; the rollup-side
// attacks on trades are in trades.test.ts and perps.test.ts). Players hold USDC and no SOL; the sponsor pays rent.
// Run: bash scripts/localnet.sh && npx tsx --test --test-concurrency=1 tests/audit.test.ts
// Run it first on a fresh ledger (CLASHY_RESET=1) to also see a stranger refused at `initialize`.
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { Connection, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import { AnchorProvider, Program, Wallet } from '@coral-xyz/anchor';
import type { Clashy } from '../target/types/clashy.ts';
import {
  BN, Keypair, P, PublicKey, TIMELOCK_SECS, USDC, USDC_MINT, authority, base, baseProgram, crank, ensureSetup, programFor, sponsor, usdcAta, usdcOf, usdcPlayer,
} from './common.ts';
import { squadRules, untilChain } from './squad-rules.ts';
import {
  acceptWar, cancelWar, claim, claimAll, closePositionAs, declareWar, enlist, executeWarTrade, markAtBell, markAtBellWhenPriced, markBell, markEntries, openPositionsOf, priceEntries,
  proposeWarTrade, rosterTimes, settleWar, sharesOf, ticketsOf, voidWar, voteWarTrade, yesVotesOf,
} from './wars.ts';
import { pushBasePrices, sleep, tokenBalance } from './common.ts';

const pay = { payer: sponsor.publicKey };
const KIND = { COIN_FEED: 1, MARKET_FEED: 2, VALIDATOR: 3, RAKE: 4, TREASURY: 5, VRF_OFF: 6, DELAY: 7, EDGE: 8, CRANK: 9, SQUAD_RULES: 10, BAND: 11 };
const RAKE_TIMELOCK = 15 * 86_400;

/** The program with `kp` as its own fee payer (not the sponsor). */
const baseProgramAs = (kp: Keypair) => new Program<Clashy>(baseProgram.idl as Clashy, new AnchorProvider(base, new Wallet(kp), { commitment: 'confirmed' }));
async function chainNow(conn: Connection = base) {
  const info = await conn.getAccountInfo(new PublicKey('SysvarC1ock11111111111111111111111111111111'), 'confirmed');
  return Number(info!.data.readBigInt64LE(32));
}
const guard = () => baseProgram.account.guard.fetch(P.guard);
const slotOf = async (kind: number) => (await guard()).changes.findIndex((c) => c.kind === kind);
/** Drops every queued change this file made, so no other suite sees a pending change. */
async function cancelAll() {
  const g = await guard();
  for (let i = 0; i < g.changes.length; i++) {
    if (g.changes[i].kind !== 0) await baseProgram.methods.cancelChange(i).accountsPartial({ authority: authority.publicKey }).rpc();
  }
}

async function newPlayer(usdc = 100 * USDC) {
  const kp = await usdcPlayer(usdc);
  await programFor(kp).methods.initPlayer().accountsPartial({ owner: kp.publicKey, ...pay }).rpc();
  const name = `a_${kp.publicKey.toBase58().slice(0, 10).toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
  await programFor(kp).methods.createProfile(name, 0).accountsPartial({ owner: kp.publicKey, ...pay, handle: P.handle(name) }).rpc();
  return kp;
}

let freshLedger = false;
before(async () => {
  // audit H-3: on a fresh ledger, a stranger tries to initialize first (front-running the deploy) and is refused
  if (!(await base.getAccountInfo(P.config))) {
    freshLedger = true;
    const stranger = await usdcPlayer(0);
    // the attacker has SOL of their own (they pay the config's rent); the program must still refuse them
    await base.confirmTransaction(await base.requestAirdrop(stranger.publicKey, 1_000_000_000), 'confirmed');
    const { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } = await import('@solana/spl-token');
    const t = getAssociatedTokenAddressSync(USDC_MINT, stranger.publicKey);
    await assert.rejects(
      baseProgramAs(stranger).methods.initialize(0, false, Keypair.generate().publicKey, t)
        .accountsPartial({ authority: stranger.publicKey, usdcMint: USDC_MINT, treasuryAccount: t })
        .preInstructions([createAssociatedTokenAccountIdempotentInstruction(stranger.publicKey, t, stranger.publicKey, USDC_MINT)]).rpc(),
      /NotUpgradeAuthority/,
      'only the upgrade authority initializes',
    );
  }
  await ensureSetup(authority.publicKey);
  await cancelAll();
  await squadRules(); // the local stack's short squad rules (round 2, N-1), before any war is declared
});

describe('audit H-3: admin changes wait out a timelock and never reach a live game', () => {
  test('initialize is only for the upgrade authority (a stranger front-running the deploy is refused)', async (ctx) => {
    if (!freshLedger) return ctx.skip('the ledger already has a config: run on a fresh ledger (CLASHY_RESET=1) to replay this');
    const c = await baseProgram.account.config.fetch(P.config);
    assert.ok(c.authority.equals(authority.publicKey), 'the deployer, not the stranger, is the admin');
  });

  test('pointing a live coin at another feed is queued for 2 days; nobody can apply it early; the admin can cancel it', async () => {
    const cfg = await baseProgram.account.config.fetch(P.config);
    const before = cfg.coins[0].feed;
    const rogue = Keypair.generate().publicKey;
    try {
      await baseProgram.methods.setCoin(0, rogue, cfg.coins[0].symbol).accountsPartial({ authority: authority.publicKey }).rpc();
      assert.ok((await baseProgram.account.config.fetch(P.config)).coins[0].feed.equals(before), 'the live feed is unchanged');
      const slot = await slotOf(KIND.COIN_FEED);
      const c = (await guard()).changes[slot];
      assert.ok(c.key.equals(rogue));
      const now = await chainNow();
      assert.ok(c.eta.toNumber() >= now + TIMELOCK_SECS - 60, `queued for the timelock (eta in ${c.eta.toNumber() - now} s)`);
      // anyone can apply a change, but only after its eta
      const stranger = await usdcPlayer(0);
      await assert.rejects(programFor(stranger).methods.applyChange(slot).accountsPartial({ desk: null, treasury: null }).rpc(), /Timelocked/);
      // only the admin queues or cancels
      await assert.rejects(programFor(stranger).methods.setCoin(0, rogue, cfg.coins[0].symbol).accountsPartial({ authority: stranger.publicKey }).rpc(), /Unauthorized|has_one|ConstraintHasOne/i);
      await assert.rejects(programFor(stranger).methods.cancelChange(slot).accountsPartial({ authority: stranger.publicKey }).rpc(), /Unauthorized|has_one|ConstraintHasOne/i);
      await baseProgram.methods.cancelChange(slot).accountsPartial({ authority: authority.publicKey }).rpc();
      assert.equal(await slotOf(KIND.COIN_FEED), -1, 'cancelled');
    } finally {
      await cancelAll();
    }
  });

  test('raising the rake waits 15 days, longer than any war: a war started while it is pending ends before it lands', async () => {
    const cfg = await baseProgram.account.config.fetch(P.config);
    const [capA, capB] = [await newPlayer(), await newPlayer()];
    const tag = Date.now().toString(36);
    const [clanA, clanB] = [P.clan(`ra-${tag}`), P.clan(`rb-${tag}`)];
    for (const [kp, clan, name] of [[capA, clanA, `ra-${tag}`], [capB, clanB, `rb-${tag}`]] as const) {
      await programFor(kp).methods.createClan(name, 0).accountsPartial({ founder: kp.publicKey, ...pay, clan, chest: P.chest(clan), member: P.member(clan, kp.publicKey), usdcMint: USDC_MINT }).rpc();
      await programFor(kp).methods.depositChest(new BN(20 * USDC)).accountsPartial({ wallet: kp.publicKey, clan, member: P.member(clan, kp.publicKey), chest: P.chest(clan), walletUsdc: usdcAta(kp.publicKey) }).rpc();
    }
    const { notice } = await squadRules();
    const war = P.war(clanA, clanB, 1);
    await declareWar(capA, clanA, clanB, 1, 5 * USDC, 3600).rpc();
    // round 3 (R3-1): each captain enlists a quarter of their own shares (5 of their 20 USDC)
    await enlist(capA, clanA, war, (await sharesOf(capA, clanA)).divn(4)).rpc();
    await enlist(capB, clanB, war, (await sharesOf(capB, clanB)).divn(4)).rpc();
    // audit M-3: a declared war carries an accept-by time (24 h after its notice period), after which anyone can cancel it
    const w = await baseProgram.account.war.fetch(war);
    const now = await chainNow();
    assert.ok(Math.abs(w.endTs.toNumber() - (now + notice + 86_400)) < 120, 'accept by now + notice + 24 h');
    await assert.rejects((await cancelWar(capB, war)).rpc(), /NotCaptain/, 'not before it expires');
    const accept = async () => (await acceptWar(capB, war)).rpc();
    try {
      await baseProgram.methods.updateConfig(cfg.rakeBps + 100, cfg.vrfRequired, cfg.crank, cfg.treasury).accountsPartial({ authority: authority.publicKey }).rpc();
      assert.equal((await baseProgram.account.config.fetch(P.config)).rakeBps, cfg.rakeBps, 'the rake is unchanged for now');
      const c = (await guard()).changes[await slotOf(KIND.RAKE)];
      assert.ok(c.eta.toNumber() >= (await chainNow()) + RAKE_TIMELOCK - 60, 'a rake rise waits 15 days (longer than any war)');
      // a game a pending change would still reach is refused at its start (ChangePending: unit test
      // pending_changes_block_only_the_games_they_reach; on chain that needs a clock 15 days on). This one ends first
      // (round 2, N-1: it can be accepted once its notice period is over):
      await untilChain(w.startTs.toNumber() + notice);
      await accept();
      const live = await baseProgram.account.war.fetch(war);
      assert.equal(live.status, 1, 'LIVE');
      assert.ok(live.endTs.toNumber() < c.eta.toNumber(), 'the war is over before the new rake can land');
      assert.equal((await baseProgram.account.config.fetch(P.config)).rakeBps, cfg.rakeBps, 'and it settles at the rake it started with');
    } finally {
      await cancelAll();
    }
    // lowering the rake is immediate (and good for players); put it back
    await baseProgram.methods.updateConfig(Math.max(0, cfg.rakeBps - 1), cfg.vrfRequired, cfg.crank, cfg.treasury).accountsPartial({ authority: authority.publicKey }).rpc();
    assert.equal((await baseProgram.account.config.fetch(P.config)).rakeBps, Math.max(0, cfg.rakeBps - 1));
  });

  test('the ER validator, the treasury and VRF-off are queued too; a shorter timelock waits out the current one', async () => {
    const cfg = await baseProgram.account.config.fetch(P.config);
    try {
      await baseProgram.methods.setErValidator(Keypair.generate().publicKey).accountsPartial({ authority: authority.publicKey }).rpc();
      assert.ok((await baseProgram.account.config.fetch(P.config)).erValidator.equals(cfg.erValidator), 'still the old validator');
      assert.ok((await slotOf(KIND.VALIDATOR)) >= 0);
      await baseProgram.methods.updateConfig(cfg.rakeBps, cfg.vrfRequired, cfg.crank, usdcAta(sponsor.publicKey)).accountsPartial({ authority: authority.publicKey }).rpc();
      assert.ok((await baseProgram.account.config.fetch(P.config)).treasury.equals(cfg.treasury), 'still the old treasury');
      assert.ok((await slotOf(KIND.TREASURY)) >= 0);
      await assert.rejects(baseProgram.methods.setTimelock(new BN(3600)).accountsPartial({ authority: authority.publicKey }).rpc(), /DelayTooShort/, 'never under 2 days');
      await baseProgram.methods.setTimelock(new BN(TIMELOCK_SECS + 3600)).accountsPartial({ authority: authority.publicKey }).rpc();
      assert.equal((await guard()).delay.toNumber(), TIMELOCK_SECS + 3600, 'a longer timelock applies at once');
      await baseProgram.methods.setTimelock(new BN(TIMELOCK_SECS)).accountsPartial({ authority: authority.publicKey }).rpc();
      assert.equal((await guard()).delay.toNumber(), TIMELOCK_SECS + 3600, 'a shorter one is queued');
      assert.ok((await slotOf(KIND.DELAY)) >= 0);
    } finally {
      await cancelAll();
    }
  });

  test('the admin role moves in two steps; only the named key can take it', async () => {
    const next = Keypair.generate();
    const stranger = await usdcPlayer(0);
    await assert.rejects(baseProgram.methods.transferAdmin(crank.publicKey).accountsPartial({ authority: authority.publicKey }).rpc(), /CrankIsAdmin/);
    await baseProgram.methods.transferAdmin(next.publicKey).accountsPartial({ authority: authority.publicKey }).rpc();
    await assert.rejects(programFor(stranger).methods.acceptAdmin().accountsPartial({ newAdmin: stranger.publicKey }).rpc(), /NotPendingAdmin/);
    await baseProgram.methods.transferAdmin(PublicKey.default).accountsPartial({ authority: authority.publicKey }).rpc();
    assert.ok((await guard()).pendingAdmin.equals(PublicKey.default), 'cleared');
    assert.ok((await baseProgram.account.config.fetch(P.config)).authority.equals(authority.publicKey));
  });
});

describe('audit H-4: the crank key cannot write any price it likes', () => {
  const push = (price: bigint, ts: number) =>
    baseProgram.methods.pushBasePrice(new BN(price.toString()), new BN(ts)).accountsPartial({ crank: crank.publicKey, feed: P.baseFeed(0) }).signers([crank]).rpc();

  /** A source time strictly after the feed's last one that the program takes now (it waits for the next second). */
  async function freshTs() {
    const lastTs = (await baseProgram.account.priceFeed.fetch(P.baseFeed(0))).updatedAt.toNumber();
    await untilChain(lastTs + 1);
    return chainNow();
  }
  const price0 = async () => BigInt((await baseProgram.account.priceFeed.fetch(P.baseFeed(0))).price.toString());

  test('a 5% jump, a replayed or old source time and a future one are refused; a 0.2% move is accepted', async () => {
    const ts = await freshTs();
    const last = await price0();
    await push(last, ts);
    // round 2: one price per source second; a second push at the same source time is refused whatever its size
    await assert.rejects(push((last * 1002n) / 1000n, ts), /StaleSource/, 'a second price for the same second');
    const ts2 = await freshTs();
    await assert.rejects(push((last * 95n) / 100n, ts2), /PriceJump/, 'a 5% crash in a second');
    await assert.rejects(push((last * 300n) / 100n, ts2), /PriceJump/, 'a 3x pump a second later');
    await assert.rejects(push(last, ts - 1), /StaleSource/, 'a source time behind the last one');
    const now = await chainNow();
    await assert.rejects(push(last, now - 60), /StaleSource/, 'a minute-old reading');
    await assert.rejects(push(last, now + 30), /StaleSource/, 'a reading from the future');
    await assert.rejects(push(0n, ts2), /PriceZero/, 'a zero price');
    // round 3 (R3-4): the default band is 0.25% a second (it was 1%), so the old 0.5% in a second is refused now
    await assert.rejects(push((last * 1005n) / 1000n, ts2), /PriceJump/, '0.5% in one second');
    await push((last * 1002n) / 1000n, ts2);
    assert.equal(await price0(), (last * 1002n) / 1000n);
  });

  test("round 2, the judge's PoC: 20 pushes of +0.24% at one source time in one transaction move nothing", async () => {
    const ts = await freshTs();
    const start = await price0();
    let p = start;
    const ixs = [];
    for (let i = 0; i < 20; i++) {
      p = (p * 10_024n) / 10_000n; // round 3: the default band is 25 bps a second (it was 100), so +0.24% each
      ixs.push(await baseProgram.methods.pushBasePrice(new BN(p.toString()), new BN(ts)).accountsPartial({ crank: crank.publicKey, feed: P.baseFeed(0) }).instruction());
    }
    // before round 2 this landed and moved the feed +21.77% in one transaction (research judge-2-contracts-r2, PoC-A)
    await assert.rejects(sendAndConfirmTransaction(base, new Transaction().add(...ixs), [crank], { commitment: 'confirmed' }), /StaleSource|0x17c6/, 'the second push at the same source time fails the transaction');
    assert.equal(await price0(), start, 'the feed did not move');
    // the band is per second of source time: 3 s after the last push, 0.75% is the most it can move (round 3, R3-4:
    // the default band is 25 bps a second; it was 100)
    const ts1 = await freshTs();
    await push(start, ts1);
    await untilChain(ts1 + 1);
    await assert.rejects(push((start * 10_080n) / 10_000n, ts1 + 3), /PriceJump/, '0.8% over 3 s');
    await push((start * 10_070n) / 10_000n, ts1 + 3);
    assert.equal(await price0(), (start * 10_070n) / 10_000n, '0.7% over 3 s is taken');
  });

  test('round 3 (R3-4): a looser band for a live feed waits out the timelock; a tighter one is immediate; out-of-range and strangers are refused', async () => {
    // coin 7's band starts at the default (the feed has prices, so loosening it is queued)
    const coin = 7;
    const setBand = (per: number, cap: number, kp: Keypair = authority) =>
      programFor(kp).methods.setFeedBand(coin, per, cap).accountsPartial({ authority: kp.publicKey, band: P.band(coin), baseFeed: P.baseFeed(coin), feed: P.feed(coin) });
    try {
      await assert.rejects(setBand(24, 300).rpc(), /BadBand/, 'never tighter than the default');
      await assert.rejects(setBand(25, 1_001).rpc(), /BadBand/, 'never looser than the program maximum (10%)');
      await setBand(40, 400).rpc();
      await assert.rejects(setBand(25, 300, await usdcPlayer(0)).rpc(), /Unauthorized|has_one|ConstraintHasOne|2001/i, 'admin only');
      const b = await baseProgram.account.feedBand.fetch(P.band(coin));
      assert.deepEqual([b.bpsPerSec, b.capBps], [25, 300], 'loosening a priced feed is not applied now');
      const slot = await slotOf(KIND.BAND);
      assert.ok(slot >= 0, 'it is queued');
      const c = (await guard()).changes[slot];
      assert.ok(c.eta.toNumber() >= (await chainNow()) + TIMELOCK_SECS - 60, 'for the 2-day timelock');
      await assert.rejects(programFor(await usdcPlayer(0)).methods.applyChange(slot).accountsPartial({ desk: null, treasury: null }).remainingAccounts([{ pubkey: P.band(coin), isSigner: false, isWritable: true }]).rpc(), /Timelocked/);
      // a pending band change on a coin blocks games on that coin (unit test validator_and_band_changes_reach_live_games)
      await setBand(25, 300).rpc(); // tightening (here: to the default) is immediate
      assert.deepEqual(Object.values((({ bpsPerSec, capBps }) => ({ bpsPerSec, capBps }))(await baseProgram.account.feedBand.fetch(P.band(coin)))), [25, 300]);
    } finally {
      await cancelAll();
    }
    // the crank passes the band account with every push; a push without it gets the default, never more
    const ts = await freshTs();
    const last = await price0();
    await assert.rejects(baseProgram.methods.pushBasePrice(new BN(((last * 10_030n) / 10_000n).toString()), new BN(ts)).accountsPartial({ crank: crank.publicKey, feed: P.baseFeed(0) }).signers([crank]).rpc(), /PriceJump/, '0.3% in a second with no band account');
    // a band account of another coin is refused (it can't borrow a looser band)
    await assert.rejects(baseProgram.methods.pushBasePrice(new BN(last.toString()), new BN(ts)).accountsPartial({ crank: crank.publicKey, feed: P.baseFeed(0) }).remainingAccounts([{ pubkey: P.band(1), isSigner: false, isWritable: false }]).signers([crank]).rpc(), /FeedMismatch/);
  });

  test('round 2: a new crank key waits out the timelock (nobody can apply it early); the admin can cancel it', async () => {
    const cfg = await baseProgram.account.config.fetch(P.config);
    const next = Keypair.generate().publicKey;
    try {
      await baseProgram.methods.updateConfig(cfg.rakeBps, cfg.vrfRequired, next, cfg.treasury).accountsPartial({ authority: authority.publicKey }).rpc();
      assert.ok((await baseProgram.account.config.fetch(P.config)).crank.equals(cfg.crank), 'the crank is unchanged for now');
      const slot = await slotOf(KIND.CRANK);
      assert.ok(slot >= 0, 'the new key is queued');
      const c = (await guard()).changes[slot];
      assert.ok(c.key.equals(next));
      assert.ok(c.eta.toNumber() >= (await chainNow()) + TIMELOCK_SECS - 60, 'it lands after the timelock');
      await assert.rejects(programFor(await usdcPlayer(0)).methods.applyChange(slot).accountsPartial({ desk: null, treasury: null }).rpc(), /Timelocked/, 'not early, not by anyone');
      await assert.rejects(baseProgram.methods.updateConfig(cfg.rakeBps, cfg.vrfRequired, authority.publicKey, cfg.treasury).accountsPartial({ authority: authority.publicKey }).rpc(), /CrankIsAdmin/);
    } finally {
      await cancelAll();
    }
    assert.ok((await baseProgram.account.config.fetch(P.config)).crank.equals(cfg.crank));
    // a pause (the default key) applies at once: unit test crank_keys_wait_pauses_do_not (un-pausing waits the timelock,
    // so it is not run on a shared ledger)
  });

  test('a stranger cannot push at all', async () => {
    const stranger = await usdcPlayer(0);
    await assert.rejects(programFor(stranger).methods.pushBasePrice(new BN(1), new BN(await chainNow())).accountsPartial({ crank: stranger.publicKey, feed: P.baseFeed(0) }).rpc(), /Unauthorized|has_one|ConstraintHasOne|NotCrank/i);
  });
});

describe('audit H-1: one dust deposit can no longer freeze a squad chest', () => {
  test("the judge's PoC: a 1-unit outsider can't propose; a 1% member's proposal locks only voters; captain withdraws", async () => {
    const cap = await newPlayer();
    const dust = await newPlayer();
    const small = await newPlayer();
    const name = `h1-${Date.now().toString(36)}`;
    const clan = P.clan(name);
    const mv = (kp: Keypair) => ({ wallet: kp.publicKey, clan, member: P.member(clan, kp.publicKey), chest: P.chest(clan), walletUsdc: usdcAta(kp.publicKey) });
    const join = (kp: Keypair) => programFor(kp).methods.joinClan().accountsPartial({ wallet: kp.publicKey, ...pay, clan, member: P.member(clan, kp.publicKey) }).rpc();
    const propose = async (kp: Keypair) => {
      const id = (await baseProgram.account.clan.fetch(clan)).proposals;
      const proposal = P.proposal(clan, id);
      await programFor(kp).methods.propose(0, 1, 2, 5000, new BN(3 * 86_400)).accountsPartial({ wallet: kp.publicKey, ...pay, clan, member: P.member(clan, kp.publicKey), proposal }).rpc();
      return proposal;
    };
    const vote = (kp: Keypair, proposal: PublicKey) => programFor(kp).methods.vote(true).accountsPartial({ wallet: kp.publicKey, ...pay, clan, member: P.member(clan, kp.publicKey), proposal, vote: P.vote(proposal, kp.publicKey) }).rpc();
    await programFor(cap).methods.createClan(name, 0).accountsPartial({ founder: cap.publicKey, ...pay, clan, chest: P.chest(clan), member: P.member(clan, cap.publicKey), usdcMint: USDC_MINT }).rpc();
    await programFor(cap).methods.depositChest(new BN(50 * USDC)).accountsPartial(mv(cap)).rpc();
    await join(dust);
    await join(small);
    await programFor(dust).methods.depositChest(new BN(1)).accountsPartial(mv(dust)).rpc();
    await programFor(small).methods.depositChest(new BN(1 * USDC)).accountsPartial(mv(small)).rpc(); // 1/51 ≈ 1.96%

    // the PoC: a 1-unit deposit, then a 3-day proposal that used to freeze every withdrawal (open_votes > 0)
    await assert.rejects(propose(dust), /StakeTooSmall/, 'under 1% of the chest cannot propose');
    const prop = await propose(small);
    await vote(small, prop);
    // the captain did not vote: their USDC is free during the vote
    const u0 = await usdcOf(cap.publicKey);
    await programFor(cap).methods.withdrawChest(new BN(10 * USDC)).accountsPartial(mv(cap)).rpc();
    assert.equal(await usdcOf(cap.publicKey), u0 + 10 * USDC, 'the captain withdraws during an open vote');
    // the voter's own shares are locked until the vote ends (one deposit cannot vote, withdraw and vote again)
    await assert.rejects(programFor(small).methods.withdrawChest(new BN(1)).accountsPartial(mv(small)).rpc(), /SharesLocked/);
    // the dust member never voted and can leave with their unit at any time
    await programFor(dust).methods.withdrawChest(new BN(1)).accountsPartial(mv(dust)).rpc();

    // a stranger can't cancel it; the captain can (the proposer can cancel their own too)
    await assert.rejects(programFor(dust).methods.cancelProposal().accountsPartial({ signer: dust.publicKey, clan, proposal: prop }).rpc(), /NotProposer/);
    await programFor(cap).methods.cancelProposal().accountsPartial({ signer: cap.publicKey, clan, proposal: prop }).rpc();
    assert.equal((await baseProgram.account.clan.fetch(clan)).openVotes, 0);
    const own = await propose(small);
    await programFor(small).methods.cancelProposal().accountsPartial({ signer: small.publicKey, clan, proposal: own }).rpc();
    await assert.rejects(vote(cap, own), /WrongStatus/, 'no votes on a cancelled proposal');

    // audit M-3: the captain can hand over; only a majority holder can claim it without the captain
    await assert.rejects(programFor(small).methods.claimCaptain().accountsPartial({ signer: small.publicKey, clan, newCaptain: P.member(clan, small.publicKey) }).rpc(), /NoMajority/);
    await assert.rejects(programFor(small).methods.transferCaptain().accountsPartial({ signer: small.publicKey, clan, newCaptain: P.member(clan, small.publicKey) }).rpc(), /NotCaptain/);
    await programFor(cap).methods.transferCaptain().accountsPartial({ signer: cap.publicKey, clan, newCaptain: P.member(clan, small.publicKey) }).rpc();
    assert.ok((await baseProgram.account.clan.fetch(clan)).captain.equals(small.publicKey));
    await programFor(cap).methods.claimCaptain().accountsPartial({ signer: cap.publicKey, clan, newCaptain: P.member(clan, cap.publicKey) }).rpc();
    assert.ok((await baseProgram.account.clan.fetch(clan)).captain.equals(cap.publicKey), 'the majority holder takes it back');
  });
});

describe('audit N-1 (round 2): an outsider cannot buy a squad and war its chest against their own squad', () => {
  const mv = (kp: Keypair, clan: PublicKey) => ({ wallet: kp.publicKey, clan, member: P.member(clan, kp.publicKey), chest: P.chest(clan), walletUsdc: usdcAta(kp.publicKey) });
  const declare = (kp: Keypair, clanA: PublicKey, clanB: PublicKey, nonce: number, stake: number) => declareWar(kp, clanA, clanB, nonce, stake);
  const acceptIx = (kp: Keypair, clanA: PublicKey, clanB: PublicKey, nonce: number, captainA: PublicKey) => {
    // built by hand: in the atomic replay the war doesn't exist yet, so wars.ts can't read it
    const war = P.war(clanA, clanB, nonce);
    return programFor(kp).methods.acceptWar().accountsPartial({ captain: kp.publicKey, clanA, clanB, war, pool: P.warPool(war), termA: P.squadTerm(clanA), termB: P.squadTerm(clanB), aCaptainInB: P.member(clanB, captainA), bCaptainInA: P.member(clanA, kp.publicKey) });
  };
  const accept = async (kp: Keypair, clanA: PublicKey, clanB: PublicKey, nonce: number) => acceptWar(kp, P.war(clanA, clanB, nonce));
  const cancel = async (kp: Keypair, clanA: PublicKey, clanB: PublicKey, nonce: number) => (await cancelWar(kp, P.war(clanA, clanB, nonce))).rpc();
  const create = async (kp: Keypair, name: string, usdc: number) => {
    const clan = P.clan(name);
    await programFor(kp).methods.createClan(name, 0).accountsPartial({ founder: kp.publicKey, ...pay, clan, chest: P.chest(clan), member: P.member(clan, kp.publicKey), usdcMint: USDC_MINT }).rpc();
    await programFor(kp).methods.depositChest(new BN(usdc)).accountsPartial(mv(kp, clan)).rpc();
    return clan;
  };
  const join = async (kp: Keypair, clan: PublicKey, usdc: number) => {
    await programFor(kp).methods.joinClan().accountsPartial({ wallet: kp.publicKey, ...pay, clan, member: P.member(clan, kp.publicKey) }).rpc();
    if (usdc) await programFor(kp).methods.depositChest(new BN(usdc)).accountsPartial(mv(kp, clan)).rpc();
  };

  test("the judge's PoC: deposit + claim captain + declare + accept in one transaction is refused (CaptainTenure)", async () => {
    const { tenure, notice } = await squadRules();
    const tag = Date.now().toString(36);
    // victims V (captain) and M, 30 USDC each in A; the attacker X has squad B (130 USDC) and a membership in A
    const [V, M, X, Y] = [await newPlayer(), await newPlayer(), await newPlayer(400 * USDC), await newPlayer()];
    const clanA = await create(V, `nv-${tag}`, 30 * USDC);
    await join(M, clanA, 30 * USDC);
    const clanB = await create(X, `nx-${tag}`, 130 * USDC);
    await join(X, clanA, 0);
    const atomic = new Transaction().add(
      await programFor(X).methods.depositChest(new BN(61 * USDC)).accountsPartial(mv(X, clanA)).instruction(),
      await programFor(X).methods.claimCaptain().accountsPartial({ signer: X.publicKey, ...pay, clan: clanA, newCaptain: P.member(clanA, X.publicKey) }).instruction(),
      await declare(X, clanA, clanB, 1, 60_500_000).instruction(),
      await acceptIx(X, clanA, clanB, 1, X.publicKey).instruction(),
    );
    // before round 2 this landed: X captained A, A's chest was staked against X's own squad and the members were locked in
    await assert.rejects(sendAndConfirmTransaction(base, atomic, [sponsor, X], { commitment: 'confirmed' }), /CaptainTenure|0x17d4/);
    assert.ok((await baseProgram.account.clan.fetch(clanA)).captain.equals(V.publicKey), 'A still has its captain');
    assert.equal(Number((await baseProgram.account.member.fetch(P.member(clanA, X.publicKey))).shares), 0, 'and nothing of it happened');

    // step by step: X buys the majority and the captaincy (allowed: a vanished captain must be replaceable)...
    await programFor(X).methods.depositChest(new BN(61 * USDC)).accountsPartial(mv(X, clanA)).rpc();
    await programFor(X).methods.claimCaptain().accountsPartial({ signer: X.publicKey, ...pay, clan: clanA, newCaptain: P.member(clanA, X.publicKey) }).rpc();
    const term = await baseProgram.account.squadTerm.fetch(PublicKey.findProgramAddressSync([Buffer.from('squad'), clanA.toBuffer()], baseProgram.programId)[0]);
    assert.ok(term.captain.equals(X.publicKey), 'the captaincy is recorded');
    // ...but can't declare a war until their tenure has run, and the members see it and can leave meanwhile
    await assert.rejects(declare(X, clanA, clanB, 2, 10 * USDC).rpc(), /CaptainTenure/);
    await programFor(V).methods.withdrawChest(new BN(1 * USDC)).accountsPartial(mv(V, clanA)).rpc();
    await untilChain(term.since.toNumber() + tenure);
    // tenure served: still never a war against a squad X captains too
    await assert.rejects(declare(X, clanA, clanB, 3, 10 * USDC).rpc(), /SameControl/, 'one captain on both sides');
    const clanC = await create(Y, `ny-${tag}`, 40 * USDC);
    await declare(X, clanA, clanC, 4, 10 * USDC).rpc();
    const w = await baseProgram.account.war.fetch(P.war(clanA, clanC, 4));
    assert.equal(w.status, 0, 'DECLARED');
    // round 5 (R5-4): a declaration freezes A's captaincy (clan.war is set from the declaration), but locks no money
    assert.ok((await baseProgram.account.clan.fetch(clanA)).war.equals(P.war(clanA, clanC, 4)), "the declaration is on A's record");
    // members can still withdraw while it is only declared (before round 2: WarLocked)
    await programFor(M).methods.withdrawChest(new BN(1 * USDC)).accountsPartial(mv(M, clanA)).rpc();
    // no acceptance before the notice period
    await assert.rejects((await accept(Y, clanA, clanC, 4)).rpc(), /WarNotice/);
    // a rival captain who holds shares in A is the same control too
    await join(Y, clanA, 1 * USDC);
    await untilChain(w.startTs.toNumber() + notice);
    await assert.rejects((await accept(Y, clanA, clanC, 4)).rpc(), /SameControl/, "C's captain holds shares in A");
    await cancel(X, clanA, clanC, 4);
    assert.ok((await baseProgram.account.clan.fetch(clanA)).war.equals(PublicKey.default), 'the cancel clears it');
    assert.equal(Number((await baseProgram.account.clan.fetch(clanA)).chest), (30 + 30 + 61 - 1 - 1 + 1) * USDC, 'cancelled wars moved no money');
  });
});

describe('audit R3-1 (round 3): a war stakes only the members who enlist', () => {
  const mv = (kp: Keypair, clan: PublicKey) => ({ wallet: kp.publicKey, clan, member: P.member(clan, kp.publicKey), chest: P.chest(clan), walletUsdc: usdcAta(kp.publicKey) });
  const create = async (kp: Keypair, name: string, usdc: number) => {
    const clan = P.clan(name);
    await programFor(kp).methods.createClan(name, 0).accountsPartial({ founder: kp.publicKey, ...pay, clan, chest: P.chest(clan), member: P.member(clan, kp.publicKey), usdcMint: USDC_MINT }).rpc();
    if (usdc) await programFor(kp).methods.depositChest(new BN(usdc)).accountsPartial(mv(kp, clan)).rpc();
    return clan;
  };
  const join = async (kp: Keypair, clan: PublicKey, usdc: number) => {
    await programFor(kp).methods.joinClan().accountsPartial({ wallet: kp.publicKey, ...pay, clan, member: P.member(clan, kp.publicKey) }).rpc();
    if (usdc) await programFor(kp).methods.depositChest(new BN(usdc)).accountsPartial(mv(kp, clan)).rpc();
  };

  test("the judge's PoC-D: a zero-share captain and their sock squad can only fight with their own money; members who don't enlist lose nothing and can leave mid-war", async () => {
    const treasury = (await baseProgram.account.config.fetch(P.config)).treasury;
    const tag = Date.now().toString(36);
    // X founds A and holds nothing (a founder's tenure counts as served); victims V1 and V2 put 30 USDC each in A;
    // Y, X's second wallet, founds B with 120 USDC
    const [X, Y, V1, V2] = [await newPlayer(200 * USDC), await newPlayer(200 * USDC), await newPlayer(), await newPlayer()];
    const [u1, u2] = [await usdcOf(V1.publicKey), await usdcOf(V2.publicKey)];
    const clanA = await create(X, `pd-a-${tag}`, 0);
    await join(V1, clanA, 30 * USDC);
    await join(V2, clanA, 30 * USDC);
    const clanB = await create(Y, `pd-b-${tag}`, 120 * USDC);
    // X has to bring their own money to fight: they deposit into A first (no victim share moves)
    await programFor(X).methods.depositChest(new BN(60 * USDC)).accountsPartial(mv(X, clanA)).rpc();
    const war = P.war(clanA, clanB, 1);
    // the PoC's step 3: X declares a 60 USDC war holding no shares of the victims (before round 3 this staked half of A's chest)
    await declareWar(X, clanA, clanB, 1, 60 * USDC, 60).rpc();
    // Y enlists B's side (round 4: a side may enlist more than the stake; only the stake is at risk); a member of a
    // third squad can't enlist
    await enlist(Y, clanB, war, (await sharesOf(Y, clanB)).divn(2)).rpc();
    const stranger = await newPlayer();
    const clanC = await create(stranger, `pd-c-${tag}`, 5 * USDC);
    await assert.rejects(enlist(stranger, clanC, war, 1).rpc(), /WrongSide/);
    // a victim tries the war with 1 USDC, then changes their mind: only they can take the ticket back, in full
    await enlist(V1, clanA, war, (await sharesOf(V1, clanA)).divn(30)).rpc();
    await assert.rejects((await claim(war, V1.publicKey, treasury, stranger)).rpc(), /Unauthorized/, 'a stranger cannot pull a ticket before the war');
    const t0 = await usdcOf(V1.publicKey);
    await (await claim(war, V1.publicKey, treasury, V1)).rpc();
    assert.equal(await usdcOf(V1.publicKey), t0 + USDC, 'the ticket comes back to the wallet in full');
    await assert.rejects(enlist(X, clanB, war, 1).rpc(), /AccountNotInitialized|3012/, 'X has no shares in B');
    await enlist(X, clanA, war, await sharesOf(X, clanA)).rpc();
    const pool = await baseProgram.account.warPool.fetch(P.warPool(war));
    assert.deepEqual(pool.enlisted.map(Number), [60 * USDC, 60 * USDC], 'only X and Y are in');
    const chestA = Number((await baseProgram.account.clan.fetch(clanA)).chest);
    await untilChain((await rosterTimes(war)).rosterCloses);
    await (await acceptWar(Y, war)).rpc();
    // the war is live: the victims' shares were never touched and they can leave (before round 3: WarLocked)
    assert.equal(Number((await baseProgram.account.clan.fetch(clanA)).chest), chestA, 'accepting moved nothing out of A');
    await programFor(V2).methods.withdrawChest(await sharesOf(V2, clanA)).accountsPartial(mv(V2, clanA)).rpc();
    assert.equal(await usdcOf(V2.publicKey), u2, 'V2 left mid-war with every unit they put in');
    await programFor(V1).methods.depositChest(new BN(USDC)).accountsPartial(mv(V1, clanA)).rpc(); // and deposits stay open
    // after the war (no trades: a tie) every ticket gets its own money back; the last claim closes the pool and vault
    await untilChain((await baseProgram.account.war.fetch(war)).endTs.toNumber());
    await (await settleWar(war, treasury)).rpc();
    const settled = await baseProgram.account.warPool.fetch(P.warPool(war));
    assert.equal(settled.state, 2, 'SETTLED');
    assert.deepEqual(settled.payout.map(Number), [60 * USDC, 60 * USDC], 'a tie pays each side what it enlisted, no rake');
    const [x0, y0] = [await usdcOf(X.publicKey), await usdcOf(Y.publicKey)];
    assert.equal((await ticketsOf(war)).length, 2);
    const closed = await claimAll(war, treasury);
    assert.deepEqual([await usdcOf(X.publicKey) - x0, await usdcOf(Y.publicKey) - y0], [60 * USDC, 60 * USDC]);
    assert.ok(closed.poolClosed && closed.vaultClosed, 'the pool and the vault close with the last ticket');
    // V1 still holds exactly their 30 USDC of A (29 after the ticket they took back, +1 deposited mid-war)
    const a = await baseProgram.account.clan.fetch(clanA);
    const s1 = await sharesOf(V1, clanA);
    assert.equal(BigInt(a.chest.toString()) * BigInt(s1.toString()) / BigInt(a.shares.toString()), BigInt(30 * USDC), "V1's part of the chest is untouched");
    assert.equal(await usdcOf(V1.publicKey), u1 - 30 * USDC, 'V1 is down only the USDC they hold in the chest');
  });

  test('round 3 (R3-9): a vote lock closes once its vote is over, rent back to the sponsor; a captaincy record only after its notice could matter', async () => {
    const cap = await newPlayer();
    const name = `vl-${Date.now().toString(36)}`;
    const clan = await create(cap, name, 10 * USDC);
    const proposal = P.proposal(clan, 0);
    await programFor(cap).methods.propose(0, 1, 2, 5000, new BN(30)).accountsPartial({ wallet: cap.publicKey, ...pay, clan, member: P.member(clan, cap.publicKey), proposal }).rpc();
    await programFor(cap).methods.vote(true).accountsPartial({ wallet: cap.publicKey, ...pay, clan, member: P.member(clan, cap.publicKey), proposal, vote: P.vote(proposal, cap.publicKey) }).rpc();
    const lock = P.voteLock(clan, cap.publicKey);
    const l = await baseProgram.account.voteLock.fetch(lock);
    const closer = await usdcPlayer(0);
    const close = (rentPayer: PublicKey) => programFor(closer).methods.closeVoteLock().accountsPartial({ voteLock: lock, rentPayer }).rpc();
    await assert.rejects(close(sponsor.publicKey), /SharesLocked/, 'not while the vote is open');
    await untilChain(l.lockedUntil.toNumber() + 1);
    await assert.rejects(close(cap.publicKey), /PayoutMismatch/, 'the rent goes only to who paid it');
    const rent = (await base.getAccountInfo(lock))!.lamports;
    const r0 = await base.getBalance(sponsor.publicKey);
    await close(sponsor.publicKey);
    assert.equal(await base.getAccountInfo(lock), null, 'closed');
    assert.ok((await base.getBalance(sponsor.publicKey)) >= r0 + rent - 10_000, 'the sponsor got the rent back (less the fee it paid)');
    // a captaincy record (written by a hand-over) can't be closed while a war notice could still read it
    const next = await newPlayer();
    await programFor(next).methods.joinClan().accountsPartial({ wallet: next.publicKey, ...pay, clan, member: P.member(clan, next.publicKey) }).rpc();
    await programFor(cap).methods.transferCaptain().accountsPartial({ signer: cap.publicKey, ...pay, clan, newCaptain: P.member(clan, next.publicKey) }).rpc();
    const term = await baseProgram.account.squadTerm.fetch(P.squadTerm(clan));
    await assert.rejects(programFor(await usdcPlayer(0)).methods.closeSquadTerm().accountsPartial({ term: P.squadTerm(clan), rentPayer: term.rentPayer }).rpc(), /NotExpired/);
  });
});

describe('audit R4 (round 4): a war is decided by the members who enlisted, and only at its bell', () => {
  const mv = (kp: Keypair, clan: PublicKey) => ({ wallet: kp.publicKey, clan, member: P.member(clan, kp.publicKey), chest: P.chest(clan), walletUsdc: usdcAta(kp.publicKey) });
  const create = async (kp: Keypair, name: string, usdc: number) => {
    const clan = P.clan(name);
    await programFor(kp).methods.createClan(name, 0).accountsPartial({ founder: kp.publicKey, ...pay, clan, chest: P.chest(clan), member: P.member(clan, kp.publicKey), usdcMint: USDC_MINT }).rpc();
    if (usdc) await programFor(kp).methods.depositChest(new BN(usdc)).accountsPartial(mv(kp, clan)).rpc();
    return clan;
  };
  const join = async (kp: Keypair, clan: PublicKey, usdc: number) => {
    await programFor(kp).methods.joinClan().accountsPartial({ wallet: kp.publicKey, ...pay, clan, member: P.member(clan, kp.publicKey) }).rpc();
    if (usdc) await programFor(kp).methods.depositChest(new BN(usdc)).accountsPartial(mv(kp, clan)).rpc();
  };
  /** The judge's PoC-E squads: H founds A, V1 and V2 join, 30 USDC each, and each enlists 20 in a 60 USDC war that Y
   *  (B's captain) enlists 60 in and accepts once the roster is closed. */
  async function poceWar(tag: string, secs: number) {
    const [H, V1, V2, Y] = [await newPlayer(), await newPlayer(), await newPlayer(), await newPlayer(300 * USDC)];
    const clanA = await create(H, `pe-a-${tag}`, 30 * USDC);
    await join(V1, clanA, 30 * USDC);
    await join(V2, clanA, 30 * USDC);
    const clanB = await create(Y, `pe-b-${tag}`, 100 * USDC);
    const war = P.war(clanA, clanB, 1);
    await declareWar(H, clanA, clanB, 1, 60 * USDC, secs).rpc();
    for (const kp of [H, V1, V2]) await enlist(kp, clanA, war, (await sharesOf(kp, clanA)).muln(2).divn(3)).rpc();
    await enlist(Y, clanB, war, (await sharesOf(Y, clanB)).muln(3).divn(5)).rpc();
    assert.deepEqual((await baseProgram.account.warPool.fetch(P.warPool(war))).enlisted.map((x) => Math.round(Number(x) / USDC)), [60, 60]);
    await untilChain((await rosterTimes(war)).rosterCloses);
    await (await acceptWar(Y, war)).rpc();
    return { H, V1, V2, Y, clanA, clanB, war };
  }

  test("the judge's PoC-E, exactly: the rival's one-transaction takeover mid-war (join, deposit 31, claim captain, propose, vote, execute) is refused", async () => {
    const { H, V1, Y, clanA, war } = await poceWar(Date.now().toString(36), 90);
    const treasury = (await baseProgram.account.config.fetch(P.config)).treasury;
    const chest = Number((await baseProgram.account.clan.fetch(clanA)).chest);
    assert.equal(Math.round(chest / USDC), 30, "A's chest holds 30 USDC after enlisting (the enlisted 60 left it)");
    await pushBasePrices();
    const prop = P.proposal(clanA, 0);
    // the PoC's step 2, built exactly as the judge did (round 3's accounts: no war context passed anywhere)
    const takeover = new Transaction().add(
      await programFor(Y).methods.joinClan().accountsPartial({ wallet: Y.publicKey, ...pay, clan: clanA, member: P.member(clanA, Y.publicKey) }).instruction(),
      await programFor(Y).methods.depositChest(new BN(31 * USDC)).accountsPartial(mv(Y, clanA)).instruction(),
      await programFor(Y).methods.claimCaptain().accountsPartial({ signer: Y.publicKey, ...pay, clan: clanA, newCaptain: P.member(clanA, Y.publicKey) }).instruction(),
      await programFor(Y).methods.propose(0, 1, 20, 10_000, new BN(30)).accountsPartial({ wallet: Y.publicKey, ...pay, clan: clanA, member: P.member(clanA, Y.publicKey), proposal: prop }).instruction(),
      await programFor(Y).methods.vote(true).accountsPartial({ wallet: Y.publicKey, ...pay, clan: clanA, member: P.member(clanA, Y.publicKey), proposal: prop, vote: P.vote(prop, Y.publicKey) }).instruction(),
      await programFor(Y).methods.executeProposal().accountsPartial({ captain: Y.publicKey, ...pay, clan: clanA, proposal: prop, position: P.position(clanA, 0), price: P.baseFeed(0), war }).instruction(),
    );
    // before round 4 this landed: Y captained A, opened a 20x long on A's war capital and closed it at the first downtick
    await assert.rejects(sendAndConfirmTransaction(base, takeover, [sponsor, Y], { commitment: 'confirmed' }), /CaptaincyFrozen|0x17e1/);
    assert.ok((await baseProgram.account.clan.fetch(clanA)).captain.equals(H.publicKey), 'A keeps the captain its members enlisted under');
    // variant: the same without the captaincy claim. The deposit itself is allowed (the chest is never at stake), but
    // it buys no say: chest shares carry no weight in a war, so Y can't propose (with or without the war context)
    await join(Y, clanA, 31 * USDC);
    await assert.rejects(programFor(Y).methods.claimCaptain().accountsPartial({ signer: Y.publicKey, ...pay, clan: clanA, newCaptain: P.member(clanA, Y.publicKey) }).rpc(), /CaptaincyFrozen/, 'Y now holds over half of the chest');
    await assert.rejects(programFor(H).methods.transferCaptain().accountsPartial({ signer: H.publicKey, ...pay, clan: clanA, newCaptain: P.member(clanA, Y.publicKey) }).rpc(), /CaptaincyFrozen/, 'nor can the captain hand it over mid-war');
    await assert.rejects(programFor(Y).methods.propose(0, 1, 20, 10_000, new BN(30)).accountsPartial({ wallet: Y.publicKey, ...pay, clan: clanA, member: P.member(clanA, Y.publicKey), proposal: prop }).rpc(), /WarLocked/);
    await assert.rejects(proposeWarTrade(Y, clanA, war, 0, 0, 1, 20, 10_000, 30).rpc(), /NoTicket/, 'Y has no ticket on A');
    // the captain alone (20 of A's 60 enlisted) proposes and votes yes: not enough (R4-2: no silent pass, no captain's pass)
    await proposeWarTrade(H, clanA, war, 0, 0, 1, 2, 5_000, 30).rpc();
    await voteWarTrade(H, clanA, war, 0, true).rpc();
    await assert.rejects(voteWarTrade(Y, clanA, war, 0, true).rpc(), /NoTicket/, "Y's 31 USDC of shares cast no vote");
    await assert.rejects(async () => (await executeWarTrade(H, clanA, war, 0, 0)).rpc(), /NoQuorum/, '20 of 60 is not a majority of the tickets');
    // the captain can't cancel a war trade the tickets own (only its proposer can); Y can't execute it
    await proposeWarTrade(V1, clanA, war, 1, 0, 2, 2, 5_000, 30).rpc();
    await assert.rejects(programFor(H).methods.cancelProposal().accountsPartial({ signer: H.publicKey, clan: clanA, proposal: P.proposal(clanA, 1) }).rpc(), /NotProposer/);
    await voteWarTrade(V1, clanA, war, 0, true).rpc(); // 40 of 60: proposal 0 passes
    await assert.rejects(async () => (await executeWarTrade(Y, clanA, war, 0, 0)).rpc(), /NoTicket/, 'only a ticket holder of A executes it');
    await pushBasePrices();
    await (await executeWarTrade(V1, clanA, war, 0, 0)).rpc();
    await assert.rejects(async () => (await executeWarTrade(V1, clanA, war, 1, 0)).rpc(), /NoQuorum/, 'proposal 1: nobody voted for it');
    // round 5 (R5-1): the entry is a base price published after the execution
    await priceEntries(war, [P.position(clanA, 0)]);
    const pos = await baseProgram.account.clanPosition.fetch(P.position(clanA, 0));
    const w = await baseProgram.account.war.fetch(war);
    assert.equal(pos.notional.toNumber(), Math.floor(w.chestA.toNumber() / 2), 'sized on A\'s capital at the start, not on Y\'s deposit');
    // R4-3: nobody closes it during the war (the PoC's captain-timed close at the first downtick)
    for (const kp of [H, Y]) await assert.rejects(closePositionAs(kp, clanA, war, 0, 0).rpc(), /WarBell/);
    await assert.rejects(closePositionAs(crank, clanA, war, 0, 0).rpc(), /WarBell/, 'not even the crank before the end');
    await untilChain(w.endTs.toNumber());
    await assert.rejects(closePositionAs(Y, clanA, war, 0, 0).rpc(), /NotCrank/, 'after the end only the crank marks it');
    await assert.rejects((await settleWar(war, treasury)).rpc(), /PositionsOpen/);
    const before = await baseProgram.account.priceFeed.fetch(P.baseFeed(0));
    if (before.updatedAt.toNumber() < w.endTs.toNumber()) await assert.rejects(markAtBell(clanA, war, 0, 0).rpc(), /WarBell/, 'a price from before the end never marks it');
    await markAtBellWhenPriced(clanA, war, 0, 0);
    const marked = await baseProgram.account.clanPosition.fetch(P.position(clanA, 0));
    assert.ok(marked.closedAt.toNumber() >= w.endTs.toNumber() && !marked.open, 'marked at the bell');
    await (await settleWar(war, treasury)).rpc();
    // Y's mid-war deposit comes back in full, and it bought nothing
    const y0 = await usdcOf(Y.publicKey);
    await sleep(1_000);
    await programFor(Y).methods.withdrawChest(await sharesOf(Y, clanA)).accountsPartial(mv(Y, clanA)).rpc();
    assert.ok(Math.abs(await usdcOf(Y.publicKey) - y0 - 31 * USDC) <= 1, 'Y withdraws the 31 USDC they put in');
    await claimAll(war, treasury);
    const settled = await baseProgram.account.war.fetch(war);
    console.log(`  PoC-E: takeover refused; A's war trade (yes from 40 of 60 USDC of tickets) long SOL 2x ${marked.entryPrice} → ${marked.exitPrice} marked at the bell; returns ${settled.returnBps.map(String)} bps, winner ${settled.winner}`);
  });

  test('R4-6: a side may enlist past the stake (nobody locks members out); enlisting closes halfway through the notice; tickets come back only until the roster closes, never from under the acceptance', async () => {
    const tag = Date.now().toString(36);
    const treasury = (await baseProgram.account.config.fetch(P.config)).treasury;
    const [H, G, L, Y] = [await newPlayer(), await newPlayer(300 * USDC), await newPlayer(), await newPlayer(200 * USDC)];
    const clanA = await create(H, `r6-a-${tag}`, 30 * USDC);
    await join(G, clanA, 200 * USDC);
    await join(L, clanA, 30 * USDC);
    const clanB = await create(Y, `r6-b-${tag}`, 100 * USDC);
    // a chest-vote proposal from before the war (L: 30 of A's 260 USDC of shares, voting yes)
    const chestProp = P.proposal(clanA, 0);
    await programFor(L).methods.propose(0, 1, 2, 5_000, new BN(30)).accountsPartial({ wallet: L.publicKey, ...pay, clan: clanA, member: P.member(clanA, L.publicKey), proposal: chestProp }).rpc();
    await programFor(L).methods.vote(true).accountsPartial({ wallet: L.publicKey, ...pay, clan: clanA, member: P.member(clanA, L.publicKey), proposal: chestProp, vote: P.vote(chestProp, L.publicKey) }).rpc();
    const war = P.war(clanA, clanB, 1);
    await declareWar(H, clanA, clanB, 1, 60 * USDC, 60).rpc();
    // the judge's PoC-F: the griefer G fills A's side (200 USDC on a 60 USDC war)... and H can still enlist
    await enlist(G, clanA, war, await sharesOf(G, clanA)).rpc();
    await enlist(H, clanA, war, (await sharesOf(H, clanA)).divn(2)).rpc();
    await enlist(Y, clanB, war, (await sharesOf(Y, clanB)).muln(3).divn(5)).rpc();
    const { enlistCloses, rosterCloses } = await rosterTimes(war);
    await untilChain(enlistCloses);
    // second half of the notice: nobody enlists (no last-moment majority), but anyone may still leave
    await assert.rejects(enlist(L, clanA, war, (await sharesOf(L, clanA)).divn(2)).rpc(), /EnlistClosed/);
    await (await claim(war, G.publicKey, treasury, G)).rpc(); // G pulls out, as in PoC-F
    await untilChain(rosterCloses);
    // the roster is closed: nobody pulls a ticket out from under the acceptance
    await assert.rejects((await claim(war, H.publicKey, treasury, H)).rpc(), /EnlistClosed/);
    await (await acceptWar(Y, war)).rpc();
    const pool = await baseProgram.account.warPool.fetch(P.warPool(war));
    assert.equal(pool.state, 1, 'LIVE: G could not stop the war');
    assert.equal(Number(pool.stake), Math.min(Number(pool.enlisted[0]), Number(pool.enlisted[1]), 60 * USDC), 'the stake: the smallest side, at most the declared stake');
    await assert.rejects((await claim(war, H.publicKey, treasury, H)).rpc(), /ClaimNotReady/, 'live tickets are locked');
    // a proposal voted by chest shares never opens a position in a war, whoever executes it
    await pushBasePrices();
    await assert.rejects(programFor(H).methods.executeProposal().accountsPartial({ captain: H.publicKey, ...pay, clan: clanA, proposal: chestProp, position: P.position(clanA, 0), price: P.baseFeed(0), war }).rpc(), /WarTradeOnly/);
    await untilChain((await baseProgram.account.war.fetch(war)).endTs.toNumber());
    await (await settleWar(war, treasury)).rpc();
    await claimAll(war, treasury);
  });

  test('R4-5 / R4-3: an unmarked war position voids the war only after the bell window (never mid-war), refunding every ticket exactly, no rake', async () => {
    const { H, V1, V2, Y, clanA, war } = await poceWar(`v${Date.now().toString(36)}`, 60);
    const treasury = (await baseProgram.account.config.fetch(P.config)).treasury;
    await proposeWarTrade(V2, clanA, war, 0, 1, 1, 3, 5_000, 30).rpc();
    for (const kp of [V1, V2]) await voteWarTrade(kp, clanA, war, 0, true).rpc();
    await pushBasePrices();
    await (await executeWarTrade(V2, clanA, war, 0, 1)).rpc();
    const tickets = await ticketsOf(war);
    const w = await baseProgram.account.war.fetch(war);
    // the side that is behind can't void mid-war (round 3 allowed it once the feed was 30 min stale)
    await assert.rejects((await voidWar(war, clanA, 0)).rpc(), /WarNotOver/);
    // nobody marks it at the bell (the crank is down): no void inside the marking window either
    await untilChain(w.endTs.toNumber() + 5);
    await assert.rejects((await voidWar(war, clanA, 0)).rpc(), /WarNotOver/);
    await untilChain(w.endTs.toNumber() + 121);
    // past the window the crank can't mark it any more (a later price never scores the war)…
    await pushBasePrices();
    await assert.rejects(markAtBell(clanA, war, 0, 1).rpc(), /WarBell/);
    // …and anyone voids it
    const [t0, before] = [await tokenBalance(treasury), await Promise.all([H, V1, V2, Y].map((k) => usdcOf(k.publicKey)))];
    await (await voidWar(war, clanA, 0)).rpc();
    assert.equal((await baseProgram.account.warPool.fetch(P.warPool(war))).state, 3, 'REFUND');
    await claimAll(war, treasury);
    const after = await Promise.all([H, V1, V2, Y].map((k) => usdcOf(k.publicKey)));
    const own = [H, V1, V2, Y].map((k) => Number(tickets.find((t) => t.wallet.equals(k.publicKey))!.amount));
    assert.deepEqual(after.map((a, i) => a - before[i]), own, 'every ticket gets exactly its own amount back');
    assert.equal(await tokenBalance(treasury), t0, 'no rake on a void');
    // the position stays open for A's captain to close once the war is gone; it counts for no war
    const a = await baseProgram.account.clan.fetch(clanA);
    assert.ok(a.war.equals(PublicKey.default) && a.positionsOpen === 1);
    await pushBasePrices();
    await closePositionAs(H, clanA, null, 0, 1).rpc();
  });
});

describe('audit R5 (round 5): war trades enter after they are fired, one member never trades a side alone, the bell fits, the notice holds', () => {
  const mv = (kp: Keypair, clan: PublicKey) => ({ wallet: kp.publicKey, clan, member: P.member(clan, kp.publicKey), chest: P.chest(clan), walletUsdc: usdcAta(kp.publicKey) });
  const create = async (kp: Keypair, name: string, usdc: number) => {
    const clan = P.clan(name);
    await programFor(kp).methods.createClan(name, 0).accountsPartial({ founder: kp.publicKey, ...pay, clan, chest: P.chest(clan), member: P.member(clan, kp.publicKey), usdcMint: USDC_MINT }).rpc();
    if (usdc) await programFor(kp).methods.depositChest(new BN(usdc)).accountsPartial(mv(kp, clan)).rpc();
    return clan;
  };
  const join = async (kp: Keypair, clan: PublicKey, usdc: number) => {
    await programFor(kp).methods.joinClan().accountsPartial({ wallet: kp.publicKey, ...pay, clan, member: P.member(clan, kp.publicKey) }).rpc();
    if (usdc) await programFor(kp).methods.depositChest(new BN(usdc)).accountsPartial(mv(kp, clan)).rpc();
  };
  /** Every coin's current base price, with SOL (coin 0) set to `sol`: a deterministic push. */
  const withSol = async (sol: bigint) => {
    const cfg = await baseProgram.account.config.fetch(P.config);
    const px = await Promise.all(Array.from({ length: cfg.coinCount }, async (_, i) => BigInt((await baseProgram.account.priceFeed.fetch(P.baseFeed(i))).price.toString())));
    px[0] = sol;
    return px;
  };
  /** The judge's squads: H, V1, V2 (and `extra` members) enlist in A; Y holds every ticket of B (60 USDC). */
  async function squads(tag: string, secs: number, extra: { kp: Keypair; usdc: number }[] = []) {
    const [H, V1, V2, Y] = [await newPlayer(), await newPlayer(), await newPlayer(), await newPlayer(300 * USDC)];
    const clanA = await create(H, `r5a-${tag}`, 30 * USDC);
    await join(V1, clanA, 30 * USDC);
    await join(V2, clanA, 30 * USDC);
    for (const x of extra) await join(x.kp, clanA, x.usdc);
    const clanB = await create(Y, `r5b-${tag}`, 100 * USDC);
    const war = P.war(clanA, clanB, 1);
    await declareWar(H, clanA, clanB, 1, 60 * USDC, secs).rpc();
    for (const kp of [H, V1, V2]) await enlist(kp, clanA, war, (await sharesOf(kp, clanA)).muln(2).divn(3)).rpc();
    for (const x of extra) await enlist(x.kp, clanA, war, await sharesOf(x.kp, clanA)).rpc();
    await enlist(Y, clanB, war, (await sharesOf(Y, clanB)).muln(3).divn(5)).rpc();
    await untilChain((await rosterTimes(war)).rosterCloses);
    await (await acceptWar(Y, war)).rpc();
    return { H, V1, V2, Y, clanA, clanB, war };
  }
  /** At the bell: a base push after the end, then every open position of both squads marked in slices. */
  async function bell(war: PublicKey, prices: () => Promise<bigint[]>) {
    const w = await baseProgram.account.war.fetch(war);
    await untilChain(w.endTs.toNumber());
    const open = [...(await openPositionsOf(w.clanA)), ...(await openPositionsOf(w.clanB))].map((p) => p.key);
    for (let i = 0; i < 8; i++) {
      await sleep(1_100);
      await pushBasePrices(await prices()).catch(() => undefined);
      try { if (open.length) await (await markBell(war, open)).rpc(); break; } catch (e) { if (i === 7) throw e; }
    }
  }

  test("the judge's PoC-S1, exactly: B's bot pre-approves a long and a short and fires the one the next push favours; now it enters at that push, holds one side, can't stack, can't keep the option, can't trade the last minute, and the honest squad wins", { timeout: 12 * 60_000 }, async () => {
    const { H, V1, V2, Y, clanA, clanB, war } = await squads(`s1${Date.now().toString(36)}`, 300);
    const treasury = (await baseProgram.account.config.fetch(P.config)).treasury;
    const w = await baseProgram.account.war.fetch(war);
    const lastCall = w.endTs.toNumber() - 60;
    const p0 = BigInt((await baseProgram.account.priceFeed.fetch(P.baseFeed(0))).price.toString());
    const p1 = (p0 * 1002n) / 1000n; // the PoC's move: the market is up 0.2% since the last push
    await pushBasePrices(await withSol(p0));
    // the honest squad trades normally: a 2x long on half its capital, two of its members voting yes
    await proposeWarTrade(H, clanA, war, 0, 0, 1, 2, 5_000, 60).rpc();
    for (const kp of [H, V1]) await voteWarTrade(kp, clanA, war, 0, true).rpc();
    await (await executeWarTrade(V1, clanA, war, 0, 0)).rpc();
    const [entryA] = await priceEntries(war, [P.position(clanA, 0)], () => withSol(p0));
    // Y (every B ticket) pre-approves a 20x long and a 20x short on all of B's capital, with long vote windows
    const t0 = await chainNow();
    await proposeWarTrade(Y, clanB, war, 0, 0, 1, 20, 10_000, 200).rpc();
    await proposeWarTrade(Y, clanB, war, 1, 0, 2, 20, 10_000, 200).rpc();
    await assert.rejects(proposeWarTrade(Y, clanB, war, 2, 0, 1, 20, 10_000, lastCall - t0 + 30).rpc(), /WarLastCall/, 'no vote window past the last call');
    for (const id of [0, 1]) await voteWarTrade(Y, clanB, war, id, true).rpc();
    // R5-1: the vote that gave each its majority started a 120 s execution clock (round 4: open until the bell)
    const deadlines = await Promise.all([0, 1].map(async (id) => (await baseProgram.account.proposal.fetch(P.proposal(clanB, id))).deadline.toNumber()));
    for (const d of deadlines) assert.ok(d <= (await chainNow()) + 120 && d < t0 + 200, `the approval lapses at ${d}, not at the window's end ${t0 + 200}`);
    // the snipe: the feed still shows p0 while the market is at p1; the bot fires the long...
    await (await executeWarTrade(Y, clanB, war, 0, 0)).rpc();
    const opened = await baseProgram.account.clanPosition.fetch(P.position(clanB, 0));
    assert.equal(Number(opened.entryPrice), 0, 'no entry at the stale price it saw (round 4: 59730000 published 8 s earlier)');
    // ...can't also fire the short (one direction per coin) or stack a second full-size 20x trade on another coin
    await assert.rejects(async () => (await executeWarTrade(Y, clanB, war, 1, 0)).rpc(), /WarOppositeSide/);
    await proposeWarTrade(Y, clanB, war, 2, 1, 1, 20, 10_000, 60).rpc();
    await voteWarTrade(Y, clanB, war, 2, true).rpc();
    await assert.rejects(async () => (await executeWarTrade(Y, clanB, war, 2, 1)).rpc(), /WarExposureCap/, 'one full-size trade at 20x in all');
    // the entry is the crank's next push, published after the execution: the market's price, not the stale one
    const [entryB] = await priceEntries(war, [P.position(clanB, 0)], () => withSol(p1));
    assert.equal(entryB, p1, 'B entered at the price the market had moved to');
    await (await markEntries(war, [P.position(clanB, 0)])).rpc();
    assert.equal(BigInt((await baseProgram.account.clanPosition.fetch(P.position(clanB, 0))).entryPrice.toString()), p1, 'a second mark leaves a priced entry alone');
    await assert.rejects(async () => (await markEntries(war, [P.position(clanA, 0)], Y)).rpc(), /NotCrank/, 'only the crank prices entries');
    // the pre-approved short lapses once its clock runs out (no option kept to the end)
    await untilChain(deadlines[1]! + 1);
    await assert.rejects(async () => (await executeWarTrade(Y, clanB, war, 1, 0)).rpc(), /VotingClosed/);
    // the PoC's moment, 3 s before the bell: nothing can be proposed (or executed) in the last minute
    await untilChain(w.endTs.toNumber() - 3);
    await assert.rejects(proposeWarTrade(Y, clanB, war, 3, 0, 1, 20, 10_000, 30).rpc(), /WarLastCall|WarLocked/);
    // the bell at the market price
    await bell(war, () => withSol(p1));
    await (await settleWar(war, treasury)).rpc();
    const done = await baseProgram.account.war.fetch(war);
    const before = await Promise.all([H, V1, V2, Y].map((k) => usdcOf(k.publicKey)));
    await claimAll(war, treasury);
    const got = (await Promise.all([H, V1, V2, Y].map((k) => usdcOf(k.publicKey)))).map((a, i) => (a - before[i]!) / USDC);
    console.log(`  PoC-S1: A long 2x ${entryA} → ${p1}, B long 20x entered ${entryB} (stale feed ${p0}); returns A ${done.returnBps[0]} / B ${done.returnBps[1]} bps, winner ${done.winner}; claims H ${got[0]!.toFixed(3)} V1 ${got[1]!.toFixed(3)} V2 ${got[2]!.toFixed(3)} Y ${got[3]!.toFixed(3)}`);
    assert.equal(Number(done.returnBps[1]), 0, "the bot's snipe made nothing (round 4: 400 bps)");
    assert.equal(done.winner, 1, 'the honest squad, which actually traded the move, wins (round 4: B won)');
    assert.equal(got[3], 0, 'Y gets nothing back: B lost its stake (round 4: Y took 116.412)');
  });

  test("the judge's PoC-M: one wallet with over half of a side's tickets can't trade (or throw) it alone; a second member's yes is needed", { timeout: 8 * 60_000 }, async () => {
    const sock = await newPlayer(200 * USDC);
    const { H, V1, V2, clanA, war } = await squads(`m${Date.now().toString(36)}`, 90, [{ kp: sock, usdc: 61 * USDC }]);
    const treasury = (await baseProgram.account.config.fetch(P.config)).treasury;
    const pool = await baseProgram.account.warPool.fetch(P.warPool(war));
    assert.deepEqual(pool.enlisted.map((x) => Math.round(Number(x) / USDC)), [121, 60], 'A: 121 enlisted, the sock 61 of it');
    // the sock proposes the throw (a 20x short on all of A's capital) and votes yes: 61 of 121 is a ticket majority
    await proposeWarTrade(sock, clanA, war, 0, 0, 2, 20, 10_000, 40).rpc();
    await voteWarTrade(sock, clanA, war, 0, true).rpc();
    for (const kp of [H, V1]) await voteWarTrade(kp, clanA, war, 0, false).rpc();
    const yes = await yesVotesOf(P.proposal(clanA, 0));
    await assert.rejects(async () => (await executeWarTrade(sock, clanA, war, 0, 0)).rpc(), /NeedTwoVoters/, 'round 4 opened it: honest no votes changed nothing');
    await assert.rejects(async () => (await executeWarTrade(sock, clanA, war, 0, 0, { votes: [yes[0]!, yes[0]!] })).rpc(), /NeedTwoVoters/, 'the same vote twice');
    const noVote = P.vote(P.proposal(clanA, 0), H.publicKey);
    await assert.rejects(async () => (await executeWarTrade(sock, clanA, war, 0, 0, { votes: [yes[0]!, noVote] })).rpc(), /NeedTwoVoters/, "H's no vote");
    // with a second member's yes it is a real two-member decision and it opens
    await voteWarTrade(V2, clanA, war, 0, true).rpc();
    await pushBasePrices(); // round 6: a war trade opens only while its coin's feed is alive
    await (await executeWarTrade(sock, clanA, war, 0, 0)).rpc();
    assert.ok((await baseProgram.account.clanPosition.fetch(P.position(clanA, 0))).open);
    await bell(war, async () => withSol(BigInt((await baseProgram.account.priceFeed.fetch(P.baseFeed(0))).price.toString())));
    await (await settleWar(war, treasury)).rpc();
    await claimAll(war, treasury);
  });

  test("the judge's PoC-G: during the notice nobody buys the emptied chest's captaincy and cancels the war; the captain of record still can", async () => {
    const tag = `g${Date.now().toString(36)}`;
    const treasury = (await baseProgram.account.config.fetch(P.config)).treasury;
    const [H, V1, Y, Z] = [await newPlayer(), await newPlayer(), await newPlayer(200 * USDC), await newPlayer()];
    const clanA = await create(H, `r5a-${tag}`, 30 * USDC);
    await join(V1, clanA, 30 * USDC);
    const clanB = await create(Y, `r5b-${tag}`, 100 * USDC);
    const war = P.war(clanA, clanB, 1);
    await declareWar(H, clanA, clanB, 1, 60 * USDC, 60).rpc();
    for (const kp of [V1, H]) await enlist(kp, clanA, war, await sharesOf(kp, clanA)).rpc();
    assert.equal(Number((await baseProgram.account.clan.fetch(clanA)).chest), 0, "A's chest after enlisting: 0 USDC");
    // the PoC in one transaction: join, deposit 1 USDC (every remaining share), claim the captaincy, cancel the war
    const w = await baseProgram.account.war.fetch(war);
    const poc = new Transaction().add(
      await programFor(Z).methods.joinClan().accountsPartial({ wallet: Z.publicKey, ...pay, clan: clanA, member: P.member(clanA, Z.publicKey) }).instruction(),
      await programFor(Z).methods.depositChest(new BN(1 * USDC)).accountsPartial(mv(Z, clanA)).instruction(),
      await programFor(Z).methods.claimCaptain().accountsPartial({ signer: Z.publicKey, ...pay, clan: clanA, newCaptain: P.member(clanA, Z.publicKey) }).instruction(),
      await programFor(Z).methods.cancelWar().accountsPartial({ captain: Z.publicKey, clanA, chestA: P.chest(clanA), war, vault: P.vault(war), rentPayer: w.rentPayer, pool: P.warPool(war) }).instruction(),
    );
    await assert.rejects(sendAndConfirmTransaction(base, poc, [sponsor, Z], { commitment: 'confirmed' }), /CaptaincyFrozen|0x17e1/, 'round 4: Z captained A and the war was cancelled');
    // step by step: Z may join and deposit, but the captaincy doesn't move by claim or hand-over, and Z can't cancel
    await join(Z, clanA, 1 * USDC);
    await assert.rejects(programFor(Z).methods.claimCaptain().accountsPartial({ signer: Z.publicKey, ...pay, clan: clanA, newCaptain: P.member(clanA, Z.publicKey) }).rpc(), /CaptaincyFrozen/);
    await assert.rejects(programFor(H).methods.transferCaptain().accountsPartial({ signer: H.publicKey, ...pay, clan: clanA, newCaptain: P.member(clanA, Z.publicKey) }).rpc(), /CaptaincyFrozen/);
    await assert.rejects((await cancelWar(Z, war)).rpc(), /NotCaptain/);
    assert.equal((await baseProgram.account.war.fetch(war)).status, 0, 'still declared');
    assert.ok((await baseProgram.account.clan.fetch(clanA)).captain.equals(H.publicKey));
    // the captain who declared can still withdraw it; that lifts the freeze, and every ticket is refunded
    await (await cancelWar(H, war)).rpc();
    assert.ok((await baseProgram.account.clan.fetch(clanA)).war.equals(PublicKey.default));
    await programFor(Z).methods.claimCaptain().accountsPartial({ signer: Z.publicKey, ...pay, clan: clanA, newCaptain: P.member(clanA, Z.publicKey) }).rpc();
    await claimAll(war, treasury);
  });

  test('R3-9: votes, proposals and squad positions record who paid their rent and close once over; nothing closes early or pays the wrong wallet; migration takes only old records, by the admin', async () => {
    const cap = await newPlayer();
    const clan = await create(cap, `r9-${Date.now().toString(36)}`, 10 * USDC);
    const proposal = P.proposal(clan, 0);
    const vote = P.vote(proposal, cap.publicKey);
    await programFor(cap).methods.propose(0, 1, 2, 5000, new BN(30)).accountsPartial({ wallet: cap.publicKey, ...pay, clan, member: P.member(clan, cap.publicKey), proposal }).rpc();
    await programFor(cap).methods.vote(true).accountsPartial({ wallet: cap.publicKey, ...pay, clan, member: P.member(clan, cap.publicKey), proposal, vote }).rpc();
    const anyone = programFor(await usdcPlayer(0));
    const closeVote = (rentPayer: PublicKey) => anyone.methods.closeVote().accountsPartial({ vote, proposal, rentPayer }).rpc();
    assert.ok((await baseProgram.account.vote.fetch(vote)).rentPayer.equals(sponsor.publicKey));
    assert.ok((await baseProgram.account.proposal.fetch(proposal)).rentPayer.equals(sponsor.publicKey));
    await assert.rejects(closeVote(sponsor.publicKey), /VotingOpen/, 'never while its proposal is open (no second vote)');
    await untilChain((await baseProgram.account.proposal.fetch(proposal)).deadline.toNumber() + 1);
    await pushBasePrices();
    await programFor(cap).methods.executeProposal().accountsPartial({ captain: cap.publicKey, ...pay, clan, proposal, position: P.position(clan, 0), price: P.baseFeed(0), war: null }).rpc();
    await assert.rejects(closeVote(cap.publicKey), /PayoutMismatch/, 'the rent goes only to who paid it');
    const rent = (await base.getAccountInfo(vote))!.lamports;
    const r0 = await base.getBalance(sponsor.publicKey);
    const sig = await closeVote(sponsor.publicKey);
    assert.equal(await base.getAccountInfo(vote), null);
    // the sponsor also pays the fee of the transaction that closed it (it is the provider's fee payer)
    const tx = await base.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
    const fee = tx!.transaction.message.staticAccountKeys[0]!.equals(sponsor.publicKey) ? tx!.meta!.fee : 0;
    assert.equal(await base.getBalance(sponsor.publicKey), r0 + rent - fee, 'the sponsor got the vote rent back');
    await assert.rejects(anyone.methods.closeProposal().accountsPartial({ proposal, rentPayer: sponsor.publicKey }).rpc(), /NotExpired/, 'kept a day for the squad history');
    const position = P.position(clan, 0);
    assert.ok((await baseProgram.account.clanPosition.fetch(position)).rentPayer.equals(sponsor.publicKey));
    await assert.rejects(anyone.methods.closeClanPosition().accountsPartial({ position, rentPayer: sponsor.publicKey }).rpc(), /PositionsOpen/);
    await closePositionAs(cap, clan, null, 0, 0).rpc();
    await assert.rejects(anyone.methods.closeClanPosition().accountsPartial({ position, rentPayer: sponsor.publicKey }).rpc(), /NotExpired/);
    // migration: only a record of the old size, only by the admin
    await assert.rejects(baseProgram.methods.migrateRecord().accountsPartial({ authority: authority.publicKey, record: proposal, rentPayer: sponsor.publicKey }).rpc(), /NotMigratable/);
    const stranger = await usdcPlayer(0);
    await base.confirmTransaction(await base.requestAirdrop(stranger.publicKey, 100_000_000), 'confirmed');
    await assert.rejects(baseProgramAs(stranger).methods.migrateRecord().accountsPartial({ authority: stranger.publicKey, record: proposal, rentPayer: stranger.publicKey }).rpc(), /Unauthorized/);
  });
});

describe('audit H-2: rent the sponsor pays comes back', () => {
  test('a Royale needs a Clashy profile (no rent-farming from fresh keys)', async () => {
    const fresh = await usdcPlayer(10 * USDC);
    await programFor(fresh).methods.initPlayer().accountsPartial({ owner: fresh.publicKey, ...pay }).rpc();
    const nonce = Date.now();
    const tour = P.tour(fresh.publicKey, nonce);
    await assert.rejects(
      programFor(fresh).methods.createTournament(new BN(nonce), new BN(2 * USDC), 3, 255, 1, 3, 10)
        .accountsPartial({ creator: fresh.publicKey, ...pay, tournament: tour, vault: P.vault(tour), usdcMint: USDC_MINT }).rpc(),
      /AccountNotInitialized|NoProfile/,
    );
  });
});
