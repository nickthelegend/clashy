// MIT · Copyright (c) 2026 Nivesh Gajengi
// What the sponsor relay checks before it pays (audit H-2 and the SIWS sign-in): pure functions plus small in-memory
// counters, so tests/relay.test.ts can drive them with real ed25519 signatures and real transactions.
//
//   - Sign In With Solana bearer tokens (`siws.<b64url message>.<b64url signature>`, app/src/chain/walletSiws.ts):
//     domain, chain, Issued At within 24 h (10 min clock skew), unexpired, ed25519 signature by the address in it.
//   - Daily per-wallet caps on every instruction that makes the sponsor pay lasting rent, per-IP caps on relayed
//     transactions, rent-making instructions and new wallets, a daily SOL budget with a hard stop, and a reserve floor.
//   - The day's counters (SOL budget start, rent shares, quotas, new-wallet caps, faucet claims) saved to a small JSON
//     file on a volume and loaded on start (RelayStateFile), so a restart or a crash loop doesn't reset them.
//   - Sponsor-only steps (no player signs them) bound to the signed-in player's own game accounts, and a capped
//     compute-unit price (round 4, R4-4).
//   - Ops alerts to the founders' Telegram ops chat (CLASHY_ALERT_TELEGRAM_TOKEN + CLASHY_TG_OPS_CHAT), or a loud
//     "Setup required" log line when those are not set. The alert token is an alert-only bot's, never ClashyBot's
//     public CLASHY_TELEGRAM_TOKEN: the relay faces the internet, so a relay compromise must not hand over the public
//     bot (judge 3 round 6, N6-L2).
import nacl from 'tweetnacl';
import { PublicKey } from '@solana/web3.js';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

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
  // round 2 (N-1): the squad's captaincy record (init_if_needed, once per squad)
  claim_captain: 2, transfer_captain: 2,
  // round 3 (R3-1): a member's war ticket (closed, rent back, when it is claimed)
  enlist_war: 20,
  // not program instructions: a token account (associated token program) and a MagicBlock session key
  ata: 6, create_session: 24,
};
/** Rent-making instructions a single IP may send a day across all its wallets (a Sybil farm shares IPs). */
export const IP_RENT_PER_DAY = 600;
/** New wallets one IP may bring a day. */
export const IP_NEW_WALLETS_PER_DAY = 25;
/** Relayed transactions one IP may send a minute. */
export const IP_TX_PER_MIN = 240;
/** New wallets one network (/24 for IPv4, /64 for IPv6) may bring a day: a farm rotating addresses inside one block
 *  shares this (audit N-4, round 2). */
export const NET_NEW_WALLETS_PER_DAY = 60;

/** The network an IP belongs to for the shared caps: its /24 (IPv4, also IPv4-mapped IPv6) or /64 (IPv6). */
export function netOf(ip: string): string {
  const v4 = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/i.exec(ip);
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.0/24`;
  if (ip.includes(':')) {
    // expand '::' so the first four groups are the /64
    const [head, tail = ''] = ip.toLowerCase().split('::');
    const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
    const groups = ip.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
    return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '') || '0').join(':')}::/64`;
  }
  return ip;
}

