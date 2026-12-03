// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * Where each game trade's real position goes: the best Solana venue for that call, or paper with the reason.
 * Researched Nov 29, 2026 (docs/VENUES.md):
 *
 *   call                                   primary                         fallback
 *   SOL/ETH/BTC perp above book depth      Jupiter Perps (also selected with CLASHY_PERPS_VENUE=jupiter)
 *   perp, market Phoenix lists             Phoenix perps (order book)      -
 *   perp long, a token Phoenix doesn't     Jupiter spot: buy the notional  paper
 *   perp short, a token Phoenix doesn't    Pacifica perps                  paper (under its 10 USD min)
 *   perp on gold / silver                   Pacifica perps (Phoenix's are isolated-margin only)
 *   "above entry" yes/no, BTC/ETH, 5 or    Jupiter Prediction: buy the     Phoenix delta hedge
 *     15 minutes, started with a live         same outcome, shares = payout
 *     Up/Down round's window
 *   "above X" yes/no, any other            Phoenix delta hedge             Jupiter spot delta (yes only), paper
 *   "inside the band"                      Phoenix, a dynamic delta hedge  paper (no Phoenix perp)
 *                                            (no venue lists band markets)
 *
 * Pure: the caller passes the live Phoenix rows, the spot mints and the open prediction rounds, so the rules are
 * unit-tested without a network (tests/venues-route.test.ts) and the same rules run in the hedger.
 */
import { KIND, SIDE, hedgeFor, phoenixSymbol, type DeskMarket, type PhoenixRow, type TradeShape } from '../phoenix/hedge.ts';
import { canFill } from '../phoenix/venue.ts';
import { supports, type Asset } from './jupiter-perps.ts';
import type { PacificaMarket } from './pacifica.ts';

export type PredictionRound = { market: string; asset: 'BTC' | 'ETH'; minutes: 5 | 15; opensAt: number; closesAt: number; upOutcome: string; downOutcome: string };
export type PerpsVenue = 'phoenix' | 'jupiter';
export async function perpsVenue(symbol: string, side: 'long' | 'short', usd: number, preference = process.env.CLASHY_PERPS_VENUE): Promise<PerpsVenue> {
  if (!supports(symbol)) return 'phoenix';
  if (preference === 'jupiter') return 'jupiter';
  return await canFill(symbol, side, usd) ? 'phoenix' : 'jupiter';
}

export type Route =
  | { venue: 'phoenix-perp'; symbol: string; side: 'long' | 'short'; notionalUsd: number; approx: boolean; basis: string }
  | { venue: 'jupiter-perps'; symbol: Asset; side: 'long' | 'short'; collateralUsd: number; notionalUsd: number; approx: boolean; basis: string }
  | { venue: 'phoenix-delta'; symbol: string; payoutUsd: number; capUsd: number; basis: string }
  | { venue: 'pacifica-perp'; symbol: string; side: 'long' | 'short'; notionalUsd: number; approx: boolean; basis: string }
  | { venue: 'jupiter-spot'; mint: string; symbol: string; side: 'buy'; notionalUsd: number; approx: boolean; basis: string }
  | { venue: 'jupiter-prediction'; market: string; outcome: string; side: 'up' | 'down'; shares: number; basis: string }
  | { venue: 'paper'; reason: string };

export type RouteContext = {
  desk: DeskMarket[];
  phoenix: PhoenixRow[];
  /** desk symbol -> SPL mint tradable on Jupiter (memes, xStocks) */
  spotMints: Record<string, string>;
  /** open Jupiter Prediction Up/Down rounds */
  rounds: PredictionRound[];
  /** Pacifica's perp markets (shorts on memes Phoenix doesn't list, gold, silver) */
  pacifica?: PacificaMarket[];
  perpsVenue?: PerpsVenue;
  /** Restrict game hedges to perpetual futures. Other callers retain ordinary venue routing. */
  perpOnly?: boolean;
  sigma60Bps?: number;
  maxNotionalUsd?: number;
  now?: number;
  /** when the game trade started (ms); a prediction round is the same bet only if it opened at the same moment */
  startedAt?: number;
};

export function routeFor(t: TradeShape, ctx: RouteContext): Route {
  const m = ctx.desk[t.market];
  if (!m) return { venue: 'paper', reason: `desk market ${t.market} is unknown` };
  const cap = ctx.maxNotionalUsd ?? 250;
  const stakeUsd = t.stake / 1e6;
  if (t.kind === KIND.PERP && ctx.perpsVenue === 'jupiter' && supports(m.sym) && (t.side === SIDE.LONG || t.side === SIDE.SHORT)) {
    const notionalUsd = Math.min(stakeUsd * t.lev, cap);
    return { venue: 'jupiter-perps', symbol: m.sym, side: t.side === SIDE.LONG ? 'long' : 'short',
      notionalUsd, collateralUsd: notionalUsd / t.lev, approx: notionalUsd < stakeUsd * t.lev,
      basis: `stake ${stakeUsd} x ${t.lev}x${notionalUsd < stakeUsd * t.lev ? `, capped at ${cap} USD` : ''}` };
  }
  if (t.kind === KIND.INSIDE) {
    // no venue lists band markets, so the call is replicated: its delta (about 0 at entry, growing as the price nears a
    // band edge) is held on Phoenix and rebalanced through the round by the hedger, then flattened at the bell
    const sym = phoenixSymbol(m, ctx.phoenix);
    const row = ctx.phoenix.find((r) => r.market === sym);
    if (!sym || !row || row.status !== 'active' || row.isolatedOnly) return { venue: 'paper', reason: `no Solana venue lists "inside a band" markets, and Phoenix has no cross-margin ${m.sym} perp to replicate it` };
    if (!(ctx.sigma60Bps && ctx.sigma60Bps > 0)) return { venue: 'paper', reason: `no volatility for ${m.sym}` };
    const payoutUsd = stakeUsd * t.multBps / 1e4;
    return { venue: 'phoenix-delta', symbol: sym, payoutUsd, capUsd: Math.min(cap, payoutUsd * 10),
      basis: `the band call's delta on Phoenix ${sym}, rebalanced through the round (payout ${payoutUsd.toFixed(2)} USDC)` };
  }

  if (!ctx.perpOnly && t.kind === KIND.ABOVE && t.offsetBps === 0 && (m.sym === 'BTC' || m.sym === 'ETH')) {
    // a live Up/Down round of the same length is the same bet: "ends above the price at the start"
    const minutes = Math.round(t.lenSecs / 60);
    const now = ctx.now ?? Date.now();
    // Up/Down rounds run on fixed clock windows and settle on Chainlink's price at the window's start, so only a game
    // round that started within 20 s of that window's open is the same bet (the app can align 5/15-minute games to it)
    const start = ctx.startedAt ?? now;
    const r = ctx.rounds.find((x) => x.asset === m.sym && x.minutes === minutes && x.closesAt > now + 30_000 && Math.abs(x.opensAt - start) <= 20_000);
    if (r && t.lenSecs % 60 === 0) {
      const up = t.side === SIDE.LONG;
      const payoutUsd = stakeUsd * t.multBps / 1e4;
      return { venue: 'jupiter-prediction', market: r.market, outcome: up ? r.upOutcome : r.downOutcome, side: up ? 'up' : 'down',
        shares: Math.min(payoutUsd, cap), basis: `the ${minutes}-minute ${m.sym} Up/Down round, ${payoutUsd.toFixed(2)} shares = the call's payout` };
    }
  }

  const h = hedgeFor(t, ctx.desk, ctx.phoenix, ctx.sigma60Bps, cap);
  if (h.hedge) return { venue: 'phoenix-perp', ...h };
  const why = (h as { reason: string }).reason;

  // Phoenix can't take it: a long can still be mirrored by buying the token itself on Jupiter
  const mint = ctx.spotMints[m.sym];
  const phx = phoenixSymbol(m, ctx.phoenix);
  if (!ctx.perpOnly && mint && t.side === SIDE.LONG && (t.kind === KIND.PERP || t.kind === KIND.ABOVE)) {
    if (t.kind === KIND.PERP) {
      const usd = Math.min(stakeUsd * t.lev, cap);
      return { venue: 'jupiter-spot', mint, symbol: m.sym, side: 'buy', notionalUsd: usd, approx: usd < stakeUsd * t.lev,
        basis: `spot worth stake ${stakeUsd} x ${t.lev}x${usd < stakeUsd * t.lev ? `, capped at ${cap} USD` : ''}${phx ? '' : ' (Phoenix has no perp)'}` };
    }
    const viaPerpRows = hedgeFor({ ...t }, ctx.desk, ctx.phoenix.concat([{ market: m.sym, status: 'active', isolatedOnly: false, markPrice: 1, maxLeverage: 1 }]), ctx.sigma60Bps, cap);
    if (viaPerpRows.hedge) return { venue: 'jupiter-spot', mint, symbol: m.sym, side: 'buy', notionalUsd: viaPerpRows.notionalUsd, approx: true, basis: `${viaPerpRows.basis}, bought as spot` };
  }
  // the rest of what Phoenix can't take (shorts on memes it doesn't list, gold and silver): Pacifica perps
  const pac = (ctx.pacifica ?? []).find((x) => [m.sym, ...(m.aka ?? [])].includes(x.symbol));
  if (pac && (t.kind === KIND.PERP || t.kind === KIND.ABOVE)) {
    const asPerp = hedgeFor(t, ctx.desk, [{ market: m.sym, status: 'active', isolatedOnly: false, markPrice: 1, maxLeverage: pac.maxLeverage }], ctx.sigma60Bps, cap);
    if (asPerp.hedge) {
      if (asPerp.notionalUsd < pac.minOrderUsd) return { venue: 'paper', reason: `${asPerp.notionalUsd.toFixed(2)} USD is under Pacifica's ${pac.minOrderUsd} USD minimum order` };
      return { venue: 'pacifica-perp', symbol: pac.symbol, side: asPerp.side, notionalUsd: asPerp.notionalUsd, approx: asPerp.approx, basis: `${asPerp.basis} (${why})` };
    }
  }
  return { venue: 'paper', reason: why + (t.side === SIDE.SHORT && mint ? '; spot can only mirror a long' : '') };
}

/** Resolve liquidity for this particular trade before applying the pure routing rules. */
export async function routeWithBook(t: TradeShape, ctx: RouteContext) {
  const symbol = ctx.desk[t.market]?.sym;
  if (t.kind !== KIND.PERP || !symbol || !supports(symbol) || (t.side !== SIDE.LONG && t.side !== SIDE.SHORT)) return routeFor(t, ctx);
  const size = Math.min(t.stake / 1e6 * t.lev, ctx.maxNotionalUsd ?? 250);
  const row = ctx.phoenix.find(r => r.market === symbol);
  if (!row || row.isolatedOnly || row.status !== 'active') return routeFor(t, { ...ctx, perpsVenue: 'jupiter' });
  const selected = await perpsVenue(symbol, t.side === SIDE.LONG ? 'long' : 'short', size, ctx.perpsVenue);
  return routeFor(t, { ...ctx, perpsVenue: selected });
}

/** The USD delta of an "inside [lo, hi]" call paying `payoutUsd`, at price `s` with `sigma` the move's std-dev over the
 * time left: payout x (phi(d_lo) - phi(d_hi)) / sigma, d = (strike - s) / (s x sigma). Positive below the band's middle. */
export function insideDelta(payoutUsd: number, s: number, lo: number, hi: number, sigma: number) {
  if (!(sigma > 0) || !(s > 0)) return 0;
  const phi = (x: number) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
  return payoutUsd * (phi((lo - s) / (s * sigma)) - phi((hi - s) / (s * sigma))) / sigma;
}
