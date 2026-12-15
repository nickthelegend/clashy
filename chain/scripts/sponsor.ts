// Clashy sponsor relay: pays every fee and rent so a player's wallet only ever holds USDC.
//
// The app builds a transaction with the sponsor as fee payer (and as the `payer` account of any instruction that
// creates an account), the player's wallet signs it (Privy, silently), and this relay checks it, adds the sponsor's
// signature and sends it to Solana or the MagicBlock rollup. It refuses anything that could spend the sponsor's SOL
// on something other than a Clashy game action:
//   - only Clashy player instructions (never admin, feed or VRF-callback instructions), Compute Budget, and creating
//     a USDC token account;
//   - the sponsor key may appear only as the fee payer, an instruction's `payer` or `rent_payer`, or the funder of a
//     USDC token account;
//   - every other required signature must already be there and valid;
//   - a per-wallet rate limit, daily per-player caps on every instruction that makes it pay rent, per-IP caps (with
//     CLASHY_TRUST_PROXY=1 the client IP is the one the proxy in front appended to X-Forwarded-For), a daily SOL budget
//     with a hard stop and a reserve it never goes under (audit H-2; scripts/relay-guard.ts);
//   - a signed-in player: either a valid Privy access token (CLASHY_PRIVY_APP_SECRET set, chain/.env, gitignored) where
//     every wallet that signs is one of that Privy user's wallets, or a Sign In With Solana token from a wallet app
//     (`Bearer siws.<message>.<signature>`, domain CLASHY_SIWS_DOMAIN, this relay's chain) whose address is every player
//     signer. Off the local stack this is required; locally, a request without a token is still served so device test
//     wallets (automated browser tests) keep working;
//   - on mainnet, a fresh signed location answer (header x-clashy-geo from play.clashy.fun/api/geo, CLASHY_GEO_SECRET)
//     for a place where money play is on, before it sponsors an instruction that opens a stake (scripts/geo-gate.ts).
// Health: GET or HEAD /health (sponsor SOL, today's spend against the budget, the rent budget left and its per-IP and
// per-network shares, the commit this image was built from, whether it trusts the proxy's X-Forwarded-For, and where
// the day's counters are saved; 503 when paused), and HEAD /info.
// The day's counters survive restarts: off the local stack they are saved to CLASHY_RELAY_STATE (default
// chain/.relay/state.json, a volume in the compose files) and loaded on start (scripts/relay-guard.ts, RelayStateFile).
// Long Tail edition (Dec 2026): it also pays the fee of a round receipt, an SPL Memo signed by the player alone whose
// text is a Clashy receipt (JSON with app "clashy", v 1, at most 400 bytes), on devnet or the local stack, never mainnet.
// Besides game actions it pays for one plain-money move: sending USDC out of the player's own USDC account
// (TransferChecked on the USDC mint, signed by the player), so a USDC-only wallet can always withdraw.
// On the local stack it also runs a test-USDC faucet (the local mint authority is the local admin key).
// Read-only: GET /history?range=1h|24h|7d serves the prices the crank recorded (scripts/price-history.ts).
//
//   npx tsx scripts/sponsor.ts              (port 8790; CLASHY_SPONSOR_PORT to change)
import http from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { ComputeBudgetProgram, PublicKey, SystemProgram, Transaction, type Connection } from '@solana/web3.js';
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { PrivyClient } from '@privy-io/server-auth';
import { fileURLToPath } from 'node:url';
try { process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url))); } catch { /* no chain/.env: Privy checks off */ }
import { SAMPLE_EVERY_SECS, downsample, readSamples, type Sample } from './price-history.ts';
import { BASE_URL, ER_URL, IS_LOCAL, IS_MAINNET, TEST_FAUCET, USDC, USDC_MINT, base, baseProgram, er, giveUsdc, programId, sponsor, tokenBalance, usdcAta } from '../tests/common.ts';
import {
  FaucetLimits, MAX_CU_PRICE, Quotas, RelayStateFile, RentBudget, SolBudget, Warmup, alert, bindSponsorOnly, clientIp, needsWarmup, quotaWallets, verifySiws,
  type SponsorOnlyIx,
} from './relay-guard.ts';
import { geoGate, type GeoGate } from './geo-gate.ts';

const PORT = Number(process.env.CLASHY_SPONSOR_PORT ?? 8790);
const ORIGIN = process.env.CLASHY_APP_ORIGIN ?? '*';
const idl = JSON.parse(readFileSync(new URL('../target/idl/clashy.json', import.meta.url), 'utf8')) as {
  instructions: { name: string; discriminator: number[]; accounts: IdlAccount[] }[];
};
type IdlAccount = { name: string; accounts?: IdlAccount[] };
/** Nested account groups (stash_invest's `sw`) flattened in order, as they appear in the instruction. */
const flat = (accs: IdlAccount[]): { name: string }[] => accs.flatMap((a) => (a.accounts ? flat(a.accounts) : [a]));
/** Tokenized stocks a player may hold: the xStocks snapshotted onto the fork (scripts/fork-stocks.ts). */
const STOCK_MINTS = new Set<string>(
  (() => { try { return (JSON.parse(readFileSync(new URL('../.localnet/fork/stocks.json', import.meta.url), 'utf8')) as { stocks: { mint: string }[] }).stocks.map((x) => x.mint); } catch { return []; } })(),
);
const TOKEN_2022 = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');

/** Player-facing instructions the sponsor pays for. Admin, feed, delegation-callback and VRF-callback ones are not here. */
const PLAYER_IXS = new Set([
  'init_player', 'open_duel', 'join_duel', 'cancel_duel', 'abort_duel', 'void_duel', 'void_tournament', 'request_coin_roll', 'reveal_seed', 'commit_pick',
  'reveal_pick', 'delegate_duel', 'start_duel', 'settle_duel', 'create_clan', 'join_clan', 'leave_clan',
  'deposit_chest', 'withdraw_chest', 'propose', 'vote', 'execute_proposal', 'reject_proposal', 'close_position',
  'cancel_proposal', 'transfer_captain', 'claim_captain',
  'declare_war', 'accept_war', 'cancel_war', 'settle_war', 'create_tournament',
  // round 3 (R3-1): a war stakes only the members who enlist; tickets are claimed back after it; closes return rent
  'enlist_war', 'claim_war', 'void_war', 'close_vote_lock', 'close_squad_term', 'join_tournament', 'cancel_tournament',
  'request_tournament_coin', 'delegate_tournament', 'start_tournament', 'call_round', 'settle_tournament',
  'create_profile', 'set_avatar', 'set_limits', 'take_break', 'open_stash', 'set_goal', 'stash_save', 'stash_withdraw',
  'stash_invest', 'stash_sell', 'open_channel', 'delegate_channel', 'post_message', 'post', 'like',
  // MagicBlock: cranked starts (the crank and keeper then finish the game), private picks on the TEE rollup
  'start_duel_cranked', 'start_tournament_cranked', 'open_private_picks', 'delegate_private_duel', 'lock_pick',
  'start_private_duel', 'abandon_private_duel', 'close_pick', 'lock_pick_session', 'call_round_session',
  // game trades: each mini-game round's real position (opened on Solana, scored on the rollup, settled by Magic Action)
  'open_trade', 'delegate_trade', 'start_trade', 'void_trade', 'settle_trade', 'cancel_trade',
]);
/** MagicBlock session keys (gpl_session): the sponsor pays a session token's rent so a player's moves can be signed by a
 *  short-lived key on their device. Only create_session_v2 for Clashy, no SOL top-up, at most a day. */
