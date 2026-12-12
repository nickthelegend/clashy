// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * Mainnet Lite, step 2 of 3: the clash, scored from the chain. Two players each hold their own Phoenix position over the
 * same window, one long and one short on the same market; the better percentage return wins and an equal return ties.
 * There is no pot: each player keeps their own position and its P&L, and the win is Elo and trophies. A passed squad
 * vote becomes one order per member, each signed by that member. Pure: no network, no clock (callers pass `now`).
 */
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { PublicKey } from '@solana/web3.js';
import { LiteError, type Fill } from './legs.ts';

export type Side = 'long' | 'short';
export const NO_POT = 'No pot on mainnet yet: you keep your own position; the win is Elo and trophies.';
/** Block times are whole seconds and can trail the server's clock; an open this close to the start still counts. */
export const SKEW_SECS = 3;
export const GRACE_SECS = 120;
export const WINDOWS = [60, 120, 300, 900] as const;

export type Seat = { wallet: string; side: Side; open?: Fill; close?: Fill };
/** Where both legs trade: Phoenix (default) or Jupiter Perps (mainnet only; jupiter-legs.ts). One venue per clash. */
export type Venue = 'phoenix' | 'jupiter';
export const VENUES: readonly Venue[] = ['phoenix', 'jupiter'];
export type Result = {
  state: 'scored' | 'void'; at: number; winner: string | null; tie: boolean; why: string;
  returns: { wallet: string; side: Side; pnlQuoteLots: string | null; notionalQuoteLots: string | null; returnBps: number | null }[];
};
export type Clash = {
  id: string; genesis: string; cluster: 'mainnet' | 'fork'; venue: Venue; market: string; usd: number;
  windowSecs: number; graceSecs: number; createdAt: number; startsAt: number | null; endsAt: number | null;
  seats: Seat[]; result: Result | null; receipts: { wallet: string; signature: string; slot: number; memo: string }[];
};

/** The Memo every leg of this clash carries, signed by the player's wallet in the same transaction as the order. */
export const clashMemo = (id: string) => `clashy-lite:clash:${id}`;
export const squadMemo = (id: string) => `clashy-lite:squad:${id}`;

/**
 * Before any chain read: the leg must have been sent to the cluster this clash runs on (the client says where it sent
 * it, the clash recorded its genesis at creation, and the server reads one cluster), and a signature counts once.
 */
export function admit(o: { signature: unknown; claimedGenesis: unknown; clashGenesis: string; serverGenesis: string; used: Record<string, string> }): string {
  if (o.claimedGenesis !== o.serverGenesis || o.clashGenesis !== o.serverGenesis) {
    throw new LiteError('genesis', `Genesis mismatch: the leg was sent to ${String(o.claimedGenesis).slice(0, 12)}…, this clash runs on ${o.clashGenesis.slice(0, 12)}…`);
  }
  const sig = o.signature;
  if (typeof sig !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(sig)) throw new LiteError('input', 'Not a transaction signature');
  if (o.used[sig]) throw new LiteError('replay', `Signature already used (${o.used[sig]})`);
  return sig;
}

export const isWallet = (w: unknown): w is string => { try { return typeof w === 'string' && new PublicKey(w).toBase58() === w; } catch { return false; } };
const want = (side: Side, action: 'open' | 'close') => ((side === 'long') === (action === 'open') ? 'bought' : 'sold');

