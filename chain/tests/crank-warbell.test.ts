// The crank's war bell (scripts/war-bells.ts; judge 3 round 5, N5-L3): at a squad war's end the crank pushes a fresh
// base price, marks every war position still open at it (only the crank may, only inside the bell window) and settles
// the war; the live-war scan asks the RPC only for LIVE wars (a memcmp filter on the status byte).
//   - No chain: the filter's offset is where the IDL puts War.status.
//   - Local stack (bash scripts/localnet.sh): a real 60 s war with a position on each side (A long SOL, B short SOL),
//     marked and settled by the routine the crank runs, signed with the crank key, nothing done by hand.
// Run: npx tsx --test --test-concurrency=1 tests/crank-warbell.test.ts
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import * as anchor from '@coral-xyz/anchor';
import bs58 from 'bs58';
import {
  BN, P, PublicKey, USDC, USDC_MINT, authority, base, baseProgram, crank as crankKey, ensureSetup, programFor, pushBasePrices,
  sleep, sponsor, tokenBalance, usdcAta, usdcPlayer,
} from './common.ts';
import { chainNow, squadRules, untilChain } from './squad-rules.ts';
import { acceptWar, claimAll, declareWar, enlist, executeWarTrade, proposeWarTrade, sharesOf, voteWarTrade } from './wars.ts';
import { W_DECLARED, W_LIVE, WAR_STATUS_OFFSET, warBells, warStatusFilter } from '../scripts/war-bells.ts';

/** An all-zero value of an IDL type (enough for the War account's fields). */
type IdlType = string | { array: [IdlType, number] } | { option: IdlType } | { defined: { name: string } };
const zero = (t: IdlType): unknown => typeof t === 'string'
  ? (t === 'pubkey' ? PublicKey.default : t === 'bool' ? false : /^[ui](64|128)$/.test(t) ? new BN(0) : 0)
  : 'array' in t ? Array.from({ length: t.array[1] }, () => zero(t.array[0])) : null;
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const pay = { payer: sponsor.publicKey };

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

describe('the crank marks a war at the bell and settles it (local stack)', () => {
  async function newPlayer() {
    const kp = await usdcPlayer(100 * USDC);
    await programFor(kp).methods.initPlayer().accountsPartial({ owner: kp.publicKey, ...pay }).rpc();
    const name = `t_${kp.publicKey.toBase58().slice(0, 10).toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
    await programFor(kp).methods.createProfile(name, 0).accountsPartial({ owner: kp.publicKey, ...pay, handle: P.handle(name) }).rpc();
    return kp;
  }

  test('a 60 s war, one position each side: both marked at a price published after the end, then settled, by the crank key', { timeout: 10 * 60_000 }, async (ctx) => {
    if (!(await base.getAccountInfo(P.config).catch(() => null))) return ctx.skip('needs the local stack (bash scripts/localnet.sh)');
    const cfg = await ensureSetup(authority.publicKey);
    const { tenure, notice } = await squadRules();
    // the crank's own program: the crank key signs and pays, as on the VPS (CLASHY_ROLE=crank)
    const crankProgram = new anchor.Program(baseProgram.idl, new anchor.AnchorProvider(base, new anchor.Wallet(crankKey), { commitment: 'confirmed' })) as unknown as typeof baseProgram;
    const lines: string[] = [];
    let pushes = 0;
    const tick = warBells({
      program: crankProgram, base, crank: crankKey, treasury: cfg.treasury, P, pushBasePrices: () => pushBasePrices(), voidGraceSecs: 120,
      onPush: () => { pushes++; }, log: (l) => { lines.push(l); console.log(`  crank: ${l}`); },
    });

    const [capA, capB] = [await newPlayer(), await newPlayer()];
    const tag = Date.now().toString(36);
    const [nameA, nameB] = [`bell-a-${tag}`, `bell-b-${tag}`];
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
    await declareWar(capA, clanA, clanB, 1, 5 * USDC, 60).rpc();
    await enlist(capA, clanA, war, (await sharesOf(capA, clanA)).divn(4)).rpc();
    await enlist(capB, clanB, war, (await sharesOf(capB, clanB)).divn(4)).rpc();
    await untilChain((await baseProgram.account.war.fetch(war)).startTs.toNumber() + notice);
    await (await acceptWar(capB, war)).rpc();
    const live = await baseProgram.account.war.fetch(war);
    assert.equal(live.status, W_LIVE);
    // the scan sees it through the filter
    assert.ok((await crankProgram.account.war.all([warStatusFilter(W_LIVE)])).some((w) => w.publicKey.equals(war)), 'the LIVE filter lists the war');

    // a war trade on each side, proposed, voted and executed by the side's only ticket holder: A long SOL 5x, B short
    await pushBasePrices();
    for (const [kp, clan, dir] of [[capA, clanA, 1], [capB, clanB, 2]] as const) {
      await proposeWarTrade(kp, clan, war, 0, 0, dir, 5, 5000, 30).rpc();
      await voteWarTrade(kp, clan, war, 0, true).rpc();
      await executeWarTrade(kp, clan, war, 0, 0).rpc();
    }
    assert.ok((await baseProgram.account.clanPosition.fetch(P.position(clanA, 0))).open);
    assert.ok((await baseProgram.account.clanPosition.fetch(P.position(clanB, 0))).open);

    // before the end the crank leaves the war alone
    assert.equal(await tick(await chainNow()), 0, 'nothing to do before the end');
    assert.equal(pushes, 0);

    // from the end, the crank's routine every 2 s until the war is settled (it re-lists every 30 s, sooner after an error)
    await untilChain(live.endTs.toNumber());
    const usdcA0 = await tokenBalance(usdcAta(capA.publicKey));
    const deadline = Date.now() + 150_000;
    let settled = false;
    while (Date.now() < deadline && !settled) {
      await tick(await chainNow());
      settled = (await baseProgram.account.war.fetch(war)).status === 2;
      if (!settled) await sleep(2_000);
    }
    assert.ok(settled, `the war was settled by the crank (log: ${lines.join(' | ') || 'none'})`);
    assert.ok(pushes >= 1, 'a bell price was pushed');
    assert.ok(lines.some((l) => l.includes('2 position(s) marked at the bell')), 'both positions marked in one transaction');
    assert.ok(lines.some((l) => l.includes('settled')));

    // both positions closed at a price published after the end, by the crank
    const w = await baseProgram.account.war.fetch(war);
    for (const clan of [clanA, clanB]) {
      const pos = await baseProgram.account.clanPosition.fetch(P.position(clan, 0));
      assert.equal(pos.open, false);
      assert.ok(Number(pos.exitPrice) > 0, 'marked at a price');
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
});