const SESSION_PROGRAM = new PublicKey('KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5');
const CREATE_SESSION_V2 = Buffer.from([223, 233, 108, 7, 65, 194, 235, 38]);
const MAX_SESSION_SECS = 86_400;
/** Moves signed by a session key: account 0 is the session key, account 1 the player it acts for (the program checks the
 *  token); the relay authorizes them as that player and checks the token on chain before sponsoring. */
const SESSION_IXS = new Set(['lock_pick_session', 'call_round_session']);
const sessionChecks: { token: PublicKey; signer: PublicKey; player: PublicKey }[] = [];
/** Instructions that may only run on the rollup (the rest only on Solana). */
// round 3 (R3-2, R3-6): check_duel, resolve_round and check_trade are the price crank's alone (NotCrank on chain), so
// the relay no longer sponsors them for players
const ER_IXS = new Set(['start_duel', 'void_duel', 'start_tournament', 'call_round', 'void_tournament', 'post_message', 'post', 'like',
  'start_duel_cranked', 'start_tournament_cranked', 'lock_pick', 'start_private_duel', 'abandon_private_duel', 'lock_pick_session', 'call_round_session',
  'start_trade', 'void_trade']);
const SPONSOR_SLOTS = new Set(['payer', 'rent_payer', 'ticket_rent_payer', 'pool_rent_payer']);
/** Round receipts: SPL Memo v2. A memo creates no account, so the sponsor pays only the signature fee. */
export const MEMO_PROGRAM = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
const MAX_MEMO_BYTES = 400;
function vetReceipt(ix: Transaction['instructions'][number], layer: Layer, me: PublicKey) {
  if (IS_MAINNET) throw new Refused('round receipts are written on devnet only');
  if (layer !== 'base') throw new Refused('round receipts are written on Solana');
  if (ix.keys.length !== 1 || !ix.keys[0]!.isSigner || ix.keys[0]!.pubkey.equals(me)) throw new Refused('a round receipt is signed by the player alone');
  if (ix.data.length === 0 || ix.data.length > MAX_MEMO_BYTES) throw new Refused(`a round receipt is 1 to ${MAX_MEMO_BYTES} bytes`);
  let body: { app?: unknown; v?: unknown };
  try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(ix.data)); } catch { throw new Refused('a round receipt is JSON'); }
  if (body?.app !== 'clashy' || body.v !== 1) throw new Refused('only Clashy round receipts');
}
const PRIVY = process.env.CLASHY_PRIVY_APP_ID && process.env.CLASHY_PRIVY_APP_SECRET
  ? new PrivyClient(process.env.CLASHY_PRIVY_APP_ID, process.env.CLASHY_PRIVY_APP_SECRET) : null;
/** Devnet test mode for automated browser tests with a device test wallet: no Privy sign-in, loopback only. It can
 *  never be on for mainnet or for a relay that listens beyond this machine. */
const DEV_OPEN = process.env.CLASHY_RELAY_DEV_OPEN === '1';
if (DEV_OPEN && (IS_MAINNET || (process.env.CLASHY_RELAY_BIND ?? '127.0.0.1') !== '127.0.0.1')) {
  throw new Error('CLASHY_RELAY_DEV_OPEN is for a loopback relay on devnet only');
}
const AUTH_REQUIRED = !DEV_OPEN && (!IS_LOCAL || process.env.CLASHY_RELAY_REQUIRE_AUTH === '1');
/** The geofence (growth item G6): on for every mainnet relay, because every mainnet USDC stake is real money. */
const GEO: GeoGate = { enforced: IS_MAINNET, secret: process.env.CLASHY_GEO_SECRET };
if (GEO.enforced && !GEO.secret) void alert('geo-secret', 'Setup required: CLASHY_GEO_SECRET is not set on the mainnet relay; every money-opening instruction is refused until it is');
const byDisc = new Map(idl.instructions.map((ix) => [Buffer.from(ix.discriminator).toString('hex'), { name: ix.name, accounts: flat(ix.accounts) }]));

type Layer = 'base' | 'er';
class Refused extends Error { status = 400; }

