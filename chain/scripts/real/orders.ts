// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * Real mode: players build and simulate their own Jupiter Perps or Phoenix orders. Phoenix carries Clashy's Flight
 * builder code, so Clashy earns its builder fee on every fill. Clashy never holds a key or the player's money: these
 * functions BUILD transactions awaiting the player signature, simulate each one on
 * mainnet before handing it out, and read the player's Phoenix account. The app signs with the player's embedded
 * wallet and sends.
 *
 * Rails (a call is refused, not trimmed, when it breaks one):
 *   - notional <= CLASHY_REAL_MAX_USD (default 250) and <= collateral x CLASHY_REAL_MAX_LEV (default 10)
 *   - active cross-margin markets on Phoenix, or SOL/ETH/BTC on Jupiter
 *   - a close is reduce-only and sized from the player's actual position
 *
 * Builder: CLASHY_FLIGHT_BUILDER is the public key of Clashy's registered Flight builder (`phoenix-trader.ts builder 5`).
 * Without it orders still go to Phoenix but carry no builder code, and every response says so ("builder": null).
 */
import { Connection, PublicKey } from '@solana/web3.js';
import * as jupiter from '../venues/jupiter-perps.ts';
import { perpsVenue, type PerpsVenue } from '../venues/route.ts';
import * as phx from '../phoenix/venue.ts';

export const MAX_USD = Number(process.env.CLASHY_REAL_MAX_USD ?? 250);
export const MAX_LEV = Number(process.env.CLASHY_REAL_MAX_LEV ?? 10);
if (!(Number.isFinite(MAX_USD) && MAX_USD > 0 && Number.isFinite(MAX_LEV) && MAX_LEV >= 1)) {
  throw new Error('Invalid real order size or leverage limit');
}
export const BUILDER = process.env.CLASHY_FLIGHT_BUILDER ? new PublicKey(process.env.CLASHY_FLIGHT_BUILDER).toBase58() : null;
export const BUILDER_BPS = Number(process.env.CLASHY_FLIGHT_BPS ?? 5);

export class Refused extends Error {}
const wallet = (w: string) => { try { return new PublicKey(w).toBase58(); } catch { throw new Refused('not a Solana address'); } };
const flight = () => (BUILDER ? { builderAuthority: BUILDER } : undefined);

export type Built = {
  tx: string; // base64 transaction awaiting the player's signature
  simulation: { ok: boolean; err: unknown; units: number | null; slot: number };
  builder: { authority: string; bps: number } | null;
  note?: string;
};

async function built(conn: Connection, payer: string, instructions: any[], opts: { budget?: boolean; cuLimit?: number } = {}, note?: string): Promise<Built> {
  const { tx } = await phx.transaction(conn, new PublicKey(payer), instructions, { cuLimit: opts.cuLimit ?? 1_400_000, budget: opts.budget });
  const s = await phx.simulate(conn, tx);
  return { tx: Buffer.from(tx.serialize()).toString('base64'), simulation: { ok: s.ok, err: s.err, units: s.unitsConsumed, slot: s.slot },
    builder: BUILDER ? { authority: BUILDER, bps: BUILDER_BPS } : null, note };
}

/** The player's Phoenix account: registered, collateral, open positions (side, size, entry, Phoenix's mark and the
 *  unrealised P&L before fees), and what real mode allows right now. */
export async function account(w: string) {
  const [st, markets] = await Promise.all([phx.traderStatus(wallet(w)), phx.perpMarkets()]);
  const positions = st.positions.map((p) => {
    const m = markets.find((x) => x.market === p.market);
    const units = m ? Number(p.baseLots) * 10 ** -m.baseLotsDecimals : null; // signed: negative is short
    const mark = m?.markPrice ?? null;
    return { market: p.market, baseLots: p.baseLots.toString(), side: p.baseLots > 0n ? 'long' as const : 'short' as const,
      size: units === null ? null : Math.abs(units), entry: p.entry, mark,
      pnlUsd: units !== null && p.entry !== null && mark !== null ? (mark - p.entry) * units : null };
  });
  return { ...st, positions,
    limits: { maxNotionalUsd: Math.min(MAX_USD, st.collateralUsd * MAX_LEV), maxLev: MAX_LEV }, builder: BUILDER ? { authority: BUILDER, bps: BUILDER_BPS } : null };
}

/** Step 1, once per player: Phoenix's no-referral onboarding (the trader account, 1,520 bytes: about 0.0042 SOL of rent
 *  at mainnet's rate on Dec 12, 2026, paid by the player). The player signs; then POST the signed transaction to /real/register/send and Phoenix co-signs and sends it. */
export async function register(conn: Connection, w: string): Promise<Built> {
  const me = wallet(w);
  if ((await phx.traderStatus(me)).registered) throw new Refused('already registered on Phoenix');
  const r = await phx.buildRegister(me, 32);
  return built(conn, me, r.instructions, { budget: false }, 'sign, then POST { tx } to /real/register/send: Phoenix co-signs as onboarder and sends');
}
export const sendRegister = (signedTx: string, w: string) => phx.sendRegister(signedTx, wallet(w), 32);

/** Step 2: move USDC from the player's wallet into their Phoenix collateral. */
export async function deposit(conn: Connection, w: string, usd: number): Promise<Built> {
  const me = wallet(w);
  if (!(await phx.traderStatus(me)).registered) throw new Refused('register on Phoenix first');
  return built(conn, me, await phx.depositInstructions(me, usd), { cuLimit: 600_000 });
}
export async function withdraw(conn: Connection, w: string, usd: number): Promise<Built> {
  const me = wallet(w);
  return built(conn, me, await phx.withdrawInstructions(me, usd), { cuLimit: 600_000 });
}

