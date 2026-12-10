// MIT · Copyright (c) 2026 Nivesh Gajengi
// Shared by /api/ko and /api/ko-card: read one finished duel from the Clashy program (Solana) and the two players'
// profile names. Nothing is invented: a duel that isn't on chain or isn't finished is an error.
// Plain JSON-RPC plus a small decoder driven by the program's IDL (no web3.js, which doesn't load in this runtime).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getAddressDecoder, getAddressEncoder, getProgramDerivedAddress, address, type Address } from '@solana/kit';

type IdlType = string | { array: [IdlType, number] };
type Idl = {
  address: string;
  accounts: { name: string; discriminator: number[] }[];
  types: { name: string; type: { fields?: { name: string; type: IdlType }[] } }[];
};
const idl: Idl = JSON.parse(readFileSync(join(process.cwd(), 'api', '_idl.json'), 'utf8'));
export const RPC = process.env.CLASHY_BASE ?? 'https://rpc.magicblock.app/devnet';
export const NET_LABEL = process.env.CLASHY_NET_LABEL ?? 'Solana devnet';
export const CLUSTER = process.env.CLASHY_EXPLORER_CLUSTER ?? 'devnet';
const PROGRAM = address(idl.address);
const COINS = ['SOL', 'BTC', 'ETH', 'NVDA', 'TSLA', 'AAPL', 'SPY', 'GOOGL'];
const SETTLED = 5;
const toB58 = getAddressDecoder(), fromB58 = getAddressEncoder();

export class NotFound extends Error {}

/** The fields this file reads, typed as the IDL's decoder returns them (u8/u16/u32 → number, u64/i64 → bigint). */
type DuelAccount = {
  creator: string; joiner: string; nonce: bigint; stake: bigint; status: number; pool_mask: number; coin: number;
  len_secs: number; expires_at: bigint; end_ts: bigint; pnl_bps: bigint[]; ko: number; winner: number;
};
type ProfileAccount = { name: number[] };
type Accounts = { Duel: DuelAccount; Profile: ProfileAccount };
type Value = number | boolean | bigint | string | Value[];
/** Decode an Anchor account by the IDL: 8-byte discriminator, then the struct's fields in order (fixed-size types only). */
function decode<K extends keyof Accounts>(account: K, data: Uint8Array): Accounts[K] {
  const meta = idl.accounts.find((a) => a.name === account);
  const fields = idl.types.find((x) => x.name === account)?.type.fields;
  if (!meta || !fields) throw new Error(`The IDL has no ${account} account`);
  const disc = meta.discriminator;
  if (data.length < 8 || disc.some((b, i) => data[i] !== b)) throw new NotFound(`Not a Clashy ${account} account`);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let o = 8;
  const read = (t: IdlType): Value => {
    if (typeof t === 'object') return Array.from({ length: t.array[1] }, () => read(t.array[0]));
    switch (t) {
      case 'u8': return data[o++];
      case 'bool': return data[o++] !== 0;
      case 'u16': o += 2; return view.getUint16(o - 2, true);
      case 'u32': o += 4; return view.getUint32(o - 4, true);
      case 'u64': o += 8; return view.getBigUint64(o - 8, true);
      case 'i64': o += 8; return view.getBigInt64(o - 8, true);
      case 'pubkey': o += 32; return toB58.decode(data.subarray(o - 32, o));
      default: throw new Error(`unsupported IDL type ${t}`);
    }
  };
  // the IDL is the program's own: its field types are the ones DuelAccount / ProfileAccount spell out
  return Object.fromEntries(fields.map((f) => [f.name, read(f.type)])) as Accounts[K];
}

async function rpc(method: string, params: unknown[]) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(10_000) });
  const j = await r.json();
  if (j.error) throw new Error(`Solana RPC ${method}: ${j.error.message}`);
  return j.result;
}
type Info = { owner: string; data: [string, string] } | null;
const bytes = (a: NonNullable<Info>) => Uint8Array.from(Buffer.from(a.data[0], 'base64'));