/** Checks a transaction the sponsor is asked to pay for. Returns the wallets that signed it (for rate limiting). */
/** Caps on what one transaction may ask the sponsor to pay (audit C1). */
const MAX_CU = 1_400_000;
// round 4 (R4-4): the compute-unit price cap is relay-guard's MAX_CU_PRICE (1,000 micro-lamports a unit by default)
const MAX_FEE = 250_000; // lamports, checked against the network's own quote before signing
/** Instructions in the last vetted transaction (account-creation quotas read it). */
let creates: string[] = [];
/** Its Clashy instructions with named accounts (sponsor-only steps are bound to the signed-in player, R4-4). */
let programIxs: SponsorOnlyIx[] = [];
export function vet(tx: Transaction, layer: Layer): string[] {
  creates = [];
  programIxs = [];
  sessionChecks.length = 0;
  const sessionKeys = new Set<string>(); // fresh session keys sign too, but they are not player wallets
  const actingFor = new Set<string>(); // players a session-signed move acts for (authorized as them)
  const me = sponsor.publicKey;
  if (!tx.feePayer?.equals(me)) throw new Refused('the sponsor must be the fee payer');
  if (tx.instructions.length === 0 || tx.instructions.length > 6) throw new Refused('1 to 6 instructions');
  const signers = new Set<string>();
  let budget = 0;
  const atas: { ata: PublicKey; owner: PublicKey }[] = [];
  const funded = new Set<string>(); // token accounts a USDC transfer in this transaction pays into
  for (const ix of tx.instructions) {
    for (const k of ix.keys) if (k.isSigner && !k.pubkey.equals(me)) signers.add(k.pubkey.toBase58());
    if (ix.programId.equals(ComputeBudgetProgram.programId)) {
      // audit C1: only a capped unit limit (2) and a capped price (3); anything else could make the sponsor pay a huge fee
      const tag = ix.data[0];
      if (tag === 2 && ix.data.length === 5 && ix.data.readUInt32LE(1) <= MAX_CU) { budget++; continue; }
      if (tag === 3 && ix.data.length === 9 && ix.data.readBigUInt64LE(1) <= MAX_CU_PRICE) { budget++; continue; }
      throw new Refused('compute budget: only a capped unit limit and price');
    }
    if (ix.programId.equals(TOKEN_PROGRAM_ID)) {
      // withdrawing: TransferChecked (12) of USDC out of the signer's own USDC account [source, mint, dest, owner]
      if (layer !== 'base' || ix.data[0] !== 12 || ix.keys.length !== 4) throw new Refused('only a USDC transfer out of your own account');
      const [src, mint, , owner] = ix.keys;
      if (!mint.pubkey.equals(USDC_MINT) || !owner.isSigner || owner.pubkey.equals(me)) throw new Refused('only USDC, signed by its owner');
      if (!src.pubkey.equals(usdcAta(owner.pubkey))) throw new Refused('only from your own USDC account');
      funded.add(ix.keys[2].pubkey.toBase58());
      continue;
    }
    if (ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) {
      // create (0 or empty) / create-idempotent (1) a USDC or tokenized-stock account: [payer, ata, owner, mint, system, token]
      if (layer !== 'base') throw new Refused('token accounts are made on Solana');
      if (ix.data.length > 1 || (ix.data.length === 1 && ix.data[0] > 1)) throw new Refused('only creating a token account');
      const mint = ix.keys[3]?.pubkey;
      const usdcAcc = !!mint?.equals(USDC_MINT) && !!ix.keys[5]?.pubkey.equals(TOKEN_PROGRAM_ID);
      const stockAcc = !!mint && STOCK_MINTS.has(mint.toBase58()) && !!ix.keys[5]?.pubkey.equals(TOKEN_2022);
      if (!usdcAcc && !stockAcc) throw new Refused('only USDC or tokenized-stock token accounts');
      ix.keys.forEach((k, i) => { if (i !== 0 && k.pubkey.equals(me)) throw new Refused('the sponsor can only fund the account'); });
      // audit C2: it must be the owner's own associated account, made by the System Program
      const owner = ix.keys[2]?.pubkey;
      if (!owner || !ix.keys[1]?.pubkey.equals(getAssociatedTokenAddressSync(mint!, owner, true, ix.keys[5]!.pubkey)) || !ix.keys[4]?.pubkey.equals(SystemProgram.programId)) {
        throw new Refused('only the owner\'s own token account');
      }
      atas.push({ ata: ix.keys[1].pubkey, owner });
      creates.push('ata');
      continue;
    }
    if (ix.programId.equals(SESSION_PROGRAM)) {
      if (layer !== 'base') throw new Refused('session keys are made on Solana');
      if (ix.data.length < 8 || !ix.data.subarray(0, 8).equals(CREATE_SESSION_V2) || ix.keys.length !== 6) throw new Refused('only creating a session key');
      const [, sessionSigner, feePayer, owner, target, sys] = ix.keys;
      if (!feePayer.pubkey.equals(me) || !target.pubkey.equals(programId) || !sys.pubkey.equals(SystemProgram.programId)) throw new Refused('a session key only for Clashy, paid by the sponsor');
      if (owner.pubkey.equals(me) || sessionSigner.pubkey.equals(me) || !owner.isSigner || !sessionSigner.isSigner) throw new Refused('the player and the new session key must sign');
      // args: top_up Option<bool>, valid_until Option<i64>, lamports Option<u64>: no top-up, an explicit expiry within a day, no lamports
      let o = 8;
      if (ix.data[o] !== 0) throw new Refused('no session top-up'); o += 1;
      if (ix.data[o] !== 1) throw new Refused('a session needs an expiry'); o += 1;
      const until = Number(ix.data.readBigInt64LE(o)); o += 8;
      if (until > Date.now() / 1000 + MAX_SESSION_SECS) throw new Refused('a session lasts at most a day');
      if (ix.data[o] !== 0 || ix.data.length !== o + 1) throw new Refused('no lamports for the session key');
      sessionKeys.add(sessionSigner.pubkey.toBase58());
      creates.push('create_session');
      continue;
    }
    if (ix.programId.equals(MEMO_PROGRAM)) {
      vetReceipt(ix, layer, me);
      creates.push('round_receipt');
      continue;
    }
    if (!ix.programId.equals(programId)) throw new Refused(`program ${ix.programId.toBase58()} is not sponsored`);
    const def = byDisc.get(ix.data.subarray(0, 8).toString('hex'));
    if (!def || !PLAYER_IXS.has(def.name)) throw new Refused(`instruction ${def?.name ?? 'unknown'} is not sponsored`);
    if (ER_IXS.has(def.name) !== (layer === 'er')) throw new Refused(`${def.name} runs on ${ER_IXS.has(def.name) ? 'the rollup' : 'Solana'}`);
    ix.keys.forEach((k, i) => {
      if (k.pubkey.equals(me) && !SPONSOR_SLOTS.has(def.accounts[i]?.name ?? '')) {
        throw new Refused(`the sponsor cannot be ${def.name}.${def.accounts[i]?.name ?? `account ${i}`}`);
      }
    });
    if (SESSION_IXS.has(def.name)) {
      const [sessionSigner, player, token] = ix.keys;
      sessionKeys.add(sessionSigner.pubkey.toBase58());
      actingFor.add(player.pubkey.toBase58());
      sessionChecks.push({ token: token.pubkey, signer: sessionSigner.pubkey, player: player.pubkey });
    }
    creates.push(def.name);
    programIxs.push({ name: def.name, accounts: ix.keys.map((k, i) => ({ name: def.accounts[i]?.name ?? '', pubkey: k.pubkey })) });
  }
  if (budget === tx.instructions.length) throw new Refused('nothing to sponsor');
  // audit C2: the sponsor pays rent for a token account only when its owner signs this transaction (so it is bound to the
  // signed-in player) or when this transaction sends USDC into it (paying someone who has no account yet)
  for (const a of atas) {
    if (!signers.has(a.owner.toBase58()) && !funded.has(a.ata.toBase58())) throw new Refused('the account owner must sign, or receive USDC in the same transaction');
  }
  for (const k of sessionKeys) signers.delete(k);
  for (const p of actingFor) signers.add(p);
  return [...signers];
}