type OrderOptions = { venue?: PerpsVenue; collateralUsd?: number; side?: jupiter.Side; position?: string };
function checkedVenue(venue?: PerpsVenue) {
  if (venue !== undefined && venue !== 'jupiter' && venue !== 'phoenix') throw new Refused('venue must be jupiter or phoenix');
  return venue;
}

async function playerPerps(conn: Connection, o: jupiter.PerpsOrder) {
  const s = await phx.simulate(conn, o.tx, { replaceRecentBlockhash: false });
  return {
    venue: 'jupiter' as const, tx: Buffer.from(o.tx.serialize()).toString('base64'), builder: null,
    simulation: { ok: s.ok, err: s.err, units: s.unitsConsumed, slot: s.slot },
    execution: { url: jupiter.EXECUTE_URL, action: o.action },
    order: { market: o.symbol, side: o.side, position: o.position, notionalUsd: Number(o.quote.sizeUsdDelta) / 1e6,
      reduceOnly: o.action === 'decrease-position' },
    note: 'Sign the original transaction as owner, preserving Jupiter signatures. POST { action, serializedTxBase64 } to execution.url.',
  };
}

/** A round's call as a real market order: `notionalUsd` of `symbol` long or short (stake x leverage in the game). */
export async function open(conn: Connection, w: string, symbol: string, side: 'long' | 'short', notionalUsd: number, options: OrderOptions = {}) {
  const me = wallet(w);
  if (side !== 'long' && side !== 'short') throw new Refused('side must be long or short');
  if (!(Number.isFinite(notionalUsd) && notionalUsd > 0)) throw new Refused('notionalUsd must be positive');
  if (notionalUsd > MAX_USD) throw new Refused(`real mode caps one order at ${MAX_USD} USD`);
  const asset = symbol.toUpperCase().replace(/-PERP$/, '');
  if (jupiter.supports(asset)) symbol = asset;
  const venue = checkedVenue(options.venue);
  if (venue === 'jupiter' && !jupiter.supports(symbol)) throw new Refused('Jupiter Perps supports SOL, ETH and BTC');
  if (jupiter.supports(symbol) && await perpsVenue(symbol, side, notionalUsd, venue) === 'jupiter') {
    const collateral = options.collateralUsd ?? Math.ceil(notionalUsd * 1e6 / MAX_LEV) / 1e6;
    if (!Number.isFinite(collateral) || collateral <= 0 || collateral > notionalUsd || notionalUsd > collateral * MAX_LEV) {
      throw new Refused(`USDC collateral must cover 1x to ${MAX_LEV}x leverage`);
    }
    return playerPerps(conn, await jupiter.increase(me, symbol, side, collateral, notionalUsd));
  }
  const st = await phx.traderStatus(me);
  if (!st.registered) throw new Refused('register on Phoenix first');
  if (notionalUsd > st.collateralUsd * MAX_LEV) throw new Refused(`${notionalUsd.toFixed(2)} USD is more than ${MAX_LEV}x your ${st.collateralUsd.toFixed(2)} USD of Phoenix collateral`);
  const { lots } = await phx.lotsFor(symbol, notionalUsd).catch((e) => { throw new Refused(e.message); });
  if (lots <= 0n) throw new Refused(`${notionalUsd.toFixed(2)} USD is below one ${symbol} lot on Phoenix`);
  const o = await phx.marketOrder({ authority: me, market: symbol, side, lots, flight: flight() });
  const { instruction, ...order } = o;
  return { venue: 'phoenix' as const, ...(await built(conn, me, [instruction])), order };
}

/** Close the player's whole position in `symbol` at the bell: reduce-only, sized from the position Phoenix reports. */
export async function close(conn: Connection, w: string, symbol: string, options: OrderOptions = {}) {
  const me = wallet(w);
  const asset = symbol.toUpperCase().replace(/-PERP$/, '');
  if (jupiter.supports(asset)) symbol = asset;
  const venue = checkedVenue(options.venue);
  if (venue === 'jupiter' && !jupiter.supports(symbol)) throw new Refused('Jupiter Perps supports SOL, ETH and BTC');
  const pos = venue === 'jupiter' ? undefined : (await phx.traderStatus(me)).positions.find(p => p.market === symbol);
  if (jupiter.supports(symbol) && venue !== 'phoenix') {
    const matches = (await jupiter.positions(me)).filter(p => p.asset === symbol
      && (!options.side || p.side === options.side) && (!options.position || p.positionPubkey === options.position));
    if (venue === undefined && pos && matches.length) throw new Refused('positions exist on both venues. Specify the venue to close');
    if (matches.length > 1) throw new Refused('specify the side or position address to close');
    if (matches.length === 1) return playerPerps(conn, await jupiter.decrease(me, matches[0]));
    if (venue === 'jupiter' || options.position) throw new Refused(`no matching open Jupiter ${symbol} position for this wallet`);
  }
  if (options.position) throw new Refused('position address does not match a Jupiter position for this wallet');
  if (pos && options.side && options.side !== (pos.baseLots > 0n ? 'long' : 'short')) throw new Refused('side does not match the Phoenix position');
  if (!pos || pos.baseLots === 0n) throw new Refused(`no open ${symbol} position`);
  const o = await phx.marketOrder({ authority: me, market: symbol, side: pos.baseLots > 0n ? 'short' : 'long', lots: pos.baseLots > 0n ? pos.baseLots : -pos.baseLots, reduceOnly: true, flight: flight() });
  const { instruction, ...order } = o;
  return { venue: 'phoenix' as const, ...(await built(conn, me, [instruction])), order };
}
