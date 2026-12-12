// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * Mainnet Lite, step 1 of 3: read a player's venue order back from the chain. A leg is accepted only from what the
 * cluster itself recorded (getTransaction): the signers, the programs, the market account the order touched, the
 * Memo that binds it to one clash, and the fill Phoenix returned. Nothing the client reports about prices or P&L is
 * used. Mainnet Lite never signs, holds or sends a player's money.
 *
 * The fill: Phoenix's place-market-order sets 64 bytes of return data, which the runtime logs as
 * `Program return: EtrnLz… <base64>`. Read as eight little-endian u64s, slots 2..5 are the quote lots paid in, the
 * base lots sold in, the quote lots received and the base lots received, net of Phoenix's fee. This layout is not
 * documented by Phoenix: it was measured on a local mainnet fork, where (quote received − quote paid) over an open and
 * its close matched the trader account's collateral change to the quote lot (chain/evidence/mainnet-lite-fork-dec12.log).
 * Only lines that start with `Program return:` are runtime-written; a program's own `msg!` starts with `Program log:`.
 *
 * The Flight builder fee (an order routed with a builder code) is not in that return: after the fill, Flight has
 * Phoenix move it with a separate Transfer Collateral CPI and then logs `Found trade amount <q>, collected fee: <f>`.
 * That line counts only while Flight itself is the executing program (the invoke/success lines give the call stack),
 * so no other program can forge it. Fill P&L minus these fees matched each trader's collateral change exactly on the
 * fork (scripts/mainnet-lite/fork-run.ts).
 */
import { PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import * as Rise from '@ellipsis-labs/rise';

export const PHOENIX = 'EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih';
export const FLIGHT = 'F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W';
export const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111';
export const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const GLOBAL_CONFIG = '2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ';
/** Programs a leg transaction may call at the top level: the compute budget, Phoenix or Flight, and the binding Memo. */
const LEG_PROGRAMS = new Set([COMPUTE_BUDGET, PHOENIX, FLIGHT, MEMO]);

/** Why a leg or receipt was refused. `code` is stable for the app and the tests; `message` is for people. */
export type Refusal = 'replay' | 'genesis' | 'window' | 'market' | 'side' | 'signer' | 'failed' | 'program' | 'binding'
  | 'no-fill' | 'size' | 'not-found' | 'seat' | 'state' | 'vote' | 'input' | 'setup' | 'venue';
export class LiteError extends Error {
  constructor(readonly code: Refusal, message: string, readonly status = 400) { super(message); }
}

/** A transaction as getTransaction returns it with encoding "json" (legacy or v0). */
export type RawTx = {
  slot: number; blockTime: number | null;
  meta: { err: unknown; logMessages?: string[] | null; loadedAddresses?: { writable: string[]; readonly: string[] } | null;
    returnData?: { programId: string; data: [string, string] } | null;
    innerInstructions?: { index: number; instructions: { programIdIndex: number; accounts: number[]; data: string }[] }[] | null } | null;
  transaction: { signatures: string[]; message: { accountKeys: string[]; header: { numRequiredSignatures: number };
    instructions: { programIdIndex: number; accounts: number[]; data: string }[] } };
};

/** Plain JSON-RPC: the raw shape is what the tests replay, and provider URLs never reach an error message. */
export async function rpc<T>(url: string, method: string, params: unknown[]): Promise<T> {
  let r: Response;
  for (let attempt = 0; ; attempt++) {
    try {
      r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(20_000) });
    } catch { throw new LiteError('setup', `RPC ${method} failed (connection error)`, 502); }
    // a rate-limited RPC (HTTP 429) is asked again a little later, three times at most
    if (r.status !== 429 || attempt >= 3) break;
    await new Promise(ok => setTimeout(ok, 800 * (attempt + 1)));
  }
  if (!r.ok) throw new LiteError('setup', `RPC ${method} failed (HTTP ${r.status})`, 502);
  const j = await r.json() as { result?: T; error?: { message?: string } };
  if (j.error) throw new LiteError('setup', `RPC ${method}: ${String(j.error.message ?? 'error').slice(0, 200)}`, 502);
  return j.result as T;
}

