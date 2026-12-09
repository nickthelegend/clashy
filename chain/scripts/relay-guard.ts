// MIT · Copyright (c) 2026 Nivesh Gajengi
// What the sponsor relay checks before it pays (audit H-2 and the SIWS sign-in): pure functions plus small in-memory
// counters, so tests/relay.test.ts can drive them with real ed25519 signatures and real transactions.
//
//   - Sign In With Solana bearer tokens (`siws.<b64url message>.<b64url signature>`, app/src/chain/walletSiws.ts):
//     domain, chain, Issued At within 24 h (10 min clock skew), unexpired, ed25519 signature by the address in it.
//   - Daily per-wallet caps on every instruction that makes the sponsor pay lasting rent, per-IP caps on relayed
//     transactions, rent-making instructions and new wallets, a daily SOL budget with a hard stop, and a reserve floor.
//   - Ops alerts to the ClashyBot Telegram ops chat (CLASHY_TELEGRAM_TOKEN + CLASHY_TG_OPS_CHAT), or a loud
//     "Setup required" log line when those are not set.
import nacl from 'tweetnacl';
import { PublicKey } from '@solana/web3.js';

export class Refusal extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

// ---------------------------------------------------------------- SIWS
export const SIWS_TTL_MS = 24 * 3600_000;
export const SIWS_SKEW_MS = 10 * 60_000;
const MESSAGE = new RegExp(
  '^([^\\n]+?) wants you to sign in with your Solana account:\\n'
  + '([^\\n]+)(?:\\n|$)'
  + '(?:\\n([\\S\\s]*?)(?:\\n|$))??'
  + '(?:\\nURI: ([^\\n]+))?'
  + '(?:\\nVersion: ([^\\n]+))?'
  + '(?:\\nChain ID: ([^\\n]+))?'
  + '(?:\\nNonce: ([^\\n]+))?'
  + '(?:\\nIssued At: ([^\\n]+))?'
  + '(?:\\nExpiration Time: ([^\\n]+))?'
  + '(?:\\nNot Before: ([^\\n]+))?'
  + '(?:\\nRequest ID: ([^\\n]+))?'
  + '(?:\\nResources:((?:\\n- [^\\n]+)*))?'
  + '\\n*$',
);
const unb64url = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
export type SiwsRules = { domain: string; chainId: string; now?: number };
/** Verifies a relay SIWS token and returns the wallet address that signed in. Throws a 401 Refusal with the reason. */
export function verifySiws(token: string, rules: SiwsRules): { address: string; expiresAt: number } {
  const now = rules.now ?? Date.now();
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'siws' || !parts[1] || !parts[2]) throw new Refusal('not a SIWS token', 401);
  if (token.length > 4_000) throw new Refusal('SIWS token too long', 401);
  const message = unb64url(parts[1]);
  const signature = unb64url(parts[2]);
  const m = MESSAGE.exec(message.toString('utf8'));
  if (!m) throw new Refusal('not a Sign In With Solana message', 401);
  const [, domain, address, , , , chainId, , issuedAt, expirationTime, notBefore] = m;
  let pk: Uint8Array;
  try { pk = new PublicKey(address).toBytes(); } catch { throw new Refusal('bad address in the sign-in', 401); }
  if (signature.length !== 64 || !nacl.sign.detached.verify(message, signature, pk)) throw new Refusal('the sign-in signature does not verify', 401);
  if (domain !== rules.domain) throw new Refusal(`sign-in is for ${domain}, not ${rules.domain}`, 401);
  if (chainId !== rules.chainId) throw new Refusal(`sign-in is for ${chainId ?? 'no chain'}, this relay is ${rules.chainId}`, 401);
  const issued = issuedAt ? Date.parse(issuedAt) : NaN;
  if (!Number.isFinite(issued) || issued - now > SIWS_SKEW_MS || now - issued > SIWS_TTL_MS + SIWS_SKEW_MS) throw new Refusal('sign-in is stale or from the future; sign in again', 401);
  const exp = expirationTime ? Date.parse(expirationTime) : issued + SIWS_TTL_MS;
  if (!Number.isFinite(exp) || exp <= now) throw new Refusal('sign-in expired; sign in again', 401);
  if (exp - issued > SIWS_TTL_MS + SIWS_SKEW_MS) throw new Refusal('a sign-in lasts at most 24 h', 401);
  if (notBefore && Date.parse(notBefore) > now) throw new Refusal('sign-in not valid yet', 401);
  return { address, expiresAt: exp };
}

