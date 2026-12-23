// Shared harness for the Clashy end-to-end tests against the local MagicBlock stack
// (scripts/localnet.sh): base layer :8999, Ephemeral Rollup :7799.
// Prices are real: the crank reads Coinbase Exchange's public ticker (SOL, BTC, ETH) and Jupiter's price API
// (tokenized stocks: the xStocks themselves, which trade on Solana around the clock) and pushes them on chain.
import * as anchor from '@coral-xyz/anchor';
import { BN, Program } from '@coral-xyz/anchor';
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, TransactionInstruction, VersionedTransaction, sendAndConfirmTransaction } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotent, getAssociatedTokenAddressSync, mintTo, transfer } from '@solana/spl-token';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Clashy } from '../target/types/clashy.ts';
import { sendFast } from '../scripts/send-fast.ts';

const idl = JSON.parse(readFileSync(new URL('../target/idl/clashy.json', import.meta.url), 'utf8'));
export const BASE_URL = process.env.CLASHY_BASE ?? 'http://127.0.0.1:8999';
export const ER_URL = process.env.CLASHY_ER ?? 'http://127.0.0.1:7799';
/** Local stack (tests, app development) unless CLASHY_BASE points at devnet or mainnet. */
const BASE_HOST = (() => { try { return new URL(BASE_URL).hostname; } catch { return ''; } })();
/** Hosts a local chain can live on: this machine, or the Docker host / the compose service from inside a container. */
const LOCAL_HOSTS = ['127.0.0.1', 'localhost', 'host.docker.internal', 'chain'];
if (process.env.CLASHY_LOCAL === '1' && !LOCAL_HOSTS.includes(BASE_HOST)) {
  throw new Error(`CLASHY_LOCAL=1 but ${BASE_HOST || BASE_URL} is not a local chain: refusing local rules (test faucet, local keys) against a real network`);
}
/** CLASHY_FORK=mainnet: a local validator cloning mainnet (scripts/mainnet-fork.sh) that runs mainnet's rules, not the
 *  local stack's (VRF required on the base queue, real key files, no faucet), so the mainnet deploy can be rehearsed. */
export const IS_FORK = process.env.CLASHY_FORK === 'mainnet';
export const IS_LOCAL = !IS_FORK && (BASE_HOST === '127.0.0.1' || BASE_HOST === 'localhost' || (process.env.CLASHY_LOCAL === '1' && LOCAL_HOSTS.includes(BASE_HOST)));
function setupRequired(name: string, what: string): never {
  throw new Error(`Setup required: set ${name} (${what}) to run against ${BASE_URL}`);
}
/** The rollup validator duels, feeds and tournaments are delegated to (MagicBlock publishes theirs per region). */
export const LOCAL_ER_VALIDATOR = process.env.CLASHY_ER_VALIDATOR
  ? new PublicKey(process.env.CLASHY_ER_VALIDATOR)
  : IS_LOCAL ? new PublicKey('mAGicPQYBMvcYveUZA5F5UNNwyHvfYh5xkLS2Fr1mev') : setupRequired('CLASHY_ER_VALIDATOR', 'MagicBlock ER validator identity');
/** MagicBlock's VRF test queue, served on a local stack by their `vrf-oracle` (scripts/localnet.sh starts it). */
export const LOCAL_VRF_QUEUE = new PublicKey('GKE6d7iv8kCBrsxr78W3xVdjGLLLJnxsGiuzrsZCGEvb');
/** MagicBlock's VRF base queue with their hosted oracles on devnet and mainnet. */
export const BASE_VRF_QUEUE = new PublicKey('Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh');
export const PRICE_SCALE = 1_000_000;
export type CoinSource = { symbol: string; product?: string; mint?: string };
/** Config coins in order. Crypto prices from Coinbase; stocks are xStocks priced by Jupiter (24/7, on-chain trading). */
export const COINS: CoinSource[] = [
  { symbol: 'SOL', product: 'SOL-USD' },
  { symbol: 'BTC', product: 'BTC-USD' },
  { symbol: 'ETH', product: 'ETH-USD' },
  { symbol: 'NVDA', mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh' },
  { symbol: 'TSLA', mint: 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB' },
  { symbol: 'AAPL', mint: 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp' },
  { symbol: 'SPY', mint: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W' },
  { symbol: 'GOOGL', mint: 'XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN' },
];
/** The app's public calls feed, and the board end-to-end tests post to (never the public one). */
export const FEED_BOARD = 1;
export const TEST_BOARD = 9;
/** Pool mask for duels on the stocks only (coins 3..7). */
export const STOCK_MASK = 0b1111_1000;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const sha256 = (...parts: Buffer[]) => createHash('sha256').update(Buffer.concat(parts)).digest();

export function loadKeypair(path: string) {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))));
}

const fromFile = (path: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, 'utf8'))));
/** Which keys a process may load off the local stack (audits C1, M1): `admin` (setup, deploy, tests: all of them),
 *  `relay` (the sponsor only), `crank` (the crank only), `reader` (none: read-only services such as the simulate-mode
 *  hedger, whose Anchor provider gets a throwaway key it never signs with). Touching a key the role doesn't hold throws. */
