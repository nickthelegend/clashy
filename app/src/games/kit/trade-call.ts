// A game round's real position (Nov 27). Each engine passes the call its player made to `g.begin(end, call)`; the game
// screen opens the matching on-chain trade in the background (chain/game-trade.ts) and shows its fill and settlement in
// the result. This file is pure (no React, no chain) so node's test runner can check it: the pricing here mirrors the
// program's math.rs exactly, so the app can quote a trade before it is sent and refuse one the program would refuse.

/** Tickers the program can trade: the config's coins, in index order. SOL/BTC/ETH read MagicBlock's oracle on the
 *  rollup; the stocks read Clashy's crank-pushed feeds. */
export const TRADE_COINS = ['SOL', 'BTC', 'ETH', 'NVDA', 'TSLA', 'AAPL', 'SPY', 'GOOGL'] as const;

/** `why` is what the receipt says the trade stands for; `approx` marks a trade that only approximates the game's call
 *  (the game also scores touches or extra moves the program can't); `secs` overrides the round length (for games whose
 *  first call has its own clock). */
type Common = { ticker: string; why: string; approx?: boolean; secs?: number };
export type PerpCall = Common & { kind: 'perp'; side: 'long' | 'short'; lev: number };
export type AboveCall = Common & { kind: 'above'; side: 'yes' | 'no'; offsetBps: number };
export type InsideCall = Common & { kind: 'inside'; side: 'yes' | 'no'; bandBps: number };
export type TradeCall = PerpCall | AboveCall | InsideCall;

/** A round with no matching position says why, so the result screen can show it instead of pretending. */
export type NoTrade = { kind: 'none'; why: string };

export const MIN_TRADE_SECS = 10;
export const MAX_TRADE_SECS = 3_600;
export const MAX_LEV = 100;

/** Normalizes a market's ticker ("SOL-PERP", "sol", "BTC/USD", "xNVDA") to its coin index, or null when no on-chain
 *  coin matches. */
export function coinIndex(ticker: string): number | null {
  const t = ticker.toUpperCase().replace(/^X(?=[A-Z]{3,5}$)/, '').replace(/[-/ ].*$/, '').replace(/PERP$/, '');
  const i = (TRADE_COINS as readonly string[]).indexOf(t);
  return i < 0 ? null : i;
}

// ------------------------------------------------------------------ pricing, mirrored from chain/programs/clashy/src/math.rs
const PHI_PPM = [
  500_000, 539_828, 579_260, 617_911, 655_422, 691_462, 725_747, 758_036, 788_145, 815_940, 841_345, 864_334, 884_930,
  903_200, 919_243, 933_193, 945_201, 955_435, 964_070, 971_283, 977_250, 982_136, 986_097, 989_276, 991_802, 993_790,
  995_339, 996_533, 997_445, 998_134, 998_650, 999_032, 999_313, 999_517, 999_663, 999_767, 999_841, 999_892, 999_928,
  999_952, 999_968,
];
const tdiv = (a: number, b: number) => Math.trunc(a / b);

/** Phi(z) in ppm, z in thousandths (the program's linear table). */
export function phiPpm(zMilli: number): number {
  if (zMilli < 0) return 1_000_000 - phiPpm(-zMilli);
  const i = Math.trunc(zMilli / 100);
  if (i >= 40) return PHI_PPM[40];
  return PHI_PPM[i] + tdiv((PHI_PPM[i + 1] - PHI_PPM[i]) * (zMilli % 100), 100);
}

export function sigmaBps(vol60sBps: number, lenSecs: number): number {
  return tdiv(vol60sBps * Math.floor(Math.sqrt(tdiv(lenSecs * 1_000_000, 60))), 1_000);
}

/** Win probability (ppm) of a prediction; null when the coin has no volatility set (no predictions on it). */
export function winPpm(call: AboveCall | InsideCall, sigma: number): number | null {
  if (sigma <= 0) return null;
  const pYes = call.kind === 'above'
    ? phiPpm(tdiv(-call.offsetBps * 1_000, sigma))
    : 2 * phiPpm(tdiv(call.bandBps * 1_000, sigma)) - 1_000_000;
  const p = call.side === 'yes' ? pYes : 1_000_000 - pYes;
  return Math.min(1_000_000, Math.max(0, p));
}

/** A prediction's payout on a win in bps of the stake, or null outside 5%..95% (the program refuses those). */
export function multBps(pPpm: number, edgeBps: number, capBps: number): number | null {
  if (pPpm < 50_000 || pPpm > 950_000) return null;
  const fair = Math.floor((10_000 * 1_000_000) / pPpm);
  return Math.max(10_000, Math.min(capBps, Math.floor((fair * (10_000 - edgeBps)) / 10_000)));
}