export type Duel = {
  key: string; coin: string; stakeUsd: number; lenSecs: number; endTs: number; draw: boolean; ko: boolean;
  winner: { wallet: string; name: string; pnlBps: number }; loser: { wallet: string; name: string; pnlBps: number };
};

const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`;
async function names(wallets: string[]): Promise<string[]> {
  const pdas = await Promise.all(wallets.map(async (w) => (await getProgramDerivedAddress({ programAddress: PROGRAM, seeds: [new TextEncoder().encode('profile'), fromB58.encode(address(w))] }))[0]));
  const infos: Info[] = (await rpc('getMultipleAccounts', [pdas, { encoding: 'base64' }])).value;
  return infos.map((a, i) => {
    if (!a || a.owner !== PROGRAM) return short(wallets[i]);
    const p = decode('Profile', bytes(a));
    return Buffer.from(p.name.filter((b) => b !== 0)).toString('utf8').trim() || short(wallets[i]);
  });
}

export async function readDuel(id: string): Promise<Duel> {
  let key: Address;
  try { key = address(id); } catch { throw new NotFound('Not a duel address'); }
  const a: Info = (await rpc('getAccountInfo', [key, { encoding: 'base64' }])).value;
  if (!a || a.owner !== PROGRAM) throw new NotFound('No Clashy duel at this address (it may still be live on the rollup)');
  const d = decode('Duel', bytes(a));
  if (d.status !== SETTLED) throw new NotFound('This duel has not finished yet');
  const w = d.winner === 2 ? 1 : 0;
  const wallets = [d.creator, d.joiner];
  const nm = await names(wallets);
  const side = (i: number) => ({ wallet: wallets[i], name: nm[i], pnlBps: Number(d.pnl_bps[i]) });
  return {
    key, coin: COINS[d.coin] ?? `#${d.coin}`, stakeUsd: Number(d.stake) / 1e6, lenSecs: d.len_secs, endTs: Number(d.end_ts),
    draw: d.winner === 3, ko: !!(d.ko & (1 << (1 - w))), winner: side(w), loser: side(1 - w),
  };
}

export const pct = (bps: number) => `${bps >= 0 ? '+' : ''}${(bps / 100).toFixed(2)}%`;
export const headline = (d: Duel) => d.draw ? `Draw on ${d.coin}` : d.ko ? `${d.winner.name} KO'd ${d.loser.name} on ${d.coin}` : `${d.winner.name} beat ${d.loser.name} on ${d.coin}`;
export const explorer = (key: string) => `https://explorer.solana.com/address/${key}${CLUSTER ? `?cluster=${CLUSTER}` : ''}`;

/** An open clash (waiting for a rival) for a challenge link: who opened it, the stake, the game and its leverage. */
export type Challenge = { key: string; open: boolean; creator: string; name: string; stakeUsd: number; lenSecs: number; game: string; lev: number };
const PERPS_NONCE = 10n ** 14n;
export async function readChallenge(id: string): Promise<Challenge> {
  let key: Address;
  try { key = address(id); } catch { throw new NotFound('Not a clash address'); }
  const a: Info = (await rpc('getAccountInfo', [key, { encoding: 'base64' }])).value;
  if (!a || a.owner !== PROGRAM) throw new NotFound('No Clashy clash at this address');
  const d = decode('Duel', bytes(a));
  const nonce = d.nonce;
  const lev = nonce >= PERPS_NONCE ? Math.max(1, Math.min(100, Number(nonce % 1000n))) : 1;
  const stocks = (d.pool_mask & 0b1111_1000) !== 0 && (d.pool_mask & 0b111) === 0;
  const [name] = await names([d.creator]);
  return {
    // open = still waiting and not past its join window (the app's board uses the same rule)
    key, open: d.status === 0 && Number(d.expires_at) > Date.now() / 1000, creator: d.creator, name, stakeUsd: Number(d.stake) / 1e6, lenSecs: d.len_secs, lev,
    // escrow with leverage is the "USDC duel" (devnet showcase); "perps clash" means each player's own order
    game: lev > 1 ? `${lev}× USDC duel` : stocks ? 'stocks clash' : 'crypto clash',
  };
}