const DELEGATION_PROGRAM = new PublicKey('DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh');
/** Decodes a Clashy account on the layer the transaction goes to (wars and squads always on Solana). A delegated
 *  account on Solana still carries its last committed data, owned by the delegation program. */
const readAccount = (layer: Layer) => async (type: string, key: PublicKey) => {
  const conn = layer === 'er' && !['clan', 'war', 'warTicket'].includes(type) ? er : base;
  const info = await conn.getAccountInfo(key, 'confirmed');
  if (!info || !(info.owner.equals(programId) || info.owner.equals(DELEGATION_PROGRAM))) return null;
  try { return baseProgram.coder.accounts.decode(type, info.data) as Record<string, unknown>; } catch { return null; }
};

/** A session-signed move: the token on Solana must belong to that player and that session key, for Clashy, unexpired. */
async function checkSessions() {
  for (const c of sessionChecks) {
    const info = await base.getAccountInfo(c.token, 'confirmed');
    if (!info?.owner.equals(SESSION_PROGRAM) || info.data.length < 8 + 32 * 4 + 8) throw new Refused('no such session key');
    const d = info.data;
    const authority = new PublicKey(d.subarray(8, 40)), target = new PublicKey(d.subarray(40, 72)), signer = new PublicKey(d.subarray(72, 104));
    const until = Number(d.readBigInt64LE(136));
    if (!authority.equals(c.player) || !target.equals(programId) || !signer.equals(c.signer) || until <= Date.now() / 1000) throw new Refused('the session key is not valid for this player');
  }
}

// ---- rate limit: 40 transactions per wallet per 10 s (a duel sends a few, a Royale round one per player)
const hits = new Map<string, number[]>();
function limit(wallets: string[]) {
  const now = Date.now();
  for (const w of wallets.length ? wallets : ['(sponsor-only)']) {
    const recent = (hits.get(w) ?? []).filter((t) => now - t < 10_000);
    if (recent.length >= (wallets.length ? 40 : 200)) throw Object.assign(new Refused('slow down: too many transactions'), { status: 429 });
    recent.push(now);
    hits.set(w, recent);
  }
}

/** Daily caps per player and per IP on everything that makes the sponsor pay lasting rent (audit H-2, scripts/relay-guard.ts). */
export const quotas = new Quotas();
const TRUST_PROXY = process.env.CLASHY_TRUST_PROXY === '1';
/** The sponsor's daily SOL budget (hard stop) and the reserve it never spends: CLASHY_SPONSOR_DAILY_SOL,
 *  CLASHY_SPONSOR_RESERVE_SOL. Defaults: mainnet 1 SOL a day over a 0.5 SOL reserve; devnet 3 over 0.2; local unlimited. */
const solEnv = (k: string, d: number) => { const v = Number(process.env[k] ?? d); if (!Number.isFinite(v) || v < 0) throw new Error(`Setup required: ${k} must be a number of SOL`); return Math.round(v * 1e9); };
export const budget = new SolBudget(
  solEnv('CLASHY_SPONSOR_DAILY_SOL', IS_MAINNET ? 1 : IS_LOCAL ? 1e6 : 3),
  solEnv('CLASHY_SPONSOR_RESERVE_SOL', IS_MAINNET ? 0.5 : IS_LOCAL ? 0 : 0.2),
  () => base.getBalance(sponsor.publicKey, 'confirmed'),
  (why) => void alert('sponsor-paused', `the sponsor relay stopped paying: ${why}`),
);
/** Audit N-4 (round 2): the day's rent budget (CLASHY_RENT_DAILY_SOL; defaults to the sponsor's daily budget), split
 *  so one IP spends at most CLASHY_RENT_IP_SHARE_BPS of it (default 10%) and one /24 or /64 at most
 *  CLASHY_RENT_NET_SHARE_BPS (default 25%). */
const bpsEnv = (k: string, d: number) => { const v = Number(process.env[k] ?? d); if (!Number.isInteger(v) || v < 1 || v > 10_000) throw new Error(`Setup required: ${k} must be 1..10000 (basis points)`); return v; };
export const rentBudget = new RentBudget(
  solEnv('CLASHY_RENT_DAILY_SOL', IS_MAINNET ? 1 : IS_LOCAL ? 1e6 : 3),
  bpsEnv('CLASHY_RENT_IP_SHARE_BPS', IS_LOCAL ? 10_000 : 1_000),
  bpsEnv('CLASHY_RENT_NET_SHARE_BPS', IS_LOCAL ? 10_000 : 2_500),
);
/** The faucet's per-wallet and per-IP limits (counted with the rest, saved with the rest). */
export const faucetLimits = new FaucetLimits();
/** Where the day's counters are saved (judge 3 round 4, N-M5): CLASHY_RELAY_STATE, by default chain/.relay/state.json
 *  off the local stack; the local stack keeps them in memory unless CLASHY_RELAY_STATE is set. */
const STATE_PATH = process.env.CLASHY_RELAY_STATE || (IS_LOCAL ? '' : fileURLToPath(new URL('../.relay/state.json', import.meta.url)));
export const relayState = STATE_PATH ? new RelayStateFile(STATE_PATH, { quotas, sol: budget, rent: rentBudget, faucet: faucetLimits }) : null;
/** The commit this image was built from (chain/Dockerfile: ARG GIT_SHA → CLASHY_GIT_SHA), or null outside an image. */
const COMMIT = process.env.CLASHY_GIT_SHA || null;
/** Lasting-rent instructions (squads, channels, tournaments, stashes, proposals, wars) wait until the player account is
 *  CLASHY_RENT_WARMUP_MIN minutes old (default 10; 0 on the local stack), read from its first transaction on chain. */
const PLAYER_SEED = Buffer.from('player');
export const warmup = new Warmup(Number(process.env.CLASHY_RENT_WARMUP_MIN ?? (IS_LOCAL ? 0 : 10)), async (wallet) => {
  const player = PublicKey.findProgramAddressSync([PLAYER_SEED, new PublicKey(wallet).toBuffer()], programId)[0];
  const sigs = await base.getSignaturesForAddress(player, { limit: 1000 }, 'confirmed');
  if (sigs.length === 0) return null;
  if (sigs.length === 1000) return 0; // a thousand transactions in: long past any warm-up
  return sigs[sigs.length - 1]!.blockTime ?? null;
});
/** Sign In With Solana: the domain the app signs for and this relay's chain. */
const SIWS_DOMAIN = process.env.CLASHY_SIWS_DOMAIN ?? 'play.clashy.fun';
const SIWS_CHAIN = IS_MAINNET ? 'solana:mainnet' : 'solana:devnet';

