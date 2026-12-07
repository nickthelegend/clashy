// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * Phoenix perps (Solana mainnet, Ellipsis Labs' on-chain order book) for Clashy's house hedge.
 *
 * Everything here reads Phoenix's public API or BUILDS unsigned instructions. Nothing signs or sends: the hedger
 * (scripts/phoenix-hedger.ts) signs with the Phoenix trader key in live mode, and the proof tool
 * (scripts/phoenix-sim.ts) runs the built transactions through simulateTransaction on mainnet with signature checks
 * off, and scripts/phoenix-fork/run.sh runs them as real transactions on a local mainnet fork (two documented patches).
 *
 * Built on the Rise SDK (@ellipsis-labs/rise) and Phoenix's REST API (perp-api.phoenix.trade), docs.phoenix.trade.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import * as R from '@ellipsis-labs/rise';
import { createPhoenixClient, Side, OrderFlags, baseLotsToBaseUnits, baseUnitsToBaseLotsWithMarketParams } from '@ellipsis-labs/rise';
import {
  ComputeBudgetProgram, Connection, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction,
} from '@solana/web3.js';

export const API = 'https://perp-api.phoenix.trade';
export const PROGRAM = new PublicKey('EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih');
export const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
export const USDC_DECIMALS = 6;

type Client = ReturnType<typeof createPhoenixClient>;
const sessions = new AsyncLocalStorage<Map<string,Client>>();
/** A rehearsal reuses exchange metadata across independent traders on the same snapshot. */
export async function withVenueSession<T>(run: () => Promise<T>): Promise<T> {
  const clients = new Map<string,Client>();
  try { return await sessions.run(clients, run); }
  finally { for (const c of clients.values()) c.dispose(); }
}
/** Phoenix Flight (builder codes): orders routed with Clashy's builder authority pay Clashy its builder fee on top of
 *  Phoenix's fee, in the fill transaction (docs.phoenix.trade/builder-codes). */
export type Flight = { builderAuthority: string; feeBpsOverride?: bigint | null };
function client(flight?: Flight): Client {
  return createPhoenixClient({
    apiUrl: API, phoenixEnv: 'prod', programAddress: PROGRAM.toBase58(), auth: false, ws: false,
    exchangeMetadata: { stream: false, rpc: { enabled: false } }, timeout: 20000, rateLimitRetry: false, rateLimitCooldown: false,
    ...(flight ? { flight: { builderAuthority: flight.builderAuthority, feeBpsOverride: flight.feeBpsOverride ?? null } } : {}),
  } as any);
}
async function using<T>(fn: (c: Client) => Promise<T>, flight?: Flight): Promise<T> {
  const clients = sessions.getStore();
  if (clients) {
    const key = flight ? flight.builderAuthority + '/' + String(flight.feeBpsOverride ?? '') : '';
    const c = clients.get(key) ?? client(flight);
    clients.set(key, c);
    try { return await fn(c); }
    catch (e) { c.dispose(); clients.delete(key); throw e; }
  }
  const c = client(flight);
  try { return await fn(c); } finally { c.dispose(); }
}

const TTL = 15000;
const cache = new Map<string, { at: number; p: Promise<any> }>();
function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.p;
  const p = fn().catch((e) => { cache.delete(key); throw e; });
  cache.set(key, { at: Date.now(), p });
  return p;
}

export type PhoenixMarket = {
  market: string; status: string; isolatedOnly: boolean; markPrice: number | null; baseLotsDecimals: number;
  takerFeeRate: number; makerFeeRate: number; tickSize: number; leverageTiers: { maxLeverage: number; maxSizeBaseLots: string | number }[];
  riskFactors: any; maxLeverage: number;
};

/** Every Phoenix perp market with its live mark price (Phoenix API). */
export function perpMarkets(): Promise<PhoenixMarket[]> {
  return cached('markets', () => using(async (c) => {
    const [markets, stats] = await Promise.all([c.api.markets().getMarkets(), c.api.markets().getLatestMarketsStats()]);
    const prices = new Map((stats as any).markets.map((s: any) => [s.symbol, s]));
    return (markets as any[]).map((m) => {
      const s: any = prices.get(m.symbol);
      return {
        market: m.symbol, status: m.marketStatus, isolatedOnly: !!m.isolatedOnly, markPrice: s?.mark_price ?? null,
        baseLotsDecimals: m.baseLotsDecimals, takerFeeRate: m.takerFee, makerFeeRate: m.makerFee, tickSize: m.tickSize,
        leverageTiers: m.leverageTiers, riskFactors: m.riskFactors, maxLeverage: Math.max(...m.leverageTiers.map((t: any) => t.maxLeverage)),
      };
    });
  }));
}

