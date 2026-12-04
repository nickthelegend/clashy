// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * The venue hedger routes game trades on Solana mainnet, using Phoenix as the default perp venue.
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
import { pathToFileURL } from 'node:url';
import { resolve, sep } from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js';
import { IS_LOCAL, IS_FORK, IS_MAINNET, baseProgram, erProgram, loadKeypair, sleep } from '../tests/common.ts';
import * as phx from './phoenix/venue.ts';
import bs58 from 'bs58';
import { buildGameLeg, legPosition } from './phoenix/game-leg.ts';
import * as perps from './venues/jupiter-perps.ts';
import * as jup from './venues/jupiter.ts';
import * as pac from './venues/pacifica.ts';
import { STATUS, type DeskMarket } from './phoenix/hedge.ts';
import { insideDelta, routeWithBook, type PredictionRound, type Route } from './venues/route.ts';

const MODE = (process.env.CLASHY_PHOENIX_MODE ?? 'simulate') as 'live' | 'simulate';
if (MODE !== 'simulate' && MODE !== 'live') throw new Error('CLASHY_PHOENIX_MODE must be simulate or live');
const MAX_USD = Number(process.env.CLASHY_PHOENIX_MAX_USD ?? 250);
const PORT = Number(process.env.CLASHY_PHOENIX_PORT ?? 8792);
const gameFork = process.env.CLASHY_PHOENIX_GAME_FORK === '1' ? new Connection('http://127.0.0.1:8960', 'confirmed') : null;
const forkDir = process.env.PHOENIX_FORK_DIR;
const captureWallet = gameFork ? process.env.CLASHY_CAPTURE_WALLET : undefined;
if (gameFork && (!IS_LOCAL || MODE !== 'live' || !forkDir)) throw new Error('A game fork needs the local desk and its temporary rehearsal directory');
const journalDir = gameFork ? pathToFileURL(resolve(forkDir!) + sep) : new URL('../.phoenix/', import.meta.url);
const JOURNAL = new URL('hedges.json', journalDir);
const DESK = JSON.parse(readFileSync(new URL('../markets.json', import.meta.url), 'utf8')).markets as DeskMarket[];
const deskPda = PublicKey.findProgramAddressSync([Buffer.from('desk')], baseProgram.programId)[0];
const SPOT_MINTS = JSON.parse(readFileSync(new URL('../venues.json', import.meta.url), 'utf8')).spotMints as Record<string, string>;
// simulate mode: a public wallet holding USDC stands in for the house on Jupiter (spot buys, prediction orders)
const USDC_SIM_AS = process.env.CLASHY_USDC_SIM_AS ?? '1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba';
let roundsCache: { at: number; rounds: PredictionRound[] } = { at: 0, rounds: [] };
let pacCache: { at: number; markets: pac.PacificaMarket[] } = { at: 0, markets: [] };
async function pacificaMarkets() {
  if (Date.now() - pacCache.at > 300_000) pacCache = { at: Date.now(), markets: await pac.markets().catch(() => pacCache.markets) };
  return pacCache.markets;
}
// live Pacifica orders: a wallet that has made its first deposit on Pacifica (CLASHY_PACIFICA_TRADER keypair file)
const pacTrader = process.env.CLASHY_PACIFICA_TRADER && existsSync(process.env.CLASHY_PACIFICA_TRADER) ? loadKeypair(process.env.CLASHY_PACIFICA_TRADER) : null;
const RAW_EXPO = Object.fromEntries(DESK.map((m: any, i: number) => [i, m.expo ?? -6]));
async function liveRounds() {
  if (Date.now() - roundsCache.at > 20_000) roundsCache = { at: Date.now(), rounds: await jup.upDownRounds().catch(() => roundsCache.rounds) };
  return roundsCache.rounds;
}

type Entry = {
  trade: string; player: string; game: number; kind: number; market: string; at: string;
  venue?: 'jupiter-perps' | 'phoenix-perp' | 'phoenix-delta' | 'pacifica-perp' | 'jupiter-spot' | 'jupiter-prediction' | 'paper';
  amount?: number; payoutUsd?: number; capUsd?: number; rebalances?: { at: string; targetUsd: number; fromLots: string; toLots: string; ok: boolean; simulated?: boolean; err?: unknown; sig?: string }[];
  state: 'skipped' | 'open' | 'closed' | 'failed' | 'waiting';
  mint?: string; boughtMin?: string; prediction?: { marketId: string; outcome: 'up' | 'down'; shares: number; depositUsd: number; orderPubkey?: string; positionPubkey?: string; closesAt?: number };
  reason?: string; symbol?: string; side?: 'long' | 'short'; notionalUsd?: number; lots?: string; baseUnits?: number; approx?: boolean; basis?: string;
  open?: { sig?: string; simulated?: boolean; ok: boolean; entryPrice?: number; feeUsd?: number; slot?: number; units?: number | null; err?: unknown; as?: string };
  close?: { request?: string; fill?: string; sig?: string; simulated?: boolean; ok: boolean; reduceOnly?: boolean; exitPrice?: number; feeUsd?: number; slot?: number; units?: number | null; err?: unknown; as?: string };
  position?: string; collateralUsd?: number;
  pending?: { leg: 'open' | 'close'; sig: string; lastValidBlockHeight: number; blockhash: string; request?: string };
  pnlUsd?: number;
  marked?: { legLeverage?: number | null; entry: number; mark: number; unrealisedPnlUsd: number }; markError?: string;
  duel?: string; seat?: 0 | 1;
};
const journal: Record<string, Entry> = existsSync(JOURNAL) ? JSON.parse(readFileSync(JOURNAL, 'utf8')) : {};
function save() {
  mkdirSync(journalDir, { recursive: true });
  const tmp = new URL('hedges.json.tmp', journalDir);
  writeFileSync(tmp, JSON.stringify(journal, null, 2) + '\n');
  renameSync(tmp, JOURNAL);
}