/** Waits for a transaction, resending the same signed bytes every 2 s (devnet drops some) until it lands or its
 *  blockhash expires, so a dropped send isn't a failed round. Gives up after 90 s either way. Polls fast at first (a
 *  rollup transaction confirms in well under a second) and backs off to one status read a second (judge 3 round 5,
 *  N5-L8), so a slow base-layer confirmation costs ~90 reads instead of ~600. */
async function confirm(conn: Connection, sig: string, raw?: Buffer, blockhash?: string) {
  const until = Date.now() + 90_000;
  let wait = 150, lastSend = Date.now();
  while (Date.now() < until) {
    const [st] = (await conn.getSignatureStatuses([sig])).value;
    if (st?.err) {
      // the relay only signs legacy transactions (Transaction.from below), so version 0 covers every one it sends
      const landed = await conn.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }).catch(() => null);
      throw Object.assign(new Error(`transaction failed: ${JSON.stringify(st.err)}`), { logs: landed?.meta?.logMessages ?? [] });
    }
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return;
    if (raw && Date.now() - lastSend >= 2_000) {
      if (blockhash && !(await conn.isBlockhashValid(blockhash, { commitment: 'processed' }).then((r) => r.value).catch(() => true))) {
        // one last look: it may have landed just before the blockhash ran out
        const [last] = (await conn.getSignatureStatuses([sig], { searchTransactionHistory: true })).value;
        if (last && !last.err) return;
        throw new Error(`not confirmed before its blockhash expired: ${sig}`);
      }
      await conn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => undefined);
      lastSend = Date.now();
    }
    await new Promise((r) => setTimeout(r, wait));
    wait = Math.min(1_000, Math.round(wait * 1.5));
  }
  throw new Error(`not confirmed in time: ${sig}`);
}

// Privy user → their wallets, cached a few minutes (one API call per user, not per transaction)
const userWallets = new Map<string, { at: number; wallets: Set<string> }>();
async function walletsOf(userId: string) {
  const hit = userWallets.get(userId);
  if (hit && Date.now() - hit.at < 300_000) return hit.wallets;
  const user = await PRIVY!.getUserById(userId);
  const wallets = new Set(user.linkedAccounts.flatMap((a) => (a.type === 'wallet' && 'address' in a ? [String(a.address)] : [])));
  userWallets.set(userId, { at: Date.now(), wallets });
  return wallets;
}

/** A signed-in player: a SIWS token (a wallet app) whose address is every player signer (none for sponsor-only steps), or with Privy configured a
 *  valid Privy token where every player signer is one of that user's wallets. Returns who to count quotas against. */
export async function authorize(token: string | undefined, signers: string[], now = Date.now()) {
  if (token?.startsWith('siws.')) {
    let address: string;
    try { address = verifySiws(token, { domain: SIWS_DOMAIN, chainId: SIWS_CHAIN, now }).address; } catch (e) {
      throw Object.assign(new Refused((e as Error).message), { status: (e as { status?: number }).status ?? 401 });
    }
    // no player signer (delegate_trade, open_private_picks…): the sponsor-only follow-up steps of the player's own
    // round, exactly as for a Privy sign-in; relay-guard bounds the instructions and quotas count against this wallet
    for (const w of signers) if (w !== address) throw Object.assign(new Refused(`wallet ${w.slice(0, 6)}… is not the one that signed in`), { status: 403 });
    return `siws:${address}`;
  }
  if (!PRIVY) {
    if (AUTH_REQUIRED) throw Object.assign(new Refused('Setup required: CLASHY_PRIVY_APP_ID and CLASHY_PRIVY_APP_SECRET'), { status: 503 });
    return null;
  }
  if (!token) {
    if (AUTH_REQUIRED) throw Object.assign(new Refused('sign in first (no Privy access token)'), { status: 401 });
    return null; // local stack: device test wallets
  }
  let userId: string;
  try { userId = (await PRIVY.verifyAuthToken(token)).userId; } catch { throw Object.assign(new Refused('your sign-in expired; sign in again'), { status: 401 }); }
  const mine = await walletsOf(userId);
  for (const w of signers) if (!mine.has(w)) throw Object.assign(new Refused(`wallet ${w.slice(0, 6)}… is not yours`), { status: 403 });
  return userId;
}

async function relay(body: { tx?: string; layer?: Layer }, token: string | undefined, ip: string, geo?: string) {
  const layer: Layer = body.layer === 'er' ? 'er' : 'base';
  if (!body.tx) throw new Refused('tx (base64) is required');
  const tx = Transaction.from(Buffer.from(body.tx, 'base64'));
  const signers = vet(tx, layer);
  // every signature but the sponsor's must already be there and valid before anything is counted against a quota
  const missing = tx.signatures.some((s) => !s.publicKey.equals(sponsor.publicKey) && !s.signature);
  if (missing || !tx.verifySignatures(false)) throw new Refused('a required signature is missing or invalid');
  const user = await authorize(token, signers);
  // round 4 (R4-4): a step no player signs must be on the signed-in player's own game; it counts as that wallet for
  // the per-IP and per-network new-wallet caps
  const owners = user?.startsWith('siws:') ? new Set([user.slice(5)]) : user && PRIVY ? await walletsOf(user) : null;
  if (owners) {
    try {
      await bindSponsorOnly(programIxs, owners, signers.length > 0, readAccount(layer), programId);
    } catch (e) { throw Object.assign(new Refused((e as Error).message), { status: (e as { status?: number }).status ?? 403 }); }
  }
  geoGate(GEO, creates, geo);
  await checkSessions();
  limit(user ? [user, ...signers] : signers);
  // rent and fees are spent on Solana: the budget gates base-layer transactions (rollup ones cost the sponsor nothing)
  if (layer === 'base') await budget.check();
  const makesRent = layer === 'base' && creates.length > 0;
  try {
    if (makesRent) rentBudget.check(ip);
    if (makesRent && needsWarmup(creates)) await warmup.require(signers);
    quotas.take(user ?? signers[0] ?? '(none)', ip, creates, quotaWallets(user, signers));
  } catch (e) {
    throw Object.assign(new Refused((e as Error).message), { status: (e as { status?: number }).status ?? 429 });
  }
  if (layer === 'base') {
    const fee = (await base.getFeeForMessage(tx.compileMessage(), 'confirmed')).value;
    if (fee === null || fee > MAX_FEE) throw new Refused(`the fee for this transaction is too high to sponsor (${fee ?? 'unknown'} lamports)`);
  }
  tx.partialSign(sponsor);
  if (!tx.verifySignatures(true)) throw new Refused('a required signature is missing or invalid');
  const conn = layer === 'er' ? er : base;
  const raw = tx.serialize();
  let sig: string;
  try {
    sig = await conn.sendRawTransaction(raw, { skipPreflight: layer === 'er' });
    if (layer === 'base') budget.touch();
    await confirm(conn, sig, raw, tx.recentBlockhash ?? undefined);
  } catch (e) {
    // it never landed: give the quota back, and say why in the relay's log (the caller gets the logs too)
    quotas.give(user ?? signers[0] ?? '(none)', ip, creates);
    const err = e as Error & { logs?: string[]; transactionLogs?: string[] };
    console.error(`relay ${layer} refused by the chain: ${err.message.split('\n')[0]}`, (err.logs ?? err.transactionLogs ?? []).slice(-6).join(' | '));
    throw e;
  }
  // charge what the sponsor actually paid (fee + rent) against the IP's and network's share of the rent budget
  if (makesRent) {
    // a legacy transaction (Transaction.from), so version 0 is enough to read it back
    const landed = await base.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }).catch(() => null);
    const paid = landed?.meta ? landed.meta.preBalances[0]! - landed.meta.postBalances[0]! : 0;
    rentBudget.charge(ip, paid > 0 ? paid : 0);
  }
  return { sig };
}

