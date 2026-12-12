// Rules for the three Dec 12 Long Tail games (Category War, Survive Ten, Whale Call). Pure functions: every input is a
// CoinGecko reading passed in, so tests run without the network (app/tests/long-tail.test.ts).
import type { GeckoCandle } from '../data/coingecko';
/** One minute (the same value as ./pool-minute.ts MINUTE; not imported, so node --test loads this file directly). */
const MINUTE = 60_000;

// ── Category War ────────────────────────────────────────────────────────────────────────────────────────────────────
/** One basket coin: its market-cap weight at the start, its entry quote and (once seen) its first quote after the bell. */
export type BasketLeg = { id: string; weight: number; p0: number; t0: number; p1?: number; t1?: number };
/** A quote older than this can't start a round. */
export const ENTRY_FRESH_MS = 120_000;
/** After the bell, coins still without a post-bell quote this long are dropped from their basket. */
export const BELL_GRACE_MS = 150_000;
/** A basket still needs this share of its starting weight quoted after the bell, or the round is refunded. */
export const MIN_COVER = 0.5;

/** The basket's market-cap-weighted move, from entry to bell, over the coins that have a bell quote. */
export function basketMove(legs: readonly BasketLeg[]) {
  const total = legs.reduce((a, l) => a + l.weight, 0);
  const seen = legs.filter((l) => l.p1 !== undefined);
  const w = seen.reduce((a, l) => a + l.weight, 0);
  const move = w > 0 ? seen.reduce((a, l) => a + l.weight * (l.p1! / l.p0 - 1), 0) / w : 0;
  return { move, cover: total > 0 ? w / total : 0, coins: seen.length };
}

/** Settles a Category War: the narrative whose basket moved more (in %) wins. Equal moves push. */
export function settleNarrative(you: readonly BasketLeg[], bot: readonly BasketLeg[], end: number, now: number) {
  if (now < end) return { kind: 'wait' } as const;
  const all = [...you, ...bot].every((l) => l.p1 !== undefined);
  if (!all && now < end + BELL_GRACE_MS) return { kind: 'wait' } as const;
  const a = basketMove(you), b = basketMove(bot);
  if (a.cover < MIN_COVER || b.cover < MIN_COVER) return { kind: 'refund' } as const;
  const multiplier = a.move === b.move ? 1 : a.move > b.move ? 2 : 0;
  return { kind: 'settled', you: a, bot: b, multiplier } as const;
}

// ── Survive Ten ──────────────────────────────────────────────────────────────────────────────────────────────────────
export const SURVIVE_MS = 10 * MINUTE;
/** How often a busy pump.fun pool launched in the last 24 h closed at least `floor` below where a ten-minute window
 *  opened, measured from CoinGecko's one-minute candles on 2026-12-12 05:15 UTC: 1,325 windows on 141 pools. */
export const SURVIVE_MEASURED = { at: '2026-12-12 05:15 UTC', pools: 141, windows: 1325 } as const;
export const FLOORS = [
  { pct: 5, hit: 341 / 1325 },
  { pct: 10, hit: 210 / 1325 },
  { pct: 20, hit: 96 / 1325 },
] as const;
/** Fair practice payouts from the measured rates, rounded down: Breaks pays about 1 ÷ hit rate, Holds 1 ÷ (1 − rate). */
export function floorPays(hit: number) {
  return { breaks: Math.floor(10 / hit) / 10, holds: Math.floor(100 / (1 - hit)) / 100 };
}

/** Scores a Survive Ten call. The window is ten whole UTC minutes from `target`. The entry is the open of the first
 *  traded minute in the window; the floor breaks when any closed minute in the window closes at or below
 *  entry × (1 − floor). A break ends the round at once; otherwise it settles 60 s after the window, once the last
 *  minute has closed. No traded minute at all in the window: stake back. */
export function scoreFloor(target: number, floorPct: number, side: 'holds' | 'breaks', now: number, candles: readonly GeckoCandle[]) {
  const end = target + SURVIVE_MS;
  const inWindow = candles.filter((c) => c.t >= target && c.t < end && c.v > 0).sort((a, b) => a.t - b.t);
  const first = inWindow[0];
  if (first) {
    const line = first.o * (1 - floorPct / 100);
    const breach = inWindow.find((c) => c.c <= line);
    const low = Math.min(...inWindow.map((c) => c.c));
    if (breach) return { kind: 'settled', broke: true, entry: first.o, line, low, at: breach.t, minutes: inWindow.length, won: side === 'breaks' } as const;
    if (now >= end + MINUTE) return { kind: 'settled', broke: false, entry: first.o, line, low, at: null, minutes: inWindow.length, won: side === 'holds' } as const;
    return { kind: 'wait', entry: first.o, line, low } as const;
  }
  if (now >= end + MINUTE) return { kind: 'refund' } as const;
  return { kind: 'wait' } as const;
}

// ── Whale Call ───────────────────────────────────────────────────────────────────────────────────────────────────────
/** Follow a buy or fade a sell means up; the other two mean down. */
export const whaleSide = (kind: 'buy' | 'sell', call: 'follow' | 'fade') => ((kind === 'buy') === (call === 'follow') ? 'up' : 'down') as 'up' | 'down';
/** Whales older than this aren't offered: the next minute should still be about them. */
export const WHALE_FRESH_MS = 5 * MINUTE;
