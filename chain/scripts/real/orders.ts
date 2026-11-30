// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * Real mode: a player's call becomes the player's OWN order on Phoenix's perps order book, carrying Clashy's Flight
 * builder code, so Clashy earns its builder fee on every fill. Clashy never holds a key or the player's money: these
 * functions only BUILD unsigned transactions (fee payer and signer = the player's wallet), simulate each one on
 * mainnet before handing it out, and read the player's Phoenix account. The app signs with the player's embedded
 * wallet and sends.
 *
 * Rails (a call is refused, not trimmed, when it breaks one):
 *   - notional <= CLASHY_REAL_MAX_USD (default 250) and <= collateral x CLASHY_REAL_MAX_LEV (default 10)
 *   - only Phoenix perps that are active and cross-margin
 *   - a close is reduce-only and sized from the player's actual position
 *
 * Builder: CLASHY_FLIGHT_BUILDER is the public key of Clashy's registered Flight builder (`phoenix-trader.ts builder 5`).
 * Without it orders still go to Phoenix but carry no builder code, and every response says so ("builder": null).
 */
import { Connection, PublicKey } from '@solana/web3.js';
import * as phx from '../phoenix/venue.ts';

export const MAX_USD = Number(process.env.CLASHY_REAL_MAX_USD ?? 250);
export const MAX_LEV = Number(process.env.CLASHY_REAL_MAX_LEV ?? 10);
export const BUILDER = process.env.CLASHY_FLIGHT_BUILDER ? new PublicKey(process.env.CLASHY_FLIGHT_BUILDER).toBase58() : null;
export const BUILDER_BPS = Number(process.env.CLASHY_FLIGHT_BPS ?? 5);

export class Refused extends Error {}
const wallet = (w: string) => { try { return new PublicKey(w).toBase58(); } catch { throw new Refused('not a Solana address'); } };
const flight = () => (BUILDER ? { builderAuthority: BUILDER } : undefined);

export type Built = {
  tx: string; // base64 v0 transaction, unsigned; the player's wallet is the fee payer and the only signer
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

/** The player's Phoenix account: registered, collateral, open positions, and what real mode allows right now. */
export async function account(w: string) {
  const st = await phx.traderStatus(wallet(w));
  return { ...st, positions: st.positions.map((p) => ({ market: p.market, baseLots: p.baseLots.toString() })),
    limits: { maxNotionalUsd: Math.min(MAX_USD, st.collateralUsd * MAX_LEV), maxLev: MAX_LEV }, builder: BUILDER ? { authority: BUILDER, bps: BUILDER_BPS } : null };
}

/** Step 1, once per player: Phoenix's no-referral onboarding (the trader account, about 0.0084 SOL of rent paid by the
 *  player). The player signs; then POST the signed transaction to /real/register/send and Phoenix co-signs and sends it. */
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

/** A round's call as a real market order: `notionalUsd` of `symbol` long or short (stake x leverage in the game). */
export async function open(conn: Connection, w: string, symbol: string, side: 'long' | 'short', notionalUsd: number): Promise<Built & { order: Omit<phx.Order, 'instruction'> }> {
  const me = wallet(w);
  if (side !== 'long' && side !== 'short') throw new Refused('side must be long or short');
  if (!(notionalUsd > 0)) throw new Refused('notionalUsd must be positive');
  if (notionalUsd > MAX_USD) throw new Refused(`real mode caps one order at ${MAX_USD} USD`);
  const st = await phx.traderStatus(me);
  if (!st.registered) throw new Refused('register on Phoenix first');
  if (notionalUsd > st.collateralUsd * MAX_LEV) throw new Refused(`${notionalUsd.toFixed(2)} USD is more than ${MAX_LEV}x your ${st.collateralUsd.toFixed(2)} USD of Phoenix collateral`);
  const { lots } = await phx.lotsFor(symbol, notionalUsd).catch((e) => { throw new Refused(e.message); });
  if (lots <= 0n) throw new Refused(`${notionalUsd.toFixed(2)} USD is below one ${symbol} lot on Phoenix`);
  const o = await phx.marketOrder({ authority: me, market: symbol, side, lots, flight: flight() });
  const { instruction, ...order } = o;
  return { ...(await built(conn, me, [instruction])), order };
}

/** Close the player's whole position in `symbol` at the bell: reduce-only, sized from the position Phoenix reports. */
export async function close(conn: Connection, w: string, symbol: string): Promise<Built & { order: Omit<phx.Order, 'instruction'> }> {
  const me = wallet(w);
  const pos = (await phx.traderStatus(me)).positions.find((p) => p.market === symbol);
  if (!pos || pos.baseLots === 0n) throw new Refused(`no open ${symbol} position`);
  const o = await phx.marketOrder({ authority: me, market: symbol, side: pos.baseLots > 0n ? 'short' : 'long', lots: pos.baseLots > 0n ? pos.baseLots : -pos.baseLots, reduceOnly: true, flight: flight() });
  const { instruction, ...order } = o;
  return { ...(await built(conn, me, [instruction])), order };
}