/** One test-USDC claim per wallet a day, and a few per IP an hour: each first claim makes the sponsor pay a token
 *  account's rent, so an open faucet would let a script drain the sponsor (found on devnet, Nov 22 2026). */
async function faucet(body: { owner?: string }, token: string | undefined, ip: string) {
  if (!TEST_FAUCET) throw new Refused('the test-USDC faucet only runs on the local fork or on devnet with the test mint');
  let owner: PublicKey;
  try { owner = new PublicKey(body.owner ?? ''); } catch { throw new Refused('owner must be a wallet address'); }
  if (!PublicKey.isOnCurve(owner.toBytes()) || owner.equals(PublicKey.default)) throw new Refused('owner must be a wallet, not a program address');
  await authorize(token, [owner.toBase58()]); // off the local stack: a signed-in player claiming for their own wallet
  if (!IS_LOCAL) {
    await budget.check();
    try { faucetLimits.take(owner.toBase58(), ip); } catch (e) { throw Object.assign(new Refused((e as Error).message), { status: (e as { status?: number }).status ?? 429 }); }
  }
  if ((await tokenBalance(usdcAta(owner))) >= 500 * USDC) throw new Refused('this wallet already has 500+ test USDC');
  try { await giveUsdc(owner, 100 * USDC); } catch (e) {
    if (!IS_LOCAL) faucetLimits.give(owner.toBase58(), ip);   // the mint never landed: let the wallet try again
    console.error(`faucet mint for ${owner.toBase58()} failed: ${(e as Error).message.split('\n')[0]}`);
    throw e;
  }
  return { usdc: (await tokenBalance(usdcAta(owner))) / USDC };
}

/** The crank's recorded prices over the last hour, day or week: at most 300 real samples, oldest first. */
const RANGES: Record<string, number> = { '1h': 3_600, '24h': 86_400, '7d': 7 * 86_400 };
function history(range: string | null) {
  const secs = RANGES[range ?? ''];
  if (!secs) throw new Refused(`range must be one of ${Object.keys(RANGES).join(', ')}`);
  let all: Sample[];
  try { all = readSamples(); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    throw Object.assign(new Refused(`No price history yet: chain/.localnet/price-history.jsonl does not exist. Run scripts/crank.ts, it records a sample every minute.`), { status: 503 });
  }
  const since = Math.floor(Date.now() / 1000) - secs;
  const inRange = all.filter((s) => s.t >= since);
  return { range, every: SAMPLE_EVERY_SECS, first: all[0]?.t ?? null, last: all.at(-1)?.t ?? null, count: inRange.length, points: downsample(inRange, 300) };
}

/**
 * Read-only market data proxy for Practice: every player's app shares one cached stream of Jupiter reads instead of
 * each browser hitting Jupiter's anonymous rate limit. Only the listed public GET endpoints pass; responses (and
 * Jupiter's own errors, with their status) are cached briefly per URL. Nothing is invented: a failure is passed on.
 */
const JUP_UPSTREAMS: Record<string, string> = {
  lite: 'https://lite-api.jup.ag', perps: 'https://perps-api.jup.ag',
  // the two on-chain order-book perps venues on Solana with a public market-data API
  phoenix: 'https://perp-api.phoenix.trade', pacifica: 'https://api.pacifica.fi',
  // candles for any Solana token (a trade's chart on a memecoin, a coin or a Jupiter perp): its busiest DEX pool
  gecko: 'https://api.geckoterminal.com/api/v2',
};
const SYM = '[A-Za-z0-9-]{1,24}';
const B58 = '[1-9A-HJ-NP-Za-km-z]{32,44}';
const JUP_ALLOWED = [
  /^\/lite\/price\/v3\?/, /^\/lite\/tokens\/v2\/(search|tag|toptrending|toporganicscore|toptraded|recent)(\/[0-9a-z]{1,6})?(\?|$)/, /^\/perps\/v1\/pool-info\?/,
  /^\/phoenix\/exchange\/(markets|prices)$/,
  new RegExp(`^/phoenix/v1/(candles/${SYM}\\?|funding/${SYM}/rates\\?|view/orderbook/${SYM}$|market/${SYM}/stats\\?|trades/${SYM}/fills\\?)`),
  /^\/pacifica\/api\/v1\/info(\/prices|\/fees)?$/,
  /^\/pacifica\/api\/v1\/(kline|book|trades)\?/,
  new RegExp(`^/gecko/networks/solana/tokens/${B58}/pools\\?page=1$`),
  new RegExp(`^/gecko/networks/solana/pools/${B58}/ohlcv/(minute|hour|day)\\?[A-Za-z0-9_=&]{1,200}$`),
];
/** at: last attempt (drives the TTL); okAt: last good answer (a live number older than a minute is never served). */
const jupCache = new Map<string, { at: number; okAt: number; status: number; body: string; pending?: Promise<void> }>();
/** Live numbers (prices, books, trades, candles): never persisted, and a copy older than a minute is never served. */
const isLive = (path: string) => /^\/lite\/price|^\/phoenix\/(exchange\/prices|v1\/(candles|view\/orderbook|trades))|^\/pacifica\/api\/v1\/(info\/prices|kline|book|trades)|^\/gecko\/.*\/ohlcv\//.test(path);
/** GeckoTerminal allows about 30 reads a minute: a window that ended over two minutes ago won't change, so it keeps. */
const geckoTtl = (path: string) => {
  if (!path.includes('/ohlcv/')) return 3_600_000;
  const before = Number(new URLSearchParams(path.split('?')[1]).get('before_timestamp'));
  return before && before < Date.now() / 1000 - 120 ? 600_000 : 30_000;
};
const jupTtl = (path: string) => (path.startsWith('/lite/price') ? 10_000 : path.startsWith('/gecko/') ? geckoTtl(path) : /orderbook|\/book\?|\/trades\?|\/fills\?|prices$/.test(path) ? 1_500
  : /candles|kline/.test(path) ? 15_000 : path.startsWith('/perps') ? 30_000 : 60_000);
