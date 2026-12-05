// NFT profile pictures: checks on chain that a wallet holds an NFT, and reads its name and image. Plain Solana RPC and
// Metaplex Token Metadata, no paid API: the wallet's token account for the mint must hold exactly 1 of a 0-decimal
// token, and the mint must have a Metaplex metadata account (PDA ["metadata", program, mint]) whose JSON names an
// image. A compressed NFT has no token account; it is checked with DAS (getAsset) when the RPC speaks DAS, and refused
// with a plain reason when it doesn't. The metadata JSON is fetched over https only, never from a private address.
import { createHash } from 'node:crypto';
import { lookup } from 'node:dns';
import https from 'node:https';
import { isIP } from 'node:net';
import { HttpError } from './auth.ts';
import { b58decode, b58encode } from './b58.ts';

export const TOKEN_METADATA = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s';
export type Pfp = { mint: string; name: string; image: string };

/* ---------- program addresses (no web3.js on the server) ---------- */
const P = 2n ** 255n - 19n;
const D = (P - 121665n * inv(121666n)) % P; // -121665/121666
function pow(b: bigint, e: bigint): bigint { let r = 1n; b %= P; while (e > 0n) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; e >>= 1n; } return r; }
function inv(x: bigint) { return pow(x, P - 2n); }
/** Whether 32 bytes decode to a point on ed25519 (a PDA must not). */
export function onCurve(bytes: Uint8Array): boolean {
  const le = Uint8Array.from(bytes); le[31] &= 0x7f;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(le[i]);
  y %= P;
  const yy = (y * y) % P;
  const u = (yy - 1n + P) % P, v = (D * yy + 1n) % P;
  if (u === 0n) return true;
  const x2 = (u * inv(v)) % P;
  return pow(x2, (P - 1n) / 2n) === 1n;
}
export function findPda(seeds: Uint8Array[], program: string): string {
  const prog = b58decode(program);
  for (let bump = 255; bump >= 0; bump--) {
    const h = createHash('sha256');
    for (const s of seeds) h.update(s);
    h.update(Uint8Array.of(bump)).update(prog).update('ProgramDerivedAddress');
    const out = h.digest();
    if (!onCurve(out)) return b58encode(out);
  }
  throw new Error('no program address');
}
export const metadataPda = (mint: string) => findPda([Buffer.from('metadata'), b58decode(TOKEN_METADATA), b58decode(mint)], TOKEN_METADATA);

/** name, symbol and uri from a Metaplex metadata account (key 4 = MetadataV1). */
export function decodeMetadata(data: Buffer): { mint: string; name: string; uri: string } | null {
  if (data.length < 70 || data[0] !== 4) return null;
  let o = 65;
  const str = () => { const n = data.readUInt32LE(o); o += 4; if (n > 512 || o + n > data.length) throw new Error('bad metadata'); const s = data.subarray(o, o + n).toString('utf8').replace(/\0+$/, '').trim(); o += n; return s; };
  try {
    const mint = b58encode(data.subarray(33, 65));
    const name = str(); str(); const uri = str();
    return { mint, name, uri };
  } catch { return null; }
}

/* ---------- RPC ---------- */
export class Rpc {
  url: string;
  network: string;
  private das: boolean | undefined;
  constructor(url: string, network: string) { this.url = url; this.network = network; }
  async call<T>(method: string, params: unknown, timeoutMs = 8000): Promise<T> {
    if (!this.url) throw new HttpError(503, 'Setup required: CLASHY_RPC (a Solana RPC for this network) is not set on the social server');
    let r: Response;
    try {
      r = await fetch(this.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) { throw new HttpError(502, `Can't reach the ${this.network} RPC: ${(e as Error).message}`); }
    const j = (await r.json().catch(() => null)) as { result?: T; error?: { code: number; message: string } } | null;
    if (!j) throw new HttpError(502, `The ${this.network} RPC answered HTTP ${r.status}`);
    if (j.error) throw Object.assign(new HttpError(502, `The ${this.network} RPC refused ${method}: ${j.error.message}`), { rpcCode: j.error.code });
    return j.result as T;
  }
  /** Whether `owner` holds exactly 1 of `mint` (0 decimals) in a token account (Token or Token-2022). */
  async holds(owner: string, mint: string): Promise<boolean> {
    let res: { value: { account: { data: { parsed?: { info?: { tokenAmount?: { amount: string; decimals: number } } } } } }[] };
    try {
      res = await this.call('getTokenAccountsByOwner', [owner, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
    } catch (e) {
      // a mint that doesn't exist on this network: nobody holds it
      if (/could not find mint|Invalid param/i.test((e as Error).message)) return false;
      throw e;
    }
    return res.value.some((a) => { const t = a.account.data.parsed?.info?.tokenAmount; return t?.amount === '1' && t.decimals === 0; });
  }
  /** A DAS asset (compressed NFTs), or null when this RPC doesn't speak DAS. */
  async asset(id: string): Promise<{ compressed: boolean; owner: string; burnt: boolean; name: string; jsonUri: string; image: string } | null> {
    if (this.das === false) return null;
    try {
      const a = await this.call<{ compression?: { compressed?: boolean }; ownership?: { owner?: string }; burnt?: boolean; content?: { json_uri?: string; metadata?: { name?: string }; links?: { image?: string } } }>('getAsset', { id });
      this.das = true;
      return { compressed: !!a.compression?.compressed, owner: a.ownership?.owner ?? '', burnt: !!a.burnt, name: a.content?.metadata?.name ?? '', jsonUri: a.content?.json_uri ?? '', image: a.content?.links?.image ?? '' };
    } catch (e) {
      const code = (e as { rpcCode?: number }).rpcCode;
      if (code === -32601 || /method not found|not supported|unknown method/i.test((e as Error).message)) { this.das = false; return null; }
      throw e;
    }
  }
  async account(addr: string): Promise<Buffer | null> {
    const r = await this.call<{ value: { data: [string, string] } | null }>('getAccountInfo', [addr, { encoding: 'base64', commitment: 'confirmed' }]);
    return r.value ? Buffer.from(r.value.data[0], 'base64') : null;
  }

  /** Checks the wallet holds the NFT and reads its name and image. Throws a readable HttpError when it can't be used. */
  async verify(owner: string, mint: string): Promise<Pfp> {
    if (await this.holds(owner, mint)) {
      const raw = await this.account(metadataPda(mint));
      const meta = raw ? decodeMetadata(raw) : null;
      if (!meta || meta.mint !== mint) throw new HttpError(400, 'That token has no Metaplex NFT metadata');
      // the JSON host can be slow or gone; a DAS RPC has usually cached the image
      const image = await imageOf(meta.uri).catch(async (e) => {
        const a = await this.asset(mint).catch(() => null);
        if (a?.image) return safeImage(a.image);
        throw e;
      });
      return { mint, name: meta.name.slice(0, 64), image };
    }
    const a = await this.asset(mint).catch(() => null);
    if (a?.compressed && !a.burnt && a.owner === owner) {
      const image = a.jsonUri ? await imageOf(a.jsonUri).catch(() => safeImage(a.image)) : safeImage(a.image);
      return { mint, name: a.name.slice(0, 64), image };
    }
    throw new HttpError(403, `This wallet doesn't hold that NFT on ${this.network}`);
  }
  /** For the lazy re-check: true / false, or null when the RPC couldn't say. */
  async stillHolds(owner: string, mint: string): Promise<boolean | null> {
    try {
      if (await this.holds(owner, mint)) return true;
      const a = await this.asset(mint);
      if (a?.compressed) return !a.burnt && a.owner === owner;
      return false;
    } catch { return null; }
  }
}

/* ---------- metadata JSON over https, never from a private address ---------- */
const PRIVATE4 = [/^0\./, /^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^(22[4-9]|2[3-5]\d)\./];
export function privateAddress(ip: string): boolean {
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (isIP(v4) === 4) return PRIVATE4.some((r) => r.test(v4));
  const s = ip.toLowerCase();
  return s === '::' || s === '::1' || /^f[cd]/.test(s) || /^fe[89ab]/.test(s) || /^ff/.test(s);
}
/** The public IPFS gateway for ipfs:// links (and for Pinata's dedicated gateways, which refuse other sites). */
const IPFS = (process.env.CLASHY_IPFS_GATEWAY ?? 'https://gateway.pinata.cloud/ipfs/').replace(/\/?$/, '/');
/** ipfs:// and ar:// to public gateways; anything that isn't https is refused. */
export function gateway(uri: string): string | null {
  const u = uri.trim();
  if (u.startsWith('ipfs://')) return `${IPFS}${u.slice(7).replace(/^ipfs\//, '')}`;
  if (u.startsWith('ar://')) return `https://arweave.net/${u.slice(5)}`;
  const dedicated = /^https:\/\/[a-z0-9-]+\.mypinata\.cloud\/ipfs\/([^\s"'<>\\]+)$/i.exec(u);
  if (dedicated) return `${IPFS}${dedicated[1]}`;
  return /^https:\/\/[^\s"'<>\\]+$/.test(u) ? u : null;
}
const safeImage = (uri: string) => {
  const g = gateway(uri);
  if (!g || g.length > 800) throw new HttpError(400, "That NFT's image isn't at an https, IPFS or Arweave address");
  return g;
};
function getJson(url: string, hops = 3): Promise<unknown> {
  return new Promise((resolve, reject) => {
    // an IP literal skips the lookup below, so it is checked here
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) && privateAddress(host)) return reject(new Error('private address'));
    const req = https.get(url, {
      timeout: 12_000, headers: { accept: 'application/json', 'user-agent': 'clashy-social' },
      lookup: (host, opts, cb) => lookup(host, { ...opts, all: true }, (err, addrs) => {
        if (err) return (cb as (e: Error | null, a: string, f?: number) => void)(err, '', 4);
        const list = addrs as { address: string; family: number }[];
        if (!list.length || list.some((a) => privateAddress(a.address))) return (cb as (e: Error | null, a: string, f?: number) => void)(new Error('private address'), '', 4);
        if ((opts as { all?: boolean }).all) return (cb as unknown as (e: null, a: typeof list) => void)(null, list);
        (cb as (e: null, a: string, f: number) => void)(null, list[0].address, list[0].family);
      }),
    }, (res) => {
      const code = res.statusCode ?? 0;
      if (code >= 300 && code < 400 && res.headers.location && hops > 0) {
        res.resume();
        const next = gateway(new URL(res.headers.location, url).toString());
        return next ? getJson(next, hops - 1).then(resolve, reject) : reject(new Error('redirected off https'));
      }
      if (code !== 200) { res.resume(); return reject(new Error(`HTTP ${code}`)); }
      let size = 0; const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => { size += c.length; if (size > 512_000) { req.destroy(new Error('too large')); } else chunks.push(c); });
      res.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('not JSON')); } });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
  });
}
export async function imageOf(uri: string): Promise<string> {
  const url = gateway(uri);
  if (!url) throw new HttpError(400, "That NFT's metadata isn't at an https, IPFS or Arweave address");
  let j: unknown;
  try { j = await getJson(url); } catch (e) { throw new HttpError(502, `Couldn't read that NFT's metadata: ${(e as Error).message}`); }
  const img = (j as { image?: unknown })?.image;
  if (typeof img !== 'string' || !img) throw new HttpError(400, "That NFT's metadata has no image");
  return safeImage(img);
}
