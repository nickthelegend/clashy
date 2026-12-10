// A perps clash between two people, practice (Dec 10). The perps clash is each player's OWN order on the same Phoenix
// market for 60 seconds; nothing passes between them and Clashy only keeps score. Against a friend it is async: you
// play your round, then send a link carrying your trade (coin, side, leverage, score). The friend opens the same
// market for their own 60 seconds and the two scores are compared on the result screen; they can send theirs back.
//
// The score is the return on SIZE: net P&L (price move less Phoenix fees and funding) ÷ the position's size. Two
// traders on the same side of the same move score the same whatever leverage each took, so leverage can't buy the win:
// it only changes how much each makes or loses (and how close each sits to liquidation, which still scores as a loss
// of the whole margin). Clashy Bot rounds use the same score. No dependencies, so the tests can run it.

export const CHALLENGE_COINS = ['SOL', 'BTC', 'ETH'] as const;
export type ChallengeCoin = (typeof CHALLENGE_COINS)[number];
export type OwnChallenge = {
  coin: ChallengeCoin; side: 'long' | 'short'; lev: number;
  /** Score: net P&L ÷ size, in percent. */
  ros: number;
  /** Net P&L ÷ margin, in percent (shown, not scored). */
  roi: number;
  /** The challenger's referral code: their handle, or a guest code (g-…). */
  from?: string;
};

/** Net P&L ÷ size, in percent: the score of a perps clash. */
export const returnOnSize = (net: number, size: number) => (size > 0 ? (net / size) * 100 : 0);

/** Who wins on score. Scores within a hundredth of a basis point are a dead heat. */
export function winnerOf(mine: number, theirs: number): 'you' | 'rival' | 'tie' {
  return Math.abs(mine - theirs) < 1e-4 ? 'tie' : mine > theirs ? 'you' : 'rival';
}

/** One side's numbers, live or at the bell: `ros` (net ÷ size, the score) and `roi` (net ÷ margin, context only). */
export type SideNums = { ros: number; roi: number };
export const sideNums = (net: number, size: number, margin: number): SideNums =>
  ({ ros: returnOnSize(net, size), roi: margin > 0 ? (net / margin) * 100 : 0 });

/** What the live board shows: both sides on the SCORE, so the leader on screen (big numbers, tug bar, colours) is the
 *  side the bell would pick at this price. Return on margin rides along as context; it never decides who leads. */
export function liveBoard(you: SideNums, them: SideNums) {
  return { my: you.ros, their: them.ros, myRoi: you.roi, theirRoi: them.roi, leader: winnerOf(you.ros, them.ros) };
}

/** The link's `vs` value: side.leverage.score.marginReturn, e.g. "l.10.0.0342.0.34". */
export function encodeChallenge(c: Pick<OwnChallenge, 'side' | 'lev' | 'ros' | 'roi'>): string {
  return `${c.side === 'long' ? 'l' : 's'}.${Math.round(c.lev)}.${c.ros.toFixed(4)}.${c.roi.toFixed(2)}`;
}

/** Reads a challenge from the link (coin, vs, ref). Anything malformed or out of range is no challenge. */
export function decodeChallenge(coin?: string | null, vs?: string | null, from?: string | null): OwnChallenge | null {
  if (!coin || !vs || !(CHALLENGE_COINS as readonly string[]).includes(coin)) return null;
  const m = /^([ls])\.(\d{1,2})\.(-?\d{1,3}(?:\.\d{1,4})?)\.(-?\d{1,4}(?:\.\d{1,2})?)$/.exec(vs);
  if (!m) return null;
  const lev = Number(m[2]), ros = Number(m[3]), roi = Number(m[4]);
  if (lev < 1 || lev > 50 || !Number.isFinite(ros) || !Number.isFinite(roi) || ros < -100 || ros > 100) return null;
  const ok = from && /^[A-Za-z0-9_.-]{1,44}$/.test(from) ? from : undefined;
  return { coin: coin as ChallengeCoin, side: m[1] === 'l' ? 'long' : 'short', lev, ros, roi, from: ok };
}

/** How the challenger is named on screen: @handle, or "A friend" for a guest code. */
export const challengerName = (from?: string) => (!from || /^g-/.test(from) ? 'A friend' : `@${from}`);

/** "+0.034%" with enough places for a 60-second move. */
export const fmtScore = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(Math.abs(n) < 1 ? 3 : 2)}%`;