// ---------------------------------------------------------------- rent quotas (per wallet or signed-in user, per UTC day)
/** Every sponsored instruction that makes the sponsor pay rent for a new account, with a daily cap per player. A test
 *  (tests/relay.test.ts) reads the program source and fails if a sponsored instruction that creates an account is
 *  missing here. Most rent comes back: duels, trades, wars and Royales are closed by the crank's sweep with their rent
 *  returned to the sponsor (close_* instructions). */
export const RENT_QUOTA: Record<string, number> = {
  init_player: 1, create_profile: 1, open_stash: 1, create_clan: 2, join_clan: 6, open_channel: 8,
  open_duel: 40, open_private_picks: 40, open_trade: 400, create_tournament: 3,
  propose: 6, vote: 40, execute_proposal: 6, declare_war: 2, stash_invest: 20, stash_sell: 20,
  // not program instructions: a token account (associated token program) and a MagicBlock session key
  ata: 6, create_session: 24,
};
/** Rent-making instructions a single IP may send a day across all its wallets (a Sybil farm shares IPs). */
export const IP_RENT_PER_DAY = 600;
/** New wallets one IP may bring a day. */
export const IP_NEW_WALLETS_PER_DAY = 25;
/** Relayed transactions one IP may send a minute. */
export const IP_TX_PER_MIN = 240;

const day = (now: number) => Math.floor(now / 86_400_000);
export class Quotas {
  private byWho = new Map<string, { day: number; n: Record<string, number> }>();
  private byIp = new Map<string, { day: number; rent: number; wallets: Set<string>; minute: number; tx: number }>();
  /** Checks then counts one transaction's rent-making instructions for `who` from `ip`. Throws 429 with the cap hit. */
  take(who: string, ip: string, names: string[], wallets: string[], now = Date.now()) {
    const d = day(now);
    let q = this.byWho.get(who);
    if (!q || q.day !== d) { q = { day: d, n: {} }; this.byWho.set(who, q); }
    const want: Record<string, number> = {};
    for (const n of names) if (RENT_QUOTA[n] !== undefined) want[n] = (want[n] ?? 0) + 1;
    for (const [k, v] of Object.entries(want)) {
      if ((q.n[k] ?? 0) + v > RENT_QUOTA[k]) throw new Refusal(`daily limit reached for ${k.replace(/_/g, ' ')} (${RENT_QUOTA[k]} a day)`, 429);
    }
    let ipq = this.byIp.get(ip);
    if (!ipq || ipq.day !== d) { ipq = { day: d, rent: 0, wallets: new Set(), minute: 0, tx: 0 }; this.byIp.set(ip, ipq); }
    const minute = Math.floor(now / 60_000);
    if (ipq.minute !== minute) { ipq.minute = minute; ipq.tx = 0; }
    if (ipq.tx + 1 > IP_TX_PER_MIN) throw new Refusal('slow down: too many transactions from this network', 429);
    const rent = Object.values(want).reduce((a, b) => a + b, 0);
    if (ipq.rent + rent > IP_RENT_PER_DAY) throw new Refusal('daily limit reached for new accounts from this network', 429);
    const fresh = wallets.filter((w) => !ipq!.wallets.has(w));
    if (fresh.length && ipq.wallets.size + fresh.length > IP_NEW_WALLETS_PER_DAY) throw new Refusal('too many new wallets from this network today', 429);
    for (const [k, v] of Object.entries(want)) q.n[k] = (q.n[k] ?? 0) + v;
    ipq.rent += rent;
    ipq.tx += 1;
    for (const w of fresh) ipq.wallets.add(w);
    if (this.byWho.size > 50_000) for (const [k, v] of this.byWho) if (v.day !== d) this.byWho.delete(k);
    if (this.byIp.size > 50_000) for (const [k, v] of this.byIp) if (v.day !== d) this.byIp.delete(k);
  }
}