const ROLE = process.env.CLASHY_ROLE ?? 'admin';
if (!['admin', 'relay', 'crank', 'reader'].includes(ROLE)) throw new Error(`Setup required: CLASHY_ROLE must be admin, relay, crank or reader, not ${ROLE}`);
const holds = (k: 'admin' | 'crank' | 'sponsor') => (IS_LOCAL && ROLE !== 'reader') || ROLE === 'admin' || (ROLE === 'relay' && k === 'sponsor') || (ROLE === 'crank' && k === 'crank');
const noKey = (what: string) => new Proxy({}, { get() { throw new Error(`this process (${ROLE}) holds no ${what} key`); } }) as Keypair;
/** A local test key, made on first use (local stack only), so a fresh clone or CI runner needs no key files. */
function localKey(path: string) {
  const url = new URL(path, import.meta.url);
  if (!existsSync(url)) {
    mkdirSync(new URL('.', url), { recursive: true, mode: 0o700 });
    writeFileSync(url, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
  }
  return loadKeypair(path);
}
/** Admin key (config, coins, feeds; on devnet/mainnet also the upgrade authority, ideally a multisig). Off the local
 *  stack: CLASHY_AUTHORITY (a keypair file path; never printed). */
export const authority = !holds('admin') ? noKey('admin')
  : process.env.CLASHY_AUTHORITY ? fromFile(process.env.CLASHY_AUTHORITY)
    : IS_LOCAL ? localKey('../.keys/local-authority.json') : setupRequired('CLASHY_AUTHORITY', 'path to the admin keypair');
/** Price crank: it can only push prices, and it must not be the admin key (audit C1, enforced by the program). Off the
 *  local stack: CLASHY_CRANK (a keypair file path; never printed). Locally: .keys/local-crank.json, made on first use. */
export const crank = !holds('crank') ? noKey('crank')
  : process.env.CLASHY_CRANK ? fromFile(process.env.CLASHY_CRANK)
    : IS_LOCAL ? localKey('../.keys/local-crank.json') : setupRequired('CLASHY_CRANK', 'path to the price-crank keypair (not the admin key)');
/** Pays every fee and rent so players only ever hold USDC. Off the local stack: CLASHY_SPONSOR (keypair file path; never printed). */
export const sponsor = !holds('sponsor') ? noKey('sponsor')
  : process.env.CLASHY_SPONSOR ? fromFile(process.env.CLASHY_SPONSOR)
    : IS_LOCAL ? localKey('../.keys/local-sponsor.json') : setupRequired('CLASHY_SPONSOR', 'path to the fee/rent sponsor keypair');
/** The stake currency. The local fork serves mainnet USDC's address with a local mint authority (scripts/usdc-mint.ts). */
export const USDC_MINT = new PublicKey(process.env.CLASHY_USDC_MINT ?? 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
export const USDC = 1_000_000;
/** Mainnet never gets a test faucet, whatever the environment says. */
export const IS_MAINNET = /mainnet/.test(BASE_HOST) || process.env.CLASHY_NET === 'mainnet' || IS_FORK;
/** Devnet test-USDC: our own mint (CLASHY_USDC_MINT) whose mint authority is CLASHY_FAUCET (a keypair file path, never
 *  printed). Circle's devnet USDC can't be minted by us, so the public beta uses this one and labels it test money. */
export const faucetAuthority = !IS_LOCAL && !IS_MAINNET && process.env.CLASHY_FAUCET ? fromFile(process.env.CLASHY_FAUCET) : null;
/** Whether this process can hand out test USDC: the local fork, or devnet with the test mint's authority. */
/** Devnet alternative since the test mint's authority moved to the hosted server (Nov 28): test USDC is TRANSFERRED to test
 * players from this wallet (CLASHY_TEST_USDC_FROM, a keypair file holding test USDC; the admin key in practice). */
const testUsdcBank = !IS_LOCAL && !IS_MAINNET && process.env.CLASHY_TEST_USDC_FROM ? fromFile(process.env.CLASHY_TEST_USDC_FROM) : null;
export const TEST_FAUCET = IS_LOCAL || !!faucetAuthority || !!testUsdcBank;
export const base = new Connection(BASE_URL, 'confirmed');
/** MagicBlock's Private Ephemeral Rollup (TEE) only accepts requests that carry an auth token: a signed challenge from a
 *  key this process holds (tokens last 30 days). Regional and local rollups need none. */
async function rollupUrl(url: string, as?: Keypair): Promise<string> {
  if (!/tee\./.test(url) || /[?&]token=/.test(url)) return url;
  const { getAuthToken } = await import('@magicblock-labs/ephemeral-rollups-sdk');
  const nacl = (await import('tweetnacl')).default;
  const kp = as ?? [() => sponsor, () => crank, () => authority].map((f) => { try { const k = f(); void k.publicKey; return k; } catch { return null; } }).find(Boolean) ?? Keypair.generate();
  const { token } = await getAuthToken(url, kp.publicKey, async (m: Uint8Array) => nacl.sign.detached(m, kp.secretKey));
  return `${url}${url.includes('?') ? '&' : '?'}token=${token}`;
}
/** True when the rollup is MagicBlock's Private Ephemeral Rollup (TEE): reads are filtered by each account's permission. */
export const IS_TEE = /tee\./.test(ER_URL);
/** A rollup connection authenticated as `kp`: on the TEE it sees exactly what that key's permissions allow. */
export const rollupAs = async (kp: Keypair) => new Connection(await rollupUrl(ER_URL, kp), 'confirmed');
export const er = new Connection(await rollupUrl(ER_URL), 'confirmed');
const wallet = new anchor.Wallet(holds('admin') ? authority : ROLE === 'crank' ? crank : ROLE === 'reader' ? Keypair.generate() : sponsor);
export const baseProgram = new Program<Clashy>(idl as Clashy, new anchor.AnchorProvider(base, wallet, { commitment: 'confirmed' }));
export const erProgram = new Program<Clashy>(idl as Clashy, new anchor.AnchorProvider(er, wallet, { commitment: 'confirmed' }));
export const programId = baseProgram.programId;

const pda = (...seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, programId)[0];
const le64 = (n: number | bigint) => new BN(n.toString()).toArrayLike(Buffer, 'le', 8);
export const P = {
  config: pda(Buffer.from('config')),
  feed: (coin: number) => pda(Buffer.from('feed'), Buffer.from([coin])),
  auth: pda(Buffer.from('auth')),
  baseFeed: (coin: number) => pda(Buffer.from('bfeed'), Buffer.from([coin])),
  player: (owner: PublicKey) => pda(Buffer.from('player'), owner.toBuffer()),
  duel: (creator: PublicKey, nonce: number | bigint) => pda(Buffer.from('duel'), creator.toBuffer(), le64(nonce)),
  vault: (of: PublicKey) => pda(Buffer.from('vault'), of.toBuffer()),
  clan: (name: string) => pda(Buffer.from('clan'), Buffer.from(name)),
  chest: (clan: PublicKey) => pda(Buffer.from('chest'), clan.toBuffer()),
  member: (clan: PublicKey, wallet: PublicKey) => pda(Buffer.from('member'), clan.toBuffer(), wallet.toBuffer()),
  proposal: (clan: PublicKey, id: number | bigint) => pda(Buffer.from('proposal'), clan.toBuffer(), le64(id)),
  vote: (proposal: PublicKey, wallet: PublicKey) => pda(Buffer.from('vote'), proposal.toBuffer(), wallet.toBuffer()),
  position: (clan: PublicKey, id: number | bigint) => pda(Buffer.from('position'), clan.toBuffer(), le64(id)),
  war: (a: PublicKey, b: PublicKey, nonce: number | bigint) => pda(Buffer.from('war'), a.toBuffer(), b.toBuffer(), le64(nonce)),
  tour: (creator: PublicKey, nonce: number | bigint) => pda(Buffer.from('tour'), creator.toBuffer(), le64(nonce)),
  profile: (owner: PublicKey) => pda(Buffer.from('profile'), owner.toBuffer()),
  handle: (name: string) => pda(Buffer.from('handle'), Buffer.from(name)),
  registry: pda(Buffer.from('registry')),
  stash: (owner: PublicKey) => pda(Buffer.from('stash'), owner.toBuffer()),
  stashVault: (owner: PublicKey) => pda(Buffer.from('stashv'), owner.toBuffer()),
  holding: (owner: PublicKey, mint: PublicKey) => pda(Buffer.from('hold'), owner.toBuffer(), mint.toBuffer()),
  channel: (clan: PublicKey, id: number) => pda(Buffer.from('chan'), clan.toBuffer(), Buffer.from([id])),
  board: (id: number) => pda(Buffer.from('board'), Buffer.from([id])),
  guard: pda(Buffer.from('guard')),
  keeper: pda(Buffer.from('keeper')),
  desk: pda(Buffer.from('desk')),
  voteLock: (clan: PublicKey, wallet: PublicKey) => pda(Buffer.from('vlock'), clan.toBuffer(), wallet.toBuffer()),
  squadTerm: (clan: PublicKey) => pda(Buffer.from('squad'), clan.toBuffer()),
  /** Round 3 (R3-4): a coin's crank move band (absent = the program's default). */
  band: (coin: number) => pda(Buffer.from('band'), Buffer.from([coin])),
  /** Round 3 (R3-1): a war's pool of enlisted tickets, and one wallet's ticket in it. */
  warPool: (war: PublicKey) => pda(Buffer.from('wpool'), war.toBuffer()),
  warTicket: (war: PublicKey, wallet: PublicKey) => pda(Buffer.from('wticket'), war.toBuffer(), wallet.toBuffer()),
};
/** The admin timelock on feed, market, validator, treasury and VRF changes (the program's MIN_TIMELOCK_SECS). */
export const TIMELOCK_SECS = 2 * 86_400;

export async function until<T>(what: string, timeoutMs: number, probe: () => Promise<T | null | undefined | false>): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await probe().catch(() => null);
    if (v) return v as T;
    if (Date.now() > deadline) throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}`);
    await sleep(800);
  }
}

/** Live price from Coinbase Exchange, scaled to 6 decimals. Throws on any API failure. */
export async function coinbasePrice(product: string): Promise<bigint> {
  const r = await fetch(`https://api.exchange.coinbase.com/products/${product}/ticker`, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`Coinbase ${product} answered HTTP ${r.status}`);
  const j = (await r.json()) as { price: string };
  const [i, f = ''] = j.price.split('.');
  return BigInt(i) * 1_000_000n + BigInt((f + '000000').slice(0, 6));
}