const day = (now: number) => Math.floor(now / 86_400_000);
/** Today's part of a counter, as saved by RelayStateFile. */
export type QuotasSnapshot = { day: number; who: [string, Record<string, number>][]; ip: [string, { rent: number; wallets: string[] }][]; net: [string, string[]][] };
export class Quotas {
  /** Called after every change (RelayStateFile saves then). */
  onChange: () => void = () => {};
  private byWho = new Map<string, { day: number; n: Record<string, number> }>();
  private byIp = new Map<string, { day: number; rent: number; wallets: Set<string>; minute: number; tx: number }>();
  private byNet = new Map<string, { day: number; wallets: Set<string> }>();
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
    const net = netOf(ip);
    let nq = this.byNet.get(net);
    if (!nq || nq.day !== d) { nq = { day: d, wallets: new Set() }; this.byNet.set(net, nq); }
    const freshNet = wallets.filter((w) => !nq!.wallets.has(w));
    if (freshNet.length && nq.wallets.size + freshNet.length > NET_NEW_WALLETS_PER_DAY) throw new Refusal('too many new wallets from this network block today', 429);
    for (const [k, v] of Object.entries(want)) q.n[k] = (q.n[k] ?? 0) + v;
    ipq.rent += rent;
    ipq.tx += 1;
    for (const w of fresh) ipq.wallets.add(w);
    for (const w of freshNet) nq.wallets.add(w);
    if (this.byNet.size > 50_000) for (const [k, v] of this.byNet) if (v.day !== d) this.byNet.delete(k);
    if (this.byWho.size > 50_000) for (const [k, v] of this.byWho) if (v.day !== d) this.byWho.delete(k);
    if (this.byIp.size > 50_000) for (const [k, v] of this.byIp) if (v.day !== d) this.byIp.delete(k);
    this.onChange();
  }
  /** Gives back what `take` counted for a transaction refused in simulation (never sent, nothing paid), so a player
   *  isn't locked out for the day by a failure that cost the sponsor nothing. */
  give(who: string, ip: string, names: string[], now = Date.now()) {
    const d = day(now);
    const q = this.byWho.get(who);
    let rent = 0;
    for (const n of names) {
      if (RENT_QUOTA[n] === undefined) continue;
      rent += 1;
      if (q && q.day === d && (q.n[n] ?? 0) > 0) q.n[n]! -= 1;
    }
    const ipq = this.byIp.get(ip);
    if (ipq && ipq.day === d) ipq.rent = Math.max(0, ipq.rent - rent);
    this.onChange();
  }
  /** Today's counts (the per-minute transaction rate is not kept: it is over in a minute anyway). */
  snapshot(now = Date.now()): QuotasSnapshot {
    const d = day(now);
    return {
      day: d,
      who: [...this.byWho].filter(([, v]) => v.day === d).map(([k, v]) => [k, v.n]),
      ip: [...this.byIp].filter(([, v]) => v.day === d).map(([k, v]) => [k, { rent: v.rent, wallets: [...v.wallets] }]),
      net: [...this.byNet].filter(([, v]) => v.day === d).map(([k, v]) => [k, [...v.wallets]]),
    };
  }
  /** Takes back a snapshot from the same UTC day; one from an earlier day is dropped (the caps reset at midnight UTC). */
  restore(s: QuotasSnapshot, now = Date.now()) {
    const d = day(now);
    if (s.day !== d) return false;
    for (const [k, n] of s.who) this.byWho.set(k, { day: d, n: { ...n } });
    for (const [k, v] of s.ip) this.byIp.set(k, { day: d, rent: v.rent, wallets: new Set(v.wallets), minute: 0, tx: 0 });
    for (const [k, w] of s.net) this.byNet.set(k, { day: d, wallets: new Set(w) });
    return true;
  }
}

// ---------------------------------------------------------------- sponsor-only steps (round 4, R4-4)
/** Instructions no player signs (the follow-up steps of a round: hand a trade to the rollup, open private picks, void
 *  or settle a finished game, close a spent lock…). With a sign-in, the relay sponsors one only when the game account
 *  it names belongs to the signed-in player: `account` is the instruction's account to read, `fields` the ones that
 *  must name one of the player's wallets (any of them). War steps also accept a ticket holder of the war, and a
 *  proposal also its squad's captain. tests/relay.test.ts fails if a sponsored instruction with no player signer is
 *  missing here. */
