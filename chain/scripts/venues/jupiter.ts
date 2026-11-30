// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * Jupiter on Solana mainnet for the venue router: spot swaps (Swap API v2 "build": raw Metis instructions, sent through
 * our own RPC, so they run on a mainnet fork too) and Jupiter Prediction (live crypto "Up or Down" rounds; orders are
 * built by Jupiter's API as unsigned transactions). Keyless use is limited to about 0.5 requests a second, so every call
 * here is spaced; set JUPITER_API_KEY to lift that. Docs: developers.jup.ag/docs (swap/build, prediction/*).
 * Builds and reads only: nothing here signs or sends.
 */
import { AddressLookupTableAccount, ComputeBudgetProgram, Connection, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import type { PredictionRound } from './route.ts';

export const API = 'https://api.jup.ag';
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SPACING = process.env.JUPITER_API_KEY ? 250 : 2200;
let last = 0;
async function jup(path: string, init: RequestInit = {}) {
  const wait = last + SPACING - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(process.env.JUPITER_API_KEY ? { 'x-api-key': process.env.JUPITER_API_KEY } : {}) };
  const r = await fetch(`${API}${path}`, { ...init, headers: { ...headers, ...(init.headers as any) }, signal: AbortSignal.timeout(20000) });
  const text = await r.text();
  if (!r.ok) throw new Error(`Jupiter ${path.split('?')[0]} HTTP ${r.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

const ix = (i: any) => new TransactionInstruction({ programId: new PublicKey(i.programId),
  keys: i.accounts.map((a: any) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })), data: Buffer.from(i.data, 'base64') });

async function build(p: { taker: string; inputMint: string; outputMint: string; amount: bigint; slippageBps?: number; maxAccounts?: number }) {
  const q = new URLSearchParams({ inputMint: p.inputMint, outputMint: p.outputMint, amount: p.amount.toString(), slippageBps: String(p.slippageBps ?? 100), taker: p.taker,
    ...(p.maxAccounts ? { maxAccounts: String(p.maxAccounts) } : {}) });
  return jup(`/swap/v2/build?${q}`);
}
const lutsOf = (b: any) => Object.entries(b.addressesByLookupTableAddress ?? {}).map(([key, addrs]) => new AddressLookupTableAccount({
  key: new PublicKey(key), state: { deactivationSlot: BigInt('18446744073709551615'), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: (addrs as string[]).map((a) => new PublicKey(a)) } }));
const body = (b: any) => [...(b.setupInstructions ?? []).map(ix), ix(b.swapInstruction), ...(b.cleanupInstruction ? [ix(b.cleanupInstruction)] : []), ...(b.otherInstructions ?? []).map(ix)];

/** Buy then sell in ONE transaction for `taker`: the sell spends the buy's guaranteed minimum (otherAmountThreshold), so
 * the open and the close of a spot hedge are proven together against live pools. */
export async function spotRoundTrip(p: { connection: Connection; taker: string; mint: string; usdc: bigint; slippageBps?: number }) {
  const buy = await build({ taker: p.taker, inputMint: USDC_MINT, outputMint: p.mint, amount: p.usdc, slippageBps: p.slippageBps, maxAccounts: 24 });
  const minOut = BigInt(buy.otherAmountThreshold);
  const sell = await build({ taker: p.taker, inputMint: p.mint, outputMint: USDC_MINT, amount: minOut, slippageBps: p.slippageBps, maxAccounts: 24 });
  const instructions = [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000 }), ...body(buy), ...body(sell)];
  const { blockhash, lastValidBlockHeight } = await p.connection.getLatestBlockhash('confirmed');
  const message = new TransactionMessage({ payerKey: new PublicKey(p.taker), recentBlockhash: blockhash, instructions }).compileToV0Message([...lutsOf(buy), ...lutsOf(sell)]);
  const tx = new VersionedTransaction(message);
  return { tx, size: tx.serialize().length, latest: { blockhash, lastValidBlockHeight }, boughtMin: minOut, buyOut: BigInt(buy.outAmount), sellOutUsdc: BigInt(sell.outAmount),
    route: [...(buy.routePlan ?? []), ...(sell.routePlan ?? [])].map((r: any) => r.swapInfo?.label ?? r.label).filter(Boolean) };
}

/** A swap as a v0 transaction for `taker`: quote and raw instructions from /swap/v2/build (Metis routing, no Jupiter fee). */
export async function spotSwap(p: { connection: Connection; taker: string; inputMint: string; outputMint: string; amount: bigint; slippageBps?: number }) {
  const q = new URLSearchParams({ inputMint: p.inputMint, outputMint: p.outputMint, amount: p.amount.toString(), slippageBps: String(p.slippageBps ?? 100), taker: p.taker });
  const b = await jup(`/swap/v2/build?${q}`);
  const instructions = [
    ...(b.computeBudgetInstructions ?? []).map(ix), ...(b.setupInstructions ?? []).map(ix), ix(b.swapInstruction),
    ...(b.cleanupInstruction ? [ix(b.cleanupInstruction)] : []), ...(b.otherInstructions ?? []).map(ix),
  ];
  if (!instructions.some((i) => i.programId.equals(ComputeBudgetProgram.programId))) instructions.unshift(ComputeBudgetProgram.setComputeUnitLimit({ units: 800_000 }));
  const luts = Object.entries(b.addressesByLookupTableAddress ?? {}).map(([key, addrs]) => new AddressLookupTableAccount({
    key: new PublicKey(key), state: { deactivationSlot: BigInt('18446744073709551615'), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: (addrs as string[]).map((a) => new PublicKey(a)) } }));
  const { blockhash, lastValidBlockHeight } = await p.connection.getLatestBlockhash('confirmed');
  const message = new TransactionMessage({ payerKey: new PublicKey(p.taker), recentBlockhash: blockhash, instructions }).compileToV0Message(luts);
  return { tx: new VersionedTransaction(message), latest: { blockhash, lastValidBlockHeight }, inAmount: BigInt(b.inAmount), outAmount: BigInt(b.outAmount),
    // the least the swap can deliver at this slippage (Jupiter's otherAmountThreshold): safe to sell back later
    minOut: BigInt(b.otherAmountThreshold ?? b.outAmount),
    priceImpactPct: Number(b.priceImpactPct ?? 0), route: (b.routePlan ?? []).map((r: any) => r.swapInfo?.label ?? r.label).filter(Boolean) };
}

/** Live Jupiter Prediction "Up or Down" rounds for BTC and ETH (Polymarket 5- and 15-minute windows). */
export async function upDownRounds(): Promise<(PredictionRound & { title: string; upPriceUsd: number | null; downPriceUsd: number | null })[]> {
  const d = await jup('/prediction/v1/events?filter=live&category=crypto&includeMarkets=true');
  const events: any[] = d.data ?? d.events ?? d;
  const out: any[] = [];
  for (const e of events) {
    const tags: string[] = e.tags ?? [];
    const minutes = tags.includes('5m') ? 5 : tags.includes('15m') ? 15 : 0;
    const title: string = e.metadata?.title ?? '';
    const asset = /^Bitcoin\b/i.test(title) ? 'BTC' : /^Ethereum\b/i.test(title) ? 'ETH' : null;
    if (!minutes || !asset || !/up or down/i.test(title)) continue;
    const up = e.markets?.find((m: any) => /^up$/i.test(m.title)), down = e.markets?.find((m: any) => /^down$/i.test(m.title));
    if (!up || !down || up.status !== 'open') continue;
    const closesAt = Number(up.closeTime) * 1000;
    out.push({ market: e.eventId, asset, minutes, opensAt: closesAt - minutes * 60_000, closesAt, upOutcome: up.marketId, downOutcome: down.marketId, title,
      upPriceUsd: up.pricing?.buyYesPriceUsd != null ? up.pricing.buyYesPriceUsd / 1e6 : null, downPriceUsd: down.pricing?.buyYesPriceUsd != null ? down.pricing.buyYesPriceUsd / 1e6 : null });
  }
  return out;
}

/** Buy an outcome's YES shares with USDC: Jupiter builds the unsigned transaction (min 5 USDC). */
export async function predictionOrder(p: { owner: string; marketId: string; depositUsd: number }) {
  const r = await jup('/prediction/v1/orders', { method: 'POST', body: JSON.stringify({ ownerPubkey: p.owner, marketId: p.marketId, isYes: true, isBuy: true,
    depositAmount: String(Math.round(p.depositUsd * 1e6)), depositMint: USDC_MINT }) });
  return { tx: VersionedTransaction.deserialize(Buffer.from(r.transaction, 'base64')), order: r.order, executionModel: r.executionModel ?? null, execution: r.execution ?? null };
}

/** Send a signed prediction order through Jupiter (it relays to the venue). */
export async function predictionExecute(signed: VersionedTransaction, context: unknown) {
  return jup('/prediction/v1/execute', { method: 'POST', body: JSON.stringify({ signedTransaction: Buffer.from(signed.serialize()).toString('base64'), context }) });
}
/** After the round resolves: the claim transaction for a winning position (sent through our own RPC). */
export async function predictionClaim(owner: string, positionPubkey: string) {
  const r = await jup(`/prediction/v1/positions/${positionPubkey}/claim`, { method: 'POST', body: JSON.stringify({ ownerPubkey: owner }) });
  return VersionedTransaction.deserialize(Buffer.from(r.transaction, 'base64'));
}