const scale6 = (price: string | number) => {
  const [i, f = ''] = String(typeof price === 'number' ? price.toFixed(6) : price).split('.');
  return BigInt(i) * 1_000_000n + BigInt((f + '000000').slice(0, 6));
};

/** Live USD prices of tokens on Solana from Jupiter's price API (one request for all mints). Throws on any gap.
 *  Jupiter's free API is rate-limited, so a reading is reused for 5 s; on a 429 the last reading is used while it
 *  is under 30 s old, and after that the error is thrown (stale prices are never pushed as fresh). */
const IN_TEST = process.env.NODE_TEST_CONTEXT !== undefined;
let jupCache: { at: number; key: string; px: Map<string, bigint> } | null = null;
export async function jupiterPrices(mints: string[]): Promise<Map<string, bigint>> {
  const key = mints.join(',');
  if (jupCache && jupCache.key === key && Date.now() - jupCache.at < 5_000) return jupCache.px;
  try {
    // a test with no usable last reading waits out the limit. The live crank imports this file and never waits: a pause
    // would hold up every coin and the keeper's other work, so there a limit past 30 s is an error, as before.
    const px = await fetchJupiterPrices(mints, IN_TEST && !(jupCache && jupCache.key === key && Date.now() - jupCache.at < 30_000));
    jupCache = { at: Date.now(), key, px };
    return px;
  } catch (e) {
    if (jupCache && jupCache.key === key && Date.now() - jupCache.at < 30_000 && /429/.test((e as Error).message)) return jupCache.px;
    throw e;
  }
}
async function fetchJupiterPrices(mints: string[], wait: boolean): Promise<Map<string, bigint>> {
  const ask = () => fetch(`https://lite-api.jup.ag/price/v3?ids=${mints.join(',')}`, { headers: { Accept: 'application/json' } });
  let r = await ask();
  // over the free limit: wait for the reset the API names (a few seconds) and ask again; a price is never made up or reused
  for (let i = 0; wait && r.status === 429 && i < 4; i++) {
    const reset = Number(r.headers.get('x-ratelimit-reset')) * 1000 - Date.now();
    await sleep(Math.min(15_000, Math.max(1_500, Number.isFinite(reset) ? reset + 300 : 5_000)));
    r = await ask();
  }
  if (!r.ok) throw new Error(`Jupiter price API answered HTTP ${r.status}`);
  const j = (await r.json()) as Record<string, { usdPrice?: number }>;
  const out = new Map<string, bigint>();
  for (const m of mints) {
    const p = j[m]?.usdPrice;
    if (!p || !(p > 0)) throw new Error(`Jupiter has no price for ${m}`);
    out.set(m, scale6(p));
  }
  return out;
}

