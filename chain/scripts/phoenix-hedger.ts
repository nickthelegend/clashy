// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * The Phoenix hedger: every Clashy game trade gets a real position on Phoenix's perps order book (Solana mainnet).
 *
 * The house desk is the player's counterparty. When a game trade goes live, the hedger opens the player's side on
 * Phoenix (sized by scripts/phoenix/hedge.ts: stake x leverage for a perp, the delta for a yes/no call), so the round's
 * P&L comes from a real market and the desk stays flat. When the trade finishes, settles or is cancelled, the hedger
 * closes that exact size reduce-only. Every step is written to the journal (.phoenix/hedges.json) and served on
 * GET /status and GET /hedge/<trade> for the app's real-trade strip.
 *
 * Modes (CLASHY_PHOENIX_MODE):
 *   live      sends real orders, signed by CLASHY_PHOENIX_TRADER (a registered Phoenix trader with USDC collateral).
 *             Refuses to start a hedge ("Setup required: ...") until that trader exists, is registered and funded.
 *             Mainnet only (the game trades must be on mainnet too: a devnet stake can't back a mainnet position).
 *   simulate  (default) builds the same orders and runs them through simulateTransaction on mainnet with signature
 *             checks off, as a public Phoenix trader picked from Phoenix's latest fills (nothing is signed or sent).
 *             This is how devnet rounds show their Phoenix order before real money exists.
 *
 *   CLASHY_PHOENIX_RPC   a mainnet RPC (required; Phoenix doesn't exist on devnet or a fork)
 *   CLASHY_PHOENIX_MAX_USD   cap on one hedge's notional (default 250)
 *   CLASHY_PHOENIX_PORT  status server port (default 8792), CLASHY_PHOENIX_BIND (default 127.0.0.1)
 *
 *   npx tsx scripts/phoenix-hedger.ts [--once]
 */
import http from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { IS_FORK, IS_MAINNET, baseProgram, erProgram, loadKeypair, sleep } from '../tests/common.ts';
import * as phx from './phoenix/venue.ts';
import { STATUS, hedgeFor, type DeskMarket } from './phoenix/hedge.ts';

const MODE = (process.env.CLASHY_PHOENIX_MODE ?? 'simulate') as 'live' | 'simulate';
const MAX_USD = Number(process.env.CLASHY_PHOENIX_MAX_USD ?? 250);
const PORT = Number(process.env.CLASHY_PHOENIX_PORT ?? 8792);
const JOURNAL = new URL('../.phoenix/hedges.json', import.meta.url);
const DESK = JSON.parse(readFileSync(new URL('../markets.json', import.meta.url), 'utf8')).markets as DeskMarket[];
const deskPda = PublicKey.findProgramAddressSync([Buffer.from('desk')], baseProgram.programId)[0];

type Entry = {
  trade: string; player: string; game: number; kind: number; market: string; at: string;
  state: 'skipped' | 'open' | 'closed' | 'failed' | 'waiting';
  reason?: string; symbol?: string; side?: 'long' | 'short'; notionalUsd?: number; lots?: string; baseUnits?: number; approx?: boolean; basis?: string;
  open?: { sig?: string; simulated?: boolean; ok: boolean; entryPrice?: number; feeUsd?: number; slot?: number; units?: number | null; err?: unknown; as?: string };
  close?: { sig?: string; simulated?: boolean; ok: boolean; reduceOnly?: boolean; exitPrice?: number; feeUsd?: number; slot?: number; units?: number | null; err?: unknown; as?: string };
  pnlUsd?: number;
};
const journal: Record<string, Entry> = existsSync(JOURNAL) ? JSON.parse(readFileSync(JOURNAL, 'utf8')) : {};
function save() {
  mkdirSync(new URL('../.phoenix/', import.meta.url), { recursive: true });
  const tmp = new URL('../.phoenix/hedges.json.tmp', import.meta.url);
  writeFileSync(tmp, JSON.stringify(journal, null, 2) + '\n');
  renameSync(tmp, JOURNAL);
}

const state = { mode: MODE, rpc: null as string | null, trader: null as string | null, registered: false, collateralUsd: 0,
  setupRequired: null as string | null, simulateAs: null as string | null, checkedAt: null as string | null, lastError: null as string | null };

let conn: Connection | null = null;
let trader: Keypair | null = null;

async function setup() {
  const rpc = process.env.CLASHY_PHOENIX_RPC;
  if (!rpc) { state.setupRequired = 'CLASHY_PHOENIX_RPC (a Solana mainnet RPC; Phoenix runs on mainnet only)'; return; }
  conn = new Connection(rpc, 'confirmed');
  if ((await conn.getGenesisHash()) !== phx.MAINNET_GENESIS) { state.setupRequired = 'CLASHY_PHOENIX_RPC is not a mainnet RPC'; conn = null; return; }
  state.rpc = new URL(rpc).host;
  const ex = await phx.exchange();
  if (!ex.active) { state.setupRequired = 'Phoenix reports its exchange inactive'; return; }
  if (MODE === 'live') {
    if (!IS_MAINNET || IS_FORK) { state.setupRequired = 'live hedging needs Clashy on mainnet (a devnet or fork stake cannot back a mainnet position)'; return; }
    const f = process.env.CLASHY_PHOENIX_TRADER;
    if (!f || !existsSync(f)) { state.setupRequired = 'CLASHY_PHOENIX_TRADER (the keypair file of the Phoenix trader the house hedges with)'; return; }
    trader = loadKeypair(f);
    state.trader = trader.publicKey.toBase58();
    const st = await phx.traderStatus(state.trader);
    state.registered = st.registered; state.collateralUsd = st.collateralUsd;
    if (!st.registered) { state.setupRequired = `Phoenix trader ${state.trader} is not registered (scripts/phoenix-sim.ts --register-as prints the steps)`; return; }
    if (st.collateralUsd < 10) { state.setupRequired = `Phoenix trader ${state.trader} holds ${st.collateralUsd.toFixed(2)} USD of collateral; deposit USDC first`; return; }
  } else {
    state.simulateAs = process.env.CLASHY_PHOENIX_SIM_AS ?? await pickActor();
    if (!state.simulateAs) { state.setupRequired = 'no public Phoenix trader with collateral found in the latest fills to simulate as; set CLASHY_PHOENIX_SIM_AS'; return; }
  }
  state.setupRequired = null;
}

/** A public mainnet Phoenix trader with collateral and no open position (simulation actor only; never signs). */
async function pickActor(): Promise<string | null> {
  const seen = new Set<string>();
  for (const mkt of ['SOL', 'BTC', 'ETH']) {
    for (const sig of await phx.recentFillSignatures(mkt, 20).catch(() => [] as string[])) {
      const tx = await conn!.getTransaction(sig, { maxSupportedTransactionVersion: 0 }).catch(() => null);
      await sleep(150);
      if (!tx) continue;
      const m = tx.transaction.message;
      for (const k of m.staticAccountKeys.slice(0, m.header.numRequiredSignatures)) {
        const a = k.toBase58();
        if (seen.has(a)) continue;
        seen.add(a);
        const st = await phx.traderStatus(a).catch(() => null);
        await sleep(150);
        if (st?.registered && st.collateralUsd >= 500 && st.positions.length === 0) return a;
      }
    }
  }
  return null;
}

async function send(instructions: Awaited<ReturnType<typeof phx.marketOrder>>['instruction'][]) {
  const payer = MODE === 'live' ? trader!.publicKey : new PublicKey(state.simulateAs!);
  const { tx, latest } = await phx.transaction(conn!, payer, instructions, { cuLimit: 1_400_000 });
  if (MODE === 'simulate') {
    const s = await phx.simulate(conn!, tx);
    return { simulated: true, ok: s.ok, err: s.err, units: s.unitsConsumed, slot: s.slot, as: state.simulateAs! };
  }
  tx.sign([trader!]);
  const sig = await conn!.sendTransaction(tx, { maxRetries: 3 });
  const r = await conn!.confirmTransaction({ signature: sig, ...latest }, 'confirmed');
  return { simulated: false, ok: !r.value.err, err: r.value.err, sig, slot: undefined, units: null };
}

/** Every game trade on Solana and on the rollup (a delegated trade lives on the rollup until it goes home). */
async function trades() {
  const out = new Map<string, any>();
  for (const prog of [baseProgram, erProgram]) {
    for (const t of await (prog.account as any).gameTrade.all().catch(() => [])) out.set(t.publicKey.toBase58(), t.account);
  }
  return out;
}

async function tick() {
  if (state.setupRequired || !conn) { await setup().catch((e) => { state.setupRequired = `setup failed: ${e.message}`; }); }
  state.checkedAt = new Date().toISOString();
  const all = await trades();
  const desk: any = await (baseProgram.account as any).desk.fetchNullable(deskPda).catch(() => null);
  const rows = await phx.perpMarkets();
  for (const [key, t] of all) {
    const done = [STATUS.FINISHED, STATUS.SETTLED, STATUS.CANCELLED].includes(t.status);
    const e = journal[key];
    if (!e) {
      if (done) continue; // finished before the hedger saw it
      if (t.status !== STATUS.LIVE) continue; // hedge from the entry (start_trade), not from the open
      const base: Entry = { trade: key, player: t.player.toBase58(), game: t.game, kind: t.kind, market: DESK[t.market]?.sym ?? String(t.market), at: new Date().toISOString(), state: 'waiting' };
      const h = hedgeFor({ kind: t.kind, side: t.side, lev: t.lev, stake: Number(t.stake), multBps: t.multBps, offsetBps: t.offsetBps, lenSecs: t.lenSecs, market: t.market },
        DESK, rows, desk?.volBps?.[t.market], MAX_USD);
      if (!h.hedge) { journal[key] = { ...base, state: 'skipped', reason: h.reason }; save(); continue; }
      if (state.setupRequired) { journal[key] = { ...base, state: 'waiting', reason: `Setup required: ${state.setupRequired}`, symbol: h.symbol, side: h.side, notionalUsd: h.notionalUsd }; save(); continue; }
      try {
        const { lots } = await phx.lotsFor(h.symbol, h.notionalUsd);
        if (lots <= 0n) { journal[key] = { ...base, state: 'skipped', reason: `${h.notionalUsd.toFixed(2)} USD is below one Phoenix ${h.symbol} lot`, symbol: h.symbol }; save(); continue; }
        const o = await phx.marketOrder({ authority: MODE === 'live' ? trader!.publicKey.toBase58() : state.simulateAs!, market: h.symbol, side: h.side, lots });
        const r = await send([o.instruction]);
        journal[key] = { ...base, state: r.ok ? 'open' : 'failed', symbol: h.symbol, side: h.side, notionalUsd: o.notionalUsd, lots: o.lots, baseUnits: o.baseUnits, approx: h.approx, basis: h.basis,
          open: { ...r, entryPrice: o.entryPrice, feeUsd: o.takerFeeUsd } };
      } catch (err: any) { journal[key] = { ...base, state: 'failed', reason: err.message.slice(0, 300) }; }
      save();
      console.log(`[phoenix] ${journal[key].state} ${key.slice(0, 6)} ${journal[key].symbol ?? ''} ${journal[key].side ?? ''} ${journal[key].lots ?? ''} ${journal[key].reason ?? ''}`);
    } else if (e.state === 'open' && (done || !all.has(key))) {
      try {
        const close = e.side === 'long' ? 'short' : 'long';
        const authority = MODE === 'live' ? trader!.publicKey.toBase58() : e.open!.as!;
        const c = await phx.marketOrder({ authority, market: e.symbol!, side: close, lots: BigInt(e.lots!), reduceOnly: MODE === 'live' });
        let instructions = [c.instruction];
        let reduceOnly = MODE === 'live';
        if (MODE === 'simulate') {
          // nothing was really opened, so the close is proven as open + close in one simulated transaction. It is
          // reduce-only when the stand-in trader is flat or on the hedge's side in this market; otherwise Phoenix would
          // refuse a reduce-only order that adds to that trader's own position (0x600c), so it is a plain market order.
          const pos = (await phx.traderStatus(authority)).positions.find((p) => p.market === e.symbol)?.baseLots ?? 0n;
          reduceOnly = e.side === 'long' ? pos >= 0n : pos <= 0n;
          const o = await phx.marketOrder({ authority, market: e.symbol!, side: e.side!, lots: BigInt(e.lots!) });
          const rc = await phx.marketOrder({ authority, market: e.symbol!, side: close, lots: BigInt(e.lots!), reduceOnly });
          instructions = [o.instruction, rc.instruction];
        }
        const r = await send(instructions);
        const dir = e.side === 'long' ? 1 : -1;
        e.close = { ...r, exitPrice: c.entryPrice, feeUsd: c.takerFeeUsd, reduceOnly };
        // realized on the book: direction x (exit fill - entry fill) x size, less both taker fees
        e.pnlUsd = dir * (c.entryPrice - e.open!.entryPrice!) * e.baseUnits! - (e.open!.feeUsd ?? 0) - c.takerFeeUsd;
        e.state = r.ok ? 'closed' : 'failed';
      } catch (err: any) { e.state = 'failed'; e.reason = `close: ${err.message.slice(0, 300)}`; }
      save();
      console.log(`[phoenix] ${e.state} ${key.slice(0, 6)} ${e.symbol} pnl ${e.pnlUsd?.toFixed(4)}`);
    }
  }
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('content-type', 'application/json');
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname === '/status') {
    const list = Object.values(journal).sort((a, b) => b.at.localeCompare(a.at));
    return res.end(JSON.stringify({ ...state, hedges: list.length, open: list.filter((x) => x.state === 'open').length, recent: list.slice(0, 25) }));
  }
  const m = url.pathname.match(/^\/hedge\/([1-9A-HJ-NP-Za-km-z]{32,44})$/);
  if (m) return res.end(JSON.stringify(journal[m[1]] ?? { trade: m[1], state: 'unknown', setupRequired: state.setupRequired }));
  res.statusCode = 404; res.end('{"error":"not found"}');
});

if (process.argv.includes('--once')) {
  await setup(); await tick();
  console.log(JSON.stringify({ ...state, hedges: Object.keys(journal).length }, null, 2));
  process.exit(0);
}
server.listen(PORT, process.env.CLASHY_PHOENIX_BIND ?? '127.0.0.1', () => console.log(`[phoenix] ${MODE} hedger on :${PORT}`));
await setup().catch((e) => { state.setupRequired = `setup failed: ${e.message}`; });
console.log(`[phoenix] ${state.setupRequired ? `Setup required: ${state.setupRequired}` : `ready (${MODE}${state.simulateAs ? ` as ${state.simulateAs}` : ''})`}`);
for (;;) {
  try { await tick(); state.lastError = null; } catch (e: any) { state.lastError = e.message; console.error('[phoenix] tick failed:', e.message); }
  await sleep(3000);
}
