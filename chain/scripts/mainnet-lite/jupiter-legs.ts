// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * Mainnet Lite, Jupiter Perps legs: a leg read from the chain, never from Jupiter's API or the client.
 *
 * Jupiter Perps fills a market order in one of two ways, and both end in a transaction the chain records:
 *   - instant: the player's own transaction (built by Jupiter's API, signed by the player, co-signed by Jupiter's
 *     attester and relay keeper) runs instantIncreasePosition / instantDecreasePosition(2) and fills at once;
 *   - request: the player's transaction creates a position request (createIncrease/DecreasePositionMarketRequest),
 *     and a Jupiter keeper's later transaction (increasePosition4 / decreasePosition4) executes that request.
 * Either way the fill is the program's own Anchor event (emit_cpi: a self-invoke whose data is the event tag, the event
 * discriminator and the borsh fields), read from the inner instructions of the filling transaction while the Jupiter
 * Perps program is the one invoking itself. Field layouts are Jupiter's on-chain IDL (fetched read-only Dec 12, 2026).
 *
 * Jupiter's attester signs the whole message, so a Jupiter leg can't carry the clash memo: it is bound by its signer,
 * its window, its side, its market and single use instead (the same refusals as a Phoenix leg).
 */
import { createHash } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import { LiteError, rpc, signersOf, type Fill, type RawTx } from './legs.ts';