/** Live prices for every config coin, in config order. */
export async function livePrices(): Promise<bigint[]> {
  const mints = COINS.filter((c) => c.mint).map((c) => c.mint!);
  const [jup, ...cb] = await Promise.all([mints.length ? jupiterPrices(mints) : Promise.resolve(new Map()), ...COINS.filter((c) => c.product).map((c) => coinbasePrice(c.product!))]);
  let k = 0;
  return COINS.map((c) => (c.mint ? (jup as Map<string, bigint>).get(c.mint)! : (cb[k++] as bigint)));
}

export async function fundedKeypair(sol = 20) {
  const kp = Keypair.generate();
  const sig = await base.requestAirdrop(kp.publicKey, sol * LAMPORTS_PER_SOL);
  await base.confirmTransaction(sig, 'confirmed');
  return kp;
}

export const usdcAta = (owner: PublicKey) => getAssociatedTokenAddressSync(USDC_MINT, owner, true);
/** Token balance of any SPL token account (0 when it does not exist). */
export async function tokenBalance(account: PublicKey): Promise<number> {
  const info = await base.getAccountInfo(account, 'confirmed');
  return info ? Number(info.data.readBigUInt64LE(64)) : 0;
}
export const usdcOf = (owner: PublicKey) => tokenBalance(usdcAta(owner));

/** Local fork only: mints test USDC (the local mint authority is the local admin key). The sponsor pays the account rent. */
export async function giveUsdc(owner: PublicKey, amount: number) {
  if (!TEST_FAUCET) throw new Error(`Setup required: test USDC is minted only on the local fork or on devnet with CLASHY_FAUCET (the test mint's authority), not ${BASE_URL}`);
  const ata = await createAssociatedTokenAccountIdempotent(base, sponsor, USDC_MINT, owner, { commitment: 'confirmed' });
  if (testUsdcBank && !faucetAuthority) {
    await transfer(base, sponsor, usdcAta(testUsdcBank.publicKey), ata, testUsdcBank, amount, [], { commitment: 'confirmed' });
    return ata;
  }
  await mintTo(base, sponsor, USDC_MINT, ata, IS_LOCAL ? authority : faucetAuthority!, amount, [], { commitment: 'confirmed' });
  return ata;
}

/** Sends a test player's leftover test USDC back to the bank it came from (CLASHY_TEST_USDC_FROM); the sponsor pays the fee.
 *  Returns the amount sent (0 without a bank, or with nothing left). */
export async function returnUsdc(kp: Keypair) {
  if (!testUsdcBank) return 0;
  // devnet drops some transfers ("block height exceeded"): a fresh blockhash per try, and re-read what is left each time so
  // a transfer that landed late is never sent twice
  for (let i = 0; i < 4; i++) {
    const left = await usdcOf(kp.publicKey);
    if (left <= 0) return 0;
    try {
      await transfer(base, sponsor, usdcAta(kp.publicKey), usdcAta(testUsdcBank.publicKey), kp, left, [], { commitment: 'confirmed' });
      return left;
    } catch (e) {
      if (i === 3) throw new Error(`could not return ${left} test USDC from ${kp.publicKey.toBase58()} to the bank: ${(e as Error).message.split('\n')[0]}`);
      await new Promise((r) => setTimeout(r, 2_000));
    }
  }
  return 0;
}

/** A player holding only USDC: never airdropped a lamport, so every fee and rent must come from the sponsor. */
export async function usdcPlayer(amount = 100 * USDC) {
  const kp = Keypair.generate();
  await giveUsdc(kp.publicKey, amount);
  return kp;
}

const isSigner = (tx: Transaction, pk: PublicKey) => tx.instructions.some((ix) => ix.keys.some((k) => k.isSigner && k.pubkey.equals(pk)));
/** Signs with the fee payer and with each of `extra` the transaction actually needs. */
function signNeeded(tx: Transaction, payer: Keypair, extra: Keypair[]) {
  tx.partialSign(payer);
  for (const k of extra) if (!k.publicKey.equals(payer.publicKey) && isSigner(tx, k.publicKey)) tx.partialSign(k);
}
/** The sponsor is the fee payer; the player signs for what is theirs (their stake, their picks). */
const sponsoredWallet = (kp?: Keypair) => ({
  // getters: a crank process holds no sponsor key, and only touches this wallet if it tries to sponsor something
  get publicKey() { return sponsor.publicKey; },
  get payer() { return sponsor; },
  signTransaction: async <T extends Transaction | VersionedTransaction>(tx: T): Promise<T> => {
    if (tx instanceof VersionedTransaction) throw new Error('versioned transactions are not used here');
    signNeeded(tx as Transaction, sponsor, kp ? [kp] : []);
    return tx;
  },
  signAllTransactions: async <T extends Transaction | VersionedTransaction>(txs: T[]) => { for (const t of txs) signNeeded(t as Transaction, sponsor, kp ? [kp] : []); return txs; },
});
export const programFor = (kp: Keypair, onEr = false) =>
  new Program<Clashy>(idl as Clashy, new anchor.AnchorProvider(onEr ? er : base, sponsoredWallet(kp) as unknown as anchor.Wallet, { commitment: 'confirmed' }));
/** Permissionless instructions (settle, resolve): only the sponsor signs. */
export const sponsorProgram = holds('sponsor')
  ? new Program<Clashy>(idl as Clashy, new anchor.AnchorProvider(base, sponsoredWallet() as unknown as anchor.Wallet, { commitment: 'confirmed' }))
  : (noKey('sponsor') as unknown as Program<Clashy>); // a crank process holds no sponsor key (audit C1)

/** Waits until a delegated account is back on Solana and owned by the program again. */
export async function waitHome(account: PublicKey, timeoutMs = 60_000) {
  return until(`${account.toBase58().slice(0, 8)} back on Solana`, timeoutMs, async () => {
    const info = await base.getAccountInfo(account, 'confirmed');
    return info?.owner.equals(programId) ? info : null;
  });
}

