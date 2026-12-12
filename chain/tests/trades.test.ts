// Game trades (Nov 27): every mini-game round's real position. Opened on Solana (the player's stake plus the house's
// cover go into the trade's vault), delegated to the MagicBlock rollup, started there at the live price, and settled
// back on Solana by a Magic Action. Real program, real rollup, USDC stakes; players hold no SOL.
// Since the Dec 9 audit (C-1) start_trade schedules a MagicBlock crank: its tick scores the trade at the bell, and
// nobody can score it later at a price of their choosing; a trade no tick could price at its bell is refunded.
// Local: bash scripts/localnet.sh && npx tsx --test --test-concurrency=1 tests/trades.test.ts
// Devnet: source .devnet.env && npx tsx --test --test-concurrency=1 tests/trades.test.ts (MagicBlock's oracle prices)
import assert from 'node:assert/strict';
import { before, after, describe, test } from 'node:test';
import { mintTo } from '@solana/spl-token';
import { ComputeBudgetProgram } from '@solana/web3.js';
import {
  BN, IS_LOCAL, Keypair, P, PublicKey, USDC, USDC_MINT, authority, base, baseProgram, ensureKeeper, ensureSetup, er, erProgram, faucetAuthority,
  feedOf, lamports, programFor, runCrank, sendEr, sleep, sponsor, sponsorProgram, tokenBalance, until, usdcAta, usdcOf, usdcPlayer, waitHome, programId,
  crank as crankKey, bandMeta,
} from './common.ts';

const pda = (...s: Buffer[]) => PublicKey.findProgramAddressSync(s, programId)[0];
const le64 = (n: number) => new BN(n).toArrayLike(Buffer, 'le', 8);
const T = {
  desk: pda(Buffer.from('desk')),
  house: pda(Buffer.from('house')),
  trade: (p: PublicKey, n: number) => pda(Buffer.from('gtrade'), p.toBuffer(), le64(n)),
  vault: (t: PublicKey) => pda(Buffer.from('gtvault'), t.toBuffer()),
};
const EDGE = 300;
/** The program's BELL_WINDOW_SECS: a trade is scored by a tick within this long after its bell, or refunded. */
const BELL_WINDOW = 5;
const CAP = 100_000;
const VOL = 20; // test volatility for markets 0-2 (SOL, BTC, ETH), in bps per 60 s
const STAKE = 5 * USDC;
const BPS = 10_000n;
const pay = { payer: sponsor.publicKey };
const validatorMeta = (v: PublicKey) => [{ pubkey: v, isSigner: false, isWritable: false }];
let treasury: PublicKey;
let validator: PublicKey;
let crank: ReturnType<typeof runCrank> | undefined;
let restore: { edge: number; cap: number; vol: number[]; feeds: PublicKey[] } | null = null;
const marketFeed = async (m: number) => (await baseProgram.account.desk.fetch(T.desk)).markets[m]!;

before(async () => {
  const cfg = await ensureSetup(authority.publicKey);
  treasury = cfg.treasury;
  validator = cfg.erValidator;
  await ensureKeeper(); // every trade runs on a MagicBlock crank the keeper schedules and pays
  if (!(await base.getAccountInfo(T.desk))) {
    await baseProgram.methods.initDesk(EDGE, CAP).accountsPartial({ authority: authority.publicKey, usdcMint: USDC_MINT, house: T.house }).rpc();
  }
  const d = await baseProgram.account.desk.fetch(T.desk);
  restore = { edge: d.edgeBps, cap: d.maxMultBps, vol: [...d.volBps], feeds: [...d.markets] };
  // fixed test volatility on the first three markets (the coins' own feeds) so the odds can be checked exactly; the
  // desk's own settings come back after the run. Market 3 gets no volatility if the desk has no fourth market yet.
  await baseProgram.methods.setDesk(EDGE, CAP).accountsPartial({ authority: authority.publicKey }).rpc();
  for (let m = 0; m < 3; m++) await baseProgram.methods.setMarket(m, await feedOf(m), VOL).accountsPartial({ authority: authority.publicKey }).rpc();
  if (d.marketCount < 4) await baseProgram.methods.setMarket(3, await feedOf(3), 0).accountsPartial({ authority: authority.publicKey }).rpc();
  if ((await tokenBalance(T.house)) < 200 * USDC) {
    await mintTo(base, sponsor, USDC_MINT, T.house, IS_LOCAL ? authority : faucetAuthority!, 500 * USDC, [], { commitment: 'confirmed' });
  }
  // the local stack's rollup feeds need a crank; devnet reads MagicBlock's oracle
  if (IS_LOCAL) {
    const at = async () => (await erProgram.account.priceFeed.fetch(P.feed(0))).updatedAt.toNumber();
    const t0 = await at();
    await sleep(2500);
    if ((await at()) === t0) crank = runCrank();
  }
});
after(async () => {
  await crank?.stop();
  if (restore) {
    await baseProgram.methods.setDesk(restore.edge || EDGE, restore.cap || CAP).accountsPartial({ authority: authority.publicKey }).rpc();
    for (let m = 0; m < 3; m++) if (!restore.feeds[m]!.equals(PublicKey.default)) await baseProgram.methods.setMarket(m, restore.feeds[m]!, restore.vol[m]!).accountsPartial({ authority: authority.publicKey }).rpc();
  }
});

