// Your CoinGecko-rounds streak (Long Tail edition): consecutive UTC days on which you finished at least one Trending
// War, Fresh Pool or Pick the Pump round, and today's record. Read from this device's own practice history only.
import type { GameRun } from '../chain/practice';

export const GECKO_GAMES: ReadonlySet<string> = new Set(['trending-war', 'fresh-pool', 'pick-the-pump', 'category-war', 'survive-ten', 'whale-call']);
const DAY = 86_400_000;
const dayOf = (t: number) => Math.floor(t / DAY);

export function geckoStreak(games: readonly GameRun[], now = Date.now()) {
  const rounds = games.filter((g) => GECKO_GAMES.has(g.gameId) && g.result && g.result !== 'abandoned');
  const days = new Set(rounds.map((g) => dayOf(g.endedAt ?? g.startedAt)));
  const today = dayOf(now);
  // a streak still counts today until you've missed a whole UTC day
  let d = days.has(today) ? today : today - 1;
  let streak = 0;
  while (days.has(d)) { streak++; d--; }
  const todays = rounds.filter((g) => dayOf(g.endedAt ?? g.startedAt) === today);
  return { streak, playedToday: todays.length > 0, today: { rounds: todays.length, won: todays.filter((g) => g.result === 'won').length,
    pnl: todays.reduce((a, g) => a + (g.pnl ?? 0), 0) } };
}
