// MIT · Copyright (c) 2026 Nivesh Gajengi
// End to end: real game trades on the cluster (devnet: Solana + MagicBlock's TEE rollup + oracle + Magic Actions) while
// the hedger (scripts/phoenix-hedger.ts, started separately on :8792) routes each live trade to its real Solana venue.
// One trade per route: Phoenix perps, Jupiter spot, Pacifica perps (a short on a meme Phoenix doesn't list), a dynamic
// Phoenix delta hedge (an inside-the-band call), and Jupiter Prediction (a 5-minute "BTC ends above its start" call
// opened on the Up/Down round's clock window).
//   source .devnet.env && CLASHY_TEST_USDC_FROM=... npx tsx --test --test-concurrency=1 tests/venues-e2e.test.ts
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BN, Keypair, P, PublicKey, USDC, USDC_MINT, base, baseProgram, er, erProgram, programFor, programId, sendEr, sleep, sponsor, sponsorProgram, until, usdcAta, usdcPlayer, waitHome,
} from './common.ts';

const HEDGER = process.env.CLASHY_PHOENIX_STATUS ?? 'http://127.0.0.1:8792';
const DESK_MARKETS = JSON.parse(readFileSync(new URL('../markets.json', import.meta.url), 'utf8')).markets as { sym: string }[];
const mkt = (sym: string) => DESK_MARKETS.findIndex((m) => m.sym === sym);
const pda = (...s: (string | Buffer)[]) => PublicKey.findProgramAddressSync(s.map((x) => (typeof x === 'string' ? Buffer.from(x) : x)), programId)[0];
const T = {
  desk: pda('desk'), house: pda('house'),
  trade: (p: PublicKey, n: number) => pda('gtrade', p.toBuffer(), new BN(n).toArrayLike(Buffer, 'le', 8)),
  vault: (t: PublicKey) => pda('gtvault', t.toBuffer()),
};
const pay = { payer: sponsor.publicKey };
const validatorMeta = (v: PublicKey) => [{ pubkey: v, isSigner: false, isWritable: false }];
const hedge = async (trade: PublicKey) => (await fetch(`${HEDGER}/hedge/${trade.toBase58()}`)).json();