/**
 * Jupiter prices, shared per mint. Every screen asks for its own set of mints, and Jupiter's free price API allows only
 * a few reads a second, so caching per request URL spent the budget many times over. Here each mint's last good price
 * is kept for 10 s; stale mints from every client are read together, 50 per call, one call at a time, at most one a
 * second. A price older than a minute is never served; when nothing fresh is left the upstream error is passed on.
 */
const PRICE = new Map<string, { okAt: number; v: unknown }>();
let priceGate: Promise<void> = Promise.resolve();
let nextPriceAt = 0;
async function jupPrices(ids: string[]): Promise<{ status: number; body: string }> {
  const fresh = (m: string) => { const p = PRICE.get(m); return !!p && Date.now() - p.okAt <= 10_000; };
  const fail: { e: { status: number; body: string } | null } = { e: null };
  if (ids.some((m) => !fresh(m))) {
    const run = priceGate.then(async () => {
      const stale = ids.filter((m) => !fresh(m));
      for (let i = 0; i < stale.length; i += 50) {
        const batch = stale.slice(i, i + 50);
        const wait = nextPriceAt - Date.now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        nextPriceAt = Date.now() + 1_100;
        try {
          const r = await fetch(`${JUP_UPSTREAMS.lite}/price/v3?ids=${batch.join(',')}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
          const body = await r.text();
          if (!r.ok) { fail.e = { status: r.status, body }; continue; }
          const j = JSON.parse(body) as Record<string, unknown>;
          const t = Date.now();
          for (const m of batch) PRICE.set(m, { okAt: t, v: j[m] ?? null });
        } catch (e) {
          fail.e = { status: 502, body: JSON.stringify({ error: `lite unreachable: ${(e as Error).message}` }) };
        }
      }
    });
    priceGate = run.catch(() => undefined);
    await run;
  }
  const out: Record<string, unknown> = {};
  let any = false;
  for (const m of ids) {
    const p = PRICE.get(m);
    if (p && Date.now() - p.okAt <= 60_000) { any = true; if (p.v) out[m] = p.v; }
  }
  if (!any && fail.e) return fail.e;
  return { status: 200, body: JSON.stringify(out) };
}

async function jupProxy(path: string): Promise<{ status: number; body: string }> {
  // audit M2: no dot segments, encoded dots or backslashes, and no other upstream path can be reached
  if (/\.\.|%2e|%2f|\\/i.test(path) || path.length > 16_000) return { status: 400, body: JSON.stringify({ error: 'bad path' }) };
  if (!JUP_ALLOWED.some((r) => r.test(path))) return { status: 404, body: JSON.stringify({ error: 'not a proxied market endpoint' }) };
  if (path.startsWith('/lite/price/v3?')) {
    const ids = [...new Set((new URLSearchParams(path.split('?')[1]).get('ids') ?? '').split(',').filter((x) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x)))].slice(0, 300);
    if (!ids.length) return { status: 400, body: JSON.stringify({ error: 'ids: one or more token mints' }) };
    return jupPrices(ids);
  }
  const hit = jupCache.get(path);
  if (hit && Date.now() - hit.at < jupTtl(path)) return hit;
  if (hit?.pending) { await hit.pending; return jupCache.get(path)!; }
  const [, up, ...rest] = path.split('/');
  const entry = { at: hit?.at ?? 0, okAt: hit?.okAt ?? 0, status: hit?.status ?? 502, body: hit?.body ?? '', pending: undefined as Promise<void> | undefined };
  entry.pending = (async () => {
    try {
      const r = await fetch(`${JUP_UPSTREAMS[up]}/${rest.join('/')}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
      const body = await r.text();
      if (body.length > 2_000_000) throw new Error('answer too large');
      // keep the last good answer through a rate limit for up to a minute, so a 429 burst does not blank every client
      // market lists keep their last good answer through any error; a price older than a minute is dropped instead
      if (r.ok || !hit?.body || (isLive(path) && Date.now() - entry.okAt > 60_000)) { entry.status = r.status; entry.body = body; }
      if (r.ok) entry.okAt = Date.now();
    } catch (e) {
      if (!hit?.body || (isLive(path) && Date.now() - entry.okAt > 60_000)) { entry.status = 502; entry.body = JSON.stringify({ error: `${up} unreachable: ${(e as Error).message}` }); }
    }
    entry.at = Date.now();
  })();
  jupCache.set(path, entry);
  if (jupCache.size > 500) jupCache.delete(jupCache.keys().next().value!);
  await entry.pending; entry.pending = undefined;
  if (entry.status === 200 && !isLive(path)) saveJupLists();
  return entry;
}

/* Market lists (tokens, perps pools) survive a relay restart: the last good answer is kept on disk and served while
 * Jupiter rate-limits a cold relay. Prices are never persisted (a stale price would be a made-up price). */
const JUP_DISK = fileURLToPath(new URL('../.localnet/jup-lists.json', import.meta.url));
function saveJupLists() {
  const keep: Record<string, { at: number; body: string }> = {};
  for (const [k, v] of jupCache) if (v.status === 200 && !isLive(k)) keep[k] = { at: v.at, body: v.body };
  try { writeFileSync(JUP_DISK, JSON.stringify(keep)); } catch { /* best effort */ }
}
try {
  const saved = JSON.parse(readFileSync(JUP_DISK, 'utf8')) as Record<string, { at: number; body: string }>;
  // loaded as already-expired entries: the first request refreshes them, and a 429 falls back to these bodies
  for (const [k, v] of Object.entries(saved)) jupCache.set(k, { at: Date.now() - 120_000, okAt: v.at, status: 200, body: v.body });
} catch { /* no saved lists yet */ }
// keep Practice's market lists warm so no player waits on a cold call
const WARM = ['/lite/tokens/v2/toptrending/1h?limit=100', '/lite/tokens/v2/toptrending/24h?limit=100', '/phoenix/exchange/markets', '/pacifica/api/v1/info', '/pacifica/api/v1/info/fees'];
setInterval(() => { for (const p of WARM) jupProxy(p).catch(() => {}); }, 55_000).unref();

/** Market reads per IP: 900 a minute is about 15 open screens polling; more is a scraper (audit M2). */
const ipHits = new Map<string, { t: number; n: number }>();
function ipLimit(ip: string) {
  const now = Date.now();
  let h = ipHits.get(ip);
  if (!h || now - h.t > 60_000) { h = { t: now, n: 0 }; ipHits.set(ip, h); }
  if (++h.n > 900) throw Object.assign(new Refused('slow down: too many market reads'), { status: 429 });
  if (ipHits.size > 20_000) for (const [k, v] of ipHits) if (now - v.t > 60_000) ipHits.delete(k);
}

const server = http.createServer(async (req, res) => {
  // CLASHY_APP_ORIGIN may list several exact origins, comma separated (the custom domain and its vercel.app alias)
  const origin = req.headers.origin;
  if (ORIGIN === '*') res.setHeader('Access-Control-Allow-Origin', '*');
  else if (origin && ORIGIN.split(',').includes(origin)) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
  res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization, x-clashy-geo');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
  const send = (status: number, data: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data)); };
  try {
    const path = (req.url ?? '').split('?')[0];
    if ((req.method === 'GET' || req.method === 'HEAD') && path === '/info') {
      if (req.method === 'HEAD') { res.writeHead(200, { 'content-type': 'application/json' }).end(); return; }
      return send(200, { sponsor: sponsor.publicKey.toBase58(), usdcMint: USDC_MINT.toBase58(), faucet: TEST_FAUCET, base: new URL(BASE_URL).host, er: new URL(ER_URL).host, privy: !!PRIVY, siws: { domain: SIWS_DOMAIN, chain: SIWS_CHAIN }, authRequired: AUTH_REQUIRED, geofence: GEO.enforced ? (GEO.secret ? 'on' : 'setup required') : 'off' });
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && path === '/health') {
      // health: the relay is up, Solana answers, and the sponsor can still pay (not paused by its budget or reserve).
      // The balance is read at most every 15 s (SolBudget.check), so polling /health doesn't cost an RPC call each;
      // balanceAt says when it was read.
      const h = await budget.check().then((b) => ({ ok: true, paused: null as string | null, ...b }), (e: Error) => ({ ok: false, paused: e.message, ...budget.state() }));
      const body = { service: 'clashy-relay', at: new Date().toISOString(), commit: COMMIT, trustProxy: TRUST_PROXY, sponsor: sponsor.publicKey.toBase58(), sponsorSol: h.balance / 1e9, spentTodaySol: h.spentToday / 1e9, ...budget.state(), rent: rentBudget.state(), limits: relayState ? relayState.state() : { file: null, restored: [], savedAt: null }, ok: h.ok, paused: h.paused };
      res.writeHead(h.ok ? 200 : 503, { 'content-type': 'application/json' }).end(req.method === 'HEAD' ? undefined : JSON.stringify(body));
      return;
    }
    if (req.method === 'GET' && (req.url ?? '').split('?')[0] === '/history') {
      return send(200, history(new URL(req.url ?? '/', 'http://relay').searchParams.get('range')));
    }
    const ip = clientIp(req.socket.remoteAddress, req.headers['x-forwarded-for'], TRUST_PROXY);
    if (req.method === 'GET' && /^\/(jup|mkt|history)/.test(req.url ?? '')) ipLimit(ip);
    if (req.method === 'GET' && /^\/(jup|mkt)\//.test(req.url ?? '')) {
      const r = await jupProxy((req.url ?? '').slice(4));
      res.writeHead(r.status, { 'content-type': 'application/json' }).end(r.body);
      return;
    }
    if (req.method !== 'POST') return send(404, { error: 'not found' });
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 64_000) throw new Refused('body too large'); }
    const body = raw ? JSON.parse(raw) : {};
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    const geo = typeof req.headers['x-clashy-geo'] === 'string' ? req.headers['x-clashy-geo'] : undefined;
    if (req.url === '/relay') return send(200, await relay(body, token, ip, geo));
    if (req.url === '/faucet') return send(200, await faucet(body, token, ip));
    return send(404, { error: 'not found' });
  } catch (e) {
    const err = e as Error & { status?: number; logs?: string[]; transactionLogs?: string[] };
    const logs = err.logs ?? err.transactionLogs ?? [];
    // a transaction the chain refused (simulation or execution) is the caller's problem, not the relay's
    const chainRefused = logs.length > 0 || /Simulation failed|transaction failed|custom program error/i.test(err.message);
    send(err.status ?? (chainRefused ? 422 : 500), { error: err.message.split('\n')[0], logs });
  }
});

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop()!)) {
  // today's counters from before a restart (a file that can't be read stops the relay rather than lift every cap)
  if (relayState) {
    const back = relayState.load();
    console.log(`relay limits saved to ${relayState.path}${back.length ? `; restored today's ${back.join(', ')}` : '; nothing from today to restore'}`);
    for (const sig of ['SIGTERM', 'SIGINT'] as const) process.once(sig, () => { try { relayState.flush(); } finally { process.exit(0); } });
  } else console.log('relay limits are in memory only (local stack; set CLASHY_RELAY_STATE to keep them across restarts)');
  // loopback only unless a container sets CLASHY_RELAY_BIND=0.0.0.0 (its port is then published by docker-compose)
  server.listen(PORT, process.env.CLASHY_RELAY_BIND ?? '127.0.0.1', () => {
    console.log(`sponsor relay on :${PORT} · sponsor ${sponsor.publicKey.toBase58()} · ${IS_LOCAL ? 'local fork, test-USDC faucet on' : `${BASE_URL}${TEST_FAUCET ? ', test-USDC faucet on' : ''}`} · Privy ${PRIVY ? 'checks on' : 'off'}${AUTH_REQUIRED ? ' (required)' : ''}`);
  });
}
export { server };