export async function marketOf(symbol: string): Promise<PhoenixMarket> {
  const s = String(symbol).replace(/-PERP$/i, '');
  const m = (await perpMarkets()).find((x) => x.market === s || x.market.toUpperCase() === s.toUpperCase());
  if (!m) throw new Error(`unknown Phoenix market: ${symbol}`);
  return m;
}

/** The two per-market accounts shared by bids, asks and reduce-only orders in the Phoenix instruction builder. */
export async function marketBookAccounts(symbols: Iterable<string>): Promise<string[]> {
  return using(async c => {
    await c.exchange.ready();
    return Array.from(symbols).flatMap(symbol => {
      const market = c.exchange.market(symbol);
      if (!market) throw new Error('Missing Phoenix market metadata for ' + symbol);
      return [market.marketPubkey, market.splinePubkey];
    });
  });
}

function book(market: string): Promise<{ bids: [number, number][]; asks: [number, number][]; slot: number }> {
  return cached(`book:${market}`, () => using((c) => (c.api as any).orderbook().getOrderbook(market, { includeSplines: true })));
}
/** Can the selected side fill the same rounded base quantity that marketOrder would request? */
export async function canFill(symbol: string, side: 'long' | 'short', notionalUsd: number) {
  const { baseUnits } = await lotsFor(symbol, notionalUsd);
  if (baseUnits === 0) return true; // the existing below-one-lot refusal still applies
  const b = await book(symbol);
  const depth = (side === 'long' ? b.asks : b.bids)
    .reduce((sum, [price, size]) => sum + (price > 0 && size > 0 ? size : 0), 0);
  return baseUnits - depth <= Math.max(1e-12, baseUnits * 1e-12);
}

/** Walk the live book for `units` base units: the average fill, the worst level touched, and the notional. */
function walk(b: { bids: [number, number][]; asks: [number, number][] }, side: 'long' | 'short', units: number) {
  const levels = (side === 'long' ? b.asks : b.bids).slice().sort((x, y) => (side === 'long' ? x[0] - y[0] : y[0] - x[0]));
  let left = units, cost = 0, worst = 0;
  for (const [price, size] of levels) {
    if (!(price > 0) || !(size > 0)) continue;
    const take = Math.min(left, size); cost += take * price; left -= take; worst = price;
    if (left <= Math.max(1e-12, units * 1e-12)) break;
  }
  if (left > Math.max(1e-12, units * 1e-12) || !worst) throw new Error('not enough live Phoenix order-book depth for this size');
  return { entryPrice: cost / units, notionalUsd: cost, worstPrice: worst };
}

/** Base lots for a USD notional at the live mark (rounded to the market's lot size). */
export async function lotsFor(symbol: string, notionalUsd: number): Promise<{ lots: bigint; baseUnits: number; market: PhoenixMarket }> {
  const m = await marketOf(symbol);
  if (!(m.markPrice && m.markPrice > 0)) throw new Error(`Phoenix ${m.market} has no mark price`);
  const lots = baseUnitsToBaseLotsWithMarketParams(notionalUsd / m.markPrice, m as any) as bigint;
  return { lots, baseUnits: baseLotsToBaseUnits(lots, m.baseLotsDecimals) as number, market: m };
}

/** The smallest whole-dollar stake at which every leg (stake × weight) is at least one base lot at the live mark,
 *  with 3% headroom for the mark moving before the order lands. */
export async function minStake(legs: { symbol: string; weight: number }[]) {
  if (!legs.length) throw new Error('no legs');
  const rows = await Promise.all(legs.map(async l => {
    if (!(l.weight > 0 && l.weight <= 1)) throw new Error('leg weight must be in (0, 1]');
    const m = await marketOf(l.symbol);
    if (!(m.markPrice && m.markPrice > 0)) throw new Error(`Phoenix ${m.market} has no mark price`);
    const oneLotUsd = m.markPrice * 10 ** -m.baseLotsDecimals;
    return { symbol: m.market, weight: l.weight, oneLotUsd, minStakeUsd: Math.ceil(oneLotUsd * 1.03 / l.weight) };
  }));
  return { minStakeUsd: Math.max(...rows.map(r => r.minStakeUsd)), legs: rows };
}

