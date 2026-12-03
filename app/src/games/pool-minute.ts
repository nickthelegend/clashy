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