export const SPONSOR_ONLY: Record<string, { account: string; type: string; fields: string[] }> = {
  abort_duel: { account: 'duel', type: 'duel', fields: ['creator', 'joiner'] },
  void_duel: { account: 'duel', type: 'duel', fields: ['creator', 'joiner'] },
  settle_duel: { account: 'duel', type: 'duel', fields: ['creator', 'joiner'] },
  open_private_picks: { account: 'duel', type: 'duel', fields: ['creator', 'joiner'] },
  abandon_private_duel: { account: 'duel', type: 'duel', fields: ['creator', 'joiner'] },
  close_pick: { account: 'duel', type: 'duel', fields: ['creator', 'joiner'] },
  void_tournament: { account: 'tournament', type: 'tournament', fields: ['players'] },
  settle_tournament: { account: 'tournament', type: 'tournament', fields: ['players'] },
  delegate_trade: { account: 'trade', type: 'gameTrade', fields: ['player'] },
  void_trade: { account: 'trade', type: 'gameTrade', fields: ['player'] },
  settle_trade: { account: 'trade', type: 'gameTrade', fields: ['player'] },
  cancel_trade: { account: 'trade', type: 'gameTrade', fields: ['player'] },
  reject_proposal: { account: 'proposal', type: 'proposal', fields: ['proposer'] },
  close_vote_lock: { account: 'vote_lock', type: 'voteLock', fields: ['wallet'] },
  close_squad_term: { account: 'term', type: 'squadTerm', fields: ['captain'] },
  settle_war: { account: 'war', type: 'war', fields: [] },
  void_war: { account: 'war', type: 'war', fields: [] },
  // round 6 (R6-1): the two steps anyone may take when a war's coin had no price at its bell
  ring_war_bell: { account: 'war', type: 'war', fields: [] },
  close_unmarked: { account: 'war', type: 'war', fields: [] },
};
/** The compute-unit price the relay pays at most (micro-lamports a unit). The app sets none; a client that asks for
 *  more is refused rather than trimmed (the price is inside the signed message, so the relay can't change it).
 *  CLASHY_RELAY_MAX_CU_PRICE to change; 1,000 at 1.4 M units is 1,400 lamports, under a third of a signature's fee. */
export const MAX_CU_PRICE = BigInt(process.env.CLASHY_RELAY_MAX_CU_PRICE ?? 1_000);

export type SponsorOnlyIx = { name: string; accounts: { name: string; pubkey: PublicKey }[] };
/** Reads a Clashy account by IDL type name (null when it does not exist or is not a Clashy account). */
export type ReadAccount = (type: string, key: PublicKey) => Promise<Record<string, unknown> | null>;
/** Whom a relayed transaction counts as for the per-IP and per-network new-wallet caps: its player signers, or with
 *  none (a sponsor-only step) the signed-in wallet (`siws:<address>`) or Privy user. */
export const quotaWallets = (user: string | null, signers: string[]) => (signers.length ? signers : user ? [user.startsWith('siws:') ? user.slice(5) : user] : []);
const keyStrings = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(keyStrings) : v instanceof PublicKey ? [v.toBase58()] : []);
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const TICKET_SEED = Buffer.from('wticket');

/** Refuses (403) any sponsor-only instruction whose game account isn't the signed-in player's (`owners`: the SIWS
 *  address, or the Privy user's wallets). An account that doesn't exist yet is allowed only when a player signs the
 *  same transaction (it is being made by that signed instruction, which the program binds to the signer). */
