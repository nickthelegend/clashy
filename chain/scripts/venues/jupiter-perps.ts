// MIT · Copyright (c) 2026 Nivesh Gajengi
import { ComputeBudgetProgram, PublicKey, VersionedTransaction, type Connection } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { USDC_MINT } from './jupiter.ts';
import nacl from 'tweetnacl';
import bs58 from 'bs58';

const API = 'https://perps-api.jup.ag/v2';
export const EXECUTE_URL = API + '/transaction/execute';
const PROGRAM = 'PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu';
const ATTESTER = new PublicKey('perpSnt3NivMdD5DRFc7VmW6x7PuvQJGNyDTL74mEYx');
export const MINTS = {
  SOL: 'So11111111111111111111111111111111111111112',
  ETH: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs',
  BTC: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh',
} as const;
export type Asset = keyof typeof MINTS;
export type Side = 'long' | 'short';
export const supports = (symbol: string): symbol is Asset => Object.hasOwn(MINTS, symbol);

type Quote = { side: Side; sizeUsdDelta: string; positionSizeUsd: string; averagePriceUsd?: string; openFeeUsd?: string; totalFeeUsd?: string };
type BuildResult = { serializedTxBase64: string; positionPubkey: string; quote: Quote; txMetadata: { blockhash: string; lastValidBlockHeight: string } };
export type PerpsOrder = {
  owner: string; symbol: Asset; side: Side; position: string; tx: VersionedTransaction; quote: Quote;
  request?: string; action: 'increase-position' | 'decrease-position'; latest: { blockhash: string; lastValidBlockHeight: number };
};
export type Position = { asset: Asset; side: Side; positionPubkey: string; sizeUsd: string; entryPriceUsd?: string; markPriceUsd?: string; pnlBeforeFeesUsd?: string };

async function request<T>(path: string, body?: object): Promise<T> {
  const r = await fetch(API + path, {
    method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000),
  });
  const result = await r.json().catch(() => null);
  if (!r.ok || !result || result.code) {
    throw new Error(`Jupiter Perps ${path.split('?')[0]} HTTP ${r.status}: ${result?.message ?? result?.code ?? 'invalid response'}`);
  }
  return result as T;
}

export async function positions(owner: string) {
  const { dataList } = await request<{ dataList: Position[] }>(`/positions?walletAddress=${new PublicKey(owner).toBase58()}`);
  return dataList.filter(p => BigInt(p.sizeUsd) > 0n);
}

function microUsd(amount: number) {
  const units = Math.round(amount * 1e6);
  if (!Number.isSafeInteger(units) || units < 1) throw new Error('USD amount must be positive and fit in microdollars');
  return String(units);
}

/** Jupiter can issue an owner-only decrease request when a partial close pays out zero.
 * Accept only a sized market request to the owner's USDC account. Its confirmation is not a fill. */
function decreaseRequest(tx: VersionedTransaction, owner: string, position: string, size: string) {
  const { staticAccountKeys: keys, compiledInstructions } = tx.message;
  const trades = compiledInstructions.filter(ix => !keys[ix.programIdIndex]?.equals(ComputeBudgetProgram.programId));
  const ix = trades[0];
  const data = ix && Buffer.from(ix.data);
  const account = (i: number) => keys[ix.accountKeyIndexes[i]]?.toBase58();
  // Anchor create_decrease_position_market_request: collateral, size, price, optional min-out, optional entire, counter.
  if (trades.length !== 1 || keys[ix.programIdIndex]?.toBase58() !== PROGRAM || data.length !== 43
    || data.subarray(0, 8).toString('hex') !== '4ac6c356c163014f' || data.readBigUInt64LE(8) !== 0n
    || data.readBigUInt64LE(16) !== BigInt(size) || data[32] !== 0 || data[33] !== 1 || data[34] !== 0
    || account(0) !== owner || account(4) !== position || !account(5)
    || account(1) !== getAssociatedTokenAddressSync(new PublicKey(USDC_MINT), new PublicKey(owner)).toBase58()) {
    throw new Error('Unexpected Jupiter keeper request instructions, size or recipient');
  }
  return account(5)!;
}

