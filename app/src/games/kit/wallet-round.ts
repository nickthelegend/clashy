// Which games can stake the wallet's USDC on the house desk, and what the player must know first. The trade behind a round is
// one position settled at the bell; some games have moves it can't follow (an early cash-out, a flip, a second call), so
// the stake row says so before the tap. Games not listed here never open a trade: their rounds are practice money.
import { coinIndex } from './trade-call.ts';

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
  ends: 'Your USDC settles at the bell price.',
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

/** A price with enough digits that two prices a hair apart never read the same. */
export const finePx = (n: number) => (n >= 1 ? n.toLocaleString('en-US', { maximumFractionDigits: 4 }) : String(Number(n.toPrecision(6))));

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

/** The markets of a pool the desk can price a trade on: an on-chain feed, and a volatility to work out odds from. */
export const walletPool = (tickers: string[], volBps: number[], ticker: (sym: string) => string, open: (sym: string) => boolean = () => true) =>
  tickers.filter((s) => { const i = coinIndex(ticker(s)); return i !== null && (volBps[i] ?? 0) > 0 && open(s); });