export const JUPITER_PERPS = 'PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu';
export const JUPITER_MINTS: Record<string, string> = {
  SOL: 'So11111111111111111111111111111111111111112',
  ETH: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs',
  BTC: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh',
};
const EVENT_TAG = Buffer.from('e445a52e51cb9a1d', 'hex');
const disc = (name: string) => createHash('sha256').update(`event:${name}`).digest().subarray(0, 8);
// Anchor hashes an instruction's snake_case name (create_increase_position_market_request), an event's name as written
const snake = (name: string) => name.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`);
const ixDisc = (name: string) => createHash('sha256').update(`global:${snake(name)}`).digest().subarray(0, 8);

type F = 'pk' | 'u8' | 'bool' | 'u64' | 'i64' | 'opt_u64' | 'opt_pk';
const LAYOUT: Record<string, [string, F][]> = {
  IncreasePositionEvent: [['positionKey', 'pk'], ['positionSide', 'u8'], ['positionCustody', 'pk'], ['positionCollateralCustody', 'pk'], ['positionSizeUsd', 'u64'],
    ['positionMint', 'pk'], ['positionRequestKey', 'pk'], ['positionRequestMint', 'pk'], ['positionRequestChange', 'u8'], ['positionRequestType', 'u8'],
    ['positionRequestCollateralDelta', 'u64'], ['owner', 'pk'], ['pool', 'pk'], ['sizeUsdDelta', 'u64'], ['collateralUsdDelta', 'u64'], ['collateralTokenDelta', 'u64'],
    ['price', 'u64'], ['priceSlippage', 'opt_u64'], ['feeToken', 'u64'], ['feeUsd', 'u64'], ['openTime', 'i64'], ['referral', 'opt_pk'], ['positionFeeUsd', 'u64'],
    ['fundingFeeUsd', 'u64'], ['priceImpactFeeUsd', 'u64']],
  DecreasePositionEvent: [['positionKey', 'pk'], ['positionSide', 'u8'], ['positionCustody', 'pk'], ['positionCollateralCustody', 'pk'], ['positionSizeUsd', 'u64'],
    ['positionMint', 'pk'], ['positionRequestKey', 'pk'], ['positionRequestMint', 'pk'], ['positionRequestChange', 'u8'], ['positionRequestType', 'u8'], ['hasProfit', 'bool'],
    ['pnlDelta', 'u64'], ['owner', 'pk'], ['pool', 'pk'], ['sizeUsdDelta', 'u64'], ['transferAmountUsd', 'u64'], ['transferToken', 'opt_u64'], ['price', 'u64'],
    ['priceSlippage', 'opt_u64'], ['feeUsd', 'u64'], ['openTime', 'i64'], ['referral', 'opt_pk'], ['positionFeeUsd', 'u64'], ['fundingFeeUsd', 'u64'], ['priceImpactFeeUsd', 'u64'],
    ['originalPositionCollateralUsd', 'u64'], ['positionCollateralUsd', 'u64'], ['positionOpenTime', 'i64'], ['positionPrice', 'u64']],
  InstantIncreasePositionEvent: [['positionKey', 'pk'], ['positionSide', 'u8'], ['positionCustody', 'pk'], ['positionCollateralCustody', 'pk'], ['positionSizeUsd', 'u64'],
    ['positionMint', 'pk'], ['owner', 'pk'], ['pool', 'pk'], ['sizeUsdDelta', 'u64'], ['collateralUsdDelta', 'u64'], ['collateralTokenDelta', 'u64'], ['price', 'u64'],
    ['priceSlippage', 'u64'], ['feeToken', 'u64'], ['feeUsd', 'u64'], ['openTime', 'i64'], ['referral', 'opt_pk'], ['positionFeeUsd', 'u64'], ['fundingFeeUsd', 'u64'],
    ['priceImpactFeeUsd', 'u64']],
  InstantDecreasePositionEvent: [['positionKey', 'pk'], ['positionSide', 'u8'], ['positionCustody', 'pk'], ['positionCollateralCustody', 'pk'], ['positionSizeUsd', 'u64'],
    ['positionMint', 'pk'], ['desiredMint', 'pk'], ['hasProfit', 'bool'], ['pnlDelta', 'u64'], ['owner', 'pk'], ['pool', 'pk'], ['sizeUsdDelta', 'u64'],
    ['transferAmountUsd', 'u64'], ['transferToken', 'u64'], ['price', 'u64'], ['priceSlippage', 'u64'], ['feeUsd', 'u64'], ['openTime', 'i64'], ['referral', 'opt_pk'],
    ['positionFeeUsd', 'u64'], ['fundingFeeUsd', 'u64'], ['originalPositionCollateralUsd', 'u64'], ['positionCollateralUsd', 'u64'], ['priceImpactFeeUsd', 'u64'],
    ['positionOpenTime', 'i64'], ['positionPrice', 'u64'], ['positionRequest', 'opt_pk']],
};
const BY_DISC = new Map(Object.keys(LAYOUT).map(n => [disc(n).toString('hex'), n]));
const REQUEST_IX = new Map(['createIncreasePositionMarketRequest', 'createDecreasePositionMarketRequest'].map(n => [ixDisc(n).toString('hex'), n]));

export type JupiterEvent = { name: string; [field: string]: string | number | boolean | null };

function decode(name: string, data: Buffer): JupiterEvent {
  const out: JupiterEvent = { name };
  let o = 0;
  for (const [k, t] of LAYOUT[name]) {
    if (t === 'pk') { out[k] = new PublicKey(data.subarray(o, o + 32)).toBase58(); o += 32; }
    else if (t === 'u8') { out[k] = data[o]; o += 1; }
    else if (t === 'bool') { out[k] = data[o] === 1; o += 1; }
    else if (t === 'u64') { out[k] = data.readBigUInt64LE(o).toString(); o += 8; }
    else if (t === 'i64') { out[k] = Number(data.readBigInt64LE(o)); o += 8; }
    else if (t === 'opt_u64') { if (data[o++] === 1) { out[k] = data.readBigUInt64LE(o).toString(); o += 8; } else out[k] = null; }
    else { if (data[o++] === 1) { out[k] = new PublicKey(data.subarray(o, o + 32)).toBase58(); o += 32; } else out[k] = null; }
  }
  if (o > data.length) throw new LiteError('no-fill', `Jupiter ${name} is shorter than its layout`);
  return out;
}

/** Every account key of the transaction in index order (static, then the lookup tables' writable and read-only). */
const allKeys = (tx: RawTx) => [...tx.transaction.message.accountKeys, ...(tx.meta?.loadedAddresses?.writable ?? []), ...(tx.meta?.loadedAddresses?.readonly ?? [])];

/** Jupiter Perps events in this transaction: inner instructions where the program invokes itself with the event tag. */
export function jupiterEvents(tx: RawTx): JupiterEvent[] {
  const keys = allKeys(tx);
  const out: JupiterEvent[] = [];
  for (const group of tx.meta?.innerInstructions ?? []) {
    for (const ix of group.instructions) {
      if (keys[ix.programIdIndex] !== JUPITER_PERPS) continue;
      const data = Buffer.from(bs58.decode(ix.data));
      if (data.length < 16 || !data.subarray(0, 8).equals(EVENT_TAG)) continue;
      const name = BY_DISC.get(data.subarray(8, 16).toString('hex'));
      if (name) out.push(decode(name, data.subarray(16)));
    }
  }
  return out;
}

/** The position request a player's own transaction created (the request path), if any. */
export function requestCreated(tx: RawTx): { kind: 'increase' | 'decrease'; owner: string; position: string; request: string } | null {
  const keys = allKeys(tx);
  for (const ix of tx.transaction.message.instructions) {
    if (keys[ix.programIdIndex] !== JUPITER_PERPS) continue;
    const name = REQUEST_IX.get(Buffer.from(bs58.decode(ix.data)).subarray(0, 8).toString('hex'));
    if (!name) continue;
    const a = (i: number) => keys[ix.accounts[i]];
    // both request instructions: owner, funding/receiving account, perpetuals, pool, position, positionRequest, ...
    return { kind: name.startsWith('createIncrease') ? 'increase' : 'decrease', owner: a(0), position: a(4), request: a(5) };
  }
  return null;
}

export type History = (address: string) => Promise<{ signature: string; err: unknown }[]>;
/** The request account's transactions, newest first, from the chain. */
export const historyFrom = (url: string): History => address =>
  rpc(url, 'getSignaturesForAddress', [address, { limit: 25, commitment: 'confirmed' }]);

/** The keeper's transaction that executed this request: the first successful transaction in the request account's
 *  history (other than the player's own) whose Jupiter fill names this request. Keepers race; the losers fail. */
export async function keeperFillFor(request: string, exclude: string, get: (sig: string) => Promise<RawTx | null>, history: History) {
  for (const h of await history(request)) {
    if (h.err || h.signature === exclude) continue;
    const tx = await get(h.signature);
    if (tx && !tx.meta?.err && jupiterEvents(tx).some(e => e.positionRequestKey === request || e.positionRequest === request)) return { signature: h.signature, tx };
  }
  return null;
}

const SIDE: Record<number, 'long' | 'short'> = { 1: 'long', 2: 'short' };

/**
 * A Jupiter Perps leg from the chain, with the same refusals as a Phoenix leg: the player's transaction must exist,
 * succeed and be signed by the registered wallet; its fill (in it, or in the keeper's transaction that executed the
 * request it created) must be the wallet's own position on the clash market. The fill is in micro-USD, Phoenix's
 * quote-lot unit: an open's quote is the size it added; a close's carries Jupiter's realised P&L; Jupiter's fees
 * (position, funding and price-impact fees, its event's feeUsd) are counted separately and subtracted in the score.
 */
export async function readJupiterFill(sig: string, tx: RawTx | null, o: { wallet: string; market: string; get: (sig: string) => Promise<RawTx | null>; history: History }): Promise<Fill> {
  if (!tx) throw new LiteError('not-found', 'Transaction not found on this cluster yet', 404);
  if (tx.transaction.signatures[0] !== sig) throw new LiteError('input', 'Signature does not match the transaction');
  if (!tx.meta || tx.meta.err) throw new LiteError('failed', 'The transaction failed on chain');
  if (!signersOf(tx).includes(o.wallet)) throw new LiteError('signer', 'Not signed by the registered wallet');
  const keys = allKeys(tx);
  if (!tx.transaction.message.instructions.some(ix => keys[ix.programIdIndex] === JUPITER_PERPS)) throw new LiteError('program', 'Not a Jupiter Perps transaction');
  let fillSig = sig, fillTx = tx, events = jupiterEvents(tx).filter(e => /Increase|Decrease/.test(e.name));
  let via: 'jupiter-instant' | 'jupiter-keeper' = 'jupiter-instant';
  if (!events.length) {
    const req = requestCreated(tx);
    if (!req) throw new LiteError('no-fill', 'No Jupiter Perps fill or position request in this transaction');
    if (req.owner !== o.wallet) throw new LiteError('signer', 'The position request belongs to another wallet');
    const kept = await keeperFillFor(req.request, sig, o.get, o.history);
    if (!kept) throw new LiteError('not-found', "Jupiter's keeper has not executed this request yet", 404);
    fillSig = kept.signature; fillTx = kept.tx; via = 'jupiter-keeper';
    events = jupiterEvents(kept.tx).filter(e => (e.positionRequestKey ?? e.positionRequest) === req.request);
  }
  if (events.length !== 1) throw new LiteError('no-fill', `Expected one Jupiter Perps fill, found ${events.length}`);
  const e = events[0];
  if (e.owner !== o.wallet) throw new LiteError('signer', 'The Jupiter position belongs to another wallet');
  if (e.positionMint !== JUPITER_MINTS[o.market]) {
    const other = Object.entries(JUPITER_MINTS).find(([, m]) => m === e.positionMint)?.[0] ?? String(e.positionMint);
    throw new LiteError('market', `Wrong market: this position is on ${other}, the clash trades ${o.market}`);
  }
  const side = SIDE[Number(e.positionSide)];
  if (!side) throw new LiteError('no-fill', 'Unknown Jupiter position side');
  const increase = /Increase/.test(e.name);
  const signedPnl = increase ? 0n : (e.hasProfit ? 1n : -1n) * BigInt(String(e.pnlDelta));
  return {
    signature: sig, slot: fillTx.slot, blockTime: fillTx.blockTime ?? 0, wallet: o.wallet, market: o.market, via,
    // the Phoenix vocabulary the clash rules use: a long opens by buying and closes by selling, a short the reverse
    direction: (side === 'long') === increase ? 'bought' : 'sold',
    baseLots: String(e.sizeUsdDelta), quoteLots: String(e.sizeUsdDelta), memo: '', builderFeeQuoteLots: '0',
    venue: 'jupiter', position: String(e.positionKey), positionSizeAfter: String(e.positionSizeUsd), pnlQuoteLots: String(signedPnl),
    venueFeeQuoteLots: String(e.feeUsd), price: String(e.price), fillSignature: fillSig,
  };
}