export async function bindSponsorOnly(ixs: SponsorOnlyIx[], owners: Set<string>, playerSigned: boolean, read: ReadAccount, programId: PublicKey) {
  for (const ix of ixs) {
    const rule = SPONSOR_ONLY[ix.name];
    if (!rule) continue;
    const key = ix.accounts.find((a) => a.name === rule.account)?.pubkey;
    if (!key) throw new Refusal(`${ix.name}: no ${rule.account} account`, 400);
    const acc = await read(rule.type, key);
    if (!acc) {
      if (playerSigned) continue;
      throw new Refusal(`${ix.name}: no such ${rule.account.replace(/_/g, ' ')}`, 403);
    }
    let mine = rule.fields.some((f) => keyStrings(acc[camel(f)]).some((k) => owners.has(k)));
    if (!mine && rule.type === 'proposal') {
      const clan = await read('clan', acc.clan as PublicKey);
      mine = !!clan && keyStrings(clan.captain).some((k) => owners.has(k));
    }
    if (!mine && rule.type === 'war') {
      // either squad's captain, or a member holding a ticket in this war
      for (const side of ['clanA', 'clanB']) {
        const clan = await read('clan', acc[side] as PublicKey);
        if (clan && keyStrings(clan.captain).some((k) => owners.has(k))) { mine = true; break; }
      }
      for (const w of owners) {
        if (mine) break;
        const ticket = PublicKey.findProgramAddressSync([TICKET_SEED, key.toBuffer(), new PublicKey(w).toBuffer()], programId)[0];
        mine = !!(await read('warTicket', ticket));
      }
    }
    if (!mine) throw new Refusal(`${ix.name}: this ${rule.account.replace(/_/g, ' ')} is not yours`, 403);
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
  onChange: () => void = () => {};
  private dayStart: { day: number; lamports: number } | null = null;
  private last = { at: 0, lamports: 0 };
  constructor(private readonly dailyLamports: number, private readonly reserveLamports: number, private readonly balance: () => Promise<number>, private readonly onStop: (why: string) => void) {}
  async check(now = Date.now()) {
    if (now - this.last.at > 15_000) this.last = { at: now, lamports: await this.balance() };
    const d = day(now);
    if (!this.dayStart || this.dayStart.day !== d) { this.dayStart = { day: d, lamports: this.last.lamports }; this.onChange(); }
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
  state() { return { balance: this.last.lamports, balanceAt: this.last.at ? new Date(this.last.at).toISOString() : null, spentToday: this.dayStart ? this.dayStart.lamports - this.last.lamports : 0, dailyBudget: this.dailyLamports, reserve: this.reserveLamports }; }
  /** The sponsor's balance when the UTC day began: what "spent today" is measured from. */
  snapshot() { return this.dayStart ? { ...this.dayStart } : null; }
  /** Takes back the day's starting balance after a restart, so the spend so far still counts (same UTC day only). */
  restore(s: { day: number; lamports: number } | null, now = Date.now()) {
    if (!s || s.day !== day(now) || !Number.isFinite(s.lamports)) return false;
    this.dayStart = { day: s.day, lamports: s.lamports };
    return true;
  }
}

// ---------------------------------------------------------------- rent budget split and warm-up (audit N-4, round 2)
/** Rent-making instructions a brand-new wallet may have sponsored at once: getting set up and playing (the rent of
 *  games comes back when the crank closes them). Everything else that makes the sponsor pay lasting rent (squads,
 *  channels, tournaments, stashes, proposals, wars) waits until the player account is RENT_WARMUP_MIN old. */
export const WARMUP_EXEMPT = new Set(['init_player', 'create_profile', 'ata', 'create_session', 'open_duel', 'open_trade', 'open_private_picks']);
/** Whether a transaction's rent-making instructions need a warmed-up player. */
export const needsWarmup = (names: string[]) => names.some((n) => RENT_QUOTA[n] !== undefined && !WARMUP_EXEMPT.has(n));

/** The day's rent budget, split so no single source can spend it: one IP at most `ipShareBps` of it and one network
 *  (/24, /64) at most `netShareBps`. Spending is what the sponsor actually paid for each confirmed transaction
 *  (its balance drop in that transaction: fee plus rent), charged after it lands. */
export type RentSnapshot = { day: number; total: number; ip: [string, number][]; net: [string, number][] };
export class RentBudget {
  onChange: () => void = () => {};
  private d = -1;
  private total = 0;
  private byIp = new Map<string, number>();
  private byNet = new Map<string, number>();
  constructor(readonly dailyLamports: number, readonly ipShareBps = 1_000, readonly netShareBps = 2_500) {
    if (!(dailyLamports >= 0) || ipShareBps <= 0 || netShareBps <= 0 || ipShareBps > 10_000 || netShareBps > 10_000) throw new Error('Setup required: rent budget shares must be 1..10000 bps');
  }
  private roll(now: number) {
    const d = day(now);
    if (d !== this.d) { this.d = d; this.total = 0; this.byIp.clear(); this.byNet.clear(); }
  }
  ipCap() { return Math.floor((this.dailyLamports * this.ipShareBps) / 10_000); }
  netCap() { return Math.floor((this.dailyLamports * this.netShareBps) / 10_000); }
  /** Refuses (429/503) when the day's budget, this IP's share or its network's share is spent. */
  check(ip: string, now = Date.now()) {
    this.roll(now);
    if (this.total >= this.dailyLamports) throw new Refusal('the rent budget for new accounts is spent for today; try again tomorrow', 503);
    if ((this.byIp.get(ip) ?? 0) >= this.ipCap()) throw new Refusal('daily rent budget reached for this network address', 429);
    if ((this.byNet.get(netOf(ip)) ?? 0) >= this.netCap()) throw new Refusal('daily rent budget reached for this network block', 429);
  }
  /** Counts what a confirmed transaction from `ip` cost the sponsor. */
  charge(ip: string, lamports: number, now = Date.now()) {
    this.roll(now);
    if (!(lamports > 0)) return;
    this.total += lamports;
    this.byIp.set(ip, (this.byIp.get(ip) ?? 0) + lamports);
    const net = netOf(ip);
    this.byNet.set(net, (this.byNet.get(net) ?? 0) + lamports);
    this.onChange();
  }
  snapshot(now = Date.now()): RentSnapshot {
    this.roll(now);
    return { day: this.d, total: this.total, ip: [...this.byIp], net: [...this.byNet] };
  }
  /** Takes back the day's spend and each IP's and network's share of it (same UTC day only). */
  restore(s: RentSnapshot, now = Date.now()) {
    this.roll(now);
    if (s.day !== this.d) return false;
    this.total = s.total;
    this.byIp = new Map(s.ip);
    this.byNet = new Map(s.net);
    return true;
  }
  state(now = Date.now()) {
    this.roll(now);
    return { dailyLamports: this.dailyLamports, spentLamports: this.total, remainingLamports: Math.max(0, this.dailyLamports - this.total), perIpLamports: this.ipCap(), perNetLamports: this.netCap(), sources: this.byIp.size };
  }
}

/** The test-USDC faucet's limits: one claim per wallet a day, `perIpHour` claims per IP an hour. Each first claim makes
 *  the sponsor pay a token account's rent, so an open faucet would let a script drain the sponsor (devnet, Nov 22). */
export class FaucetLimits {
  onChange: () => void = () => {};
  private claims = new Map<string, number>();
  private ips = new Map<string, { t: number; n: number }>();
  constructor(readonly perIpHour = 5) {}
  /** Checks then counts one claim. Throws 429 when the wallet already claimed in the last 24 h or the IP is over. */
  take(owner: string, ip: string, now = Date.now()) {
    const last = this.claims.get(owner);
    if (last && now - last < 86_400_000) throw new Refusal('this wallet already got test USDC today', 429);
    const h = this.ips.get(ip);
    if (h && now - h.t < 3_600_000 && h.n >= this.perIpHour) throw new Refusal('too many faucet claims from here; try again in an hour', 429);
    this.ips.set(ip, !h || now - h.t >= 3_600_000 ? { t: now, n: 1 } : { t: h.t, n: h.n + 1 });
    this.claims.set(owner, now);
    if (this.claims.size > 100_000) for (const [k, t] of this.claims) if (now - t >= 86_400_000) this.claims.delete(k);
    if (this.ips.size > 100_000) for (const [k, v] of this.ips) if (now - v.t >= 3_600_000) this.ips.delete(k);
    this.onChange();
  }
  /** Gives back a claim whose mint never landed, so the wallet can try again. */
  give(owner: string, ip: string) {
    this.claims.delete(owner);
    const h = this.ips.get(ip);
    if (h && h.n > 0) h.n -= 1;
    this.onChange();
  }
  snapshot(now = Date.now()) {
    return {
      claims: [...this.claims].filter(([, t]) => now - t < 86_400_000),
      ips: [...this.ips].filter(([, v]) => now - v.t < 3_600_000),
    };
  }
  /** Takes back the claims of the last 24 h and the IP counts of the last hour (rolling windows, not the UTC day). */
  restore(s: { claims: [string, number][]; ips: [string, { t: number; n: number }][] }, now = Date.now()) {
    for (const [k, t] of s.claims) if (now - t < 86_400_000) this.claims.set(k, t);
    for (const [k, v] of s.ips) if (now - v.t < 3_600_000) this.ips.set(k, { ...v });
    return true;
  }
}

/** The relay's day counters on disk (judge 3 round 4, N-M5): before this they lived only in memory, so a restart, a
 *  deploy or a crash loop reset the daily SOL hard stop, each IP's rent share and the new-wallet caps. Every change
 *  schedules a save (at most one a second; written to a temp file and renamed, so a crash never leaves half a file),
 *  and `load` takes them back on start. Day-scoped counters from an earlier UTC day are dropped, as at midnight. */
export type RelayParts = { quotas: Quotas; sol: SolBudget; rent: RentBudget; faucet: FaucetLimits };
export class RelayStateFile {
  private timer: ReturnType<typeof setTimeout> | null = null;
  savedAt: string | null = null;
  restored: string[] = [];
  constructor(readonly path: string, private readonly parts: RelayParts, private readonly delayMs = 1_000) {
    for (const p of Object.values(parts)) p.onChange = () => this.schedule();
  }
  /** Reads the file if there is one. A file that can't be parsed stops the relay (starting from zero would silently
   *  lift every cap); delete it on purpose to reset. Returns the parts it took back. */
  load(now = Date.now()) {
    if (!existsSync(this.path)) return (this.restored = []);
    let s: { v?: number; sol?: { day: number; lamports: number } | null; rent?: RentSnapshot; quotas?: QuotasSnapshot; faucet?: Parameters<FaucetLimits['restore']>[0] };
    try { s = JSON.parse(readFileSync(this.path, 'utf8')); } catch (e) {
      throw new Error(`Setup required: the relay state file ${this.path} can't be read (${(e as Error).message}); fix it, or delete it to start today's limits from zero`);
    }
    if (s.v !== 1) throw new Error(`Setup required: the relay state file ${this.path} has version ${s.v}, this relay reads version 1`);
    const out: string[] = [];
    if (s.sol && this.parts.sol.restore(s.sol, now)) out.push('sol');
    if (s.rent && this.parts.rent.restore(s.rent, now)) out.push('rent');
    if (s.quotas && this.parts.quotas.restore(s.quotas, now)) out.push('quotas');
    if (s.faucet && this.parts.faucet.restore(s.faucet, now)) out.push('faucet');
    return (this.restored = out);
  }
  save(now = Date.now()) {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const body = { v: 1, savedAt: new Date(now).toISOString(), sol: this.parts.sol.snapshot(), rent: this.parts.rent.snapshot(now), quotas: this.parts.quotas.snapshot(now), faucet: this.parts.faucet.snapshot(now) };
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(body), { mode: 0o600 });
    renameSync(tmp, this.path);
    this.savedAt = body.savedAt;
  }
  private schedule() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      try { this.save(); } catch (e) { console.error(`relay state: save failed (${(e as Error).message}); today's limits are only in memory until it works`); }
    }, this.delayMs);
    this.timer.unref?.();
  }
  /** Saves now if a save is pending (on shutdown). */
  flush() { if (this.timer) this.save(); }
  state() { return { file: this.path, restored: this.restored, savedAt: this.savedAt }; }
}