/** A transaction as the chain recorded it. Jupiter's own transactions may be version 1, so its reader asks for up to 1. */
export const getTx = (url: string, sig: string, maxVersion: 0 | 1 = 0) =>
  rpc<RawTx | null>(url, 'getTransaction', [sig, { encoding: 'json', maxSupportedTransactionVersion: maxVersion, commitment: 'confirmed' }]);

/** The player's Phoenix trader account (trader PDA index 0, subaccount 0), as game-leg.ts derives it. */
export const traderPda = (wallet: string) => PublicKey.findProgramAddressSync(
  [Buffer.from('trader'), new PublicKey(wallet).toBuffer(), Buffer.from([0]), Buffer.from([0])], new PublicKey(PHOENIX))[0].toBase58();

/** Every Phoenix perp market's account, read from the chain: global configuration -> perp asset map -> marketAccount. */
export async function marketAccounts(url: string): Promise<Record<string, string>> {
  const info = async (key: string) => {
    const a = await rpc<{ value: { owner: string; data: [string, string] } | null }>(url, 'getAccountInfo', [key, { encoding: 'base64', commitment: 'confirmed' }]);
    if (!a.value || a.value.owner !== PHOENIX) throw new LiteError('setup', 'Phoenix is not on this cluster', 503);
    return Buffer.from(a.value.data[0], 'base64');
  };
  const map = String(Rise.decodeGlobalConfiguration(await info(GLOBAL_CONFIG)).perpAssetMapKey);
  const out: Record<string, string> = {};
  for (const e of Rise.decodePerpAssetMap(await info(map)).metadata.entries) out[String(e.key)] = String(e.value.staticMarketParams.marketAccount);
  return out;
}

const allKeys = (tx: RawTx) => [...tx.transaction.message.accountKeys, ...(tx.meta?.loadedAddresses?.writable ?? []), ...(tx.meta?.loadedAddresses?.readonly ?? [])];
export const signersOf = (tx: RawTx) => tx.transaction.message.accountKeys.slice(0, tx.transaction.message.header.numRequiredSignatures);

/** UTF-8 text of every top-level Memo instruction whose signer list includes `wallet`. */
export function memosSignedBy(tx: RawTx, wallet: string): string[] {
  const keys = allKeys(tx), signers = new Set(signersOf(tx));
  return tx.transaction.message.instructions
    .filter(ix => keys[ix.programIdIndex] === MEMO && ix.accounts.some(i => keys[i] === wallet && signers.has(wallet)))
    .map(ix => Buffer.from(bs58.decode(ix.data)).toString('utf8'));
}

export type Fill = {
  signature: string; slot: number; blockTime: number; wallet: string; market: string; via: 'phoenix' | 'flight' | 'jupiter-instant' | 'jupiter-keeper';
  /** bought = base lots received (a long open or a short's close), sold = base lots given (a short open or a long's close). */
  direction: 'bought' | 'sold'; baseLots: string; quoteLots: string; memo: string;
  /** Quote lots of Flight builder fee Phoenix collected from the player in this transaction (0 without a builder code). */
  builderFeeQuoteLots: string;
  /** Jupiter Perps legs (jupiter-legs.ts): the position, its size after the fill, the realised P&L a close reports,
   *  Jupiter's own fees (charged outside the size) and the fill price, all in micro-USD; the keeper's transaction if
   *  a keeper filled the player's request. */
  venue?: 'phoenix' | 'jupiter'; position?: string; positionSizeAfter?: string; pnlQuoteLots?: string; venueFeeQuoteLots?: string;
  price?: string; fillSignature?: string;
};

/** A Phoenix trader account is 1,520 bytes (measured on the fork); its rent is the cluster's rate for that size. */
export const TRADER_BYTES = 1520;

/** Builder fees Flight logged while Flight itself was executing (log lines attributed with the invoke stack). */
export function builderFees(tx: RawTx): bigint {
  const stack: string[] = [];
  let fee = 0n;
  for (const line of tx.meta?.logMessages ?? []) {
    const inv = line.match(/^Program (\S+) invoke \[\d+\]$/);
    if (inv) { stack.push(inv[1]); continue; }
    if (/^Program \S+ (success|failed)/.test(line)) { stack.pop(); continue; }
    const m = line.match(/^Program log: Found trade amount (\d+), collected fee: (\d+)$/);
    if (m && stack[stack.length - 1] === FLIGHT) fee += BigInt(m[2]);
  }
  return fee;
}

