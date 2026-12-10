// MIT · Copyright (c) 2026 Nivesh Gajengi
// The relay's half of the geofence (growth item G6), so it isn't client-only. On mainnet every USDC stake is real
// money, so a mainnet relay refuses to sponsor an instruction that puts a player's USDC at stake unless the request
// carries a fresh location answer signed by play.clashy.fun/api/geo (header x-clashy-geo, app/api/geo-token.ts) for a
// place the one list allows (app/src/data/geo.ts). Settling, cancelling, refunding and withdrawing are never gated, so
// nobody's money is stuck behind the check. Devnet and the local stack don't check (test USDC has no value).
//
// The secret is the env var CLASHY_GEO_SECRET (the same value as on the Vercel project); without it a mainnet relay
// refuses every money-opening instruction with "Setup required" (503) instead of letting it through.
import { createRequire } from 'node:module';
import type { GeoClaims } from '../../app/api/geo-token.ts';
import { Refusal } from './relay-guard.ts';
// app/ has no "type": "module", so tsx loads its files as CommonJS: require them (as scripts/game-perps.ts does)
const { GeoTokenError, verifyGeo } = createRequire(import.meta.url)('../../app/api/geo-token.ts') as typeof import('../../app/api/geo-token.ts');

/** Clashy instructions that move a player's (or a squad chest's) USDC into a stake. */
export const MONEY_OPENING_IXS = new Set([
  'open_duel', 'join_duel', // 1v1 clashes: escrow the stake
  'create_tournament', 'join_tournament', // Royales: escrow the entry
  'declare_war', 'accept_war', 'enlist_war', // squad wars: members enlist their own chest shares as the stake
  'deposit_chest', // money into a squad chest (it funds war stakes)
  'open_trade', // a game round's trade against the house desk
]);

export type GeoGate = { enforced: boolean; secret: string | undefined };

/** Throws a Refusal when this transaction opens a stake without a valid location answer; returns the checked claims
 *  (or null when nothing needed checking). */
export function geoGate(gate: GeoGate, ixNames: string[], token: string | undefined, now = Date.now()): GeoClaims | null {
  if (!gate.enforced) return null;
  const money = ixNames.filter((n) => MONEY_OPENING_IXS.has(n));
  if (!money.length) return null;
  try {
    return verifyGeo(token, gate.secret, now);
  } catch (e) {
    if (e instanceof GeoTokenError) throw new Refusal(`${money[0]}: ${e.message}`, e.status);
    throw e;
  }
}