export function newClash(o: { id: string; genesis: string; cluster: 'mainnet' | 'fork'; market: string; usd: number; windowSecs: number; wallet: string; side: Side; now: number; venue?: Venue }): Clash {
  if (!isWallet(o.wallet)) throw new LiteError('input', 'Not a Solana address');
  const venue = o.venue ?? 'phoenix';
  if (!VENUES.includes(venue)) throw new LiteError('venue', `Venue must be one of ${VENUES.join(', ')}`);
  if (o.side !== 'long' && o.side !== 'short') throw new LiteError('input', 'Pick long or short');
  if (!(WINDOWS as readonly number[]).includes(o.windowSecs)) throw new LiteError('input', `Window must be one of ${WINDOWS.join(', ')} seconds`);
  if (!(Number.isFinite(o.usd) && o.usd > 0 && o.usd <= 250)) throw new LiteError('input', 'Size must be above 0 and at most 250 USD');
  return { id: o.id, genesis: o.genesis, cluster: o.cluster, venue, market: o.market, usd: o.usd, windowSecs: o.windowSecs,
    graceSecs: GRACE_SECS, createdAt: o.now, startsAt: null, endsAt: null, seats: [{ wallet: o.wallet, side: o.side }], result: null, receipts: [] };
}

/** The rival takes the other side; the window starts now. */
export function joinClash(c: Clash, wallet: string, now: number) {
  if (!isWallet(wallet)) throw new LiteError('input', 'Not a Solana address');
  if (c.seats.length !== 1 || c.startsAt !== null) throw new LiteError('state', 'This clash already has two players');
  if (c.seats[0].wallet === wallet) throw new LiteError('seat', "You can't clash yourself");
  c.seats.push({ wallet, side: c.seats[0].side === 'long' ? 'short' : 'long' });
  c.startsAt = now;
  c.endsAt = now + c.windowSecs;
}

export const seatOf = (c: Clash, wallet: string) => {
  const s = c.seats.find(x => x.wallet === wallet);
  if (!s) throw new LiteError('seat', 'This wallet is not in the clash');
  return s;
};

/** Record a chain-read fill as the seat's open or close, or refuse it. */
export function acceptLeg(c: Clash, action: 'open' | 'close', fill: Fill) {
  const seat = seatOf(c, fill.wallet);
  if (c.result) throw new LiteError('state', 'This clash is already scored');
  if ((fill.venue ?? 'phoenix') !== (c.venue ?? 'phoenix')) throw new LiteError('venue', `Wrong venue: this clash trades on ${c.venue === 'jupiter' ? 'Jupiter Perps' : 'Phoenix'}`);
  if (fill.market !== c.market) throw new LiteError('market', `Wrong market: the clash trades ${c.market}`);
  if (c.startsAt === null || c.endsAt === null) throw new LiteError('window', 'Leg opened outside the clash window: the clash has not started (no rival yet)');
  if (fill.direction !== want(seat.side, action)) throw new LiteError('side', `Wrong side: your call is ${seat.side}, so the ${action} must ${want(seat.side, action) === 'bought' ? 'buy' : 'sell'}`);
  if (action === 'open') {
    if (seat.open) throw new LiteError('state', 'Your open is already recorded');
    if (fill.blockTime < c.startsAt - SKEW_SECS || fill.blockTime > c.endsAt) throw new LiteError('window', 'Leg opened outside the clash window');
    // a Jupiter close realises the whole position's P&L, so the open must start the position from zero
    if (fill.venue === 'jupiter' && fill.positionSizeAfter !== fill.quoteLots) throw new LiteError('size', 'Open a new Jupiter position for the clash: this one already held size before the open');
    seat.open = fill;
  } else {
    if (!seat.open) throw new LiteError('state', 'Record your open first');
    if (seat.close) throw new LiteError('state', 'Your close is already recorded');
    if (fill.slot <= seat.open.slot || fill.blockTime > c.endsAt + c.graceSecs) throw new LiteError('window', 'Leg closed outside the clash window');
    if (fill.baseLots !== seat.open.baseLots) throw new LiteError('size', `The close must flatten the whole open (${seat.open.baseLots} lots), not ${fill.baseLots}`);
    if (fill.venue === 'jupiter' && (fill.position !== seat.open.position || fill.positionSizeAfter !== '0')) throw new LiteError('size', 'The close must fully close the Jupiter position the open started');
    seat.close = fill;
  }
}