/** The client IP: the socket's, or with CLASHY_TRUST_PROXY=1 (the relay sits behind exactly one proxy, Caddy) the last
 *  X-Forwarded-For entry, which that proxy appended. Never the first entry: a client can write that one itself. */
export function clientIp(socketIp: string | undefined, forwardedFor: string | string[] | undefined, trustProxy: boolean): string {
  if (trustProxy && forwardedFor) {
    const list = (Array.isArray(forwardedFor) ? forwardedFor.join(',') : forwardedFor).split(',').map((s) => s.trim()).filter(Boolean);
    if (list.length) return list[list.length - 1];
  }
  return socketIp ?? '?';
}

// ---------------------------------------------------------------- SOL budget
/** A daily SOL budget for the sponsor with a hard stop, and a reserve it never goes under. Spending is measured as the
 *  sponsor's balance drop since the UTC day began (rent that comes back counts in its favour). */
export class SolBudget {
  private dayStart: { day: number; lamports: number } | null = null;
  private last = { at: 0, lamports: 0 };
  constructor(private readonly dailyLamports: number, private readonly reserveLamports: number, private readonly balance: () => Promise<number>, private readonly onStop: (why: string) => void) {}
  async check(now = Date.now()) {
    if (now - this.last.at > 15_000) this.last = { at: now, lamports: await this.balance() };
    const d = day(now);
    if (!this.dayStart || this.dayStart.day !== d) this.dayStart = { day: d, lamports: this.last.lamports };
    const spent = this.dayStart.lamports - this.last.lamports;
    if (this.last.lamports < this.reserveLamports) {
      const why = `sponsor balance ${(this.last.lamports / 1e9).toFixed(3)} SOL is under its ${(this.reserveLamports / 1e9).toFixed(3)} SOL reserve`;
      this.onStop(why);
      throw new Refusal(`the game sponsor is paused (${why}); try again later`, 503);
    }
    if (spent > this.dailyLamports) {
      const why = `sponsor spent ${(spent / 1e9).toFixed(3)} SOL today, over its ${(this.dailyLamports / 1e9).toFixed(3)} SOL daily budget`;
      this.onStop(why);
      throw new Refusal(`the game sponsor is paused for today (${why})`, 503);
    }
    return { balance: this.last.lamports, spentToday: spent };
  }
  /** Forget the cached balance (after a send, so the next check sees it). */
  touch() { this.last.at = 0; }
  state() { return { balance: this.last.lamports, spentToday: this.dayStart ? this.dayStart.lamports - this.last.lamports : 0, dailyBudget: this.dailyLamports, reserve: this.reserveLamports }; }
}

// ---------------------------------------------------------------- alerts
const alerted = new Map<string, number>();
/** Sends an ops alert (once an hour per key) to the ClashyBot ops chat; logs "Setup required" when it can't. */
export async function alert(key: string, text: string, env = process.env): Promise<'sent' | 'setup-required' | 'muted' | 'failed'> {
  const now = Date.now();
  if (now - (alerted.get(key) ?? 0) < 3_600_000) return 'muted';
  alerted.set(key, now);
  const token = env.CLASHY_TELEGRAM_TOKEN, chat = env.CLASHY_TG_OPS_CHAT;
  console.error(`ALERT ${key}: ${text}`);
  if (!token || !chat) {
    console.error('ALERT not delivered. Setup required: CLASHY_TELEGRAM_TOKEN and CLASHY_TG_OPS_CHAT (the ClashyBot ops chat)');
    return 'setup-required';
  }
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: `Clashy ops: ${text}`, disable_web_page_preview: true }), signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) { console.error(`ALERT delivery failed: Telegram answered ${r.status}`); return 'failed'; }
    return 'sent';
  } catch (e) {
    console.error(`ALERT delivery failed: ${(e as Error).message}`);
    return 'failed';
  }
}