/** Phoenix Flight, the builder-code proxy program (wraps Phoenix orders routed with a builder). */
export const FLIGHT_PROGRAM = new PublicKey('F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W');
const ALLOWED = new Set([PROGRAM.toBase58(), FLIGHT_PROGRAM.toBase58(), 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  '11111111111111111111111111111111', 'ComputeBudget111111111111111111111111111111']);
/** Kit-style (programAddress, accounts[role]) or legacy (programId, keys) instruction to web3.js. Only Phoenix, Ember
 * (Phoenix's USDC converter), Flight (builder codes) and the SPL / ATA / system programs pass, so a changed API can't slip another program in. */
export function web3(ix: any, ember?: string | null): TransactionInstruction {
  const programId = ix.programAddress ?? ix.programId;
  if (!ALLOWED.has(String(programId)) && String(programId) !== ember) throw new Error(`unexpected program in a Phoenix instruction: ${programId}`);
  const keys = ix.keys
    ? ix.keys.map((k: any) => ({ pubkey: new PublicKey(k.pubkey), isSigner: !!k.isSigner, isWritable: !!k.isWritable }))
    : ix.accounts.map((a: any) => ({ pubkey: new PublicKey(a.address), isSigner: !!(a.role & 2), isWritable: !!(a.role & 1) }));
  return new TransactionInstruction({ programId: new PublicKey(programId), keys, data: Buffer.from(ix.data) });
}

let exchangeCache: { at: number; v: { ember: string; gated: boolean; active: boolean } } | null = null;
/** Phoenix's exchange snapshot plus Ember's program id (Ember converts USDC 1:1 into Phoenix's collateral mint). */
export async function exchange() {
  if (exchangeCache && Date.now() - exchangeCache.at < 300000) return exchangeCache.v;
  const r = await fetch(`${API}/v1/exchange/snapshot`, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`Phoenix exchange snapshot HTTP ${r.status}`);
  const s = (await r.json()).exchange;
  if (s.programId !== PROGRAM.toBase58()) throw new Error('unexpected Phoenix exchange deployment');
  const ember = await using(async (c) => { await (c as any).exchange.ready(); return (await (c as any).ixs.buildEmberDeposit({ authority: PROGRAM.toBase58(), amount: 1n })).programAddress; });
  exchangeCache = { at: Date.now(), v: { ember, gated: !!s.gated, active: !!s.active } };
  return exchangeCache.v;
}

export function usdcUnits(usd: number): bigint {
  if (!Number.isFinite(usd) || usd <= 0 || usd > 1e7) throw new Error('USDC amount must be positive');
  return BigInt(Math.round(usd * 10 ** USDC_DECIMALS));
}

/** Phoenix's no-referral onboarding: the API returns the register instructions; Phoenix co-signs as onboarder when
 * the signed transaction is posted to send-register-ixs. */
