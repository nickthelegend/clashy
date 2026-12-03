// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * Pacifica perps (Solana; matched off-chain, settled on Solana) for the venue router: the markets Phoenix doesn't take
 * as a cross-margin perp (shorts on WIF, TRUMP, PENGU, USELESS; gold and silver). REST API at api.pacifica.fi (testnet:
 * test-api.pacifica.fi); every order is Ed25519-signed by the trading wallet over Pacifica's canonical JSON
 * (docs.pacifica.fi/api-documentation/api/signing). Orders can't be simulated (the book is off-chain), so a dry run
 * prices the order on the live book; a live order needs a wallet that has made its first deposit on Pacifica.
 */
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import type { Keypair } from '@solana/web3.js';

export const API = process.env.CLASHY_PACIFICA_API ?? 'https://api.pacifica.fi';
export type PacificaMarket = { symbol: string; lotSize: number; minOrderUsd: number; maxLeverage: number; isolatedOnly: boolean };

async function get(path: string) {
  const r = await fetch(`${API}${path}`, { signal: AbortSignal.timeout(15000) });
  const j = await r.json();
  if (!r.ok || j.success === false) throw new Error(`Pacifica ${path.split('?')[0]} HTTP ${r.status}: ${JSON.stringify(j.error ?? j).slice(0, 200)}`);
  return j.data;
}

export async function markets(): Promise<PacificaMarket[]> {
  return (await get('/api/v1/info')).map((m: any) => ({ symbol: m.symbol, lotSize: Number(m.lot_size), minOrderUsd: Number(m.min_order_size),
    maxLeverage: Number(m.max_leverage), isolatedOnly: !!m.isolated_only }));
}

/** Walk Pacifica's live book for `usd` of notional on one side: the base amount (whole lots), average fill, worst level. */
export async function quote(symbol: string, side: 'long' | 'short', usd: number, lotSize: number) {
  const b = await get(`/api/v1/book?symbol=${encodeURIComponent(symbol)}`);
  const [bids, asks] = b.l as { p: string; a: string }[][];
  const levels = (side === 'long' ? asks : bids).map((x) => [Number(x.p), Number(x.a)] as const);
  let left = usd, base = 0, cost = 0, worst = 0;
  for (const [p, a] of levels) {
    const take = Math.min(a, left / p);
    base += take; cost += take * p; left -= take * p; worst = p;
    if (left <= 1e-9) break;
  }
  if (left > 1e-6) throw new Error(`not enough depth on Pacifica's ${symbol} book for ${usd} USD`);
  const lots = Math.floor(base / lotSize);
  const amount = +(lots * lotSize).toFixed(10);
  if (amount <= 0) throw new Error(`${usd} USD is below one ${symbol} lot on Pacifica`);
  return { amount, avgPrice: cost / base, worstPrice: worst, notionalUsd: amount * (cost / base) };
}

const sortKeys = (v: any): any => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);

/** Pacifica's signing: sorted compact JSON of {timestamp, expiry_window, type, data}, Ed25519, base58. */
export function signed(kp: Keypair, type: string, data: Record<string, unknown>) {
  const header = { timestamp: Date.now(), expiry_window: 30_000, type };
  const message = JSON.stringify(sortKeys({ ...header, data }));
  const signature = bs58.encode(nacl.sign.detached(Buffer.from(message, 'utf8'), kp.secretKey));
  return { account: kp.publicKey.toBase58(), agent_wallet: null, signature, timestamp: header.timestamp, expiry_window: header.expiry_window, ...data };
}

/** A market order (bid = buy/long, ask = sell/short); reduce_only for the close. */
export async function marketOrder(kp: Keypair, p: { symbol: string; side: 'long' | 'short'; amount: number; reduceOnly?: boolean; slippagePct?: number }) {
  const body = signed(kp, 'create_market_order', { symbol: p.symbol, amount: String(p.amount), side: p.side === 'long' ? 'bid' : 'ask',
    slippage_percent: String(p.slippagePct ?? 1), reduce_only: !!p.reduceOnly, client_order_id: crypto.randomUUID() });
  const r = await fetch(`${API}/api/v1/orders/create_market`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok && j.success !== false, status: r.status, orderId: j.data?.order_id ?? j.order_id ?? null, error: j.error ?? null };
}

/** The wallet's Pacifica account: null when it has never deposited (Pacifica's "Setup required"). */
export async function account(wallet: string) {
  try { return await get(`/api/v1/account?account=${wallet}`); } catch { return null; }
}

/** Venue account exposure at the current mark, before fees and funding. */
export async function markedPosition(owner: string, symbol: string) {
  const [positions, prices] = await Promise.all([get('/api/v1/positions?account=' + encodeURIComponent(owner)), get('/api/v1/info/prices')]);
  const pos = positions.find((p: any) => p.symbol === symbol);
  const mark = Number(prices.find((p: any) => p.symbol === symbol)?.mark);
  if (!pos || !(mark > 0)) throw new Error('No marked Pacifica position for ' + symbol);
  const signedSize = Number(pos.amount) * (pos.side === 'ask' ? -1 : 1);
  const entry = Number(pos.entry_price);
  return { entry, mark, unrealisedPnlUsd: signedSize * (mark - entry) };
}