/** The 64-byte Phoenix return of a market order, from the runtime's `Program return:` lines (or meta.returnData). */
export function phoenixReturn(tx: RawTx) {
  const datas: Buffer[] = [];
  for (const line of tx.meta?.logMessages ?? []) {
    const m = line.match(/^Program return: (\S+) (\S+)$/);
    if (m && m[1] === PHOENIX) datas.push(Buffer.from(m[2], 'base64'));
  }
  if (!datas.length && tx.meta?.returnData?.programId === PHOENIX) datas.push(Buffer.from(tx.meta.returnData.data[0], 'base64'));
  const fills = datas.filter(d => d.length === 64).map(d => ({
    quoteIn: d.readBigUInt64LE(16), baseIn: d.readBigUInt64LE(24), quoteOut: d.readBigUInt64LE(32), baseOut: d.readBigUInt64LE(40),
  })).filter(f => f.baseIn || f.baseOut);
  if (fills.length !== 1) throw new LiteError('no-fill', fills.length ? 'More than one Phoenix fill in one leg' : 'No Phoenix fill in this transaction');
  return fills[0];
}

/**
 * One leg, checked against the chain record: confirmed and successful, signed by `wallet`, only the leg programs at
 * the top level with exactly one Phoenix or Flight order, on `market`'s account and the wallet's own trader account,
 * bound by a Memo the wallet signed (`bind`), with one Phoenix fill.
 */
export function readFill(sig: string, tx: RawTx | null, o: { wallet: string; market: string; markets: Record<string, string>; bind: string }): Fill {
  if (!tx) throw new LiteError('not-found', 'Transaction not found on this cluster (not confirmed yet, or sent elsewhere)', 404);
  if (tx.transaction.signatures[0] !== sig) throw new LiteError('input', 'Signature does not match the transaction');
  if (!tx.meta || tx.meta.err) throw new LiteError('failed', 'The transaction failed on chain');
  if (!signersOf(tx).includes(o.wallet)) throw new LiteError('signer', 'Not signed by the registered wallet');
  const keys = allKeys(tx);
  const programs = tx.transaction.message.instructions.map(ix => keys[ix.programIdIndex]);
  const stray = programs.find(p => !LEG_PROGRAMS.has(p));
  if (stray) throw new LiteError('program', `Unexpected program in a leg: ${stray}`);
  const orders = tx.transaction.message.instructions.filter(ix => [PHOENIX, FLIGHT].includes(keys[ix.programIdIndex]));
  if (orders.length !== 1) throw new LiteError('program', 'A leg is exactly one Phoenix order');
  const touched = new Set(orders[0].accounts.map(i => keys[i]));
  const want = o.markets[o.market];
  if (!want) throw new LiteError('market', `No Phoenix market ${o.market} on this cluster`);
  const other = Object.entries(o.markets).find(([sym, acct]) => sym !== o.market && touched.has(acct));
  if (!touched.has(want) || other) throw new LiteError('market', `Wrong market: this order is on ${other?.[0] ?? 'another market'}, the clash trades ${o.market}`);
  if (!touched.has(traderPda(o.wallet))) throw new LiteError('signer', "The order is not on the registered wallet's own Phoenix account");
  const memos = memosSignedBy(tx, o.wallet);
  if (!memos.includes(o.bind)) throw new LiteError('binding', `The order does not carry this clash's memo (${o.bind}) signed by the wallet`);
  const f = phoenixReturn(tx);
  if (tx.blockTime == null) throw new LiteError('not-found', 'The cluster has no block time for this transaction yet', 404);
  const bought = f.baseOut > 0n;
  return { signature: sig, slot: tx.slot, blockTime: tx.blockTime, wallet: o.wallet, market: o.market,
    via: keys[orders[0].programIdIndex] === FLIGHT ? 'flight' : 'phoenix', direction: bought ? 'bought' : 'sold',
    baseLots: String(bought ? f.baseOut : f.baseIn), quoteLots: String(bought ? f.quoteIn : f.quoteOut), memo: o.bind,
    builderFeeQuoteLots: String(builderFees(tx)) };
}