/** Remembers which players have passed the warm-up (an account is only ever older later), and asks `firstSeen` (the
 *  block time of the player account's first transaction, or null when it has none) for the rest. */
export class Warmup {
  private warm = new Set<string>();
  constructor(readonly minutes: number, private readonly firstSeen: (player: string) => Promise<number | null>) {}
  async require(players: string[], now = Date.now()) {
    for (const p of players) {
      if (this.minutes <= 0 || this.warm.has(p)) continue;
      const at = await this.firstSeen(p);
      if (at === null) throw new Refusal('set up your player first (squads, channels and tournaments come after your first game)', 403);
      const waitMs = at * 1000 + this.minutes * 60_000 - now;
      if (waitMs > 0) throw new Refusal(`new players can create squads, channels and tournaments ${Math.ceil(waitMs / 60_000)} min from now`, 429);
      this.warm.add(p);
      if (this.warm.size > 200_000) this.warm.clear();
    }
  }
}

// ---------------------------------------------------------------- alerts
const alerted = new Map<string, number>();
/** Sends an ops alert (once an hour per key) to the ClashyBot ops chat; logs "Setup required" when it can't. */
export async function alert(key: string, text: string, env = process.env): Promise<'sent' | 'setup-required' | 'muted' | 'failed'> {
  const now = Date.now();
  if (now - (alerted.get(key) ?? 0) < 3_600_000) return 'muted';
  alerted.set(key, now);
  const token = env.CLASHY_ALERT_TELEGRAM_TOKEN, chat = env.CLASHY_TG_OPS_CHAT;
  console.error(`ALERT ${key}: ${text}`);
  if (!token || !chat) {
    console.error('ALERT not delivered. Setup required: CLASHY_ALERT_TELEGRAM_TOKEN (an alert-only bot, not ClashyBot) and CLASHY_TG_OPS_CHAT');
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
