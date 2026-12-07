// A round covers one whole UTC minute. Both its open and its close must be after the call.
import type { GeckoCandle } from '../data/coingecko';

export const MINUTE = 60_000;
export const nextMinute = (lockedAt: number) => (Math.floor(lockedAt / MINUTE) + 1) * MINUTE;

export function scorePoolMinute(target: number, side: 'up' | 'down', now: number, candles: readonly GeckoCandle[]) {
  const end = target + MINUTE;
  if (now < end) return { kind: 'wait' } as const;
  if (now > end + 90_000) return { kind: 'refund' } as const;
  const candle = candles.find((c) => c.t === target && c.v > 0);
  if (!candle) return { kind: 'wait' } as const;
  const flat = candle.c === candle.o;
  const won = (candle.c > candle.o) === (side === 'up');
  return { kind: 'settled', candle, multiplier: flat ? 1 : won ? 2 : 0 } as const;
}

/** Pick the Pump: which of the pools gains most from open to close over one whole UTC minute. A pool with no traded
 *  candle in that minute counts as 0%. Settles when every pool has its candle, or 75 s after the minute with the
 *  missing ones at 0%; if none traded, the stake is refunded. A tie at the top with your pick is a push. */
export const PUMP_GRACE = 75_000;
export type PumpLeg = { candle: GeckoCandle | null; move: number };
export function scorePump(target: number, pick: number, now: number, tapes: readonly (readonly GeckoCandle[])[]) {
  const end = target + MINUTE;
  if (now < end) return { kind: 'wait' } as const;
  const legs: PumpLeg[] = tapes.map((tape) => {
    const candle = tape.find((c) => c.t === target && c.v > 0) ?? null;
    return { candle, move: candle ? (candle.c - candle.o) / candle.o : 0 };
  });
  const all = legs.every((l) => l.candle);
  if (!all && now <= end + PUMP_GRACE) return { kind: 'wait' } as const;
  if (!legs.some((l) => l.candle)) return { kind: 'refund' } as const;
  const best = Math.max(...legs.map((l) => l.move));
  const top = legs.flatMap((l, i) => (l.move === best ? [i] : []));
  const multiplier = !top.includes(pick) ? 0 : top.length > 1 ? 1 : PUMP_PAYS;
  return { kind: 'settled', legs, top, multiplier } as const;
}
/** One in three: a fair practice payout. */
export const PUMP_PAYS = 3;
