// Finding a rival: which waiting clash a player should join instead of opening another one. Pure (no chain, no React),
// so tests/match.test.ts runs it as is.

/** Nonces at or above this carry a perps clash's leverage (open-time ms x 1000 + leverage). Plain clashes use open-time ms. */
export const PERPS_NONCE = 1e14;
/** How long a "Find a rival" clash waits, and how long one opened to send to a friend does. */
export const QUICK_SECS = 900;
export const INVITE_SECS = 3600;
/** A clash about to expire is left alone: the join could land after its time. */
const MIN_LEFT_SECS = 20;

export type Waiting = { id: string; creator: string; nonce: number; stake: number; mask: number; secs: number; expiresAt: number };
export type Want = { me: string; stake: number; mask: number; secs: number; lev: number; now: number };

export const nonceLev = (nonce: number) => (nonce >= PERPS_NONCE ? Math.max(1, Math.min(100, nonce % 1000)) : 1);
/** When a clash was opened (unix ms), from its nonce. */
export const openedAt = (nonce: number) => (nonce >= PERPS_NONCE ? Math.floor(nonce / 1000) : nonce);
/** Opened to find anyone. One opened for a friend (an hour) or in a squad's chat (30 min) waits longer and is never
 *  taken by "Find a rival". */
export const isQuick = (d: Waiting) => d.expiresAt - openedAt(d.nonce) / 1000 < QUICK_SECS + 300;

const older = (a: Waiting, b: Waiting) => openedAt(a.nonce) - openedAt(b.nonce) || (a.id < b.id ? -1 : 1);

/** Waiting clashes this player can join with exactly the settings they picked, longest waiting first. `skip` leaves
 *  out ids already tried and lost to someone else; `allowed` keeps test accounts and players apart. */
export function rivalsFor(board: Waiting[], want: Want, allowed: (creator: string) => boolean = () => true, skip: ReadonlySet<string> = new Set()): Waiting[] {
  return board.filter((d) => d.creator !== want.me && d.stake === want.stake && d.mask === want.mask && d.secs === want.secs
    && nonceLev(d.nonce) === want.lev && d.expiresAt - want.now > MIN_LEFT_SECS && isQuick(d) && !skip.has(d.id) && allowed(d.creator)).sort(older);
}

/** Two players who tapped at the same moment both opened a clash. The one who opened later moves over to the earlier
 *  one, so they never swap places; the earlier one stays put (null). */
export function moveTo(mine: Waiting, board: Waiting[], now: number, allowed?: (creator: string) => boolean, skip?: ReadonlySet<string>): Waiting | null {
  if (!isQuick(mine)) return null;
  const want: Want = { me: mine.creator, stake: mine.stake, mask: mine.mask, secs: mine.secs, lev: nonceLev(mine.nonce), now };
  return rivalsFor(board, want, allowed, skip).find((d) => older(d, mine) < 0) ?? null;
}