async function newPlayer() {
  const kp = await usdcPlayer(60 * USDC);
  await programFor(kp).methods.initPlayer().accountsPartial({ owner: kp.publicKey, ...pay }).rpc();
  const name = `v_${kp.publicKey.toBase58().slice(0, 10).toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
  await programFor(kp).methods.createProfile(name, 0).accountsPartial({ owner: kp.publicKey, ...pay, handle: P.handle(name) }).rpc();
  return kp;
}
async function open(p: Keypair, o: { kind: 0 | 1 | 2; market: number; side: 1 | 2; lev?: number; band?: number; secs: number; stake?: number }) {
  const nonce = 1 + Math.floor(Math.random() * 1e9);
  const trade = T.trade(p.publicKey, nonce);
  await programFor(p).methods.openTrade(new BN(nonce), 7, o.kind, o.market, o.side, o.lev ?? 1, 0, o.band ?? 0, o.secs, new BN(o.stake ?? 5 * USDC))
    .accountsPartial({ player: p.publicKey, ...pay, trade, vault: T.vault(trade), playerUsdc: usdcAta(p.publicKey), usdcMint: USDC_MINT, house: T.house }).rpc();
  const cfg = await baseProgram.account.config.fetch(P.config);
  await sponsorProgram.methods.delegateTrade(p.publicKey, new BN(nonce)).accountsPartial({ ...pay, trade }).remainingAccounts(validatorMeta(cfg.erValidator)).rpc();
  await until('trade on the rollup', 30_000, () => er.getAccountInfo(trade));
  return { trade, price: (await baseProgram.account.desk.fetch(T.desk)).markets[o.market]! };
}
const start = (p: Keypair, trade: PublicKey, price: PublicKey) => sendEr(programFor(p, true).methods.startTrade().accountsPartial({ signer: p.publicKey, trade, price }), p);
async function settle(trade: PublicKey, price: PublicKey) {
  for (let i = 0; ; i++) {
    await sleep(2000);
    if ((await base.getAccountInfo(trade, 'confirmed'))?.owner.equals(programId)) break;
    const t = erProgram.coder.accounts.decode('gameTrade', (await er.getAccountInfo(trade))!.data);
    if (t.status === 1 && Date.now() / 1000 >= t.startTs.toNumber() + t.lenSecs) {
      await sendEr(erProgram.methods.checkTrade().accountsPartial({ payer: sponsor.publicKey, trade, price })).catch((e) => { if (!/WrongStatus/.test(String(e))) throw e; });
    }
    assert.ok(i < 400, 'the trade finishes after its bell');
  }
  await waitHome(trade);
  await until('settled', 60_000, async () => (await baseProgram.account.gameTrade.fetch(trade)).status === 3 || null);
}
async function hedgeState(trade: PublicKey, want: string[], ms = 90_000) {
  return until(`hedger: ${want.join('/')}`, ms, async () => { const h = await hedge(trade); return want.includes(h.state) ? h : null; });
}

describe('every route, end to end on the cluster', () => {
  test('hedger is up', async () => {
    const s = await (await fetch(`${HEDGER}/status`)).json();
    console.log(`  hedger: ${s.mode}, setupRequired=${s.setupRequired}, simulateAs=${s.simulateAs}`);
    assert.equal(s.setupRequired, null);
  });

  test('a 10x SOL long perp -> Phoenix SOL-PERP, opened when the trade goes live, closed when it settles', async () => {
    const p = await newPlayer();
    const { trade, price } = await open(p, { kind: 0, market: mkt('SOL'), side: 1, lev: 10, secs: 20 });
    await start(p, trade, price);
    const h = await hedgeState(trade, ['open', 'closed', 'failed']);
    console.log(`  ${h.venue}: ${h.state} ${h.side} ${h.lots} lots ${h.symbol} @ ${h.open?.entryPrice}`);
    assert.equal(h.venue, 'phoenix-perp'); assert.equal(h.symbol, 'SOL'); assert.equal(h.side, 'long'); assert.ok(h.open.ok);
    await settle(trade, price);
    const c = await hedgeState(trade, ['closed', 'failed']);
    console.log(`  closed: ${c.close?.ok} reduceOnly=${c.close?.reduceOnly} pnl ${c.pnlUsd}`);
    assert.equal(c.state, 'closed');
  });

  test('a 5x WIF long perp (no Phoenix market) -> Jupiter spot buy, sold back when it settles', async () => {
    const p = await newPlayer();
    const { trade, price } = await open(p, { kind: 0, market: mkt('WIF'), side: 1, lev: 5, secs: 20 });
    await start(p, trade, price);
    const h = await hedgeState(trade, ['open', 'closed', 'failed']);
    console.log(`  ${h.venue}: ${h.state} buy ${h.notionalUsd} USD of ${h.symbol} (${h.mint})`);
    assert.equal(h.venue, 'jupiter-spot'); assert.ok(h.open.ok);
    await settle(trade, price);
    const c = await hedgeState(trade, ['closed', 'failed']);
    console.log(`  closed: ${c.close?.ok} pnl ${c.pnlUsd}`);
    assert.equal(c.state, 'closed');
  });

  test('a WIF short -> Pacifica perps; a BTC inside-the-band call -> a dynamic delta hedge on Phoenix', async () => {
    const p = await newPlayer();
    const a = await open(p, { kind: 0, market: mkt('WIF'), side: 2, lev: 5, secs: 20 });
    await start(p, a.trade, a.price);
    const b = await open(p, { kind: 2, market: mkt('BTC'), side: 1, band: 5, secs: 60 });
    await start(p, b.trade, b.price);
    const ha = await hedgeState(a.trade, ['open', 'closed', 'failed']); const hb = await hedgeState(b.trade, ['open', 'closed', 'failed']);
    console.log(`  WIF short: ${ha.venue} ${ha.state} ${ha.side} ${ha.amount} ${ha.symbol} @ ${ha.open?.entryPrice} (${ha.open?.as ?? ''})`);
    console.log(`  BTC inside: ${hb.venue} ${hb.state} payout ${hb.payoutUsd} cap ${hb.capUsd}`);
    assert.equal(ha.venue, 'pacifica-perp'); assert.ok(ha.open.ok);
    assert.equal(hb.venue, 'phoenix-delta'); assert.ok(hb.open.ok);
    await settle(a.trade, a.price); await settle(b.trade, b.price);
    const ca = await hedgeState(a.trade, ['closed', 'failed']); const cb = await hedgeState(b.trade, ['closed', 'failed']);
    console.log(`  WIF short closed: ${ca.close?.ok} exit ${ca.close?.exitPrice} pnl ${ca.pnlUsd}`);
    console.log(`  BTC inside closed: ${cb.state}, ${cb.rebalances?.length ?? 0} rebalances: ${(cb.rebalances ?? []).map((r: any) => `${r.fromLots}->${r.toLots} (${r.targetUsd} USD, ${r.ok ? 'ok' : 'failed'})`).join(', ')}`);
    assert.equal(ca.state, 'closed'); assert.equal(cb.state, 'closed');
    assert.ok((cb.rebalances ?? []).every((r: any) => r.ok), 'every rebalance order simulated OK');
  });

  test('a 5-minute "BTC ends above its start" yes, started on the Up/Down window -> Jupiter Prediction "Up"', { timeout: 15 * 60_000 }, async () => {
    const p = await newPlayer();
    // start exactly on the next 5-minute boundary, when the next Up/Down round opens. Open the trade only about a minute
    // before it: the crank cancels a trade that isn't started within 120 s of opening (crank.ts TRADE_SETUP_SECS).
    let next = Math.ceil(Date.now() / 300_000) * 300_000;
    if (next - Date.now() < 75_000) next += 300_000;
    console.log(`  waiting ${Math.round((next - Date.now()) / 1000)} s for the ${new Date(next).toISOString()} window`);
    await sleep(Math.max(0, next - Date.now() - 60_000));
    const { trade, price } = await open(p, { kind: 1, market: mkt('BTC'), side: 1, secs: 300 });
    await sleep(Math.max(0, next - Date.now()) + 3000);
    await start(p, trade, price);
    const h = await hedgeState(trade, ['open', 'failed', 'skipped'], 120_000);
    console.log(`  ${h.venue}: ${h.state} ${h.prediction?.outcome} ${h.prediction?.shares} shares in "${h.symbol}" deposit ${h.prediction?.depositUsd} USDC ${h.reason ?? ''} ${JSON.stringify(h.open?.err ?? '')}`);
    assert.equal(h.venue, 'jupiter-prediction');
    assert.ok(h.open.ok);
    await settle(trade, price);
  });
});
