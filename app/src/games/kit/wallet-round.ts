// Which games can stake the wallet's USDC on the house desk, and what the player must know first. The trade behind a round is
// one position settled at the bell; some games have moves it can't follow (an early cash-out, a flip, a second call), so
// the stake row says so before the tap. Games not listed here never open a trade: their rounds are practice money.
import type { Started } from './api.ts';
import { MAX_LEV, coinIndex } from './trade-call.ts';

/** bell: the trade asks the game's own question. ends: the game also scores the way there. open: the game can be left
 *  early, the trade can't. first: only the round's first call is traded. */
export type WalletKind = 'bell' | 'ends' | 'open' | 'first';
const ENGINE: Record<string, WalletKind> = {
  updown: 'bell', guess: 'bell', range: 'bell',
  roulette: 'ends', path: 'ends', survive: 'ends', touch: 'ends', ko: 'ends',
  cashout: 'open', timer: 'open', addonce: 'open', flip: 'open',
  streak: 'first', tower: 'first',
};
export const WALLET_NOTE: Record<WalletKind, string | undefined> = {
  bell: undefined,
  ends: 'Your USDC settles at the bell. It has its own odds.',
  open: 'Your USDC trade stays open until the bell.',
  first: 'Your USDC is on the first call only.',
};

type Def = { engine: string; p?: object };
export function walletKind(def: Def): WalletKind | null {
  const mode = (def.p as { mode?: string } | undefined)?.mode;
  if (def.engine === 'guess' && mode === 'peak') return null; // the highest price, not one at the bell
  if (def.engine === 'range' && mode !== 'bell') return 'ends';
  return ENGINE[def.engine] ?? null;
}

/** What the stake row says about the trade before the tap. A game above the program's 100x says what the trade runs at. */
export function walletNote(def: Def): string | undefined {
  const kind = walletKind(def);
  const lev = Number((def.p as { lev?: number } | undefined)?.lev ?? 0);
  if (kind === 'open' && lev > MAX_LEV) return `Your USDC trades at ${MAX_LEV}× until the bell.`;
  return kind ? WALLET_NOTE[kind] : undefined;
}

/** A long or short needs no odds, so it runs on every market of the desk; a yes/no call needs a measured volatility. (`ko`
 *  games are all above 100x, where the trade is a yes/no call.) */
export const needsOdds = (def: Def) => !['cashout', 'timer', 'addonce', 'flip'].includes(def.engine);

/** A price with enough digits that two prices a hair apart never read the same. */
export const finePx = (n: number) => (n >= 1 ? n.toLocaleString('en-US', { maximumFractionDigits: 4 }) : String(Number(n.toPrecision(6))));

/** Where a round starts: at its trade's own entry and bell when there is one, else at the price and time of the tap. `t` is
 *  when its price path starts, `t0` the start its clock counts from. */
export function startOf(r: true | Started, p: number, t0: number, secs: number, now = Date.now()): { p: number; t: number; t0: number; endsAt: number } {
  if (r === true) return { p, t: t0, t0, endsAt: t0 + secs * 1000 };
  return { p: r.entry, t: now, t0: r.endsAt - secs * 1000, endsAt: r.endsAt };
}

type Terms = { kind: number; side: number; entry: number; strikeLo: number; strikeHi: number };
const line = (v: Terms, px: (raw: number) => string) => (v.kind === 1 ? `${v.side === 1 ? 'above' : 'below'} ${px(v.strikeLo)}` : `${v.side === 1 ? 'inside' : 'outside'} ${px(v.strikeLo)} – ${px(v.strikeHi)}`);
/** What a live trade still needs: "You need above 0.0603". */
export const needWords = (v: Terms, px: (raw: number) => string) => (v.kind === 0 ? `${v.side === 1 ? 'Long' : 'Short'} from ${px(v.entry)}` : `You need ${line(v, px)}`);

/** The settled trade in plain words, with the prices on Solana that decided it (kind: 0 perp, 1 above, 2 inside; side 1 =
 *  long or yes). The game's own chart can end a hair away from these. */
export function settledWords(v: { kind: number; side: number; entry: number; exit: number; strikeLo: number; strikeHi: number; ko: boolean; voided: boolean }, sym: string, px: (raw: number) => string): string {
  if (v.voided) return 'No fair price at the bell. Your stake is back.';
  if (v.kind === 1 && v.exit === v.strikeLo) return `${sym} ended exactly on your line, ${px(v.exit)}.`;
  if (v.kind === 0) return `${sym} went from ${px(v.entry)} to ${px(v.exit)}.${v.ko ? ' Knocked out.' : ''}`;
  return `${sym} ended at ${px(v.exit)}. You needed ${line(v, px)}.`;
}

/** The markets of a pool the desk can open this trade on: an on-chain feed and, for a yes/no call, a volatility to price it. */
export const walletPool = (tickers: string[], volBps: number[], ticker: (sym: string) => string, odds = true, open: (sym: string) => boolean = () => true) =>
  tickers.filter((s) => { const i = coinIndex(ticker(s)); return i !== null && (!odds || (volBps[i] ?? 0) > 0) && open(s); });
