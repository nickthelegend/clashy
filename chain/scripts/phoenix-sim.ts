// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * Phoenix dry run with no money: every transaction the house hedge needs, run through simulateTransaction on Solana
 * mainnet with signature checks off (Phoenix can't run on a local fork: "Global configuration must be active").
 * Nothing is signed or sent.
 *
 *   1. register the house trader (Phoenix's no-referral onboarding)
 *   2. deposit 50 USDC of collateral
 *   3. for real game-trade shapes from Clashy's catalog (perps on crypto, a stock, gold and a meme; a yes/no call; an
 *      "inside" call): size the hedge with scripts/phoenix/hedge.ts, then open it and close it reduce-only in one
 *      transaction on the live book
 *   4. withdraw the collateral
 *
 * A wallet that doesn't exist yet can't be simulated past step 1 (no SOL, no USDC, no Phoenix account), so each step
 * runs as a PUBLIC mainnet address already in the state it needs, picked live from Phoenix's own fills and named in the
 * output. Nothing is signed for them.
 *
 *   CLASHY_PHOENIX_RPC=<mainnet RPC> npx tsx scripts/phoenix-sim.ts   -> ../docs/proof/phoenix-sim.json
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Connection, PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import * as phx from './phoenix/venue.ts';
import { KIND, SIDE, hedgeFor, type DeskMarket } from './phoenix/hedge.ts';

const rpc = process.env.CLASHY_PHOENIX_RPC;
if (!rpc) throw new Error('Setup required: CLASHY_PHOENIX_RPC (a Solana mainnet RPC)');
const conn = new Connection(rpc, 'confirmed');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const USDC = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const DESK = JSON.parse(readFileSync(new URL('../markets.json', import.meta.url), 'utf8')).markets as DeskMarket[];
const idx = (sym: string) => DESK.findIndex((m) => m.sym === sym);

const out: any = { kind: 'Phoenix mainnet simulation of the Clashy house hedge (sigVerify off; nothing signed or sent)',
  rpc: new URL(rpc).host, genesis: await conn.getGenesisHash(), started: new Date().toISOString(), program: phx.PROGRAM.toBase58(), actors: {}, steps: [] };
if (out.genesis !== phx.MAINNET_GENESIS) throw new Error('needs a mainnet RPC');
out.exchange = await phx.exchange();
const rows = await phx.perpMarkets();

// public actors: CLASHY_PHOENIX_ACTORS (comma list) first, then signers of Phoenix's latest fills (one RPC read per
// fill, paced, because RPC proxies rate-limit getTransaction)
const seen: string[] = (process.env.CLASHY_PHOENIX_ACTORS ?? '').split(',').map((x) => x.trim()).filter(Boolean);
async function moreActors(focus?: string) {
  for (const mkt of focus ? [focus] : ['SOL', 'BTC', 'ETH', 'FARTCOIN', 'HYPE']) {
    for (const sig of await phx.recentFillSignatures(mkt, focus ? 20 : 8)) {
      const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0 }).catch(() => null);
      await sleep(700);
      if (!tx) continue;
      const m = tx.transaction.message;
      for (const k of m.staticAccountKeys.slice(0, m.header.numRequiredSignatures)) if (!seen.includes(k.toBase58())) seen.push(k.toBase58());
    }
    if (!focus && seen.length >= 60) break;
  }
}
const usdcOf = async (o: string) => {
  const b = await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC, new PublicKey(o), true)).catch(() => null);
  return b ? Number(b.value.uiAmount) : 0;
};
let registerActor: any = null, depositActor: any = null, tradeActor: any = null;
// traders that can carry a hedge: a reduce-only close only reduces what the hedge opened when the trader is flat or on
// the hedge's side in that market (Phoenix refuses a reduce-only order that would add exposure, 0x600c)
const pool: { address: string; collateralUsd: number; positions: Map<string, bigint> }[] = [];
const checked = new Set<string>();
async function scan(round: number, focus?: string) {
  if (round >= 1) await moreActors(focus);
  for (const a of seen) {
  if (checked.has(a)) continue;
  checked.add(a);
  const st = await phx.traderStatus(a).catch(() => null); await sleep(200);
  if (!st) continue;
  const sol = (await conn.getBalance(new PublicKey(a))) / 1e9; await sleep(150);
  if (!st.registered && sol > 0.05 && !registerActor) registerActor = { address: a, sol, why: 'has SOL, no Phoenix trader yet' };
  if (st.registered && st.collateralUsd >= 50 && sol >= 0.01) { pool.push({ address: a, collateralUsd: st.collateralUsd, positions: new Map(st.positions.map((p) => [p.market, p.baseLots])) }); if (!tradeActor) tradeActor = { address: a, collateralUsd: st.collateralUsd, why: 'registered, holds collateral' }; }
  if (st.registered && !depositActor) { const u = await usdcOf(a); await sleep(150); if (u >= 50) depositActor = { address: a, usdcInWallet: u, why: 'registered, holds USDC in its wallet' }; }
  }
}
await scan(0);
if (!(registerActor && depositActor && tradeActor)) await scan(1);
let scanned = 1;
const focused = new Set<string>();
async function hedgeActor(symbol: string, side: 'long' | 'short', notionalUsd: number, skip: Set<string> = new Set()) {
  const fits = (p: (typeof pool)[number]) => { const pos = p.positions.get(symbol) ?? 0n; return (side === 'long' ? pos >= 0n : pos <= 0n) && p.collateralUsd >= Math.max(50, notionalUsd); };
  const best = () => pool.filter((p) => fits(p) && !skip.has(p.address)).sort((x, y) => y.collateralUsd - x.collateralUsd)[0];
  let a = best();
  while (!a && scanned < 2) { scanned++; await scan(scanned); a = best(); } // one extra paced scan at most
  if (a) return { address: a.address, reduceOnly: true, why: `registered, ${a.collateralUsd.toFixed(0)} USD collateral, ${symbol} position ${(a.positions.get(symbol) ?? 0n).toString()} lots (flat or on the hedge's side)` };
  // every trader found holds the other side here: the hedge's open still fills on the live book, and the close is sent
  // WITHOUT the reduce-only flag (a reduce-only close would add to that trader's own position and Phoenix refuses it,
  // 0x600c). The reduce-only close itself is proven on the other markets in this file.
  const b = pool.filter((p) => p.collateralUsd >= Math.max(50, notionalUsd) && !skip.has(p.address)).sort((x, y) => y.collateralUsd - x.collateralUsd)[0];
  return b ? { address: b.address, reduceOnly: false, why: `registered, ${b.collateralUsd.toFixed(0)} USD collateral, holds the opposite ${symbol} position (${(b.positions.get(symbol) ?? 0n).toString()} lots), so the close is a plain market order` } : null;
}
out.actors = { register: registerActor, deposit: depositActor, trade: tradeActor };
console.log('actors', JSON.stringify(out.actors));