const state = { mode: MODE, rpc: null as string | null, trader: null as string | null, registered: false, collateralUsd: 0,
  setupRequired: null as string | null, simulateAs: null as string | null, checkedAt: null as string | null, lastError: null as string | null };

let conn: Connection | null = null;
let trader: Keypair | null = null;
let phoenixSetupRequired: string | null = null;

async function setup() {
  if (gameFork) {
    if (await gameFork.getGenesisHash() === phx.MAINNET_GENESIS || await baseProgram.provider.connection.getGenesisHash() === phx.MAINNET_GENESIS)
      throw new Error('Fork rehearsal requires two local validators');
    trader = loadKeypair(resolve(forkDir!, 'player.json'));
    conn = gameFork;
    const margin = await legPosition(conn, trader.publicKey, 'SOL');
    state.trader = trader.publicKey.toBase58(); state.rpc = 'fork';
    state.registered = true; state.collateralUsd = margin.collateralUsd;
    state.setupRequired = null; phoenixSetupRequired = null;
    return;
  }
  const rpc = process.env.CLASHY_PHOENIX_RPC;
  if (!rpc) { state.setupRequired = 'CLASHY_PHOENIX_RPC (a Solana mainnet RPC; Phoenix runs on mainnet only)'; return; }
  conn = phx.mainnetConnection(rpc);
  if ((await conn.getGenesisHash()) !== phx.MAINNET_GENESIS) { state.setupRequired = 'CLASHY_PHOENIX_RPC is not a mainnet RPC'; conn = null; return; }
  state.rpc = 'mainnet';

  if (MODE === 'live') {
    if (!IS_MAINNET || IS_FORK || await baseProgram.provider.connection.getGenesisHash() !== phx.MAINNET_GENESIS) { state.setupRequired = 'live hedging needs Clashy on mainnet (a devnet or fork stake cannot back a mainnet position)'; return; }
    const f = process.env.CLASHY_PHOENIX_TRADER;
    if (!f || !existsSync(f)) { state.setupRequired = 'CLASHY_PHOENIX_TRADER (the keypair file of the Phoenix trader the house hedges with)'; return; }
    trader = loadKeypair(f);
    state.trader = trader.publicKey.toBase58();
  }
  // A Jupiter position uses wallet USDC. Phoenix registration and margin apply to Phoenix orders.
  phoenixSetupRequired = null;
  try {
    if (!(await phx.exchange()).active) throw new Error('Phoenix reports its exchange inactive');
    if (MODE === 'live') {
      const st = await phx.traderStatus(state.trader!);
      state.registered = st.registered; state.collateralUsd = st.collateralUsd;
      if (!st.registered || st.collateralUsd < 10) throw new Error('Phoenix trader needs registration and at least 10 USD of Phoenix collateral');
    } else {
      state.simulateAs = process.env.CLASHY_PHOENIX_SIM_AS ?? await pickActor();
      if (!state.simulateAs) throw new Error('CLASHY_PHOENIX_SIM_AS (a funded public Phoenix trader)');
    }
  } catch (err) { phoenixSetupRequired = (err as Error).message; }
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

/** A Jupiter spot step, retried with a fresh quote and wider slippage when the route's price moved before it ran
 * (Jupiter's 6001 SlippageToleranceExceeded): memes can move between the quote and the fill. */
async function spotRetry<T extends { ok: boolean; err?: unknown }>(attempt: (slippageBps: number) => Promise<T>): Promise<T & { attempts: number }> {
  let r!: T;
  for (let i = 0; i < 3; i++) {
    r = await attempt(200 + i * 100);
    if (r.ok || !JSON.stringify(r.err ?? '').includes('6001')) return { ...r, attempts: i + 1 };
  }
  return { ...r, attempts: 3 };
}

/** A Jupiter-built v0 transaction: simulated in simulate mode, signed by the house trader and sent in live mode. */
async function sendTx(tx: any, latest: { blockhash: string; lastValidBlockHeight: number }, who: string) {
  if (MODE === 'simulate') {
    const s = await phx.simulate(conn!, tx);
    return { simulated: true, ok: s.ok, err: s.err, units: s.unitsConsumed, slot: s.slot, as: who };
  }
  tx.sign([trader!]);
  const sig = await conn!.sendTransaction(tx, { maxRetries: 3 });
  const r = await conn!.confirmTransaction({ signature: sig, ...latest }, 'confirmed');
  return { simulated: false, ok: !r.value.err, err: r.value.err, sig, units: null };
}

async function placePerps(e: Entry, order: perps.PerpsOrder, leg: 'open' | 'close') {
  const fee = order.quote.openFeeUsd ?? order.quote.totalFeeUsd;
  const detail = { as: order.owner, position: order.position, request: order.request,
    ...(order.quote.averagePriceUsd ? { entryPrice: Number(order.quote.averagePriceUsd) / 1e6 } : {}),
    ...(fee ? { feeUsd: Number(fee) / 1e6 } : {}), ...(leg === 'close' ? { reduceOnly: true } : {}) };
  if (MODE === 'simulate') {
    const s = await phx.simulate(conn!, order.tx, { replaceRecentBlockhash: false });
    e[leg] = { ...detail, simulated: true, ok: s.ok, err: s.err, slot: s.slot, units: s.unitsConsumed };
    if (s.ok && order.request) {
      e.state = 'waiting';
      e.reason = 'Keeper request simulated. Its fill requires a submitted request.';
      return;
    }
    e.state = s.ok ? (leg === 'open' ? 'open' : 'closed') : 'failed';
    return;
  }
  order.tx.sign([trader!]);
  const sig = bs58.encode(order.tx.signatures[0]);
  e[leg] = { ...detail, simulated: false, ok: false, sig };
  e.pending = { leg, sig, request: order.request, ...order.latest };
  e.state = 'waiting';
  save(); // persist the signature before any broadcast, including a relay timeout or process restart
  try { await perps.execute(order); }
  catch (err) { e.reason = `Jupiter relay: ${(err as Error).message}`; }
}

async function reconcilePerps(e: Entry) {
  const { sig, leg, lastValidBlockHeight, blockhash } = e.pending!;
  const [status] = (await conn!.getSignatureStatuses([sig], { searchTransactionHistory: true })).value;
  if (status?.err || status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') {
    if (!status.err && e.pending!.request) {
      const fill = await perps.keeperFill(conn!, e.pending!.request, sig, e.open!.as!, e.position!);
      if (!fill) { e.reason = 'Jupiter keeper request confirmed. Awaiting a verified decrease fill.'; save(); return; }
      e.close = { ...e.close!, fill };
    }
    e[leg] = { ...e[leg], sig, ok: !status.err, err: status.err, slot: status.slot };
    e.state = status.err ? 'failed' : leg === 'close' ? 'closed' : 'open';
    e.reason = status.err ? JSON.stringify(status.err) : undefined;
  } else if (!status && await conn!.getBlockHeight('finalized') > lastValidBlockHeight && !(await conn!.isBlockhashValid(blockhash, { commitment: 'finalized' })).value) {
    e.state = 'failed';
    e.reason = [e.reason, 'relay transaction expired without a confirmed signature'].filter(Boolean).join('. ');
  } else return;
  delete e.pending;
  save();
}

// Duel legs: each side of a live PvP duel is also a real venue order of that player's own call (stake x leverage on
// the duel's coin), keyed "<duel>:<seat>". A duel's pot only changes hands between the players, so these are not house
// hedges: they are the players' own positions, the order flow Clashy's builder code earns on. Simulate mode builds and
// simulates them on mainnet like the hedges; live mode needs players to sign their own orders (planned), so live
// duel legs wait with "Setup required".
const DUEL_COINS = ['SOL', 'BTC', 'ETH', 'NVDA', 'TSLA', 'AAPL', 'SPY', 'GOOGL'];
const DUEL_STATUS = { LIVE: 3, FINISHED: 4, SETTLED: 5, CANCELLED: 6 };
export const DUEL_GAME = 0xffff; // marks a duel leg in the journal's game field
const deskIndex = (sym: string) => DESK.findIndex((m) => m.sym === sym);
function duelLegs(key: string, d: any): [string, any][] {
  const status = d.status === DUEL_STATUS.LIVE ? STATUS.LIVE : d.status === DUEL_STATUS.FINISHED ? STATUS.FINISHED
    : d.status === DUEL_STATUS.SETTLED ? STATUS.SETTLED : d.status === DUEL_STATUS.CANCELLED ? STATUS.CANCELLED : null;
  const market = deskIndex(DUEL_COINS[d.coin] ?? '');
  if (status === null || market < 0) return [];
  return [0, 1].filter((seat) => d.side[seat] === 1 || d.side[seat] === 2).map((seat) => [`${key}:${seat}`, {
    player: seat === 0 ? d.creator : d.joiner, game: DUEL_GAME, kind: 0, market, side: d.side[seat], lev: d.lev[seat], stake: d.stake,
    multBps: 0, offsetBps: 0, lenSecs: d.lenSecs, startTs: d.startTs, status, duel: key, seat }]);
}

/** Every game trade and every live duel's two legs, on Solana and on the rollup (a delegated account lives on the
 * rollup until it goes home). */
async function trades() {
  const out = new Map<string, any>();
  // the rollup first, then Solana: .all() on Solana only returns trades that are home (not delegated), and those are the truth
  for (const prog of [erProgram, baseProgram]) {
    for (const t of await (prog.account as any).gameTrade.all()) out.set(t.publicKey.toBase58(), t.account);
    for (const d of await (prog.account as any).duel.all()) {
      for (const [k, leg] of duelLegs(d.publicKey.toBase58(), d.account)) out.set(k, leg);
    }
  }
  return out;
}

// The house may share a market across games. Label this as account exposure on the strip.
async function readMarkedPosition(e: Entry) {
  if (e.venue === 'phoenix-perp' || e.venue === 'phoenix-delta') {
    const p = await legPosition(conn!, trader!.publicKey, e.symbol!);
    if (!p.entry) throw new Error('No marked Phoenix position');
    return { entry: p.entry, mark: p.mark, unrealisedPnlUsd: p.unrealisedPnlUsd, legLeverage: p.legLeverage };
  }
  if (e.venue === 'pacifica-perp') return pac.markedPosition(pacTrader!.publicKey.toBase58(), e.symbol!);
  if (e.venue === 'jupiter-perps') {
    const p = (await perps.positions(state.trader!)).find(p => p.positionPubkey === e.position);
    if (!p?.markPriceUsd || !p.entryPriceUsd || p.pnlBeforeFeesUsd == null) throw new Error('No marked Jupiter position');
    return { entry: Number(p.entryPriceUsd) / 1e6, mark: Number(p.markPriceUsd) / 1e6, unrealisedPnlUsd: Number(p.pnlBeforeFeesUsd) / 1e6 };
  }
  throw new Error('No marked perp position');
}

async function tick() {
  if (state.setupRequired || phoenixSetupRequired || !conn) { await setup().catch((e) => { state.setupRequired = `setup failed: ${e.message}`; }); }
  state.checkedAt = new Date().toISOString();
  const all = await trades();
  const desk: any = await (baseProgram.account as any).desk.fetchNullable(deskPda).catch(() => null);
  let marketRows: ReturnType<typeof phx.perpMarkets> | undefined;
  const phoenixRows = () => marketRows ??= phx.perpMarkets();
  // every trade on chain, plus every open hedge whose trade is gone (settlement closes the trade account, so a hedge
  // whose round finished between two ticks is still closed)
  const keys = new Set([...all.keys(), ...Object.values(journal).filter((x) => x.state === 'open' || x.pending).map((x) => x.trade)]);
  for (const key of keys) {
    const t: any = all.get(key);
    if (captureWallet && t && t.player.toBase58() !== captureWallet) continue;
    const done = !t || [STATUS.FINISHED, STATUS.SETTLED, STATUS.CANCELLED].includes(t.status);
    const e = journal[key];
    if (!done && e?.state === 'open' && MODE === 'live' && e.venue && ['phoenix-perp','phoenix-delta','pacifica-perp','jupiter-perps'].includes(e.venue)) {
      try { e.marked = await readMarkedPosition(e); delete e.markError; }
      catch (error) { delete e.marked; e.markError = (error as Error).message; }
    }
    if (e?.pending) {
      if (conn) {
        try { await reconcilePerps(e); }
        catch (err) { e.reason = `Checking Jupiter confirmation: ${(err as Error).message}`; save(); }
      }
      continue;
    }
    if (!e || (e.state === 'waiting' && !e.open && (e.venue === 'jupiter-perps' || e.reason?.startsWith('Routing failed')))) {
      if (!t || (gameFork && t.player.toBase58() !== process.env.CLASHY_CAPTURE_WALLET)) continue;
      if (done) continue; // finished before the hedger saw it
      if (t.status !== STATUS.LIVE) continue; // hedge from the entry (start_trade), not from the open
      const base: Entry = { trade: key, player: t.player.toBase58(), game: t.game, kind: t.kind, market: DESK[t.market]?.sym ?? String(t.market), at: new Date().toISOString(), state: 'waiting',
        ...(t.duel ? { duel: t.duel, seat: t.seat } : {}) };
      if (t.duel && MODE === 'live') {
        journal[key] = { ...base, reason: 'Setup required: duel legs are the players\' own venue orders, signed by each player (planned)' }; save(); continue;
      }
      const shape = { kind: t.kind, side: t.side, lev: t.lev, stake: Number(t.stake), multBps: t.multBps, offsetBps: t.offsetBps, lenSecs: t.lenSecs, market: t.market };
      let route: Route;
      try {
        const forced = process.env.CLASHY_PERPS_VENUE === 'jupiter' && shape.kind === 0 && perps.supports(base.market);
        route = await routeWithBook(shape, { desk: DESK, phoenix: forced ? [] : await phoenixRows(), spotMints: SPOT_MINTS, rounds: await liveRounds(),
          perpOnly: !t.duel, pacifica: await pacificaMarkets(), sigma60Bps: desk?.volBps?.[t.market], maxNotionalUsd: MAX_USD, startedAt: Number(t.startTs) * 1000 });
      } catch (err) {
        journal[key] = { ...base, reason: `Routing failed: ${(err as Error).message}` }; save(); continue;
      }
      if (gameFork && !route.venue.startsWith('phoenix-')) {
        journal[key] = { ...base, venue: route.venue, state: 'skipped', reason: 'Venue unavailable on the Phoenix fork' }; save(); continue;
      }
      // a call that matches a prediction round's shape, seen just after a window opened: Jupiter's live list can lag the
      // new round by a few seconds, so wait (up to 45 s after the start) rather than fall back to the delta hedge
      const sym = DESK[t.market]?.sym;
      const predictionShape = t.duel && t.kind === 1 && t.offsetBps === 0 && (sym === 'BTC' || sym === 'ETH') && (t.lenSecs === 300 || t.lenSecs === 900);
      if (predictionShape && route.venue !== 'jupiter-prediction' && Date.now() - Number(t.startTs) * 1000 < 45_000) { roundsCache.at = 0; continue; }
      if (route.venue === 'paper') { journal[key] = { ...base, venue: 'paper', state: 'skipped', reason: route.reason }; save(); continue; }
      if (gameFork && !trader) continue;
      const missing = state.setupRequired ?? (route.venue.startsWith('phoenix-') ? phoenixSetupRequired : null);
      if (missing && (route.venue !== 'pacifica-perp' || MODE === 'live')) {
        journal[key] = { ...base, venue: route.venue, state: 'waiting', reason: `Setup required: ${missing}` }; save(); continue;
      }
      try {
        if (route.venue === 'jupiter-perps') {
          const owner = MODE === 'live' ? trader!.publicKey.toBase58() : (process.env.CLASHY_JUPITER_PERPS_SIM_AS ?? '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM');
          const order = await perps.increase(owner, route.symbol, route.side, route.collateralUsd, route.notionalUsd);
          const entry: Entry = { ...base, ...route, position: order.position };
          journal[key] = entry;
          await placePerps(entry, order, 'open');
        } else if (route.venue === 'phoenix-perp') {
          const h = route;
          const { lots } = await phx.lotsFor(h.symbol, h.notionalUsd);
          if (lots <= 0n) { journal[key] = { ...base, venue: h.venue, state: 'skipped', reason: `${h.notionalUsd.toFixed(2)} USD is below one Phoenix ${h.symbol} lot`, symbol: h.symbol }; save(); continue; }
          const o = await phx.marketOrder({ authority: MODE === 'live' ? trader!.publicKey.toBase58() : state.simulateAs!, market: h.symbol, side: h.side, lots });
          const before = gameFork ? await legPosition(gameFork, trader!.publicKey, h.symbol) : null;
          if (before && before.lots !== '0') throw new Error('Fork market already has exposure');
          const r = await send([o.instruction]);
          const actual = r.ok && gameFork ? await legPosition(gameFork, trader!.publicKey, h.symbol) : null;
          if (actual && !actual.entry) throw new Error('IOC confirmed without opening a position');
          journal[key] = { ...base, venue: h.venue, state: r.ok ? 'open' : 'failed', symbol: h.symbol, side: h.side, notionalUsd: o.notionalUsd, lots: actual ? String(Math.abs(Number(actual.lots))) : o.lots, baseUnits: actual ? Math.abs(actual.size) : o.baseUnits,
            ...(before ? { collateralUsd: before.collateralUsd } : {}), ...(actual?.entry ? { marked: { entry: actual.entry, mark: actual.mark, unrealisedPnlUsd: actual.unrealisedPnlUsd, legLeverage: actual.legLeverage } } : {}), approx: h.approx, basis: h.basis,
            open: { ...r, entryPrice: actual?.entry ?? o.entryPrice, feeUsd: o.takerFeeUsd } };
        } else if (route.venue === 'phoenix-delta') {
          // replicated band call: no order at entry (its delta is about 0); the rebalance branch below follows the price
          journal[key] = { ...base, venue: route.venue, state: 'open', symbol: route.symbol, side: 'long', lots: '0', payoutUsd: route.payoutUsd, capUsd: route.capUsd,
            basis: route.basis, approx: true, rebalances: [], open: { ok: true, simulated: MODE === 'simulate', as: state.simulateAs ?? undefined,
              entryPrice: gameFork ? (await legPosition(gameFork, trader!.publicKey, route.symbol)).mark : (await phoenixRows()).find(r => r.market === route.symbol)?.markPrice ?? undefined } };
        } else if (route.venue === 'pacifica-perp') {
          const m = (await pacificaMarkets()).find((x) => x.symbol === route.symbol)!;
          const q = await pac.quote(route.symbol, route.side, route.notionalUsd, m.lotSize);
          let r: any;
          if (MODE === 'simulate') r = { simulated: true, ok: true, as: 'Pacifica live book (orders match off-chain, so the dry run prices the fill)' };
          else if (!pacTrader || !(await pac.account(pacTrader.publicKey.toBase58()))) r = { ok: false, err: 'Setup required: CLASHY_PACIFICA_TRADER (a wallet that has made its first Pacifica deposit)' };
          else { const o = await pac.marketOrder(pacTrader, { symbol: route.symbol, side: route.side, amount: q.amount }); r = { simulated: false, ok: o.ok, err: o.error, sig: o.orderId ? `pacifica-order-${o.orderId}` : undefined }; }
          journal[key] = { ...base, venue: route.venue, state: r.ok ? 'open' : 'failed', symbol: route.symbol, side: route.side, notionalUsd: q.notionalUsd, amount: q.amount, approx: route.approx,
            basis: route.basis, reason: r.ok ? undefined : String(r.err), open: { ...r, entryPrice: q.avgPrice } };
        } else if (route.venue === 'jupiter-spot') {
          const who = MODE === 'live' ? trader!.publicKey.toBase58() : USDC_SIM_AS;
          let sw!: Awaited<ReturnType<typeof jup.spotSwap>>;
          const r = await spotRetry(async (slippageBps) => {
            sw = await jup.spotSwap({ connection: conn!, taker: who, inputMint: jup.USDC_MINT, outputMint: route.mint, amount: BigInt(Math.round(route.notionalUsd * 1e6)), slippageBps });
            return sendTx(sw.tx, sw.latest, who);
          });
          journal[key] = { ...base, venue: route.venue, state: r.ok ? 'open' : 'failed', symbol: route.symbol, side: 'long', mint: route.mint, notionalUsd: route.notionalUsd,
            // live: record the guaranteed minimum, so the close never tries to sell more than the buy delivered
            boughtMin: (MODE === 'live' ? sw.minOut : sw.outAmount).toString(), approx: route.approx, basis: route.basis, open: { ...r, entryPrice: route.notionalUsd / Number(sw.outAmount) } };
        } else {
          const who = MODE === 'live' ? trader!.publicKey.toBase58() : USDC_SIM_AS;
          const round = (await liveRounds()).find((x) => x.upOutcome === route.outcome || x.downOutcome === route.outcome);
          const price = route.side === 'up' ? (round as any)?.upPriceUsd : (round as any)?.downPriceUsd;
          const depositUsd = Math.max(5, +(route.shares * (price ?? 0.5)).toFixed(2));
          const o = await jup.predictionOrder({ owner: who, marketId: route.outcome, depositUsd });
          let r: any;
          if (MODE === 'simulate') { const s = await phx.simulate(conn!, o.tx); r = { simulated: true, ok: s.ok, err: s.err, units: s.unitsConsumed, slot: s.slot, as: who }; }
          else { o.tx.sign([trader!]); const x = await jup.predictionExecute(o.tx, o.execution?.context); r = { simulated: false, ok: x.status === 'Success', err: x.error ?? null, sig: x.signature }; }
          journal[key] = { ...base, venue: route.venue, state: r.ok ? 'open' : 'failed', symbol: (round as any)?.title ?? route.market, side: route.side === 'up' ? 'long' : 'short', basis: route.basis,
            prediction: { marketId: route.outcome, outcome: route.side, shares: route.shares, depositUsd, orderPubkey: o.order?.orderPubkey, positionPubkey: o.order?.positionPubkey, closesAt: round?.closesAt },
            open: { ...r, entryPrice: price ?? undefined } };
        }
      } catch (err: any) { journal[key] = { ...base, venue: route.venue, state: 'failed', reason: err.message.slice(0, 300) }; }
      save();
      console.log(`[phoenix] ${journal[key].state} ${key.slice(0, 6)} ${journal[key].symbol ?? ''} ${journal[key].side ?? ''} ${journal[key].lots ?? ''} ${journal[key].reason ?? ''}`);
    } else if (e.state === 'open' && done && e.venue === 'jupiter-perps') {
      // A mode change must never turn a simulation into a live close.
      if (!conn || state.setupRequired || !e.open || e.open.simulated !== (MODE === 'simulate')) continue;
      try {
        if (!e.symbol || !perps.supports(e.symbol) || !e.side || !e.notionalUsd) throw new Error('incomplete Jupiter hedge in journal');
        let owner = e.open.as!;
        let pos: perps.Position | undefined;
        if (MODE === 'simulate') {
          ({ owner, pos } = await perps.simulationHolder(e.symbol, e.side, e.notionalUsd));
        } else {
          if (owner !== trader!.publicKey.toBase58()) throw new Error('Jupiter hedge belongs to a different house wallet');
          pos = (await perps.positions(owner)).find(p => p.positionPubkey === e.position && p.asset === e.symbol && p.side === e.side);
        }
        if (!pos) throw new Error('journaled Jupiter position is missing');
        await placePerps(e, await perps.decrease(owner, pos, e.notionalUsd), 'close');
      } catch (err) { e.state = 'failed'; e.reason = `close: ${(err as Error).message}`; }
      save();
    } else if (e.state === 'open' && e.venue === 'phoenix-delta') {
      // dynamic delta hedge of a band call: rebalance toward its delta while live, flatten when it finishes
      let attempt: NonNullable<Entry['rebalances']>[number] | undefined;
      try {
        const cur = BigInt(e.lots ?? '0');
        let targetUsd = 0;
        if (!done && all.has(key)) {
          const row = (await phoenixRows()).find((r) => r.market === e.symbol);
          const scale = 10 ** RAW_EXPO[t.market];
          const lo = Number(t.strikeLo) * scale, hi = Number(t.strikeHi) * scale, oracleEntry = Number(t.entryPrice) * scale;
          // Phoenix's mark, rebased to the oracle's entry so the band is read in the trade's own price units
          const venueMark = gameFork ? (await legPosition(gameFork, trader!.publicKey, e.symbol!)).mark : row?.markPrice;
          const s = venueMark && e.open?.entryPrice ? oracleEntry * venueMark / e.open.entryPrice : oracleEntry;
          if (!e.open!.entryPrice && row?.markPrice) e.open!.entryPrice = row.markPrice;
          const left = Math.max(1, Number(t.startTs) + t.lenSecs - Date.now() / 1000);
          const sigma = (desk?.volBps?.[t.market] ?? 0) / 1e4 * Math.sqrt(left / 60);
          targetUsd = Math.max(-e.capUsd!, Math.min(e.capUsd!, (t.side === 2 ? -1 : 1) * insideDelta(e.payoutUsd!, s, lo, hi, sigma)));
        }
        const { lots: abs } = targetUsd ? await phx.lotsFor(e.symbol!, Math.abs(targetUsd)) : { lots: 0n };
        const target = targetUsd < 0 ? -abs : abs;
        const diff = target - cur;
        const mag = diff < 0n ? -diff : diff, tgtMag = target < 0n ? -target : target;
        if (mag > 0n && (done || !all.has(key) || mag * 4n >= tgtMag || tgtMag === 0n)) {
          attempt = { at: new Date().toISOString(), targetUsd: +targetUsd.toFixed(2), fromLots: cur.toString(), toLots: target.toString(), ok: false, simulated: MODE === 'simulate' };
          e.rebalances!.push(attempt);
          const authority = MODE === 'live' ? trader!.publicKey.toBase58() : state.simulateAs!;
          const o = await phx.marketOrder({ authority, market: e.symbol!, side: diff > 0n ? 'long' : 'short', lots: mag, reduceOnly: MODE === 'live' && (target === 0n || (target * cur > 0n && tgtMag < (cur < 0n ? -cur : cur))) });
          const r = await send([o.instruction]);
          Object.assign(attempt, { ok: r.ok, simulated: r.simulated, err: r.err ?? undefined, sig: (r as any).sig });
          if (r.ok) e.lots = target.toString();
          if (done) e.close = { ...r, reduceOnly: MODE === 'live' };
          console.log(`[venues] delta ${key.slice(0, 6)} ${e.symbol} ${cur} -> ${target} lots (target ${targetUsd.toFixed(2)} USD) ${r.ok ? 'ok' : 'FAILED'}`);
        }
        if (done && BigInt(e.lots ?? '0') === 0n) {
          const last = e.rebalances?.at(-1);
          const flat = e.rebalances?.findLast(r => r.ok && r.toLots === '0');
          if (!flat) {
            e.state = last || e.reason ? 'failed' : 'skipped';
            e.reason = last ? 'Band rebalance failed: ' + JSON.stringify(last.err) : e.reason ?? 'Band delta stayed below one Phoenix lot. No position opened before the bell.';
          } else {
            e.state = 'closed';
            e.close = { ok: true, simulated: flat.simulated, sig: flat.sig };
          }
        }
      } catch (err: any) {
        const reason = String(err.transactionMessage ?? err.message ?? err).split('\nLogs:')[0].trim().slice(0, 300);
        e.reason = 'rebalance: ' + reason;
        if (attempt) attempt.err = reason;
        if (done && e.lots && e.lots !== '0') e.close = { ok: false, simulated: MODE === 'simulate', reduceOnly: MODE === 'live', err: reason };
      }
      save();
    } else if (e.state === 'open' && (done || !all.has(key)) && e.venue === 'pacifica-perp') {
      try {
        const m = (await pacificaMarkets()).find((x) => x.symbol === e.symbol)!;
        const close = e.side === 'long' ? 'short' : 'long';
        const q = await pac.quote(e.symbol!, close, e.notionalUsd!, m.lotSize);
        if (MODE === 'simulate') e.close = { simulated: true, ok: true, exitPrice: q.avgPrice, as: 'Pacifica live book' };
        else { const o = await pac.marketOrder(pacTrader!, { symbol: e.symbol!, side: close, amount: e.amount!, reduceOnly: true }); e.close = { simulated: false, ok: o.ok, err: o.error, exitPrice: q.avgPrice, sig: o.orderId ? `pacifica-order-${o.orderId}` : undefined }; }
        e.pnlUsd = (e.side === 'long' ? 1 : -1) * (q.avgPrice - e.open!.entryPrice!) * e.amount!;
        e.state = e.close.ok ? 'closed' : 'failed';
      } catch (err: any) { e.state = 'failed'; e.reason = `close: ${err.message.slice(0, 300)}`; }
      save();
      console.log(`[venues] ${e.state} ${key.slice(0, 6)} pacifica ${e.symbol} pnl ${e.pnlUsd?.toFixed(4)}`);
    } else if (e.state === 'open' && (done || !all.has(key)) && e.venue === 'jupiter-spot') {
      try {
        const who = MODE === 'live' ? trader!.publicKey.toBase58() : USDC_SIM_AS;
        if (MODE === 'simulate') {
          // nothing was really bought, so the close is proven as buy + sell back in one simulated transaction
          let rt!: Awaited<ReturnType<typeof jup.spotRoundTrip>>;
          const s = await spotRetry(async (slippageBps) => {
            rt = await jup.spotRoundTrip({ connection: conn!, taker: who, mint: e.mint!, usdc: BigInt(Math.round(e.notionalUsd! * 1e6)), slippageBps });
            return phx.simulate(conn!, rt.tx);
          });
          e.close = { simulated: true, ok: s.ok, err: s.err, units: s.unitsConsumed, slot: s.slot, as: who, exitPrice: Number(rt.sellOutUsdc) / Number(rt.boughtMin) };
          e.pnlUsd = Number(rt.sellOutUsdc) / 1e6 * Number(rt.buyOut) / Number(rt.boughtMin) - e.notionalUsd!;
        } else {
          let sw!: Awaited<ReturnType<typeof jup.spotSwap>>;
          const r = await spotRetry(async (slippageBps) => {
            sw = await jup.spotSwap({ connection: conn!, taker: who, inputMint: e.mint!, outputMint: jup.USDC_MINT, amount: BigInt(e.boughtMin!), slippageBps });
            return sendTx(sw.tx, sw.latest, who);
          });
          e.close = { ...r, exitPrice: Number(sw.outAmount) / Number(e.boughtMin) };
          e.pnlUsd = Number(sw.outAmount) / 1e6 - e.notionalUsd!;
        }
        e.state = e.close.ok ? 'closed' : 'failed';
      } catch (err: any) { e.state = 'failed'; e.reason = `close: ${err.message.slice(0, 300)}`; }
      save();
      console.log(`[venues] ${e.state} ${key.slice(0, 6)} spot ${e.symbol} pnl ${e.pnlUsd?.toFixed(4)}`);
    } else if (e.state === 'open' && e.venue === 'jupiter-prediction' && Date.now() > (e.prediction?.closesAt ?? 0) + 120_000) {
      // the round resolves on Chainlink at its window close; a winning position is claimed (live) or the result recorded
      try {
        if (MODE === 'live' && e.prediction?.positionPubkey) {
          const tx = await jup.predictionClaim(trader!.publicKey.toBase58(), e.prediction.positionPubkey);
          const latest = await conn!.getLatestBlockhash('confirmed');
          const r = await sendTx(tx, latest, trader!.publicKey.toBase58());
          e.close = { ...r };
        } else e.close = { simulated: true, ok: true, as: USDC_SIM_AS };
        e.state = 'closed';
      } catch (err: any) {
        // a losing position has nothing to claim
        e.close = { ok: true, err: err.message.slice(0, 200) }; e.state = 'closed';
      }
      save();
    } else if (e.state === 'open' && (done || !all.has(key)) && (e.venue ?? 'phoenix-perp') === 'phoenix-perp') {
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
        if (r.ok && gameFork && e.collateralUsd != null) {
          const final = await legPosition(gameFork, trader!.publicKey, e.symbol!);
          if (final.lots !== '0') throw new Error('Reduce-only close left exposure');
          e.pnlUsd = final.collateralUsd - e.collateralUsd;
        }
        e.state = r.ok ? 'closed' : 'failed';
      } catch (err: any) { e.state = 'failed'; e.reason = `close: ${err.message.slice(0, 300)}`; }
      save();
      console.log(`[phoenix] ${e.state} ${key.slice(0, 6)} ${e.symbol} pnl ${e.pnlUsd?.toFixed(4)}`);
    }
  }
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('content-type', 'application/json');
  const url = new URL(req.url ?? '/', 'http://x');
  if (gameFork && url.pathname === '/capture-wallet' && req.method === 'GET') {
    try {
      if (req.headers.origin !== 'http://127.0.0.1:18964') throw new Error('Local capture origin required');
      const meta = JSON.parse(readFileSync(resolve(forkDir!, 'meta.json'), 'utf8'));
      if (!meta.captureOwner || meta.captureOwner !== url.searchParams.get('wallet')) throw new Error('Wallet differs from the capture fork');
      const genesis = await gameFork.getGenesisHash();
      if (genesis === phx.MAINNET_GENESIS) throw new Error('Local genesis required');
      const owner = new PublicKey(meta.captureOwner);
      const registered = await gameFork.getAccountInfo(new PublicKey(meta.capturePda));
      if (registered && (await legPosition(gameFork, owner, 'SOL')).collateralUsd > 0) return res.end(JSON.stringify({ ready: true }));
      const flows = JSON.parse(readFileSync(resolve(forkDir!, 'flows.json'), 'utf8'));
      const instructions = registered ? flows.depositCapture : flows.registerCapture;
      const block = await gameFork.getLatestBlockhash();
      const tx = new Transaction({ feePayer: owner, ...block }).add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }));
      for (const ix of instructions) tx.add(new TransactionInstruction({ programId: new PublicKey(ix.programId),
        data: Buffer.from(ix.data, 'base64'), keys: ix.keys.map((k: { pubkey: string; isSigner: boolean; isWritable: boolean }) => ({ ...k, pubkey: new PublicKey(k.pubkey) })) }));
      if (!registered) tx.partialSign(loadKeypair(resolve(forkDir!, 'onboarder.json')));
      res.setHeader('Cache-Control', 'no-store');
      return res.end(JSON.stringify({ ...block, genesis, tx: tx.serialize({ requireAllSignatures: false }).toString('base64') }));
    } catch (e) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: (e as Error).message.replace(/https?:\/\/\S+/g, '[endpoint omitted]') }));
    }
  }
  if (url.pathname === '/min-stake' && req.method === 'GET') {
    try {
      const legs = (url.searchParams.get('legs') ?? '').split(',').filter(Boolean).map(part => {
        const [symbol, weight] = part.split(':');
        return { symbol: symbol!, weight: Number(weight) };
      });
      res.setHeader('Cache-Control', 'no-store');
      return res.end(JSON.stringify(await phx.minStake(legs)));
    } catch (e) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: (e as Error).message.replace(/https?:\/\/\S+/g, '[endpoint omitted]') }));
    }
  }
  if (url.pathname === '/game-leg' && req.method === 'GET') {
    try {
      const target = gameFork ?? conn;
      if (!target) throw new Error('Set up the Phoenix venue connection');
      const mainnet = await target.getGenesisHash() === phx.MAINNET_GENESIS;
      if (gameFork ? mainnet : !mainnet) throw new Error('Wrong Phoenix cluster');
      res.setHeader('Cache-Control', 'no-store');
      return res.end(JSON.stringify(await buildGameLeg(target, url.searchParams, process.env.CLASHY_FLIGHT_BUILDER)));
    } catch (e) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: (e as Error).message.replace(/https?:\/\/\S+/g, '[endpoint omitted]') }));
    }
  }
  if (url.pathname === '/status') {
    const list = Object.values(journal).sort((a, b) => b.at.localeCompare(a.at));
    return res.end(JSON.stringify({ ...state, phoenixSetupRequired, hedges: list.length, open: list.filter((x) => x.state === 'open').length, recent: list.slice(0, 25) }));
  }
  const m = url.pathname.match(/^\/hedge\/([1-9A-HJ-NP-Za-km-z]{32,44})$/);
  if (m) return res.end(JSON.stringify(journal[m[1]] ?? { trade: m[1], state: 'unknown', setupRequired: state.setupRequired }));
  const dm = url.pathname.match(/^\/duel\/([1-9A-HJ-NP-Za-km-z]{32,44})$/);
  if (dm) return res.end(JSON.stringify({ duel: dm[1], mode: state.mode, setupRequired: state.setupRequired,
    legs: [0, 1].map((seat) => journal[`${dm[1]}:${seat}`] ?? { trade: `${dm[1]}:${seat}`, state: 'unknown' }) }));
  res.statusCode = 404; res.end('{"error":"not found"}');
});

if (process.argv.includes('--once')) {
  await setup(); await tick();
  console.log(JSON.stringify({ ...state, phoenixSetupRequired, hedges: Object.keys(journal).length }, null, 2));
  process.exit(0);
}
server.listen(PORT, process.env.CLASHY_PHOENIX_BIND ?? '127.0.0.1', () => console.log(`[phoenix] ${MODE} hedger on :${PORT}`));
await setup().catch((e) => { state.setupRequired = `setup failed: ${e.message}`; });
console.log(`[phoenix] ${state.setupRequired ? `Setup required: ${state.setupRequired}` : `ready (${MODE}${state.simulateAs ? ` as ${state.simulateAs}` : ''})`}`);
for (;;) {
  try { await tick(); state.lastError = null; } catch (e: any) { state.lastError = e.message; console.error('[phoenix] tick failed:', e.message); }
  await sleep(3000);
}