/** A seat's realised P&L and notional in quote lots (1e-6 USD), from its two fills only. Phoenix: the quote paid and
 *  received net of Phoenix's fee, less any Flight builder fee Flight logged on either leg. Jupiter: the close's realised
 *  P&L less Jupiter's fee on each leg (what the position's collateral actually gained or lost: tests/jupiter-legs.test.ts
 *  checks it against the collateral paid in and paid out). */
export function seatReturn(s: Seat) {
  if (!s.open || !s.close) return null;
  if (s.open.venue === 'jupiter') {
    const fees = BigInt(s.open.venueFeeQuoteLots ?? '0') + BigInt(s.close.venueFeeQuoteLots ?? '0');
    return { pnl: BigInt(s.close.pnlQuoteLots ?? '0') - fees, notional: BigInt(s.open.quoteLots) };
  }
  const open = BigInt(s.open.quoteLots), close = BigInt(s.close.quoteLots);
  const fees = BigInt(s.open.builderFeeQuoteLots ?? '0') + BigInt(s.close.builderFeeQuoteLots ?? '0');
  const pnl = (s.side === 'long' ? close - open : open - close) - fees;
  return { pnl, notional: open };
}

/** Both closed: the better return wins. Past the window and grace: a seat that closed beats one that didn't; neither is void. */
export function score(c: Clash, now: number): Result | null {
  if (c.result) return c.result;
  if (c.startsAt === null || c.endsAt === null) return null;
  const r = c.seats.map(seatReturn);
  const done = r.every(Boolean);
  if (!done && now <= c.endsAt + c.graceSecs) return null;
  const returns = c.seats.map((s, i) => ({ wallet: s.wallet, side: s.side, pnlQuoteLots: r[i] ? String(r[i]!.pnl) : null,
    notionalQuoteLots: r[i] ? String(r[i]!.notional) : null, returnBps: r[i] ? Number((r[i]!.pnl * 1_000_000n) / r[i]!.notional) / 100 : null }));
  let result: Result;
  if (done) {
    const [a, b] = r as { pnl: bigint; notional: bigint }[];
    const cmp = a.pnl * b.notional - b.pnl * a.notional; // a.pnl/a.notional vs b.pnl/b.notional, exactly
    result = cmp === 0n
      ? { state: 'scored', at: now, winner: null, tie: true, why: 'Equal returns: a tie', returns }
      : { state: 'scored', at: now, winner: c.seats[cmp > 0n ? 0 : 1].wallet, tie: false, why: 'Better % return', returns };
  } else {
    const closed = c.seats.filter((_, i) => r[i]);
    result = closed.length === 1
      ? { state: 'scored', at: now, winner: closed[0].wallet, tie: false, why: 'The rival did not open and close a leg in the window', returns }
      : { state: 'void', at: now, winner: null, tie: false, why: 'Neither player opened and closed a leg in the window', returns };
  }
  c.result = result;
  return result;
}

export type Rating = { elo: number; trophies: number; wins: number; losses: number; ties: number };
export const START_ELO = 1000;
const K = 32;
export const TROPHIES = { win: 30, tie: 10, loss: -15 };
/** Elo (K 32, start 1000) and trophies (+30 win, +10 tie, -15 loss, never below 0) for a scored clash. A void clash changes nothing. */
export function rate(ratings: Record<string, Rating>, result: Result) {
  if (result.state !== 'scored') return;
  const [a, b] = result.returns.map(x => x.wallet);
  const ra = (ratings[a] ??= { elo: START_ELO, trophies: 0, wins: 0, losses: 0, ties: 0 });
  const rb = (ratings[b] ??= { elo: START_ELO, trophies: 0, wins: 0, losses: 0, ties: 0 });
  const sa = result.tie ? 0.5 : result.winner === a ? 1 : 0;
  const ea = 1 / (1 + 10 ** ((rb.elo - ra.elo) / 400));
  const delta = Math.round(K * (sa - ea));
  ra.elo += delta; rb.elo -= delta;
  for (const [r, s] of [[ra, sa], [rb, 1 - sa]] as const) {
    if (s === 0.5) { r.ties++; r.trophies += TROPHIES.tie; } else if (s === 1) { r.wins++; r.trophies += TROPHIES.win; } else { r.losses++; r.trophies = Math.max(0, r.trophies + TROPHIES.loss); }
  }
}

