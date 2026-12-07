// The daily CoinGecko leaderboard (Long Tail edition). A Fresh Pool or Pick the Pump call counts only when the
// player's wallet wrote it to Solana devnet as a Clashy memo BEFORE its minute began, it is the player's only call for
// that game and minute, and this server scores it itself from CoinGecko's closed candles. The player's own claim
// of a result is never read, so a receipt written after the fact, or one of two opposite calls, can't rank.
import { HttpError } from './auth.ts';
import { b58decode, isWallet } from './b58.ts';
import { candlesOf, planOf } from './coingecko.ts';

export const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const MINUTE = 60_000;
/** How long after a minute's close its candle may still be missing (it then counts as no trades). */
export const GRACE = { fp: 90_000, pp: 75_000 } as const;
/** OHLCV covers the last 30 minutes: a call must be scored within 25. */
export const TOO_LATE = 25 * MINUTE;
/** A call committed more than this long before its minute isn't a Clashy round. */
const EARLY = 3 * MINUTE;
const sig58 = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

export type Call =
  | { k: 'call'; m: 'fp'; pool: string; call: 'up' | 'down'; min: number }
  | { k: 'call'; m: 'pp'; pools: [string, string, string]; pick: 0 | 1 | 2; min: number };
export type Outcome = 'won' | 'lost' | 'push' | 'void';
export type Candle = { t: number; o: number; c: number; v: number };

/** A Clashy call memo, field by field; anything else is refused. */
export function parseCall(text: string): Call {
  let b: Record<string, unknown>;
  try { b = JSON.parse(text); } catch { throw new HttpError(400, 'Not a Clashy call: the memo is not JSON.'); }
  if (b?.app !== 'clashy' || b.v !== 1 || b.k !== 'call') throw new HttpError(400, 'Not a Clashy call memo.');
  const min = b.min;
  if (typeof min !== 'number' || !Number.isInteger(min) || min % 60 !== 0) throw new HttpError(400, 'A call names a whole UTC minute.');
  if (b.m === 'fp' && isWallet(b.pool) && (b.call === 'up' || b.call === 'down')) return { k: 'call', m: 'fp', pool: b.pool, call: b.call, min };
  if (b.m === 'pp' && Array.isArray(b.pools) && b.pools.length === 3 && b.pools.every(isWallet) && new Set(b.pools).size === 3 && [0, 1, 2].includes(b.pick as number)) {
    return { k: 'call', m: 'pp', pools: b.pools as [string, string, string], pick: b.pick as 0 | 1 | 2, min };
  }
  throw new HttpError(400, 'A Clashy call memo for an unknown game.');
}

/** Scores a call from closed candles (t in ms). `wait` until the minute's candles are in or the grace has passed. */
export function scoreCall(call: Call, tapes: Candle[][], now: number): { kind: 'wait' } | { kind: 'scored'; outcome: Outcome; moves: (number | null)[] } {
  const start = call.min * 1000, end = start + MINUTE;
  if (now < end) return { kind: 'wait' };
  const bars = tapes.map((tape) => tape.find((c) => c.t === start && c.v > 0) ?? null);
  const moves = bars.map((b) => (b ? (b.c - b.o) / b.o : null));
  if (bars.some((b) => !b) && now <= end + GRACE[call.m]) return { kind: 'wait' };
  if (call.m === 'fp') {
    const bar = bars[0];
    if (!bar) return { kind: 'scored', outcome: 'void', moves };
    return { kind: 'scored', outcome: bar.c === bar.o ? 'push' : (bar.c > bar.o) === (call.call === 'up') ? 'won' : 'lost', moves };
  }
  if (bars.every((b) => !b)) return { kind: 'scored', outcome: 'void', moves };
  const gains = moves.map((x) => x ?? 0);
  const best = Math.max(...gains);
  const top = gains.flatMap((g, i) => (g === best ? [i] : []));
  return { kind: 'scored', outcome: !top.includes(call.pick) ? 'lost' : top.length > 1 ? 'push' : 'won', moves };
}

