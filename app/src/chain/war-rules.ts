// What a war trade card may promise, mirrored from the round-5 program (chain/programs/clashy/src/lib.rs:
// execute_proposal, war_quorum, two_yes_voters, war_trades_close, war_book_ok). The squad screen shows "Passed · fire
// it" only when execute_proposal would accept the trade right now; otherwise it names the one thing still missing.
// No dependencies, so the tests can run it against the program's rules.

/** Mirrors constants.rs (round 5). */
export const WAR_LAST_CALL_SECS = 60;
export const WAR_EXECUTE_SECS = 120;
export const WAR_MAX_POSITIONS = 10;
/** MAX_CLAN_LEV: a side's open war exposure (size × leverage) may reach one full-size trade at 20×. */
export const WAR_MAX_EXPOSURE_X = 20;
const BPS = 10_000;

/** When a war stops taking trades: 60 s before the bell, or a quarter of the war when it is shorter than 4 minutes. */
export const warTradesClose = (endTs: number, duration: number) => endTs - Math.min(WAR_LAST_CALL_SECS, Math.floor(duration / 4));

/** A ticket majority: yes over half of all the USDC enlisted on the side (silence never passes a war trade). */
export const warQuorum = (yes: number, sideEnlisted: number) => yes * 2 > sideEnlisted;

export type WarTradeInput = {
  /** Unix seconds. */
  now: number;
  /** The proposal's deadline (the program pulls it to at most WAR_EXECUTE_SECS after the vote that passed it). */
  deadline: number;
  /** The war's bell and length, unix seconds / seconds. */
  endTs: number; duration: number;
  /** Ticket-weighted yes, and the USDC enlisted on the squad's side (WarPool.enlisted[side]). */
  yes: number; sideEnlisted: number;
  /** How many members hold a ticket on the side (WarPool.tickets[side]) and how many different ones voted yes. */
  sideHolders: number; yesVoters: number;
  /** The trade, and the side's war capital (War.chest_a / chest_b) it is sized on. */
  coin: number; dir: number; lev: number; sizeBps: number; capital: number;
  /** The squad's open positions (every one opened in this war). */
  open: { coin: number; side: number; lev: number; notional: number }[];
};

export type WarTradeState =
  /** Still collecting votes: `yesShare` of the side's tickets said yes, over half is needed. */
  | { kind: 'voting'; yesShare: number }
  /** The ticket majority is there but only one member said yes, and the side has two or more. */
  | { kind: 'needs-second' }
  /** execute_proposal would accept it now. */
  | { kind: 'ready' }
  /** Its window is over (unvoted, or passed and not fired within 120 s). */
  | { kind: 'expired' }
  /** The war's last call: no war trade from here to the bell. `secs` is how long that window is. */
  | { kind: 'last-call'; secs: number }
  /** The squad already holds the other direction on this coin. */
  | { kind: 'opposite' }
  /** Ten positions are open already, or this trade would take the side past one full-size 20× trade. */
  | { kind: 'cap'; why: 'positions' | 'exposure' };

/** The state of one war trade, in the order execute_proposal checks it. */
export function warTradeState(x: WarTradeInput): WarTradeState {
  if (x.now > x.deadline || x.now >= x.endTs) return { kind: 'expired' };
  const close = warTradesClose(x.endTs, x.duration);
  if (x.now >= close) return { kind: 'last-call', secs: x.endTs - close };
  if (!warQuorum(x.yes, x.sideEnlisted)) return { kind: 'voting', yesShare: x.sideEnlisted ? x.yes / x.sideEnlisted : 0 };
  if (x.open.length >= WAR_MAX_POSITIONS) return { kind: 'cap', why: 'positions' };
  if (x.open.some((p) => p.coin === x.coin && p.side !== x.dir)) return { kind: 'opposite' };
  const notional = Math.floor((x.capital * x.sizeBps) / BPS);
  const exposure = x.open.reduce((s, p) => s + p.notional * p.lev, notional * x.lev);
  if (exposure > x.capital * WAR_MAX_EXPOSURE_X) return { kind: 'cap', why: 'exposure' };
  if (x.sideHolders >= 2 && x.yesVoters < 2) return { kind: 'needs-second' };
  return { kind: 'ready' };
}

/** The card's one line for a state that isn't ready (null when it is). */
export function warTradeLine(s: WarTradeState): string | null {
  switch (s.kind) {
    case 'ready': return null;
    case 'voting': return `Backed by ${Math.round(s.yesShare * 100)}% of tickets · needs over 50%`;
    case 'needs-second': return 'Needs one more member’s yes · two members must back a war trade';
    case 'expired': return 'Expired · not fired in time';
    case 'last-call': return s.secs >= 60 ? 'Closed for the final minute · no war trades now' : `Closed for the last ${s.secs} s · no war trades now`;
    case 'opposite': return 'Blocked · the squad holds the other side of this coin';
    case 'cap': return s.why === 'positions' ? `Blocked · ${WAR_MAX_POSITIONS} trades already open` : 'Blocked · past one full-size 20× trade in all';
  }
}

/** Distinct wallets that voted yes on a proposal, from its Vote records. */
export const yesVoterCount = (votes: { voter: string; yes: boolean }[]) => new Set(votes.filter((v) => v.yes).map((v) => v.voter)).size;

/* ---------- before the war: who can do what, and until when ---------- */

/** Mirrors constants.rs: the rival's captain has this long to start the war once the notice is over. */
export const WAR_ACCEPT_SECS = 86_400;
/** MIN_STAKE: what each side needs enlisted before a war can start (USDC base units). */
export const WAR_MIN_SIDE = 1_000_000;

/** Time left, in as few characters as it takes: "2d 4h", "11h 59m", "4:05", "9s". */
export const fmtLeft = (s: number) => {
  const t = Math.max(0, Math.ceil(s));
  if (t >= 86_400) return `${Math.floor(t / 86_400)}d ${Math.floor((t % 86_400) / 3600)}h`;
  if (t >= 3600) return `${Math.floor(t / 3600)}h ${Math.floor((t % 3600) / 60)}m`;
  if (t >= 60) return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  return `${t}s`;
};

/** A fixed length in words: "1 day", "2 hours", "1:30". */
export const fmtSpan = (s: number) => {
  const [n, unit] = s >= 86_400 && s % 86_400 === 0 ? [s / 86_400, 'day'] : s >= 3600 && s % 3600 === 0 ? [s / 3600, 'hour'] : [0, ''];
  return n ? `${n} ${unit}${n === 1 ? '' : 's'}` : fmtLeft(s);
};

/** Where a declared war stands (enlist_closes, roster_closes and accept_war in lib.rs). `secs` is how long it stays there. */
export type DeclaredPhase =
  /** First half of the notice: members of both squads enlist, or take their ticket back. */
  | { kind: 'enlist'; secs: number }
  /** Second half: nobody joins any more, a ticket can still come back. */
  | { kind: 'roster'; secs: number }
  /** The notice is over: the challenged squad's captain can start the war. */
  | { kind: 'accept'; secs: number }
  /** Nobody started it in time: anyone can clear it, and every ticket comes back in full. */
  | { kind: 'expired' };

export function declaredPhase(now: number, startTs: number, endTs: number): DeclaredPhase {
  const rosterCloses = endTs - WAR_ACCEPT_SECS;
  const enlistCloses = rosterCloses - Math.floor(Math.max(0, rosterCloses - startTs) / 2);
  if (now > endTs) return { kind: 'expired' };
  if (now < enlistCloses) return { kind: 'enlist', secs: enlistCloses - now };
  if (now < rosterCloses) return { kind: 'roster', secs: rosterCloses - now };
  return { kind: 'accept', secs: endTs - now };
}

/** When a captain may declare or accept: a captain who took the squad over waits out the tenure, its founder doesn't
 *  (captain_since: no record means the founder still leads). */
export const captainReadyAt = (since: number | null, tenureSecs: number) => (since === null ? 0 : since + tenureSecs);

/** Why accept_war would refuse right now, in the order a captain can do something about it; null when it would go through. */
export function acceptBlock(x: { now: number; readyAt: number; enlisted: readonly [number, number]; otherWar: boolean; openTrades: number }): string | null {
  if (x.enlisted[0] < WAR_MIN_SIDE || x.enlisted[1] < WAR_MIN_SIDE) return 'Too few enlisted to start';
  if (x.now < x.readyAt) return `New captains wait. ${fmtLeft(x.readyAt - x.now)} left.`;
  if (x.otherWar) return 'Finish your other war first';
  if (x.openTrades > 0) return 'Both squads must close their trades';
  return null;
}

/** One war as one of my squads sees it: the title, the line under it and the button. Inbox and the squad tab share it. */
export type WarNews = { title: string; line: string; action: 'Enlist' | 'Start' | 'Fight' | 'Claim' | 'Clear' | 'Open' };
export function warNews(x: {
  now: number; rival: string; status: number; startTs: number; endTs: number;
  /** My squad declared it. */ weCalled: boolean; captain: boolean; ticket: boolean;
  enlisted: readonly [number, number];
  /** WarPool.state (2 settled, 3 refund) and whether my side won; null while it runs or when it was a tie. */
  pool: number | null; won: boolean | null;
}): WarNews | null {
  if (x.ticket && x.pool === 3) return { title: `War with ${x.rival} called off`, line: 'Your money is waiting', action: 'Claim' };
  if (x.ticket && x.pool === 2) return { title: x.won === null ? `Tied with ${x.rival}` : x.won ? `You beat ${x.rival}` : `${x.rival} won`, line: 'Your share is waiting', action: 'Claim' };
  if (x.status === 1) return { title: `War with ${x.rival}`, line: x.endTs > x.now ? `${fmtLeft(x.endTs - x.now)} left` : 'Settling', action: 'Fight' };
  if (x.status !== 0) return null;
  const p = declaredPhase(x.now, x.startTs, x.endTs);
  const title = x.weCalled ? `You challenged ${x.rival}` : `${x.rival} wants a war`;
  if (p.kind === 'enlist') return x.ticket ? { title, line: 'You’re in', action: 'Open' } : { title, line: `Enlist within ${fmtLeft(p.secs)}`, action: 'Enlist' };
  if (p.kind === 'roster') return { title, line: `Can start in ${fmtLeft(p.secs)}`, action: 'Open' };
  if (p.kind === 'accept') {
    if (x.enlisted[0] < WAR_MIN_SIDE || x.enlisted[1] < WAR_MIN_SIDE) return { title, line: 'Too few enlisted to start', action: 'Open' };
    if (!x.weCalled && x.captain) return { title, line: `${fmtLeft(p.secs)} left to start it`, action: 'Start' };
    return { title, line: `${x.weCalled ? 'They have' : 'Your captain has'} ${fmtLeft(p.secs)} to start`, action: 'Open' };
  }
  // expired: it only matters to the squad it still ties up, and to whoever has money in it
  return x.weCalled || x.ticket ? { title: `War with ${x.rival} never started`, line: x.ticket ? 'Clear it to get your money' : 'Clear it to call another', action: 'Clear' } : null;
}