/* ---------- squad copy ---------- */

export type SquadCallInput = { squad: string; market: string; side: Side; usd: number; members: string[]; expires: number };
/** The exact text each member's wallet signs to vote (a message signature: no transaction, no fee). */
export function voteMessage(call: SquadCallInput, vote: 'yes' | 'no') {
  return ['Clashy squad call (Mainnet Lite)', `squad: ${call.squad}`, `market: ${call.market}`, `side: ${call.side}`, `usd per member: ${call.usd}`,
    `members: ${[...call.members].sort().join(',')}`, `expires: ${new Date(call.expires * 1000).toISOString()}`, `vote: ${vote}`].join('\n');
}

export type SquadVote = { wallet: string; vote: 'yes' | 'no'; signature: string };
/** The squad label: a name or the squad's on-chain address (base58, up to 44 characters). */
export const SQUAD_LABEL_MAX = 44;

/** Checks the call's members and label, and that it has not expired. */
export function checkCall(call: SquadCallInput, now: number) {
  if (!Array.isArray(call.members) || !call.members.length || call.members.length > 25 || !call.members.every(isWallet) || new Set(call.members).size !== call.members.length) throw new LiteError('input', 'Members must be 1 to 25 distinct Solana addresses');
  if (!call.squad || call.squad.length > SQUAD_LABEL_MAX) throw new LiteError('input', `Name the squad (up to ${SQUAD_LABEL_MAX} characters)`);
  if (!Number.isFinite(call.expires) || now > call.expires) throw new LiteError('vote', 'The vote expired');
}

/** One member's vote: a member of the call, yes or no, and an ed25519 signature of voteMessage by that member's key. */
export function verifyVote(call: SquadCallInput, v: SquadVote) {
  if (!v || !call.members.includes(v.wallet)) throw new LiteError('vote', `${v?.wallet} is not a member of this call`);
  if (v.vote !== 'yes' && v.vote !== 'no') throw new LiteError('vote', 'A vote is yes or no');
  let ok = false;
  try { ok = nacl.sign.detached.verify(Buffer.from(voteMessage(call, v.vote)), bs58.decode(v.signature), new PublicKey(v.wallet).toBytes()); } catch { ok = false; }
  if (!ok) throw new LiteError('vote', `The vote from ${v.wallet} is not signed by that wallet`);
}

/** Counts verified votes so far: passed once more than half of all members said yes; failed once that can't happen. */
export function countVotes(call: SquadCallInput, votes: SquadVote[]) {
  const seen = new Set<string>();
  let yes = 0;
  for (const v of votes) {
    verifyVote(call, v);
    if (seen.has(v.wallet)) throw new LiteError('vote', `${v.wallet} voted twice`);
    seen.add(v.wallet);
    if (v.vote === 'yes') yes++;
  }
  const n = call.members.length, no = seen.size - yes;
  return { yes, no, members: n, passed: yes * 2 > n, failed: (n - no) * 2 <= n };
}

/** All votes at once: checks every vote's ed25519 signature against its member's address; passes with more than half
 *  of all members voting yes. */
export function tallyVotes(call: SquadCallInput, votes: SquadVote[], now: number) {
  checkCall(call, now);
  const t = countVotes(call, votes);
  if (!t.passed) throw new LiteError('vote', `The vote did not pass (${t.yes} of ${t.members} members voted yes)`);
  return { yes: t.yes, no: t.no, members: t.members };
}