/** Each coin's price account as the config names it (a Clashy feed, or MagicBlock's oracle on devnet and mainnet). */
let feedCache: PublicKey[] | null = null;
export async function feedOf(coin: number): Promise<PublicKey> {
  feedCache ??= (await baseProgram.account.config.fetch(P.config)).coins.map((c) => c.feed);
  return feedCache[coin] ?? P.feed(coin);
}

/** MagicBlock session keys (gpl_session, KeyspM2…): `owner` signs once to let a fresh session key act for them in Clashy
 *  for `secs`; the sponsor pays the token's rent. Returns the session key and its token. */
export const SESSION_PROGRAM = new PublicKey('KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5');
export async function createSession(owner: Keypair, secs = 3600) {
  const signer = Keypair.generate();
  const [token] = PublicKey.findProgramAddressSync([Buffer.from('session_token_v2'), programId.toBuffer(), signer.publicKey.toBuffer(), owner.publicKey.toBuffer()], SESSION_PROGRAM);
  const disc = createHash('sha256').update('global:create_session_v2').digest().subarray(0, 8);
  const validUntil = Buffer.alloc(8); validUntil.writeBigInt64LE(BigInt(Math.floor(Date.now() / 1000) + secs));
  const data = Buffer.concat([disc, Buffer.from([0]), Buffer.from([1]), validUntil, Buffer.from([0])]); // top_up None, valid_until Some, lamports None
  const ix = new TransactionInstruction({
    programId: SESSION_PROGRAM,
    keys: [
      { pubkey: token, isSigner: false, isWritable: true },
      { pubkey: signer.publicKey, isSigner: true, isWritable: true },
      { pubkey: sponsor.publicKey, isSigner: true, isWritable: true },
      { pubkey: owner.publicKey, isSigner: true, isWritable: false },
      { pubkey: programId, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });
  await sendAndConfirmTransaction(base, new Transaction().add(ix), [sponsor, signer, owner], { commitment: 'confirmed' });
  return { signer, token };
}

/** A finished game comes home with a settlement Magic Action: MagicBlock runs settle_duel / settle_tournament on
 *  Solana right after the undelegation. Waits for that, and only if it never lands (actions are not atomic) settles by
 *  hand with `manual`. Returns who settled it. */
export async function settledByAction(account: PublicKey, kind: 'duel' | 'tournament', manual: () => Promise<unknown>, waitMs = 30_000): Promise<'magic action' | 'by hand'> {
  const done = kind === 'duel' ? 5 : 3;
  const ok = await until(`${kind} settled by the Magic Action`, waitMs, async () => {
    const info = await base.getAccountInfo(account, 'confirmed');
    if (!info?.owner.equals(programId)) return null;
    return baseProgram.coder.accounts.decode(kind, info.data).status === done ? true : null;
  }).catch(() => false);
  if (ok) return 'magic action';
  await manual();
  return 'by hand';
}

/** Sends on the rollup and polls for the result: its websocket confirmations are slow or absent,
 *  so Anchor's `.rpc()` would hang. Throws with the program logs when the transaction fails. */
export async function sendEr(builder: { transaction(): Promise<Transaction> }, signer?: Keypair, feePayer: Keypair = sponsor): Promise<string> {
  const tx = await builder.transaction();
  tx.feePayer = feePayer.publicKey;
  tx.recentBlockhash = (await er.getLatestBlockhash()).blockhash;
  signNeeded(tx, feePayer, signer ? [signer] : []);
  let sig: string;
  try {
    sig = await er.sendRawTransaction(tx.serialize());
  } catch (e) {
    const x = e as { logs?: string[]; getLogs?: (c: Connection) => Promise<string[]> };
    const logs = x.logs?.length ? x.logs : ((await x.getLogs?.(er).catch(() => [])) ?? []);
    throw new Error(`rollup rejected the transaction: ${(e as Error).message}\n${logs.join('\n')}`);
  }
  const status = await until(`rollup confirmation of ${sig.slice(0, 10)}`, 30_000, async () => {
    const [st] = (await er.getSignatureStatuses([sig])).value;
    return st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized') ? st : null;
  });
  if (status.err) {
    const landed = await er.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
    throw new Error(`rollup transaction failed ${JSON.stringify(status.err)}\n${(landed?.meta?.logMessages ?? []).join('\n')}`);
  }
  return sig;
}

/** Idempotent setup: config (no VRF on the local stack), three Clashy feeds with live prices, delegated to the ER. */
export async function ensureSetup(treasuryOwner: PublicKey) {
  const cfg = await base.getAccountInfo(P.config);
  if (!cfg) {
    // the rake lands in the treasury owner's USDC account
    const treasury = await createAssociatedTokenAccountIdempotent(base, authority, USDC_MINT, treasuryOwner, { commitment: 'confirmed' });
    // off the local stack every coin is rolled by MagicBlock VRF; the commit-reveal fallback is refused
    // only the program's upgrade authority can initialize (audit H-3); the treasury must be a USDC account (audit L-5)
    await baseProgram.methods.initialize(300, !IS_LOCAL, crank.publicKey, treasury)
      .accountsPartial({ authority: authority.publicKey, usdcMint: USDC_MINT, treasuryAccount: treasury }).rpc();
  }
  // the admin guard: the timelock queue every feed, market, validator, treasury and VRF change goes through
  if (!(await base.getAccountInfo(P.guard))) {
    await baseProgram.methods.initGuard(new BN(TIMELOCK_SECS)).accountsPartial({ authority: authority.publicKey }).rpc();
  }
  // the crank is its own key (audit C1): move an older config whose crank was the admin key onto it
  const cur = await baseProgram.account.config.fetch(P.config);
  if (!cur.crank.equals(crank.publicKey)) {
    // round 2 (H-4): a new crank key waits out the admin timelock, so a run can no longer borrow the role; it must hold
    // the program's own crank key (or queue the rotation with scripts/set-crank.ts and apply it once due)
    throw new Error(`Setup required: this run's crank key ${crank.publicKey.toBase58()} is not the program's crank (${cur.crank.toBase58()}); set CLASHY_CRANK to the program's crank key, or queue the rotation with scripts/set-crank.ts and apply it after the timelock (scripts/apply-due.ts)`);
  }

  if (IS_LOCAL && (await base.getBalance(crank.publicKey)) < LAMPORTS_PER_SOL) {
    await base.confirmTransaction(await base.requestAirdrop(crank.publicKey, 5 * LAMPORTS_PER_SOL), 'confirmed');
  }
  // local stack: coin rolls go to MagicBlock's test queue, which their local vrf-oracle answers;
  // devnet and mainnet keep the base queue that initialize sets
  if (!(await baseProgram.account.config.fetch(P.config)).erValidator.equals(LOCAL_ER_VALIDATOR)) {
    await baseProgram.methods.setErValidator(LOCAL_ER_VALIDATOR).accountsPartial({ authority: authority.publicKey }).rpc();
  }
  const queue = IS_LOCAL ? LOCAL_VRF_QUEUE : BASE_VRF_QUEUE;
  if (!(await baseProgram.account.config.fetch(P.config)).vrfQueue.equals(queue)) {
    await baseProgram.methods.setVrfQueue().accountsPartial({ authority: authority.publicKey, queue }).rpc();
  }
  const startPx = await livePrices();
  for (let i = 0; i < COINS.length; i++) {
    const feed = P.feed(i);
    let info = await base.getAccountInfo(feed);
    if (!info) {
      await baseProgram.methods.initFeed(i).accountsPartial({ authority: authority.publicKey, feed }).rpc();
      const sym = Buffer.alloc(8);
      sym.write(COINS[i].symbol);
      await baseProgram.methods.setCoin(i, feed, [...sym]).accountsPartial({ authority: authority.publicKey }).rpc();
      info = await base.getAccountInfo(feed);
    }
    if (info!.owner.equals(programId)) {
      const ts = await sourceTs(base, feed);
      if (ts > (await feedState(base, feed)).ts) await baseProgram.methods.pushPrice(new BN(startPx[i].toString()), new BN(ts)).accountsPartial({ crank: crank.publicKey, feed }).remainingAccounts(bandMeta(i)).signers([crank]).rpc();
      await baseProgram.methods.delegateFeed(i).accountsPartial({ authority: authority.publicKey, feed }).remainingAccounts([{ pubkey: LOCAL_ER_VALIDATOR, isSigner: false, isWritable: false }]).rpc();
    }
  }
  // never-delegated Solana copies for Solana-side reads (clan trades)
  for (let i = 0; i < COINS.length; i++) {
    if (!(await base.getAccountInfo(P.baseFeed(i)))) {
      await baseProgram.methods.initBaseFeed(i).accountsPartial({ authority: authority.publicKey, feed: P.baseFeed(i) }).rpc();
    }
  }
  await pushBasePrices();
  // boards live on the rollup: the app's public calls feed, and a separate one end-to-end tests post to
  for (const id of [FEED_BOARD, TEST_BOARD]) {
    if (!(await base.getAccountInfo(P.board(id)))) {
      await baseProgram.methods.openBoard(id).accountsPartial({ authority: authority.publicKey, board: P.board(id) }).rpc();
    }
    if ((await base.getAccountInfo(P.board(id)))!.owner.equals(programId)) {
      await baseProgram.methods.delegateBoard(id).accountsPartial({ authority: authority.publicKey, board: P.board(id) }).remainingAccounts([{ pubkey: LOCAL_ER_VALIDATOR, isSigner: false, isWritable: false }]).rpc();
    }
  }
  // the rollup clones delegated feeds on first use (a mainnet fork's delegations never reach the real rollup)
  if (IS_FORK) return (await baseProgram.account.config.fetch(P.config));
  for (let i = 0; i < COINS.length; i++) await until(`feed ${i} on the rollup`, 30_000, () => er.getAccountInfo(P.feed(i)));
  await until('the calls board on the rollup', 30_000, () => er.getAccountInfo(P.board(FEED_BOARD)));
  await until('the test board on the rollup', 30_000, () => er.getAccountInfo(P.board(TEST_BOARD)));
  return (await baseProgram.account.config.fetch(P.config));
}

// ---- bounded pushes (audit H-4, round 3 R3-4). The program takes a price only with a source time that moves forward
// and is recent in the chain's own clock, and moves it at most the coin's band per second of source time, up to the
// band's cap: by default 0.25% a second and 3% at most; a coin's FeedBand account (set by scripts/set-bands.ts from its
// 60 s volatility) may loosen that up to 1% a second and 10%. Every push passes the coin's band account (the program
// uses the default when it doesn't exist). The crank stamps each reading in the clock of the layer it writes to (a local
// Solana validator can run a minute behind the wall), and steps a feed toward a bigger move over several pushes instead
// of being refused.
export const DEFAULT_BAND = { bpsPerSec: 25n, capBps: 300n };
export type Band = { bpsPerSec: bigint; capBps: bigint };
const bands = new Map<number, { at: number; band: Band }>();
/** A coin's crank band as the program applies it (read from Solana, cached for a minute). */
export async function bandOf(coin: number): Promise<Band> {
  const hit = bands.get(coin);
  if (hit && Date.now() - hit.at < 60_000) return hit.band;
  const info = await base.getAccountInfo(P.band(coin), 'confirmed');
  let band = DEFAULT_BAND;
  if (info && info.owner.equals(programId)) {
    const b = baseProgram.coder.accounts.decode('feedBand', info.data);
    const per = BigInt(b.bpsPerSec), cap = BigInt(b.capBps);
    band = { bpsPerSec: per > DEFAULT_BAND.bpsPerSec ? per : DEFAULT_BAND.bpsPerSec, capBps: cap > DEFAULT_BAND.capBps ? cap : DEFAULT_BAND.capBps };
  }
  bands.set(coin, { at: Date.now(), band });
  return band;
}
/** The band account every push passes as its first remaining account. */
export const bandMeta = (coin: number) => [{ pubkey: P.band(coin), isSigner: false, isWritable: false }];
const clockOffsets = new Map<Connection, { at: number; offset: number }>();
/** Seconds to add to the wall clock to get `conn`'s on-chain clock (refreshed every 30 s). */
async function chainOffset(conn: Connection): Promise<number> {
  const hit = clockOffsets.get(conn);
  if (hit && Date.now() - hit.at < 30_000) return hit.offset;
  const info = await conn.getAccountInfo(new PublicKey('SysvarC1ock11111111111111111111111111111111'), 'confirmed');
  if (!info) throw new Error('cannot read the Clock sysvar');
  const offset = Number(info.data.readBigInt64LE(32)) - Math.floor(Date.now() / 1000);
  clockOffsets.set(conn, { at: Date.now(), offset });
  return offset;
}
const lastPush = new Map<string, { price: bigint; ts: number }>();
async function feedState(conn: Connection, feed: PublicKey) {
  const hit = lastPush.get(feed.toBase58());
  if (hit) return hit;
  const info = await conn.getAccountInfo(feed, 'confirmed');
  if (!info) return { price: 0n, ts: 0 };
  const f = baseProgram.coder.accounts.decode('priceFeed', info.data);
  return { price: BigInt(f.price.toString()), ts: Number(f.updatedAt) };
}
/** The source time to stamp a push to `feed` on `conn` with: now in that chain's clock. The program takes it only if it
 *  is strictly after the feed's last source time (round 2: one price per feed per second), so a push in the same second
 *  as the last one is skipped. */
export async function sourceTs(conn: Connection, _feed: PublicKey, readAtMs = Date.now()): Promise<number> {
  return Math.floor(readAtMs / 1000) + (await chainOffset(conn));
}
/** `want` clamped to what the program accepts after `last` (the crank catches up over a few seconds). */
export function boundedPrice(last: { price: bigint; ts: number }, want: bigint, ts: number, band: Band = DEFAULT_BAND): bigint {
  if (last.price <= 0n) return want;
  const secs = BigInt(Math.max(1, ts - last.ts));
  const allowed = (band.bpsPerSec * secs < band.capBps ? band.bpsPerSec * secs : band.capBps);
  const room = (last.price * allowed) / 10_000n;
  return want > last.price + room ? last.price + room : want < last.price - room ? last.price - room : want;
}
async function boundedPush(conn: Connection, feed: PublicKey, want: bigint, readAtMs: number, coin: number) {
  let ts = await sourceTs(conn, feed, readAtMs);
  const last = await feedState(conn, feed);
  // the program takes one price per source second, up to 2 s ahead of its clock: when the feed's last source time is
  // already at or past ours (a clock offset, a fast loop), step one second past it if that is still allowed, else skip
  if (ts <= last.ts) {
    if (last.ts + 1 > ts + 2) return null;
    ts = last.ts + 1;
  }
  const band = await bandOf(coin);
  const price = boundedPrice(last, want, ts, band);
  if (price !== want) console.warn(`crank: ${feed.toBase58().slice(0, 6)}… moves ${want} → stepped to ${price} (band ${band.bpsPerSec} bps/s, cap ${band.capBps})`);
  return { price, ts, record: () => lastPush.set(feed.toBase58(), { price, ts }) };
}

/** Crank: pushes live prices (checked against a second source) into the delegated feeds on the rollup. Returns the
 *  prices read. A coin whose two sources disagree is not pushed (its feed goes stale and games on it pause). */
export async function pushPrices(): Promise<bigint[]> {
  if (IN_TEST) await livePrices(); // any wait for the rate limit happens before the stamp
  const readAt = Date.now();
  const prices = await livePrices();
  const ok = await crossCheck(prices);
  const failed: string[] = [];
  await Promise.all(prices.map(async (p, i) => {
    if (!ok[i]) return;
    const feed = P.feed(i);
    try {
      const b = await boundedPush(er, feed, p, readAt, i);
      if (!b) return;
      await sendEr(erProgram.methods.pushPrice(new BN(b.price.toString()), new BN(b.ts)).accountsPartial({ crank: crank.publicKey, feed }).remainingAccounts(bandMeta(i)), crank, crank);
      b.record();
    } catch (e) {
      lastPush.delete(feed.toBase58()); // someone else wrote the feed: read it again next time
      failed.push(`${COINS[i].symbol}: ${(e as Error).message.split('\n')[0]}`);
    }
  }));
  if (failed.length) throw new Error(`rollup push failed for ${failed.join('; ')}`);
  return prices;
}

/** Crank: writes live prices into the Solana-side base feeds, all coins in one transaction. */
export async function pushBasePrices(prices?: bigint[], skip: number[] = []): Promise<bigint[]> {
  if (IN_TEST && !prices) await livePrices();
  const readAt = Date.now();
  const px = prices ?? (await livePrices());
  const ok = (prices ? px.map(() => true) : await crossCheck(px)).map((yes, i) => yes && !skip.includes(i));
  const pushes = await Promise.all(px.map(async (p, i) => { const b = ok[i] ? await boundedPush(base, P.baseFeed(i), p, readAt, i) : null; return b ? { i, b } : null; }));
  const live = pushes.filter((x): x is NonNullable<typeof x> => !!x);
  if (!live.length) return px;
  const ixs = await Promise.all(live.map(({ i, b }) => baseProgram.methods.pushBasePrice(new BN(b.price.toString()), new BN(b.ts)).accountsPartial({ crank: crank.publicKey, feed: P.baseFeed(i) }).remainingAccounts(bandMeta(i)).instruction()));
  try {
    await sendFast(base, new Transaction().add(...ixs), [crank]);
  } catch (e) {
    for (const { i } of live) lastPush.delete(P.baseFeed(i).toBase58());
    throw e;
  }
  for (const { b } of live) b.record();
  return px;
}

// ---- the second source (audit H-4): crypto from Kraken, tokenized stocks from GeckoTerminal's on-chain pool prices.
/** Two sources further apart than this (bps) and the coin is not pushed. */
export const MAX_SOURCE_GAP_BPS = 200n;
/** Coinbase product → [Kraken pair to ask for, the key Kraken answers with]. */
const KRAKEN: Record<string, [string, string]> = { 'SOL-USD': ['SOLUSD', 'SOLUSD'], 'BTC-USD': ['XBTUSD', 'XXBTZUSD'], 'ETH-USD': ['ETHUSD', 'XETHZUSD'] };
let second: { at: number; px: Map<string, bigint> } | null = null;
export const sourceStats = { checked: 0, unverified: 0, refused: 0, lastRefusal: '' };
async function secondSource(): Promise<Map<string, bigint>> {
  if (second && Date.now() - second.at < 15_000) return second.px;
  const px = new Map<string, bigint>();
  const pairs = COINS.filter((c) => c.product && KRAKEN[c.product]);
  const mints = COINS.filter((c) => c.mint).map((c) => c.mint!);
  await Promise.all([
    (async () => {
      const r = await fetch(`https://api.kraken.com/0/public/Ticker?pair=${pairs.map((c) => KRAKEN[c.product!][0]).join(',')}`, { signal: AbortSignal.timeout(5_000) });
      if (!r.ok) return;
      const j = (await r.json()) as { result?: Record<string, { c: [string] }> };
      for (const c of pairs) {
        const hit = j.result?.[KRAKEN[c.product!][1]];
        if (hit) px.set(c.symbol, scale6(hit.c[0]));
      }
    })().catch(() => undefined),
    (async () => {
      if (!mints.length) return;
      const r = await fetch(`https://api.geckoterminal.com/api/v2/simple/networks/solana/token_price/${mints.join(',')}`, { signal: AbortSignal.timeout(5_000), headers: { accept: 'application/json' } });
      if (!r.ok) return;
      const j = (await r.json()) as { data?: { attributes?: { token_prices?: Record<string, string> } } };
      const tp = j.data?.attributes?.token_prices ?? {};
      for (const c of COINS) if (c.mint && tp[c.mint]) px.set(c.symbol, scale6(tp[c.mint]));
    })().catch(() => undefined),
  ]);
  second = { at: Date.now(), px };
  return px;
}
/** Per coin: true to push. A coin is refused when the second source has it and disagrees by over MAX_SOURCE_GAP_BPS;
 *  when the second source is unreachable the reading is pushed as unverified (counted, so the watchdog can alert). */
export async function crossCheck(prices: bigint[]): Promise<boolean[]> {
  const other = await secondSource();
  return prices.map((p, i) => {
    const o = other.get(COINS[i].symbol);
    sourceStats.checked++;
    if (!o) { sourceStats.unverified++; return true; }
    const gap = ((p > o ? p - o : o - p) * 10_000n) / o;
    if (gap > MAX_SOURCE_GAP_BPS) {
      sourceStats.refused++;
      sourceStats.lastRefusal = `${new Date().toISOString()} ${COINS[i].symbol}: ${p} vs ${o} (${gap} bps)`;
      console.error(`crank: ${COINS[i].symbol} sources disagree by ${gap} bps (${p} vs ${o}); not pushed`);
      return false;
    }
    return true;
  });
}

/** Keeps the crank pushing live prices every second until stop() is called. */
export function runCrank() {
  let on = true;
  let last: bigint[] = [];
  const loop = (async () => {
    while (on) {
      try { last = await pushPrices(); } catch (e) { console.error('crank:', (e as Error).message); }
      await sleep(1000);
    }
  })();
  return { stop: async () => { on = false; await loop; }, last: () => last };
}

export const lamports = (pk: PublicKey) => base.getBalance(pk, 'confirmed');

/** The keeper exists, holds SOL for Magic Action fees, is delegated to the rollup, and its action escrow is funded.
 *  Every cranked game (duels, Royales and, since the Dec 9 audit, every game trade) needs it. */
export async function ensureKeeper() {
  const { createTopUpEscrowInstruction, escrowPdaFromEscrowAuthority } = await import('@magicblock-labs/ephemeral-rollups-sdk');
  if (!(await base.getAccountInfo(P.keeper))) {
    await baseProgram.methods.initKeeper(new BN(200_000_000)).accountsPartial({ authority: authority.publicKey, keeper: P.keeper }).rpc();
    await baseProgram.methods.delegateKeeper().accountsPartial({ authority: authority.publicKey, keeper: P.keeper }).rpc();
  }
  await until('keeper on the rollup', 30_000, () => er.getAccountInfo(P.keeper));
  const escrow = escrowPdaFromEscrowAuthority(P.keeper, 255);
  if ((await base.getBalance(escrow)) < 50_000_000) {
    await sendAndConfirmTransaction(base, new Transaction().add(createTopUpEscrowInstruction(escrow, P.keeper, sponsor.publicKey, 100_000_000, 255)), [sponsor], { commitment: 'confirmed' });
  }
  return escrow;
}
export const randomSeed = () => randomBytes(32);

/** Rolls a matched duel's coin the way this deployment allows: MagicBlock VRF where VRF is required (devnet, mainnet),
 *  otherwise the two players' commit-reveal. `progOf` returns the program signed by that player. */
export async function rollDuel(duel: PublicKey, a: Keypair, b: Keypair, seedA: Buffer, seedB: Buffer, progOf: (k: Keypair) => Program<Clashy>) {
  const cfg = await baseProgram.account.config.fetch(P.config);
  if (cfg.vrfRequired) {
    await progOf(b).methods.requestCoinRoll([...randomSeed()]).accountsPartial({ player: b.publicKey, payer: sponsor.publicKey, duel, oracleQueue: cfg.vrfQueue }).rpc();
    await until('MagicBlock VRF callback', 90_000, async () => ((await baseProgram.account.duel.fetch(duel)).status === 2 ? true : null));
  } else {
    await progOf(a).methods.revealSeed([...seedA]).accountsPartial({ signer: a.publicKey, duel }).rpc();
    await progOf(b).methods.revealSeed([...seedB]).accountsPartial({ signer: b.publicKey, duel }).rpc();
  }
  return cfg.vrfRequired;
}
export { BN, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction };
