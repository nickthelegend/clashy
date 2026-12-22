// What the program's check_stake (lib.rs) still allows a player to stake today, worked out the same way it does: a raised
// limit counts once its 24 hours are up, the day's total starts again at 00:00 UTC, and a break allows nothing.
export type Limits = { dailyLimit: number; pendingLimit: number; pendingAt: number; stakedToday: number; day: number; breakUntil: number };

/** USDC left to stake today (0 on a break). Times are unix seconds. */
export function stakeLeft(p: Limits, now = Date.now() / 1000): number {
  if (now < p.breakUntil) return 0;
  const limit = p.pendingAt && now >= p.pendingAt ? p.pendingLimit : p.dailyLimit;
  return Math.max(0, limit - (p.day === Math.floor(now / 86_400) ? p.stakedToday : 0));
}