function unpack(result: BuildResult, owner: string, symbol: Asset, side: Side, action: PerpsOrder['action'], expectedSize: string): PerpsOrder {
  const tx = VersionedTransaction.deserialize(Buffer.from(result.serializedTxBase64, 'base64'));
  const signers = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures);
  const attester = signers.findIndex(key => key.equals(ATTESTER));
  if (signers[0].toBase58() !== owner || tx.signatures[0].some(Boolean)) throw new Error('Unexpected Jupiter Perps owner signature slot');
  let request: string | undefined;
  if (signers.length === 1 && action === 'decrease-position') {
    request = decreaseRequest(tx, owner, result.positionPubkey, expectedSize);
  } else if (signers.length !== 3 || attester < 1 || tx.signatures.filter(sig => sig.some(Boolean)).length !== 1
    || !nacl.sign.detached.verify(tx.message.serialize(), tx.signatures[attester], ATTESTER.toBytes())) {
    throw new Error('Jupiter Perps returned an unexpected relay slot or attester signature');
  }
  if (result.quote?.side !== side || BigInt(result.quote.sizeUsdDelta) !== BigInt(expectedSize)) {
    throw new Error('Jupiter Perps quote does not match the requested side and size');
  }
  const height = Number(result.txMetadata.lastValidBlockHeight);
  if (!Number.isSafeInteger(height) || height <= 0) {
    throw new Error('Invalid Jupiter Perps transaction validity window');
  }
  return { owner, symbol, side, position: new PublicKey(result.positionPubkey).toBase58(), tx, quote: result.quote, action, request,
    // At a slot boundary txMetadata can describe a newer hash. The signed message is authoritative.
    latest: { blockhash: tx.message.recentBlockhash, lastValidBlockHeight: height } };
}

export async function increase(owner: string, symbol: Asset, side: Side, collateralUsd: number, notionalUsd: number) {
  const size = microUsd(notionalUsd);
  const result = await request<BuildResult>('/positions/increase', {
    walletAddress: new PublicKey(owner).toBase58(), asset: symbol, side, inputToken: 'USDC',
    inputTokenAmount: microUsd(collateralUsd), sizeUsdDelta: size, maxSlippageBps: '100',
  });
  return unpack(result, owner, symbol, side, 'increase-position', size);
}

/** A full player close or a reduction by one game's exact size on a shared house position. */
export async function decrease(owner: string, pos: Position, notionalUsd?: number) {
  const size = notionalUsd === undefined ? pos.sizeUsd : microUsd(notionalUsd);
  if (BigInt(size) > BigInt(pos.sizeUsd)) throw new Error('Jupiter position is smaller than the requested reduction');
  const full = notionalUsd === undefined;
  const result = await request<BuildResult>('/positions/decrease', {
    positionPubkey: pos.positionPubkey, receiveToken: 'USDC', maxSlippageBps: '100',
    ...(full ? { entirePosition: true } : { sizeUsdDelta: size }),
  });
  if (result.positionPubkey !== pos.positionPubkey || (full && BigInt(result.quote.positionSizeUsd) !== 0n)) {
    throw new Error('Jupiter Perps close returned a different position or a residual size');
  }
  // The CLI calls a full close "close-position" in its output. Both decreases use this wire action.
  return unpack(result, owner, pos.asset, pos.side, 'decrease-position', size);
}

/** Live-only caller supplies the owner signature. The relay fills its slot on the original message. */
export async function execute(order: PerpsOrder) {
  const signature = order.tx.signatures[0];
  if (!nacl.sign.detached.verify(order.tx.message.serialize(), signature, new PublicKey(order.owner).toBytes())) {
    throw new Error('Jupiter Perps requires the owner signature before execution');
  }
  const result = await request<{ txid: string }>('/transaction/execute', {
    action: order.action, serializedTxBase64: Buffer.from(order.tx.serialize()).toString('base64'),
  });
  if (result.txid !== bs58.encode(signature)) throw new Error('Jupiter relay returned an unexpected transaction signature');
  return result.txid;
}

/** A keeper fill is a second confirmed transaction referencing this particular request account. */
export async function keeperFill(conn: Connection, requestAccount: string, submitted: string, owner: string, position: string) {
  const history = await conn.getSignaturesForAddress(new PublicKey(requestAccount), { limit: 20 }, 'confirmed');
  for (const tx of history) {
    if (tx.err || tx.signature === submitted) continue;
    const trades = await request<{ dataList: { txHash: string; action: string; owner: string; positionPubkey: string }[] }>(
      `/trades?txid=${tx.signature}`);
    if (trades.dataList.some(t => t.txHash === tx.signature && t.action === 'Decrease' && t.positionPubkey === position && t.owner === owner)) {
      return tx.signature;
    }
  }
  return null;
}

/** A simulation leaves no position behind. Find an actual holder on Jupiter's public weekly leaderboard for a close. */
export async function simulationHolder(symbol: Asset, side: Side, minUsd: number) {
  const params = new URLSearchParams({ marketMint: MINTS[symbol], year: String(new Date().getUTCFullYear()), week: 'current' });
  const board = await request<{ topTradersByPnl: { owner: string }[]; topTradersByVolume: { owner: string }[] }>(`/top-traders?${params}`);
  const owners = new Set([...board.topTradersByPnl, ...(board.topTradersByVolume ?? [])].map(row => row.owner));
  for (const owner of owners) {
    const pos = (await positions(owner)).find(p => p.asset === symbol && p.side === side && BigInt(p.sizeUsd) >= BigInt(microUsd(minUsd)));
    if (pos) return { owner, pos };
  }
  throw new Error(`No public leaderboard wallet holds a ${symbol} ${side} of at least ${minUsd} USD for close simulation`);
}
