// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * How one Clashy game trade becomes a real Phoenix position (the house hedge).
 *
 * A game trade is the player against Clashy's house desk: the desk takes the other side and locks the player's maximum
 * win as cover. The hedger mirrors the PLAYER's exposure on Phoenix's order book, so the desk is flat and the round's
 * P&L is made on a real market:
 *
 *   perp   long or short, stake x leverage of notional. Exact while the move stays inside the trade's +/-100% cap; at a
 *          knock-out the trade finishes and the hedge is closed with it.
 *   above  a yes/no on "ends above entry + offset". A binary option's exposure is its delta, not its stake, so the
 *          hedge is the delta-equivalent notional: payout x density at the strike / sigma (zero-drift normal, the same
 *          model the program prices with, docs/GAME-TRADES.md), at most 10x the payout. Marked "≈".
 *   inside a yes/no on "ends inside entry +/- band": no direction to hedge at entry (its delta is ~0), so no order.
 *
 * Pure functions: no network, so they are unit-tested with real market rows (tests/phoenix-hedge.test.ts).
 */

export const KIND = { PERP: 0, ABOVE: 1, INSIDE: 2 } as const;
export const SIDE = { LONG: 1, SHORT: 2 } as const;
export const STATUS = { OPEN: 0, LIVE: 1, FINISHED: 2, SETTLED: 3, CANCELLED: 4 } as const;

export type TradeShape = {
  kind: number; side: number; lev: number; stake: number /* USDC base units (6 dp) */; multBps: number;
  offsetBps: number; lenSecs: number; market: number;
};
export type DeskMarket = { sym: string; aka?: string[]; sigma60Bps?: number };
export type PhoenixRow = { market: string; status: string; isolatedOnly: boolean; markPrice: number | null; maxLeverage: number };

/** The Phoenix symbol for a desk market (sym or one of its aliases), or null when Phoenix doesn't list it. */
export function phoenixSymbol(m: DeskMarket, rows: PhoenixRow[]): string | null {
  const names = [m.sym, ...(m.aka ?? [])];
  for (const n of names) {
    const hit = rows.find((r) => r.market === n) ?? rows.find((r) => r.market.toUpperCase() === n.toUpperCase());
    if (hit) return hit.market;
  }
  return null;
}

/** Standard normal density. */
const phi = (x: number) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);

export type Hedge =
  | { hedge: true; symbol: string; side: 'long' | 'short'; notionalUsd: number; approx: boolean; basis: string }
  | { hedge: false; reason: string };

/**
 * The Phoenix order that mirrors one game trade. `sigma60Bps` is the coin's 60-second volatility the desk prices with
 * (needed for "above" calls only).
 */
export function hedgeFor(t: TradeShape, desk: DeskMarket[], rows: PhoenixRow[], sigma60Bps?: number, maxNotionalUsd = 250): Hedge {
  const h = rawHedge(t, desk, rows, sigma60Bps);
  if (!h.hedge || h.notionalUsd <= maxNotionalUsd) return h;
  // a near-the-money binary's delta can be many times its stake; the desk caps any one hedge (CLASHY_PHOENIX_MAX_USD)
  return { ...h, notionalUsd: maxNotionalUsd, approx: true, basis: `${h.basis}; capped at ${maxNotionalUsd} USD` };
}

function rawHedge(t: TradeShape, desk: DeskMarket[], rows: PhoenixRow[], sigma60Bps?: number): Hedge {
  const m = desk[t.market];
  if (!m) return { hedge: false, reason: `desk market ${t.market} is unknown` };
  const symbol = phoenixSymbol(m, rows);
  if (!symbol) return { hedge: false, reason: `Phoenix doesn't list ${m.sym}` };
  const row = rows.find((r) => r.market === symbol)!;
  if (row.status !== 'active') return { hedge: false, reason: `Phoenix ${symbol} is ${row.status}` };
  if (row.isolatedOnly) return { hedge: false, reason: `Phoenix ${symbol} is isolated-margin only` };
  if (t.side !== SIDE.LONG && t.side !== SIDE.SHORT) return { hedge: false, reason: `bad side ${t.side}` };
  const stakeUsd = t.stake / 1e6;
  const side = t.side === SIDE.LONG ? 'long' : 'short';
  if (t.kind === KIND.PERP) {
    return { hedge: true, symbol, side, notionalUsd: stakeUsd * t.lev, approx: false, basis: `stake ${stakeUsd} x ${t.lev}x` };
  }
  if (t.kind === KIND.ABOVE) {
    const sigma = (sigma60Bps ?? 0) / 1e4 * Math.sqrt(Math.max(1, t.lenSecs) / 60);
    if (!(sigma > 0)) return { hedge: false, reason: `no volatility for ${m.sym}` };
    const payoutUsd = stakeUsd * t.multBps / 1e4;
    // d(price of a cash-or-nothing call)/d(ln S) = phi(d) / sigma, so its USD delta is payout x phi(d) / sigma
    const d = -(t.offsetBps / 1e4) / sigma;
    const delta = payoutUsd * phi(d) / sigma;
    // over 60 s a near-the-money binary's delta is many times its payout; the desk never hedges one call with more than
    // 10x its payout (the rest of that risk stays in the house cover, which already backs the full payout)
    const notionalUsd = Math.min(delta, payoutUsd * 10);
    // a "yes" is long the move above the strike; a "no" is short it
    return { hedge: true, symbol, side, notionalUsd, approx: true,
      basis: `delta of a ${payoutUsd.toFixed(2)} USDC binary at sigma ${(sigma * 100).toFixed(3)}%${notionalUsd < delta ? ', capped at 10x the payout' : ''}` };
  }
  if (t.kind === KIND.INSIDE) return { hedge: false, reason: 'an "inside the band" call has no direction to hedge at entry' };
  return { hedge: false, reason: `unknown trade kind ${t.kind}` };
}