async function newPlayer() {
  const kp = await usdcPlayer(100 * USDC);
  await programFor(kp).methods.initPlayer().accountsPartial({ owner: kp.publicKey, ...pay }).rpc();
  const name = `t_${kp.publicKey.toBase58().slice(0, 10).toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
  await programFor(kp).methods.createProfile(name, 0).accountsPartial({ owner: kp.publicKey, ...pay, handle: P.handle(name) }).rpc();
  return kp;
}

type Kind = 0 | 1 | 2;
async function openAndStart(p: Keypair, o: { kind: Kind; coin?: number; side: 1 | 2; lev?: number; offset?: number; band?: number; secs: number; stake?: number }) {
  const nonce = 1 + Math.floor(Math.random() * 1e9);
  const trade = T.trade(p.publicKey, nonce);
  const coin = o.coin ?? 0;
  await programFor(p).methods.openTrade(new BN(nonce), 7, o.kind, coin, o.side, o.lev ?? 1, o.offset ?? 0, o.band ?? 0, o.secs, new BN(o.stake ?? STAKE))
    .accountsPartial({ player: p.publicKey, ...pay, trade, vault: T.vault(trade), playerUsdc: usdcAta(p.publicKey), usdcMint: USDC_MINT, house: T.house }).rpc();
  await sponsorProgram.methods.delegateTrade(p.publicKey, new BN(nonce)).accountsPartial({ ...pay, trade }).remainingAccounts(validatorMeta(validator)).rpc();
  await until('trade on the rollup', 30_000, () => er.getAccountInfo(trade));
  const price = await marketFeed(coin);
  const requestedAt = await erNow();
  await sendEr(programFor(p, true).methods.startTrade().accountsPartial({ signer: p.publicKey, trade, price }), p);
  // round 3 (R3-6): the start reads no price; the first scheduled tick that sees a price published after the request
  // sets the entry (and the prediction's strikes) and starts the clock
  const live = await until('the entry from a scheduled tick', 15_000, async () => { const t = await readEr(trade); return t.entryPrice.gtn(0) || t.status !== 1 ? t : null; });
  return { trade, price, nonce, requestedAt, live };
}
const erNow = async () => Number((await er.getAccountInfo(new PublicKey('SysvarC1ock11111111111111111111111111111111'), 'confirmed'))!.data.readBigInt64LE(32));
const readEr = async (t: PublicKey) => erProgram.coder.accounts.decode('gameTrade', (await er.getAccountInfo(t))!.data);

/** Waits for the crank's tick to finish the trade at its bell (the backup crank's check_trade calls change nothing after
 *  the bell; this keeps sending them, as the crank does), then for it to come home and be settled (Magic Action, else by hand). */
async function runToSettle(p: Keypair, trade: PublicKey, price: PublicKey) {
  for (let i = 0; ; i++) {
    await sleep(1500);
    const info = await base.getAccountInfo(trade, 'confirmed');
    if (info?.owner.equals(programId)) break;
    const t = await readEr(trade);
    if (t.status !== 1) continue;
    if (Date.now() / 1000 >= t.startTs.toNumber() + t.lenSecs) {
      // a check racing the tick that is sending the trade home (0xbbf) is fine
      await sendEr(erProgram.methods.checkTrade().accountsPartial({ payer: crankKey.publicKey, trade, price }), crankKey, crankKey).catch((e) => { if (!/WrongStatus|not.*delegated|AccountOwnedByWrongProgram|0xbbf/i.test(String(e))) throw e; });
    }
    assert.ok(i < 80, 'the trade finishes soon after its bell');
  }
  await waitHome(trade);
  let by = 'magic action';
  const settled = await until('settled by the Magic Action', 30_000, async () => (await baseProgram.account.gameTrade.fetch(trade)).status === 3 || null).catch(() => false);
  if (!settled) {
    by = 'by hand';
    await sponsorProgram.methods.settleTrade().accountsPartial({ trade, vault: T.vault(trade), playerUsdc: usdcAta(p.publicKey), house: T.house, treasury, rentPayer: sponsor.publicKey }).rpc();
  }
  const t = await baseProgram.account.gameTrade.fetch(trade);
  assert.equal(t.status, 3, 'settled');
  assert.equal(await base.getAccountInfo(T.vault(trade)), null, 'the vault is closed');
  const bell = t.startTs.toNumber() + t.lenSecs;
  if (!t.voided) assert.ok(t.endTs.toNumber() >= bell && t.endTs.toNumber() <= bell + BELL_WINDOW || t.ko, `scored at the bell (end ${t.endTs} vs bell ${bell})`);
  return { t, by };
}

const pnlOf = (entry: bigint, exit: bigint, side: number, lev: number) => {
  const raw = ((exit - entry) * BPS * BigInt(lev)) / entry;
  const s = side === 2 ? -raw : raw;
  return s < -BPS ? -BPS : s > BPS ? BPS : s;
};

describe('game trades', () => {
  test('a 10x long perp: the house locks the stake as cover, P&L is 10x the oracle move, the edge is taken on profit only', async () => {
    const p = await newPlayer();
    const [u0, h0, tr0] = await Promise.all([usdcOf(p.publicKey), tokenBalance(T.house), tokenBalance(treasury)]);
    const { trade, price } = await openAndStart(p, { kind: 0, side: 1, lev: 10, secs: 12 });
    const live = await readEr(trade);
    assert.equal(live.status, 1, 'live on the rollup');
    assert.equal(live.cover.toNumber(), STAKE, 'a perp locks one stake of cover');
    assert.equal(await usdcOf(p.publicKey), u0 - STAKE);
    assert.equal(await tokenBalance(T.house), h0 - STAKE);
    const { t, by } = await runToSettle(p, trade, price);
    const [entry, exit] = [BigInt(t.entryPrice.toString()), BigInt(t.exitPrice.toString())];
    const pnl = pnlOf(entry, exit, 1, 10);
    assert.equal(BigInt(t.pnlBps.toString()), pnl);
    const gross = (BigInt(STAKE) * (BPS + pnl)) / BPS;
    const fee = ((gross > BigInt(STAKE) ? gross - BigInt(STAKE) : 0n) * BigInt(EDGE)) / BPS;
    assert.equal(BigInt(t.payout.toString()), gross - fee);
    const [u1, h1, tr1] = await Promise.all([usdcOf(p.publicKey), tokenBalance(T.house), tokenBalance(treasury)]);
    assert.equal(u1 - u0, Number(gross - fee) - STAKE, 'the player nets payout minus stake');
    assert.equal(tr1 - tr0, Number(fee), 'the fee goes to the treasury');
    assert.equal(h1 - h0, STAKE - Number(gross - fee) - Number(fee) + 0, 'the house nets the rest');
    assert.equal(await lamports(p.publicKey), 0, 'the player never held SOL');
    console.log(`  perp SOL 10x long: entry ${entry} exit ${exit} pnl ${pnl} bps payout ${t.payout} fee ${fee} (${by})`);
  });

  test('a yes/no on "ends above entry" pays 1.94x on a win, the stake back on an exact tie, nothing on a loss', async () => {
    const p = await newPlayer();
    const u0 = await usdcOf(p.publicKey);
    const { trade, price } = await openAndStart(p, { kind: 1, side: 2, secs: 10 });
    const live = await readEr(trade);
    assert.equal(live.multBps, 19_400, 'even odds less the 3% edge');
    assert.equal(live.cover.toNumber(), (STAKE * 9_400) / 10_000);
    assert.equal(live.strikeLo.toString(), live.entryPrice.toString(), 'offset 0: the strike is the entry');
    const { t, by } = await runToSettle(p, trade, price);
    const exit = BigInt(t.exitPrice.toString()), strike = BigInt(t.strikeLo.toString());
    const want = exit < strike ? (STAKE * 19_400) / 10_000 : exit === strike ? STAKE : 0;
    assert.equal(t.payout.toNumber(), want);
    assert.equal((await usdcOf(p.publicKey)) - u0, want - STAKE);
    console.log(`  above-no SOL: strike ${strike} exit ${exit} payout ${t.payout} (${by})`);
  });

  test('a band prediction is priced from the coin volatility: inside ±1 sigma pays about 1.42x', async () => {
    const p = await newPlayer();
    const secs = 15; // sigma = 20 * sqrt(15/60) = 10 bps
    const { trade, price } = await openAndStart(p, { kind: 2, coin: 1, side: 1, band: 10, secs });
    const live = await readEr(trade);
    // P(inside ±1σ) = 68.27%: fair 1.4648x less 3% = 1.4208x
    assert.equal(live.multBps, Math.floor(Math.floor(1e10 / 682_690) * 9_700 / 10_000));
    assert.ok(BigInt(live.strikeLo.toString()) < BigInt(live.entryPrice.toString()) && BigInt(live.strikeHi.toString()) > BigInt(live.entryPrice.toString()));
    const { t, by } = await runToSettle(p, trade, price);
    const exit = BigInt(t.exitPrice.toString());
    const hit = exit >= BigInt(t.strikeLo.toString()) && exit <= BigInt(t.strikeHi.toString());
    assert.equal(t.payout.toNumber(), hit ? Math.floor((STAKE * live.multBps) / 10_000) : 0);
    console.log(`  inside BTC ±10 bps: [${t.strikeLo}, ${t.strikeHi}] exit ${exit} payout ${t.payout} (${by})`);
  });

  test('refused: over 100x, under 10 s, no fair odds, a coin with no volatility, more than the house can cover', async () => {
    const p = await newPlayer();
    const open = (o: { kind: number; coin?: number; side?: number; lev?: number; offset?: number; band?: number; secs?: number; stake?: number }) => {
      const nonce = 1 + Math.floor(Math.random() * 1e9);
      const trade = T.trade(p.publicKey, nonce);
      return programFor(p).methods.openTrade(new BN(nonce), 1, o.kind, o.coin ?? 0, o.side ?? 1, o.lev ?? 1, o.offset ?? 0, o.band ?? 0, o.secs ?? 30, new BN(o.stake ?? STAKE))
        .accountsPartial({ player: p.publicKey, ...pay, trade, vault: T.vault(trade), playerUsdc: usdcAta(p.publicKey), usdcMint: USDC_MINT, house: T.house }).rpc();
    };
    await assert.rejects(open({ kind: 0, lev: 101 }), /BadTrade/, '101x');
    await assert.rejects(open({ kind: 0, lev: 10, secs: 5 }), /BadLength/, '5 s');
    await assert.rejects(open({ kind: 1, side: 2, offset: -60, secs: 60 }), /BadOdds/, 'a 99.9% "no" has no fair odds');
    const desk = await baseProgram.account.desk.fetch(T.desk);
    const noVol = desk.volBps.findIndex((v, i) => i < desk.marketCount && v === 0);
    assert.ok(noVol >= 0, 'the desk has a market without volatility');
    await assert.rejects(open({ kind: 1, coin: noVol, secs: 60 }), /NoVol/, 'no volatility set for that market');
    await assert.rejects(open({ kind: 0, coin: desk.marketCount, lev: 2 }), /BadCoin/, 'a market index past the list');
    await assert.rejects(open({ kind: 3 }), /BadTrade/, 'unknown kind');
    const house = await tokenBalance(T.house);
    await assert.rejects(open({ kind: 0, lev: 2, stake: house + USDC }), /HouseShort|insufficient/i, 'more than the house holds');
  });

  test('a trade opened but never handed to the rollup cannot be cancelled before 2 minutes', async () => {
    const p = await newPlayer();
    const nonce = 1 + Math.floor(Math.random() * 1e9);
    const trade = T.trade(p.publicKey, nonce);
    await programFor(p).methods.openTrade(new BN(nonce), 1, 0, 0, 1, 5, 0, 0, 30, new BN(STAKE))
      .accountsPartial({ player: p.publicKey, ...pay, trade, vault: T.vault(trade), playerUsdc: usdcAta(p.publicKey), usdcMint: USDC_MINT, house: T.house }).rpc();
    await assert.rejects(sponsorProgram.methods.cancelTrade().accountsPartial({ trade, vault: T.vault(trade), playerUsdc: usdcAta(p.publicKey), house: T.house, rentPayer: sponsor.publicKey }).rpc(), /NotExpired/);
  });

  // ---- audit C-1 (Dec 9). The judge's PoC: open a 10 s ABOVE "yes", watch the price after the bell, and send check_trade
  // the moment it is above the strike (7 s late in the PoC), for a free look-back option against the house.
  test('attack (C-1): checking a trade after its bell cannot score it at a later price; the tick at the bell does', async () => {
    const p = await newPlayer();
    const { trade, price } = await openAndStart(p, { kind: 1, side: 1, secs: 10 });
    const start = (await readEr(trade)).startTs.toNumber();
    const bell = start + 10;
    // the attacker keeps sending check_trade every 700 ms until 8 s after the bell, hoping to pick a good tick (round 3:
    // check_trade is the backup crank's only, so every one is refused outright)
    const tries: string[] = [];
    while (Date.now() / 1000 < bell + 8) {
      await sendEr(programFor(p, true).methods.checkTrade().accountsPartial({ payer: p.publicKey, trade, price }), p)
        .then(() => tries.push('ok'), (e) => tries.push(/NotCrank|0x17e0/.test(String(e)) ? 'NotCrank' : /WrongStatus|delegat/i.test(String(e)) ? 'done' : String(e).split('\n')[0]));
      await sleep(700);
    }
    // refused while live (NotCrank); once the trade has gone home the rollup refuses any call on it
    assert.ok(!tries.includes('ok'), `no player check landed (${[...new Set(tries)].join(', ')})`);
    assert.ok(tries.includes('NotCrank'), 'refused on chain as not the crank');
    const { t } = await runToSettle(p, trade, price);
    assert.equal(t.voided, false);
    assert.ok(t.endTs.toNumber() >= bell && t.endTs.toNumber() <= bell + BELL_WINDOW, `scored by the tick at the bell (end ${t.endTs}, bell ${bell}), not at bell+8`);
    console.log(`  attack C-1: ${tries.length} late check_trade calls; trade scored at ${t.endTs.toNumber() - bell} s after the bell, exit ${t.exitPrice}`);
  });

  test('attack (C-1): when no tick can price the bell (the feed went stale), the trade is refunded, never scored late', async (ctx) => {
    if (!crank) return ctx.skip('needs this run to own the local crank (another crank is pushing prices)');
    const p = await newPlayer();
    const u0 = await usdcOf(p.publicKey);
    const { trade, price } = await openAndStart(p, { kind: 1, side: 1, secs: 10 });
    const bell = (await readEr(trade)).startTs.toNumber() + 10;
    await crank.stop(); // the price goes stale over the bell (MAX_TRADE_PRICE_AGE = 3 s)
    while (Date.now() / 1000 < bell + BELL_WINDOW + 2) await sleep(500);
    crank = runCrank(); // fresh prices again, now well after the bell: they must not be used
    const { t } = await runToSettle(p, trade, price);
    assert.equal(t.voided, true, 'voided, not scored at a late price');
    assert.equal(t.payout.toNumber(), STAKE, 'the stake comes back in full');
    assert.equal(await usdcOf(p.publicKey), u0, 'the player is whole');
    console.log(`  attack C-1 (stale bell): voided at ${t.endTs.toNumber() - bell} s after the bell; stake refunded`);
  });

  test('a perp at -100% is knocked out by the crank before the bell (no recovering by the bell)', async (ctx) => {
    if (!crank) return ctx.skip('needs this run to own the local crank (it moves the price to force the knockout)');
    const p = await newPlayer();
    const u0 = await usdcOf(p.publicKey);
    // 100x long on a 60 s trade: a 1% drop is -100%. The crank stops, and its key moves the price 1.5% down within the
    // per-second band (round 3: 0.25% a second by default, so 10 s of source time allows 2.5%), so a scheduled tick must
    // knock it out well before the bell.
    const { trade, price } = await openAndStart(p, { kind: 0, side: 1, lev: 100, secs: 60 });
    const t0 = await readEr(trade);
    const entry = BigInt(t0.entryPrice.toString());
    await crank.stop();
    const f = await erProgram.account.priceFeed.fetch(price);
    while ((await erNow()) < f.updatedAt.toNumber() + 8) await sleep(250);
    const drop = (entry * 985n) / 1000n;
    assert.ok(drop * 10_000n >= BigInt(f.price.toString()) * 9_750n, 'the market moved too far since the entry to stage the drop within 2.5%');
    await sendEr(erProgram.methods.pushPrice(new BN(drop.toString()), new BN(f.updatedAt.toNumber() + 10)).accountsPartial({ crank: crankKey.publicKey, feed: price }).remainingAccounts(bandMeta(0)), crankKey, crankKey);
    try {
      await until('the knockout tick', 20_000, async () => ((await readEr(trade)).status !== 1 ? true : null)).catch(() => undefined);
    } finally {
      crank = runCrank();
    }
    const { t } = await runToSettle(p, trade, price);
    const bell = t.startTs.toNumber() + 60;
    assert.equal(t.ko, true, 'knocked out');
    assert.ok(BigInt(t.pnlBps.toString()) <= -BPS, '-100%');
    assert.ok(t.endTs.toNumber() < bell - 20, `knocked out on a tick long before the bell (end ${t.endTs}, bell ${bell})`);
    assert.equal(t.payout.toNumber(), 0, 'nothing back');
    assert.equal(await usdcOf(p.publicKey), u0 - STAKE, 'the stake is lost');
    console.log(`  perp 100x: entry ${entry}, pushed ${drop}; knocked out ${bell - t.endTs.toNumber()} s before the bell`);
  });

  test("attack (N-3, round 2): the player's own tick_trade at the bell is refused; the scheduled tick scores it", async () => {
    const p = await newPlayer();
    const { trade, price } = await openAndStart(p, { kind: 1, side: 1, secs: 10 });
    const bell = (await readEr(trade)).startTs.toNumber() + 10;
    const feeVault = PublicKey.findProgramAddressSync([Buffer.from('magic-fee-vault'), validator.toBuffer()], new PublicKey('DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh'))[0];
    const tick = () => programFor(p, true).methods.tickTrade().accountsPartial({ trade, price, magicFeeVault: feeVault });
    // the judge's PoC: wait for the rollup clock to reach the bell, then tick it ourselves (before round 2 this scored it)
    while ((await erNow()) < bell) await sleep(15);
    // Round 6 (N6-M2): the evidence is the program's own refusal. On fc3e844's CI run the rollup once rejected the first
    // send at the bell before the program ran ("Simulation failed", no program log, no custom error), which proves
    // nothing either way, so only that kind of rejection is sent again (fresh blockhash, at most 5 sends). An `ok` or
    // any refusal from the program itself is final.
    const notReached: string[] = [];
    const playerTick = async (build: () => ReturnType<typeof tick>): Promise<string> => {
      for (let i = 0; i < 5; i++) {
        try {
          await sendEr(build(), p, p);
          return 'ok';
        } catch (e) {
          const s = String(e);
          if (/NotScheduler|0x17d8/.test(s)) return 'NotScheduler';
          if (/Program \w+ invoke|custom program error|Error processing Instruction/.test(s)) return s.split('\n')[0];
          notReached.push(/Message: ([^\n]*)/.exec(s)?.[1] ?? s.split('\n')[0]);
          await sleep(200);
        }
      }
      return `never reached the program (${notReached.join('; ')})`;
    };
    const tries = [await playerTick(tick)];
    // the same behind another instruction (a scheduled tick is the one right after MagicBlock's own crank instruction)
    tries.push(await playerTick(() => tick().preInstructions([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })])));
    assert.deepEqual(tries, ['NotScheduler', 'NotScheduler'], 'both refused on chain');
    if (notReached.length) console.log(`  attack N-3: ${notReached.length} send(s) the rollup rejected before the program ran, sent again: ${notReached.join('; ')}`);
    const { t } = await runToSettle(p, trade, price);
    assert.equal(t.voided, false);
    assert.ok(t.endTs.toNumber() >= bell && t.endTs.toNumber() <= bell + BELL_WINDOW, `scored by the scheduled tick (end ${t.endTs}, bell ${bell})`);
    console.log(`  attack N-3: player ticks refused (${tries.join(', ')}); scored by the scheduled tick ${t.endTs.toNumber() - bell} s after the bell`);
  });

  test('attack (R3-6, round 3): the starter cannot pick the entry price; it comes from a tick after the start request', async () => {
    const p = await newPlayer();
    const { trade, price, requestedAt, live } = await openAndStart(p, { kind: 1, side: 1, secs: 10 });
    assert.equal(live.status, 1, 'live');
    assert.ok(live.startTs.toNumber() >= requestedAt + 1, `the clock starts at the entry tick (${live.startTs}), at least a second after the request (${requestedAt})`);
    assert.equal(live.strikeLo.toString(), live.entryPrice.toString(), 'the strike is fixed at the tick-set entry');
    // a started trade can't be walked away from: nobody can void it before its bell window is over
    await assert.rejects(sendEr(erProgram.methods.voidTrade().accountsPartial({ payer: sponsor.publicKey, trade })), /NotExpired|0x177d/, 'no free abandon after the start');
    const { t } = await runToSettle(p, trade, price);
    assert.equal(t.voided, false);
    console.log(`  R3-6: start requested at ${requestedAt}, entry ${live.entryPrice} set by the tick at ${live.startTs}`);
  });

  test('a settled trade is closed after a day by anyone, its rent back to the sponsor; not before', async () => {
    const p = await newPlayer();
    const { trade, price } = await openAndStart(p, { kind: 0, side: 2, lev: 2, secs: 10 });
    await runToSettle(p, trade, price);
    await assert.rejects(programFor(p).methods.closeTrade().accountsPartial({ trade, rentPayer: sponsor.publicKey }).rpc(), /NotExpired/, 'kept a day for the receipt');
    await assert.rejects(programFor(p).methods.closeTrade().accountsPartial({ trade, rentPayer: p.publicKey }).rpc(), /PayoutMismatch|ConstraintAddress/, 'rent only back to who paid it');
  });

  test('the admin can take free USDC out of the house; nobody else can, and never more than it holds', async () => {
    const p = await newPlayer();
    const to = usdcAta(p.publicKey);
    const before = await tokenBalance(T.house);
    const acc = { house: T.house, to };
    await assert.rejects(programFor(p).methods.withdrawHouse(new BN(USDC)).accountsPartial({ authority: p.publicKey, ...acc }).rpc(), /Unauthorized|ConstraintHasOne|has_one/i, 'a player is refused');
    await assert.rejects(baseProgram.methods.withdrawHouse(new BN(before + 1)).accountsPartial({ authority: authority.publicKey, ...acc }).rpc(), /HouseShort/, 'more than the house holds');
    const got = await usdcOf(p.publicKey);
    await baseProgram.methods.withdrawHouse(new BN(USDC)).accountsPartial({ authority: authority.publicKey, ...acc }).rpc();
    assert.equal(await tokenBalance(T.house), before - USDC);
    assert.equal(await usdcOf(p.publicKey), got + USDC);
  });
});
