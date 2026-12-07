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
  | { mode: 'fresh-pool'; pool: string; source: 'coingecko' | 'geckoterminal'; side: 'up' | 'down'; minute: number; o: number; c: number; v: number; mult: number };

const sig = (n: number) => Number(n.toPrecision(8));
const secs = (ms: number) => Math.floor(ms / 1000);
const leg = (l: TrendingLeg) => [l.id, sig(l.p0), secs(l.t0), sig(l.p1), secs(l.t1)];
const outcome = (mult: number) => (mult > 1 ? 'won' : mult === 1 ? 'push' : 'lost');

/** The memo text: short keys, prices to 8 significant digits, times in Unix seconds as CoinGecko reports them. */
export function encodeReceipt(r: RoundReceipt): string {
  const body = r.mode === 'trending-war'
    ? { app: 'clashy', v: 1, m: 'tw', src: 'coingecko', you: leg(r.you), bot: leg(r.bot), res: outcome(r.mult), x: r.mult }
    : { app: 'clashy', v: 1, m: 'fp', src: r.source, pool: r.pool, call: r.side, min: secs(r.minute), o: sig(r.o), c: sig(r.c), vol: sig(r.v), res: outcome(r.mult), x: r.mult };
  const text = JSON.stringify(body);
  if (new TextEncoder().encode(text).length > MAX_RECEIPT_BYTES) throw new Error(`Round receipt is over ${MAX_RECEIPT_BYTES} bytes.`);
  return text;
}

/** The memo instruction: the player's wallet is its only (signing) account, so the receipt is attributable to them. */
export function receiptInstruction(player: PublicKey, text: string) {
  return new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [{ pubkey: player, isSigner: true, isWritable: false }], data: Buffer.from(text, 'utf8') });
}

export const devnetTxUrl = (signature: string) => `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
