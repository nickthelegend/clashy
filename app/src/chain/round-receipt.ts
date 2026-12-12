// Round receipts (Long Tail edition, Dec 2026): after a Trending War or Fresh Pool round, the player's wallet writes a
// compact record of the round to Solana devnet as an SPL Memo, so anyone can check which CoinGecko observations settled
// it. This file only encodes; ./receipt-send.ts signs and sends through the sponsor relay. No Clashy program change.
import { Buffer } from 'buffer';
import { PublicKey, TransactionInstruction } from '@solana/web3.js';

export const MEMO_PROGRAM = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
/** The relay refuses longer memos (chain/scripts/sponsor.ts); a receipt is normally about 200 bytes. */
export const MAX_RECEIPT_BYTES = 400;

/** One side of a Trending War: the CoinGecko coin ID and its USD price at entry and at the bell, with CoinGecko's own
 *  last_updated_at times (ms). */
export type TrendingLeg = { id: string; p0: number; t0: number; p1: number; t1: number };
export type RoundReceipt =
  | { mode: 'trending-war'; you: TrendingLeg; bot: TrendingLeg; mult: number }
  | { mode: 'fresh-pool'; pool: string; source: 'coingecko' | 'geckoterminal'; side: 'up' | 'down'; minute: number; o: number; c: number; v: number; mult: number }
  /** Pick the Pump: the pools in the order shown, with their minute's open and close (0 when it had no trades). */
  | { mode: 'pick-pump'; source: 'coingecko' | 'geckoterminal'; minute: number; pick: number; pools: { pool: string; o: number; c: number }[]; mult: number }
  /** Category War: each side's CoinGecko category, its basket's weighted move and how many coins it was scored on. */
  | { mode: 'category-war'; you: { cat: string; move: number; coins: number }; bot: { cat: string; move: number; coins: number }; start: number; end: number; mult: number }
  /** Survive Ten: the pool, the floor, the window's entry open and lowest close, and when it broke (if it did). */
  | { mode: 'survive-ten'; source: 'coingecko' | 'geckoterminal'; pool: string; call: 'holds' | 'breaks'; floor: number; minute: number; entry: number; low: number; broke: number | null; mult: number }
  /** Whale Call: the whale's own Solana transaction, the call on it, and the next minute's candle that settled it. */
  | { mode: 'whale-call'; source: 'coingecko' | 'geckoterminal'; pool: string; whale: string; kind: 'buy' | 'sell'; usd: number; call: 'follow' | 'fade'; minute: number; o: number; c: number; mult: number };

/** A call, committed before its minute starts (the leaderboard only ranks these, see server/src/leaderboard.ts). */
export type CallCommit =
  | { mode: 'fresh-pool'; source: 'coingecko' | 'geckoterminal'; pool: string; side: 'up' | 'down'; minute: number }
  | { mode: 'pick-pump'; source: 'coingecko' | 'geckoterminal'; pools: string[]; pick: number; minute: number };
/** Leave this long between locking a call and the start of its minute, so the call lands on devnet first. */
export const COMMIT_LEAD = 8_000;

const sig = (n: number) => Number(n.toPrecision(8));
const secs = (ms: number) => Math.floor(ms / 1000);
const short = (n: number) => Number(n.toPrecision(6));
const leg = (l: TrendingLeg) => [l.id, sig(l.p0), secs(l.t0), sig(l.p1), secs(l.t1)];
const outcome = (mult: number) => (mult > 1 ? 'won' : mult === 1 ? 'push' : 'lost');

/** The memo text: short keys, prices to 8 significant digits, times in Unix seconds as CoinGecko reports them. */
export function encodeReceipt(r: RoundReceipt): string {
  const body = r.mode === 'trending-war'
    ? { app: 'clashy', v: 1, m: 'tw', src: 'coingecko', you: leg(r.you), bot: leg(r.bot), res: outcome(r.mult), x: r.mult }
    : r.mode === 'category-war'
    ? { app: 'clashy', v: 1, m: 'cw', src: 'coingecko', you: [r.you.cat, sig(r.you.move), r.you.coins], bot: [r.bot.cat, sig(r.bot.move), r.bot.coins], t0: secs(r.start), t1: secs(r.end), res: outcome(r.mult), x: r.mult }
    : r.mode === 'survive-ten'
    ? { app: 'clashy', v: 1, m: 'st', src: r.source, pool: r.pool, call: r.call, floor: r.floor, min: secs(r.minute), o: sig(r.entry), low: sig(r.low), broke: r.broke === null ? null : secs(r.broke), res: outcome(r.mult), x: r.mult }
    : r.mode === 'whale-call'
    ? { app: 'clashy', v: 1, m: 'wc', src: r.source, pool: r.pool, whale: r.whale, kind: r.kind, usd: Math.round(r.usd), call: r.call, min: secs(r.minute), o: sig(r.o), c: sig(r.c), res: outcome(r.mult), x: r.mult }
    : r.mode === 'pick-pump'
    ? { app: 'clashy', v: 1, m: 'pp', src: r.source, min: secs(r.minute), pick: r.pick, pools: r.pools.map((p) => [p.pool, short(p.o), short(p.c)]), res: outcome(r.mult), x: r.mult }
    : { app: 'clashy', v: 1, m: 'fp', src: r.source, pool: r.pool, call: r.side, min: secs(r.minute), o: sig(r.o), c: sig(r.c), vol: sig(r.v), res: outcome(r.mult), x: r.mult };
  const text = JSON.stringify(body);
  if (new TextEncoder().encode(text).length > MAX_RECEIPT_BYTES) throw new Error(`Round receipt is over ${MAX_RECEIPT_BYTES} bytes.`);
  return text;
}

/** The call memo: written when the player locks the call, before the minute it covers. */
export function encodeCall(c: CallCommit): string {
  const body = c.mode === 'fresh-pool'
    ? { app: 'clashy', v: 1, k: 'call', m: 'fp', src: c.source, pool: c.pool, call: c.side, min: secs(c.minute) }
    : { app: 'clashy', v: 1, k: 'call', m: 'pp', src: c.source, pools: c.pools, pick: c.pick, min: secs(c.minute) };
  const text = JSON.stringify(body);
  if (new TextEncoder().encode(text).length > MAX_RECEIPT_BYTES) throw new Error(`Call memo is over ${MAX_RECEIPT_BYTES} bytes.`);
  return text;
}

/** The memo instruction: the player's wallet is its only (signing) account, so the receipt is attributable to them. */
export function receiptInstruction(player: PublicKey, text: string) {
  return new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [{ pubkey: player, isSigner: true, isWritable: false }], data: Buffer.from(text, 'utf8') });
}

export const devnetTxUrl = (signature: string) => `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
