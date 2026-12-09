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

const pay = { payer: sponsor.publicKey };
const KIND = { COIN_FEED: 1, MARKET_FEED: 2, VALIDATOR: 3, RAKE: 4, TREASURY: 5, VRF_OFF: 6, DELAY: 7, EDGE: 8, CRANK: 9, SQUAD_RULES: 10 };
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
    await programFor(capA).methods.declareWar(new BN(1), new BN(5 * USDC), new BN(3600)).accountsPartial({ captain: capA.publicKey, ...pay, clanA, clanB, chestA: P.chest(clanA), war, vault: P.vault(war), usdcMint: USDC_MINT }).rpc();
    // audit M-3: a declared war carries an accept-by time (24 h after its notice period), after which anyone can cancel it
    const w = await baseProgram.account.war.fetch(war);
    const now = await chainNow();
    assert.ok(Math.abs(w.endTs.toNumber() - (now + notice + 86_400)) < 120, 'accept by now + notice + 24 h');
    await assert.rejects(programFor(capB).methods.cancelWar().accountsPartial({ captain: capB.publicKey, clanA, chestA: P.chest(clanA), war, vault: P.vault(war), rentPayer: sponsor.publicKey }).rpc(), /NotCaptain/, 'not before it expires');
    const accept = () => programFor(capB).methods.acceptWar().accountsPartial({ captain: capB.publicKey, clanA, clanB, chestB: P.chest(clanB), war, vault: P.vault(war) }).rpc();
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

  test('a 5% jump, a replayed or old source time and a future one are refused; a 0.5% move is accepted', async () => {
    const ts = await freshTs();
    const last = await price0();
    await push(last, ts);
    // round 2: one price per source second; a second push at the same source time is refused whatever its size
    await assert.rejects(push((last * 1005n) / 1000n, ts), /StaleSource/, 'a second price for the same second');
    const ts2 = await freshTs();
    await assert.rejects(push((last * 95n) / 100n, ts2), /PriceJump/, 'a 5% crash in a second');
    await assert.rejects(push((last * 300n) / 100n, ts2), /PriceJump/, 'a 3x pump a second later');
    await assert.rejects(push(last, ts - 1), /StaleSource/, 'a source time behind the last one');
    const now = await chainNow();
    await assert.rejects(push(last, now - 60), /StaleSource/, 'a minute-old reading');
    await assert.rejects(push(last, now + 30), /StaleSource/, 'a reading from the future');
    await assert.rejects(push(0n, ts2), /PriceZero/, 'a zero price');
    await push((last * 1005n) / 1000n, ts2);
    assert.equal(await price0(), (last * 1005n) / 1000n);
  });

  test("round 2, the judge's PoC: 20 pushes of +0.99% at one source time in one transaction move nothing", async () => {
    const ts = await freshTs();
    const start = await price0();
    let p = start;
    const ixs = [];
    for (let i = 0; i < 20; i++) {
      p = (p * 10_099n) / 10_000n;
      ixs.push(await baseProgram.methods.pushBasePrice(new BN(p.toString()), new BN(ts)).accountsPartial({ crank: crank.publicKey, feed: P.baseFeed(0) }).instruction());
    }
    // before round 2 this landed and moved the feed +21.77% in one transaction (research judge-2-contracts-r2, PoC-A)
    await assert.rejects(sendAndConfirmTransaction(base, new Transaction().add(...ixs), [crank], { commitment: 'confirmed' }), /StaleSource|0x17c6/, 'the second push at the same source time fails the transaction');
    assert.equal(await price0(), start, 'the feed did not move');
    // the band is per second of source time: 3 s after the last push, 3% is the most it can move
    const ts1 = await freshTs();
    await push(start, ts1);
    await untilChain(ts1 + 1);
    await assert.rejects(push((start * 10_320n) / 10_000n, ts1 + 3), /PriceJump/, '3.2% over 3 s');
    await push((start * 10_290n) / 10_000n, ts1 + 3);
    assert.equal(await price0(), (start * 10_290n) / 10_000n, '2.9% over 3 s is taken');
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
  const declare = (kp: Keypair, clanA: PublicKey, clanB: PublicKey, nonce: number, stake: number) => {
    const war = P.war(clanA, clanB, nonce);
    return programFor(kp).methods.declareWar(new BN(nonce), new BN(stake), new BN(300)).accountsPartial({ captain: kp.publicKey, ...pay, clanA, clanB, chestA: P.chest(clanA), war, vault: P.vault(war), usdcMint: USDC_MINT });
  };
  const accept = (kp: Keypair, clanA: PublicKey, clanB: PublicKey, nonce: number) => {
    const war = P.war(clanA, clanB, nonce);
    return programFor(kp).methods.acceptWar().accountsPartial({ captain: kp.publicKey, clanA, clanB, chestA: P.chest(clanA), chestB: P.chest(clanB), war, vault: P.vault(war) });
  };
  const cancel = (kp: Keypair, clanA: PublicKey, clanB: PublicKey, nonce: number) => {
    const war = P.war(clanA, clanB, nonce);
    return programFor(kp).methods.cancelWar().accountsPartial({ captain: kp.publicKey, clanA, chestA: P.chest(clanA), war, vault: P.vault(war), rentPayer: sponsor.publicKey }).rpc();
  };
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
      await accept(X, clanA, clanB, 1).instruction(),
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
    assert.ok((await baseProgram.account.clan.fetch(clanA)).war.equals(PublicKey.default), 'a declared war locks nothing yet');
    // members can still withdraw while it is only declared (before round 2: WarLocked)
    await programFor(M).methods.withdrawChest(new BN(1 * USDC)).accountsPartial(mv(M, clanA)).rpc();
    // no acceptance before the notice period
    await assert.rejects(accept(Y, clanA, clanC, 4).rpc(), /WarNotice/);
    // a rival captain who holds shares in A is the same control too
    await join(Y, clanA, 1 * USDC);
    await untilChain(w.startTs.toNumber() + notice);
    await assert.rejects(accept(Y, clanA, clanC, 4).rpc(), /SameControl/, "C's captain holds shares in A");
    await cancel(X, clanA, clanC, 4);
    assert.equal(Number((await baseProgram.account.clan.fetch(clanA)).chest), (30 + 30 + 61 - 1 - 1 + 1) * USDC, 'cancelled wars moved no money');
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