/** The program's perp settlement: [payout, fee] in USDC units for a stake and a P&L in bps. */
export function perpPayout(stake: number, pnlBps: number, edgeBps: number): [number, number] {
  const pnl = Math.max(-10_000, Math.min(10_000, pnlBps));
  const gross = tdiv(stake * (10_000 + pnl), 10_000);
  const fee = Math.floor((Math.max(0, gross - stake) * edgeBps) / 10_000);
  return [gross - fee, fee];
}

export type Desk = { edgeBps: number; maxMultBps: number; volBps: number[]; house: number };
export type Quote =
  | { ok: true; coin: number; lenSecs: number; cover: number; multBps: number | null; maxPayout: number }
  | { ok: false; why: string };

/** What the program would lock and pay for this call, or why it would refuse it. Units are USDC base units. */
export function quote(call: TradeCall, stake: number, lenSecs: number, desk: Desk): Quote {
  const coin = coinIndex(call.ticker);
  if (coin === null) return { ok: false, why: `${call.ticker} has no on-chain market (tradable: ${TRADE_COINS.join(', ')})` };
  const len = Math.round(lenSecs);
  if (len < MIN_TRADE_SECS || len > MAX_TRADE_SECS) return { ok: false, why: `a trade runs ${MIN_TRADE_SECS} s to ${MAX_TRADE_SECS / 60} min; this round is ${len} s` };
  if (call.kind === 'perp') {
    if (!(call.lev >= 1 && call.lev <= MAX_LEV)) return { ok: false, why: `leverage ${call.lev}x is outside 1–${MAX_LEV}x` };
    if (desk.house < stake) return { ok: false, why: "the house vault can't cover this trade right now" };
    return { ok: true, coin, lenSecs: len, cover: stake, multBps: null, maxPayout: 2 * stake - Math.floor((stake * desk.edgeBps) / 10_000) };
  }
  if (call.kind === 'inside' && !(call.bandBps > 0)) return { ok: false, why: 'a band must be wider than zero' };
  const p = winPpm(call, sigmaBps(desk.volBps[coin] ?? 0, len));
  if (p === null) return { ok: false, why: `predictions aren't open on ${TRADE_COINS[coin]}` };
  const m = multBps(p, desk.edgeBps, desk.maxMultBps);
  if (m === null) return { ok: false, why: `no fair odds: a ${(p / 10_000).toFixed(1)}% chance is outside 5–95%` };
  const cover = Math.floor((stake * (m - 10_000)) / 10_000);
  if (desk.house < cover) return { ok: false, why: "the house vault can't cover this trade right now" };
  return { ok: true, coin, lenSecs: len, cover, multBps: m, maxPayout: Math.floor((stake * m) / 10_000) };
}

/** Helpers engines use to state their call. */
type Opts = { approx?: boolean; secs?: number };
export const perp = (ticker: string, side: 'long' | 'short', lev: number, why: string, o: Opts = {}): PerpCall => ({ kind: 'perp', ticker, side, lev: Math.max(1, Math.min(MAX_LEV, Math.round(lev))), why, ...o });
export const above = (ticker: string, side: 'yes' | 'no', offsetBps: number, why: string, o: Opts = {}): AboveCall => ({ kind: 'above', ticker, side, offsetBps: Math.round(offsetBps), why, ...o });
export const inside = (ticker: string, side: 'yes' | 'no', bandBps: number, why: string, o: Opts = {}): InsideCall => ({ kind: 'inside', ticker, side, bandBps: Math.max(1, Math.round(bandBps)), why, ...o });
export const noTrade = (why: string): NoTrade => ({ kind: 'none', why });
/** A target price as a signed offset from the live price, in bps. */
export const offsetOf = (target: number, live: number) => (live > 0 ? ((target / live) - 1) * 10_000 : 0);

/** One line for the receipt: what was traded. */
export function describe(call: TradeCall): string {
  return `${call.approx ? '≈ ' : ''}${describeRaw(call)}`;
}
function describeRaw(call: TradeCall): string {
  if (call.kind === 'perp') return `${call.side === 'long' ? 'Long' : 'Short'} ${call.ticker} ${call.lev}x`;
  if (call.kind === 'above') {
    const at = call.offsetBps === 0 ? 'now' : `${call.offsetBps > 0 ? '+' : ''}${(call.offsetBps / 100).toFixed(2)}%`;
    return `${call.side === 'yes' ? 'Yes' : 'No'}: ${call.ticker} ends above ${at}`;
  }
  return `${call.side === 'yes' ? 'Yes' : 'No'}: ${call.ticker} ends within ±${(call.bandBps / 100).toFixed(2)}%`;
}