/** Written after every step, so a run that is stopped part-way still leaves its finished steps (marked partial). */
function flush(final = false) {
  const steps = out.steps.filter((x: any) => !x.skipped);
  out.summary = { simulated: steps.length, passed: steps.filter((x: any) => x.ok).length, skippedByDesign: out.steps.filter((x: any) => x.skipped).length, partial: !final };
  mkdirSync(new URL('../../docs/proof/', import.meta.url), { recursive: true });
  writeFileSync(new URL('../../docs/proof/phoenix-sim.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
}
async function step(name: string, actor: any, build: (a: string) => Promise<{ instructions: any[]; budget?: boolean; meta?: any }>) {
  const row: any = { step: name, actor: actor?.address ?? null };
  try {
    if (!actor) throw new Error('no public mainnet trader in the needed state was found (seeded list + latest fills); rerun later');
    const b = await build(actor.address);
    const { tx, microLamports } = await phx.transaction(conn, new PublicKey(actor.address), b.instructions, { cuLimit: 1_400_000, budget: b.budget });
    const s = await phx.simulate(conn, tx);
    Object.assign(row, b.meta ?? {}, { ok: s.ok, err: s.err, unitsConsumed: s.unitsConsumed, microLamports, slot: s.slot,
      programs: [...new Set(b.instructions.map((i) => i.programId.toBase58()))], logTail: s.logs.slice(-6) });
  } catch (e: any) { Object.assign(row, { ok: false, error: String(e.message).slice(0, 400) }); }
  out.steps.push(row);
  flush();
  console.log(row.ok ? 'PASS' : row.skipped ? 'SKIP' : 'FAIL', name, row.unitsConsumed ?? '', row.err ? JSON.stringify(row.err) : row.error ?? '');
  await sleep(400);
  return row;
}

await step('register the house trader (build-register-ixs, no referral)', registerActor, async (a) => {
  const r = await phx.buildRegister(a, 32);
  return { instructions: r.instructions, budget: false, meta: { traderPda: r.traderPda } };
});
await step('deposit 50 USDC of collateral (Ember USDC -> Phoenix collateral)', depositActor, async (a) => ({ instructions: await phx.depositInstructions(a, 50), meta: { usd: 50 } }));

// real game-trade shapes (stake in USDC, as the app opens them; docs/GAME-TRADES.md)
const vol = { SOL: 9, BTC: 6, ETH: 8, NVDA: 7, FARTCOIN: 25, XAU: 3, BONK: 20 } as Record<string, number>; // 60-second sigma, bps (Coinbase 1m candles, desk-setup.ts)
const shapes = [
  { label: 'Coin Clash: SOL perp long 10x, 5 USDC', sym: 'SOL', kind: KIND.PERP, side: SIDE.LONG, lev: 10, stake: 5 },
  { label: 'BTC perp short 5x, 5 USDC', sym: 'BTC', kind: KIND.PERP, side: SIDE.SHORT, lev: 5, stake: 5 },
  { label: 'ETH perp long 25x, 2 USDC', sym: 'ETH', kind: KIND.PERP, side: SIDE.LONG, lev: 25, stake: 2 },
  { label: 'NVDA perp long 3x, 10 USDC (a stock perp)', sym: 'NVDA', kind: KIND.PERP, side: SIDE.LONG, lev: 3, stake: 10 },
  { label: 'Gold (XAU -> Phoenix GOLD) perp short 10x, 5 USDC', sym: 'XAU', kind: KIND.PERP, side: SIDE.SHORT, lev: 10, stake: 5 },
  { label: 'FARTCOIN perp short 5x, 5 USDC (a meme)', sym: 'FARTCOIN', kind: KIND.PERP, side: SIDE.SHORT, lev: 5, stake: 5 },
  { label: 'BONK (-> Phoenix kBONK) perp long 5x, 5 USDC', sym: 'BONK', kind: KIND.PERP, side: SIDE.LONG, lev: 5, stake: 5 },
  { label: 'Tap Grid: "SOL ends above +0.05% in 60 s" yes, 5 USDC at 2.1x', sym: 'SOL', kind: KIND.ABOVE, side: SIDE.LONG, lev: 1, stake: 5, multBps: 21000, offsetBps: 5 },
  { label: 'Draw the Line: "BTC ends inside +/-0.1%" yes, 5 USDC', sym: 'BTC', kind: KIND.INSIDE, side: SIDE.LONG, lev: 1, stake: 5, multBps: 19000 },
];
out.hedges = [];
for (const s of shapes) {
  const t = { kind: s.kind, side: s.side, lev: s.lev, stake: s.stake * 1e6, multBps: (s as any).multBps ?? 0, offsetBps: (s as any).offsetBps ?? 0, lenSecs: 60, market: idx(s.sym) };
  const h = hedgeFor(t, DESK, rows as any, vol[s.sym], 250);
  if (!h.hedge) {
    out.steps.push({ step: `hedge: ${s.label}`, ok: true, skipped: true, reason: h.reason });
    out.hedges.push({ label: s.label, hedged: false, reason: h.reason });
    console.log('SKIP', s.label, '-', h.reason);
    continue;
  }
  const { lots } = await phx.lotsFor(h.symbol, h.notionalUsd);
  // a public trader's own margin can refuse the extra size; try up to 3 different compatible traders
  const tried = new Set<string>();
  let row: any;
  for (let attempt = 0; attempt < 3; attempt++) {
    const actor = await hedgeActor(h.symbol, h.side, h.notionalUsd, tried);
    if (actor) tried.add(actor.address);
    row = await step(`hedge: ${s.label} -> Phoenix ${h.symbol} ${h.side}, open + ${actor?.reduceOnly === false ? 'plain (not reduce-only) ' : 'reduce-only '}close in one transaction`, actor, async (a) => {
      if (lots <= 0n) throw new Error(`${h.notionalUsd.toFixed(2)} USD is below one ${h.symbol} lot`);
      const o = await phx.marketOrder({ authority: a, market: h.symbol, side: h.side, lots });
      const c = await phx.marketOrder({ authority: a, market: h.symbol, side: h.side === 'long' ? 'short' : 'long', lots, reduceOnly: actor?.reduceOnly !== false });
      return { instructions: [o.instruction, c.instruction], meta: { symbol: h.symbol, side: h.side, approx: h.approx, basis: h.basis, lots: o.lots,
        baseUnits: o.baseUnits, notionalUsd: +o.notionalUsd.toFixed(4), entryFill: o.entryPrice, exitFill: c.entryPrice,
        roundTripFeesUsd: +(o.takerFeeUsd + c.takerFeeUsd).toFixed(6), stakeUsd: s.stake, closeReduceOnly: c.reduceOnly, actorWhy: actor?.why } };
    });
    if (row.ok || !actor) break;
    out.steps.pop(); (out.retries ??= []).push({ hedge: s.label, actor: actor.address, err: row.err ?? row.error });
  }
  out.hedges.push({ label: s.label, hedged: row.ok, symbol: h.symbol, side: h.side, lots: lots.toString(), notionalUsd: row.notionalUsd, basis: h.basis, ok: row.ok });
}
// a withdrawal needs free collateral and no queued withdrawal: try the pool's traders, fewest positions first
for (const p of [...pool].sort((x, y) => x.positions.size - y.positions.size).slice(0, 4)) {
  const r = await step('withdraw 50 USDC (Phoenix collateral -> Ember -> USDC)', { address: p.address }, async (a) => ({ instructions: await phx.withdrawInstructions(a, 50), meta: { usd: 50, actorPositions: p.positions.size, actorCollateralUsd: Math.round(p.collateralUsd) } }));
  if (r.ok) break;
  out.steps.pop(); (out.withdrawAttempts ??= []).push({ actor: p.address, err: r.err ?? r.error });
}
if (!out.steps.some((s: any) => s.step.startsWith('withdraw') )) out.steps.push({ step: 'withdraw 50 USDC (Phoenix collateral -> Ember -> USDC)', ok: false, error: 'every candidate trader refused (see withdrawAttempts)' });

out.finished = new Date().toISOString();
flush(true);
console.log(`${out.summary.passed}/${out.summary.simulated} simulated OK, ${out.summary.skippedByDesign} skipped by design -> docs/proof/phoenix-sim.json`);