const RPC = () => process.env.CLASHY_RECEIPT_RPC || 'https://api.devnet.solana.com';
async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  let r: Response;
  try {
    r = await fetch(RPC(), { method: 'POST', headers: { 'content-type': 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  } catch { throw new HttpError(502, 'Solana devnet could not be reached.'); }
  if (r.status === 429) throw new HttpError(429, 'Solana devnet is rate-limiting this server. Retry in a minute.');
  const j = await r.json().catch(() => null) as { result?: T; error?: { message?: string } } | null;
  if (!r.ok || !j || j.error) throw new HttpError(502, `Solana devnet: ${j?.error?.message ?? 'HTTP ' + r.status}`);
  return j.result as T;
}

type RawTx = { blockTime: number | null; meta: { err: unknown } | null; transaction: { message: {
  accountKeys: string[]; header: { numRequiredSignatures: number }; instructions: { programIdIndex: number; accounts: number[]; data: string }[] } } };
/** The call memo in a confirmed devnet transaction: its text, the player who signed it, and when it landed. */
export async function readCall(signature: string) {
  if (!sig58.test(signature)) throw new HttpError(400, 'A devnet transaction signature.');
  const tx = await rpc<RawTx | null>('getTransaction', [signature, { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }]);
  if (!tx) throw new HttpError(404, 'That transaction is not on Solana devnet (yet).');
  if (tx.meta?.err) throw new HttpError(400, 'That transaction failed on devnet.');
  if (!tx.blockTime) throw new HttpError(409, 'Devnet has no block time for that transaction yet. Retry shortly.');
  const { accountKeys, header, instructions } = tx.transaction.message;
  const memos = instructions.filter((ix) => accountKeys[ix.programIdIndex] === MEMO);
  if (memos.length !== 1) throw new HttpError(400, 'A Clashy call is one memo instruction.');
  const ix = memos[0]!;
  if (ix.accounts.length !== 1 || ix.accounts[0]! >= header.numRequiredSignatures) throw new HttpError(400, 'A Clashy call is signed by the player alone.');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(b58decode(ix.data));
  return { player: accountKeys[ix.accounts[0]!]!, text, call: parseCall(text), at: tx.blockTime * 1000 };
}

/** Every Clashy call this wallet committed for the same game and minute (from its recent devnet history). */
export async function sameMinuteCalls(player: string, call: Call) {
  const list = await rpc<{ signature: string; memo: string | null; err: unknown }[]>('getSignaturesForAddress', [player, { limit: 200, commitment: 'confirmed' }]);
  return list.filter((row) => {
    if (row.err || !row.memo) return false;
    // the RPC reports memos as "[length] text", several joined by "; "
    const text = row.memo.replace(/^\[\d+\]\s*/, '');
    try { const c = parseCall(text); return c.m === call.m && c.min === call.min; } catch { return false; }
  }).map((row) => row.signature);
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export type Scored = { signature: string; player: string; mode: 'fp' | 'pp'; minute: number; outcome: Outcome; day: string; source: string };

/** Verifies and scores one committed call. Throws a readable error for anything that can't count (yet). */
export async function verifyCall(signature: string, now = Date.now()): Promise<Scored> {
  const { player, call, at } = await readCall(signature);
  const start = call.min * 1000;
  if (at >= start) throw new HttpError(400, `The call landed on devnet at ${new Date(at).toISOString()}, after its minute began. Only calls made before the minute count.`);
  if (start - at > EARLY) throw new HttpError(400, 'The call was committed too long before its minute.');
  if (now - start > TOO_LATE) throw new HttpError(410, 'Too late: CoinGecko keeps 30 minutes of one-minute candles, so a call is scored within 25 minutes.');
  const others = await sameMinuteCalls(player, call);
  if (others.length !== 1 || others[0] !== signature) throw new HttpError(400, `This wallet committed ${others.length} calls for that game and minute. Only a single call counts.`);
  const pools = call.m === 'fp' ? [call.pool] : call.pools;
  const tapes = await Promise.all(pools.map((p) => candlesOf(p)));
  const s = scoreCall(call, tapes, now);
  if (s.kind === 'wait') throw new HttpError(409, 'The minute’s candles aren’t closed on CoinGecko yet. Retry shortly.');
  return { signature, player, mode: call.m, minute: start, outcome: s.outcome, day: day(start), source: planOf().onchainSource };
}

/** A small global budget, so leaderboard checks can never use up the CoinGecko plan the games read from. */
const spent: number[] = [];
export function budget(max = 20, now = Date.now()) {
  while (spent.length && now - spent[0]! > MINUTE) spent.shift();
  if (spent.length >= max) throw new HttpError(429, 'The leaderboard is checking many rounds right now. Retry in a minute.');
  spent.push(now);
}