export async function buildRegister(authority: string, maxPositions = 32) {
  const body = { traderAuthority: new PublicKey(authority).toBase58(), txFeePayer: new PublicKey(authority).toBase58(), maxPositions };
  const r = await fetch(`${API}/v1/exchange/build-register-ixs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  const text = await r.text();
  if (!r.ok) throw new Error(`Phoenix build-register-ixs HTTP ${r.status}: ${text.slice(0, 300)}`);
  const b = JSON.parse(text);
  const { ember } = await exchange();
  return { instructions: b.instructions.map((i: any) => web3(i, ember)) as TransactionInstruction[], traderPda: b.traderPda as string };
}
export async function sendRegister(transactionBase64: string, authority: string, maxPositions = 32) {
  const r = await fetch(`${API}/v1/exchange/send-register-ixs`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ transaction: transactionBase64, traderAuthority: authority, txFeePayer: authority, maxPositions, traderPdaIndex: 0, traderSubaccountIndex: 0 }),
    signal: AbortSignal.timeout(60000) });
  const text = await r.text();
  if (!r.ok) throw new Error(`Phoenix send-register-ixs HTTP ${r.status}: ${text.slice(0, 400)}`);
  return JSON.parse(text);
}

export async function depositInstructions(authority: string, usd: number): Promise<TransactionInstruction[]> {
  const { ember } = await exchange();
  return using(async (c: any) => {
    await c.exchange.ready();
    const r = await c.ixs.buildDepositIxs({ authority: new PublicKey(authority).toBase58(), amount: usdcUnits(usd), traderPdaIndex: 0 });
    return r.instructions.map((i: any) => web3(i, ember));
  });
}
export async function withdrawInstructions(authority: string, usd: number): Promise<TransactionInstruction[]> {
  const { ember } = await exchange();
  return using(async (c: any) => {
    await c.exchange.ready();
    const r = await c.ixs.buildWithdrawIxs({ authority: new PublicKey(authority).toBase58(), amount: usdcUnits(usd), traderPdaIndex: 0 });
    return r.instructions.map((i: any) => web3(i, ember));
  });
}

export type Order = {
  instruction: TransactionInstruction; market: string; side: 'long' | 'short'; lots: string; baseUnits: number;
  limitPrice: number; entryPrice: number; notionalUsd: number; takerFeeUsd: number; reduceOnly: boolean;
};
/** One immediate-or-cancel market order for `lots` base lots, with a price limit from the live book plus slippage. */
export async function marketOrder(p: { authority: string; market: string; side: 'long' | 'short'; lots: bigint; reduceOnly?: boolean; slippageBps?: number; flight?: Flight }): Promise<Order> {
  const m = await marketOf(p.market);
  if (m.status !== 'active') throw new Error(`Phoenix ${m.market} is ${m.status}`);
  if (m.isolatedOnly) throw new Error(`Phoenix ${m.market} trades in an isolated subaccount only`);
  if (p.lots <= 0n) throw new Error('order size rounds below one base lot');
  const slippage = p.slippageBps ?? 100;
  const units = baseLotsToBaseUnits(p.lots, m.baseLotsDecimals) as number;
  const fill = walk(await book(m.market), p.side, units);
  const limitPrice = fill.worstPrice * (1 + (p.side === 'long' ? 1 : -1) * slippage / 10000);
  // k-markets (kBONK, kPEPE…) have negative lot decimals: whole units then
  const size = m.baseLotsDecimals > 0 ? units.toFixed(m.baseLotsDecimals) : String(Math.round(units));
  const instruction = await using(async (c: any) => {
    await c.exchange.ready();
    const orderPacket = await c.orderPackets.buildMarketOrderPacket({ symbol: m.market, side: p.side === 'long' ? Side.Bid : Side.Ask,
      baseUnits: size, priceLimitUsd: String(limitPrice), orderFlags: p.reduceOnly ? OrderFlags.ReduceOnly : OrderFlags.None });
    return web3(await c.ixs.buildPlaceMarketOrder({ authority: new PublicKey(p.authority).toBase58(), symbol: m.market, traderPdaIndex: 0, traderSubaccountIndex: 0, orderPacket }));
  }, p.flight);
  return { instruction, market: m.market, side: p.side, lots: p.lots.toString(), baseUnits: units, limitPrice, entryPrice: fill.entryPrice,
    notionalUsd: fill.notionalUsd, takerFeeUsd: fill.notionalUsd * m.takerFeeRate, reduceOnly: !!p.reduceOnly };
}

/**
 * One resting limit order for `lots` base lots at `priceUsd`, with no builder code. Used only by the local mainnet-fork
 * proof, where a fork-only maker quotes the cloned mark because mainnet market makers do not refresh quotes on a fork.
 */
export async function limitOrder(p: { authority: string; market: string; side: 'long' | 'short'; lots: bigint; priceUsd: number }) {
  const m = await marketOf(p.market);
  if (p.lots <= 0n) throw new Error('order size rounds below one base lot');
  const units = baseLotsToBaseUnits(p.lots, m.baseLotsDecimals) as number;
  const size = m.baseLotsDecimals > 0 ? units.toFixed(m.baseLotsDecimals) : String(Math.round(units));
  const instruction = await using(async (c: any) => {
    await c.exchange.ready();
    const orderPacket = await c.orderPackets.buildLimitOrderPacket({ symbol: m.market, side: p.side === 'long' ? Side.Bid : Side.Ask,
      priceUsd: String(p.priceUsd), baseUnits: size });
    return web3(await c.ixs.buildPlaceLimitOrder({ authority: new PublicKey(p.authority).toBase58(), symbol: m.market, traderPdaIndex: 0, traderSubaccountIndex: 0, orderPacket }));
  });
  return { instruction, market: m.market, side: p.side, lots: p.lots.toString(), priceUsd: p.priceUsd };
}

/** Register Clashy as a Flight builder: ties `authority` (whose own Phoenix trader account collects the fees) to a
 *  builder fee in bps, charged on top of Phoenix's fee on every order routed with it. One-time, signed by `authority`. */
export async function registerBuilder(authority: string, feeBps: number): Promise<TransactionInstruction> {
  if (!Number.isInteger(feeBps) || feeBps < 1 || feeBps > 100) throw new Error('feeBps must be a whole number from 1 to 100');
  return web3(await (R as any).flight.buildRegisterBuilderIx({ traderAuthority: new PublicKey(authority).toBase58(), feeBps: BigInt(feeBps), phoenixEnv: 'prod' }));
}

/** A trader's Phoenix state: registered or not, collateral (USD) and open positions (signed base lots). */
export async function traderStatus(authority: string) {
  const state: any = await using((c: any) => c.api.traders().getTraderStateSnapshot(new PublicKey(authority).toBase58(), { traderPdaIndex: 0 }));
  const subs: { collateral?: string; positions: { symbol: string; basePositionLots: string; entryPriceUsd?: string }[] }[] = state.snapshot.subaccounts || [];
  return {
    authority, state: state.snapshot.capabilities.state as string, registered: state.snapshot.capabilities.state !== 'uninitialized',
    collateralUsd: subs.reduce((n: number, s: any) => n + Number(s.collateral || 0), 0) / 1e6,
    positions: subs.flatMap(s => s.positions.filter(p => BigInt(p.basePositionLots) !== 0n).map(p => ({
      market: p.symbol, baseLots: BigInt(p.basePositionLots), entry: p.entryPriceUsd == null ? null : Number(p.entryPriceUsd),
    }))),
  };
}

/** Public mainnet traders seen in Phoenix's latest fills (used only as simulation actors; nothing is signed for them). */
export async function recentFillSignatures(market = 'SOL', limit = 25): Promise<string[]> {
  const fills: any = await using((c: any) => c.api.trades().getMarketFills(market, { limit }));
  return fills.data.map((f: any) => f.transactionSignature);
}

/** A v0 transaction with a compute limit and a priority fee from recent fees on its writable accounts. */
export async function transaction(connection: Connection, payer: PublicKey, instructions: TransactionInstruction[], opts: { cuLimit?: number; budget?: boolean } = {}) {
  const latest = await connection.getLatestBlockhash('confirmed');
  if (opts.budget === false) {
    const message = new TransactionMessage({ payerKey: payer, recentBlockhash: latest.blockhash, instructions }).compileToV0Message();
    return { tx: new VersionedTransaction(message), latest, microLamports: 0 };
  }
  const writable = [...new Set(instructions.flatMap((i) => i.keys.filter((k) => k.isWritable).map((k) => k.pubkey.toBase58())))].slice(0, 128).map((k) => new PublicKey(k));
  const fees = (await connection.getRecentPrioritizationFees({ lockedWritableAccounts: writable }).catch(() => [])).map((f) => f.prioritizationFee).sort((a, b) => a - b);
  const microLamports = Math.min(200000, Math.max(1000, fees.length ? fees[Math.floor(fees.length * 0.75)] : 1000));
  const message = new TransactionMessage({ payerKey: payer, recentBlockhash: latest.blockhash,
    instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: opts.cuLimit ?? 600000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports }), ...instructions] }).compileToV0Message();
  return { tx: new VersionedTransaction(message), latest, microLamports };
}

/** Keep provider URLs out of service errors, status pages and test output. */
export function mainnetConnection(rpc: string) {
  try {
    return new Connection(rpc, { commitment: 'confirmed', fetch: async (input, init) => {
      try {
        const response = await fetch(input, init);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response;
      } catch (error) {
        const message = (error as Error).message;
        throw new Error(`Mainnet RPC request failed (${/^HTTP [0-9]{3}$/.test(message) ? message : 'connection error'})`);
      }
    } });
  } catch { throw new Error('Invalid CLASHY_PHOENIX_RPC'); }
}

/** simulateTransaction on mainnet with signature checks off: Phoenix's program runs on live accounts, nothing is sent. */
export async function simulate(connection: Connection, tx: VersionedTransaction, { replaceRecentBlockhash = true } = {}) {
  if ((await connection.getGenesisHash()) !== MAINNET_GENESIS) throw new Error('Venue simulation needs a mainnet RPC');
  const r = await connection.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash, commitment: 'confirmed' });
  return { ok: !r.value.err, err: r.value.err, unitsConsumed: r.value.unitsConsumed ?? null, logs: r.value.logs ?? [], slot: r.context.slot };
}
