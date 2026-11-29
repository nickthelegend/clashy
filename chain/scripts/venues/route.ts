// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * Where each game trade's real position goes: the best Solana venue for that call, or paper with the reason.
 * Researched Nov 29, 2026 (docs/VENUES.md):
 *
 *   call                                   primary                         fallback
 *   perp, market Phoenix lists             Phoenix perps (order book)      -
 *   perp long, a token Phoenix doesn't     Jupiter spot: buy the notional  paper
 *   perp short, a token Phoenix doesn't    paper (no Solana venue shorts it)
 *   "above entry" yes/no, BTC/ETH, 5 or    Jupiter Prediction: buy the     Phoenix delta hedge
 *     15 minutes, started with a live         same outcome, shares = payout
 *     Up/Down round's window
 *   "above X" yes/no, any other            Phoenix delta hedge             Jupiter spot delta (yes only), paper
 *   "inside the band"                      paper (no Solana venue lists band markets)
 *
 * Pure: the caller passes the live Phoenix rows, the spot mints and the open prediction rounds, so the rules are
 * unit-tested without a network (tests/venues-route.test.ts) and the same rules run in the hedger.
 */
import { KIND, SIDE, hedgeFor, phoenixSymbol, type DeskMarket, type PhoenixRow, type TradeShape } from '../phoenix/hedge.ts';

export type PredictionRound = { market: string; asset: 'BTC' | 'ETH'; minutes: 5 | 15; opensAt: number; closesAt: number; upOutcome: string; downOutcome: string };
export type Route =
  | { venue: 'phoenix-perp'; symbol: string; side: 'long' | 'short'; notionalUsd: number; approx: boolean; basis: string }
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
  if (t.kind === KIND.INSIDE) return { venue: 'paper', reason: 'no Solana venue lists "inside a band" markets' };

  if (t.kind === KIND.ABOVE && t.offsetBps === 0 && (m.sym === 'BTC' || m.sym === 'ETH')) {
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

  // Phoenix can't take it: a long can still be mirrored by buying the token itself on Jupiter
  const mint = ctx.spotMints[m.sym];
  const phx = phoenixSymbol(m, ctx.phoenix);
  if (mint && t.side === SIDE.LONG && (t.kind === KIND.PERP || t.kind === KIND.ABOVE)) {
    if (t.kind === KIND.PERP) {
      const usd = Math.min(stakeUsd * t.lev, cap);
      return { venue: 'jupiter-spot', mint, symbol: m.sym, side: 'buy', notionalUsd: usd, approx: usd < stakeUsd * t.lev,
        basis: `spot worth stake ${stakeUsd} x ${t.lev}x${usd < stakeUsd * t.lev ? `, capped at ${cap} USD` : ''}${phx ? '' : ' (Phoenix has no perp)'}` };
    }
    const viaPerpRows = hedgeFor({ ...t }, ctx.desk, ctx.phoenix.concat([{ market: m.sym, status: 'active', isolatedOnly: false, markPrice: 1, maxLeverage: 1 }]), ctx.sigma60Bps, cap);
    if (viaPerpRows.hedge) return { venue: 'jupiter-spot', mint, symbol: m.sym, side: 'buy', notionalUsd: viaPerpRows.notionalUsd, approx: true, basis: `${viaPerpRows.basis}, bought as spot` };
  }
  return { venue: 'paper', reason: h.reason + (t.side === SIDE.SHORT && mint ? '; spot can only mirror a long' : '') };
}
