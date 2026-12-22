// The sponsor relay's guards (audit H-2 and the wallet-app sign-in): Sign In With Solana tokens checked with real
// ed25519 signatures, rent quotas per player and per IP, the client IP behind a proxy, the daily SOL budget, and the
// judge's PoC (six create_tournament in a row from one fresh wallet) replayed against the running relay.
// The SIWS, quota, IP and budget tests need no chain; the PoC test needs the local stack (bash scripts/localnet.sh).
// Run: npx tsx --test --test-concurrency=1 tests/relay.test.ts
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import nacl from 'tweetnacl';
import { ComputeBudgetProgram, Keypair, Transaction } from '@solana/web3.js';
import { MAX_CU_PRICE, RENT_QUOTA, Quotas, SPONSOR_ONLY, SolBudget, clientIp, quotaWallets, verifySiws, IP_NEW_WALLETS_PER_DAY } from '../scripts/relay-guard.ts';
import { BN, P, USDC, USDC_MINT, base, baseProgram, programFor, sponsor, usdcAta, usdcPlayer } from './common.ts';
import { authorize, server, vet } from '../scripts/sponsor.ts';

const b64url = (b: Uint8Array) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
/** A SIWS token exactly as the app builds it (wallet standard message text, app/src/chain/walletSiws.ts). */
function siws(kp: Keypair, o: { domain?: string; chain?: string; issued?: Date; ttlMs?: number; address?: string } = {}) {
  const issued = o.issued ?? new Date();
  const exp = new Date(issued.getTime() + (o.ttlMs ?? 24 * 3600_000));
  const text = `${o.domain ?? 'play.clashy.fun'} wants you to sign in with your Solana account:\n${o.address ?? kp.publicKey.toBase58()}\n\n`
    + 'Sign in to Clashy. This signs a message, not a transaction: it costs nothing.\n\n'
    + `URI: https://play.clashy.fun\nVersion: 1\nChain ID: ${o.chain ?? 'solana:devnet'}\nNonce: 0a1b2c3d4e5f60718293a4b5\n`
    + `Issued At: ${issued.toISOString()}\nExpiration Time: ${exp.toISOString()}`;
  const msg = Buffer.from(text, 'utf8');
  return `siws.${b64url(msg)}.${b64url(nacl.sign.detached(msg, kp.secretKey))}`;
}
const rules = { domain: 'play.clashy.fun', chainId: 'solana:devnet' };

describe('relay sign-in: Sign In With Solana tokens', () => {
  test('a wallet-signed token is accepted and names its wallet', () => {
    const kp = Keypair.generate();
    assert.equal(verifySiws(siws(kp), rules).address, kp.publicKey.toBase58());
  });

  test('refused: another domain, another chain, stale, from the future, expired, over 24 h, a forged or swapped signature', () => {
    const kp = Keypair.generate();
    const now = Date.now();
    assert.throws(() => verifySiws(siws(kp, { domain: 'evil.example' }), rules), /not play\.clashy\.fun/);
    assert.throws(() => verifySiws(siws(kp, { chain: 'solana:mainnet' }), rules), /this relay is solana:devnet/);
    assert.throws(() => verifySiws(siws(kp, { issued: new Date(now - 25 * 3600_000) }), rules), /stale/);
    assert.throws(() => verifySiws(siws(kp, { issued: new Date(now + 20 * 60_000) }), rules), /future/);
    assert.throws(() => verifySiws(siws(kp, { issued: new Date(now - 2 * 3600_000), ttlMs: 3600_000 }), rules), /expired/);
    assert.throws(() => verifySiws(siws(kp, { ttlMs: 30 * 24 * 3600_000 }), rules), /at most 24 h/);
    // signed by one key, claiming another address
    assert.throws(() => verifySiws(siws(kp, { address: Keypair.generate().publicKey.toBase58() }), rules), /does not verify/);
    // a valid message with a signature over different bytes
    const [, msg] = siws(kp).split('.');
    assert.throws(() => verifySiws(`siws.${msg}.${b64url(nacl.sign.detached(Buffer.from('other'), kp.secretKey))}`, rules), /does not verify/);
    assert.throws(() => verifySiws('siws.abc', rules), /not a SIWS token/);
    assert.throws(() => verifySiws(`siws.${b64url(Buffer.from('hello'))}.${b64url(new Uint8Array(64))}`, rules), /not a Sign In With Solana message/);
  });

  test('a wallet sign-in covers its own transactions and its sponsor-only follow-ups, never another wallet, and faucet claims only for that wallet', async () => {
    const kp = Keypair.generate();
    const other = Keypair.generate().publicKey.toBase58();
    // the relay on the local stack runs as devnet-like (not mainnet), so its chain is solana:devnet
    assert.equal(await authorize(siws(kp), [kp.publicKey.toBase58()]), `siws:${kp.publicKey.toBase58()}`);
    await assert.rejects(authorize(siws(kp), [kp.publicKey.toBase58(), other]), /not the one that signed in/);
    // sponsor-only follow-ups (delegate_trade, open_private_picks) count against the signed-in wallet, as with Privy;
    // that they are on the wallet's own games is checked by bindSponsorOnly (the R4-4 tests below)
    assert.equal(await authorize(siws(kp), []), `siws:${kp.publicKey.toBase58()}`);
    await assert.rejects(authorize(siws(kp, { domain: 'clashy.fun.evil.example' }), [kp.publicKey.toBase58()]), (e: Error & { status?: number }) => e.status === 401);
  });
});

describe('relay round 4 (R4-4): sponsor-only steps, priority fee, new-wallet caps', () => {
  test('every sponsored instruction no player signs is bound to a game account of the signed-in player', () => {
    const idl = JSON.parse(readFileSync(new URL('../target/idl/clashy.json', import.meta.url), 'utf8')) as { instructions: { name: string; accounts: { name: string; signer?: boolean; accounts?: unknown[] }[] }[] };
    const relaySrc = readFileSync(new URL('../scripts/sponsor.ts', import.meta.url), 'utf8');
    const sponsored = new Set([...relaySrc.match(/const PLAYER_IXS = new Set\(\[([\s\S]*?)\]\);/)![1].matchAll(/'(\w+)'/g)].map((m) => m[1]));
    const slots = new Set(['payer', 'rent_payer', 'ticket_rent_payer', 'pool_rent_payer']);
    type A = { name: string; signer?: boolean; accounts?: A[] };
    const flat = (a: A[]): A[] => a.flatMap((x) => (x.accounts ? flat(x.accounts) : [x]));
    const unsigned = idl.instructions.filter((ix) => sponsored.has(ix.name) && !flat(ix.accounts as A[]).some((a) => a.signer && !slots.has(a.name))).map((ix) => ix.name);
    assert.ok(unsigned.length >= 15, `found ${unsigned.length}`);
    assert.deepEqual(unsigned.filter((n) => !SPONSOR_ONLY[n]), [], 'sponsor-only instructions with no owner binding');
    for (const n of unsigned) assert.ok(flat(idl.instructions.find((i) => i.name === n)!.accounts as A[]).some((a) => a.name === SPONSOR_ONLY[n]!.account), `${n} names its ${SPONSOR_ONLY[n]!.account}`);
  });

  test('the relay pays at most a small fixed priority fee: a client asking for more is refused', async () => {
    const p = Keypair.generate();
    const init = await baseProgram.methods.initPlayer().accountsPartial({ owner: p.publicKey, payer: sponsor.publicKey }).instruction();
    const tx = (price: bigint) => {
      const t = new Transaction().add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: price }), init);
      t.feePayer = sponsor.publicKey;
      return t;
    };
    assert.ok(MAX_CU_PRICE <= 1_000n, 'at most 1,000 micro-lamports a unit (round 3 allowed 100,000: 145,000 lamports in PoC-R)');
    assert.deepEqual(vet(tx(MAX_CU_PRICE), 'base'), [p.publicKey.toBase58()]);
    assert.throws(() => vet(tx(MAX_CU_PRICE + 1n), 'base'), /compute budget/);
    assert.throws(() => vet(tx(100_000n), 'base'), /compute budget/, "PoC-R's price");
  });

  test('a sponsor-only step counts the signed-in wallet against the per-IP new-wallet cap', () => {
    const q = new Quotas();
    const now = Date.UTC(2026, 11, 10, 12);
    // PoC-R rotated throwaway SIWS keys: each one is now a new wallet from that IP
    for (let i = 0; i < IP_NEW_WALLETS_PER_DAY; i++) q.take(`siws:k${i}`, '198.51.100.7', ['close_vote_lock'], quotaWallets(`siws:k${i}`, []), now);
    assert.throws(() => q.take('siws:one-more', '198.51.100.7', ['close_vote_lock'], quotaWallets('siws:one-more', []), now), /too many new wallets/);
    assert.deepEqual(quotaWallets('siws:abc', []), ['abc']);
    assert.deepEqual(quotaWallets('did:privy:x', []), ['did:privy:x']);
    assert.deepEqual(quotaWallets('siws:abc', ['abc']), ['abc']);
    assert.deepEqual(quotaWallets(null, []), []);
  });
});

describe('relay quotas (audit H-2)', () => {
  test('every sponsored instruction that makes the sponsor pay rent has a daily cap', () => {
    // read the program: any Accounts struct with `init` / `init_if_needed` behind a sponsored instruction must be capped
    const src = readFileSync(new URL('../programs/clashy/src/lib.rs', import.meta.url), 'utf8');
    const relaySrc = readFileSync(new URL('../scripts/sponsor.ts', import.meta.url), 'utf8');
    const sponsored = new Set([...relaySrc.match(/const PLAYER_IXS = new Set\(\[([\s\S]*?)\]\);/)![1].matchAll(/'(\w+)'/g)].map((m) => m[1]));
    const missing: string[] = [];
    for (const m of src.matchAll(/pub fn (\w+)(?:<[^>]*>)?\(\s*ctx: Context<(?:'\w+,\s*)*(\w+)(?:<[^>]*>)?>/g)) {
      const [, ix, st] = m;
      const body = src.match(new RegExp(`pub struct ${st}<'info> \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';
      if (sponsored.has(ix) && /\binit\b|init_if_needed/.test(body) && RENT_QUOTA[ix] === undefined) missing.push(ix);
    }
    assert.deepEqual(missing, [], `sponsored instructions that create accounts with no daily cap: ${missing.join(', ')}`);
  });

  test('a transaction refused in simulation gives its quota back; the give never goes below zero or touches other wallets', () => {
    const q = new Quotas(); const t = Date.now(); const n = RENT_QUOTA.create_tournament;
    const full = (who: string) => { try { q.take(who, '9.9.9.9', ['create_tournament'], [who], t); return false; } catch { return true; } };
    for (let i = 0; i < n; i++) assert.equal(full('gw1'), false);
    assert.equal(full('gw1'), true, 'the daily cap holds');
    q.give('gw1', '9.9.9.9', ['create_tournament'], t);
    assert.equal(full('gw1'), false, 'one more after a give');
    assert.equal(full('gw1'), true, 'and only one');
    for (let i = 0; i < 5; i++) q.give('gw2', '9.9.9.8', ['create_tournament'], t);
    for (let i = 0; i < n; i++) assert.equal(full('gw2'), false);
    assert.equal(full('gw2'), true, 'gives with nothing taken do not add quota');
  });

  test('caps per player, per IP and on new wallets from one IP', () => {
    const q = new Quotas();
    const t0 = Date.UTC(2026, 11, 9, 12);
    for (let i = 0; i < RENT_QUOTA.create_tournament; i++) q.take('w1', '1.2.3.4', ['create_tournament'], ['w1'], t0 + i);
    assert.throws(() => q.take('w1', '1.2.3.4', ['create_tournament'], ['w1'], t0 + 10), /daily limit reached for create tournament/);
    q.take('w1', '1.2.3.4', ['create_tournament'], ['w1'], t0 + 86_400_000); // a new UTC day
    // a Sybil farm: many fresh wallets from one IP
    const ip = '5.6.7.8';
    for (let i = 0; i < IP_NEW_WALLETS_PER_DAY; i++) q.take(`s${i}`, ip, ['init_player'], [`s${i}`], t0);
    assert.throws(() => q.take('s-more', ip, ['init_player'], ['s-more'], t0), /too many new wallets/);
    // instructions that create nothing are not counted
    q.take('w2', '9.9.9.9', ['check_duel', 'post'], ['w2'], t0);
  });

  test('behind the proxy the client IP is the last X-Forwarded-For hop, never a client-written first one', () => {
    assert.equal(clientIp('10.0.0.2', '6.6.6.6, 203.0.113.7', true), '203.0.113.7');
    assert.equal(clientIp('10.0.0.2', '6.6.6.6, 203.0.113.7', false), '10.0.0.2', 'without CLASHY_TRUST_PROXY the header is ignored');
    assert.equal(clientIp('10.0.0.2', undefined, true), '10.0.0.2');
  });

  test('the daily SOL budget stops paying when spent, and the reserve is never touched', async () => {
    // the balance function is the relay's own source of truth (getBalance); here it replays a day of spending
    let lamports = 3e9;
    const stops: string[] = [];
    const b = new SolBudget(1e9, 0.5e9, async () => lamports, (why) => stops.push(why));
    const t0 = Date.UTC(2026, 11, 9, 0, 1);
    await b.check(t0);
    lamports = 2.2e9; b.touch();
    await b.check(t0 + 60_000); // 0.8 SOL spent: fine
    lamports = 1.9e9; b.touch();
    await assert.rejects(b.check(t0 + 120_000), /paused for today/);
    lamports = 0.4e9; b.touch();
    await assert.rejects(b.check(t0 + 86_400_000), /reserve/, 'next day, but under the reserve');
    assert.equal(stops.length, 2);
  });
});

describe("the judge's relay PoC, replayed against the running relay", () => {
  let url = '';
  before(async () => {
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => { server.close(); });

  test('six create_tournament from one fresh wallet: the chain refuses each in simulation (no profile), so the relay pays for none of them', async (ctx) => {
    if (!(await base.getAccountInfo(P.config).catch(() => null))) return ctx.skip('needs the local stack (bash scripts/localnet.sh)');
    const info = await (await fetch(`${url}/info`)).json();
    if (info.authRequired) return ctx.skip('this relay requires sign-in; the quota unit test covers the caps');
    const p = Keypair.generate();
    const statuses: number[] = [];
    const before = await base.getBalance(sponsor.publicKey);
    for (let i = 0; i < 6; i++) {
      const nonce = Date.now() + i;
      const tour = P.tour(p.publicKey, nonce);
      const ix = await baseProgram.methods.createTournament(new BN(nonce), new BN(2_000_000), 3, 255, 1, 3, 10)
        .accountsPartial({ creator: p.publicKey, payer: sponsor.publicKey, tournament: tour, vault: P.vault(tour), usdcMint: USDC_MINT }).instruction();
      const t = new Transaction().add(ix);
      t.feePayer = sponsor.publicKey;
      t.recentBlockhash = (await base.getLatestBlockhash()).blockhash;
      t.partialSign(p);
      assert.deepEqual(vet(t, 'base'), [p.publicKey.toBase58()]);
      const r = await fetch(`${url}/relay`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tx: t.serialize({ requireAllSignatures: false }).toString('base64') }) });
      statuses.push(r.status);
      assert.equal(await base.getAccountInfo(tour), null, 'no Royale was created (the creator has no profile)');
    }
    assert.deepEqual(statuses, [422, 422, 422, 422, 422, 422], 'refused in simulation, never sent');
    assert.equal(await base.getBalance(sponsor.publicKey), before, 'the sponsor paid nothing: no fee and no rent');
    console.log(`  relay PoC: statuses ${statuses.join(' ')} (422 = refused on chain: no profile; 429 = refused by the relay's daily cap)`);
  });

  test("the judge's PoC-R: a throwaway SIWS key can't make the sponsor close a stranger's vote lock (403); its owner's sign-in can", async (ctx) => {
    if (!(await base.getAccountInfo(P.config).catch(() => null))) return ctx.skip('needs the local stack (bash scripts/localnet.sh)');
    // a real vote lock: V founds a squad, deposits, proposes and votes (the lock runs until the vote is over)
    const v = await usdcPlayer(5 * USDC);
    const pay = { payer: sponsor.publicKey };
    await programFor(v).methods.initPlayer().accountsPartial({ owner: v.publicKey, ...pay }).rpc();
    const name = `r44_${v.publicKey.toBase58().slice(0, 10).toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
    await programFor(v).methods.createProfile(name, 0).accountsPartial({ owner: v.publicKey, ...pay, handle: P.handle(name) }).rpc();
    const clan = P.clan(name);
    await programFor(v).methods.createClan(name, 0).accountsPartial({ founder: v.publicKey, ...pay, clan, chest: P.chest(clan), member: P.member(clan, v.publicKey), usdcMint: USDC_MINT }).rpc();
    await programFor(v).methods.depositChest(new BN(USDC)).accountsPartial({ wallet: v.publicKey, clan, member: P.member(clan, v.publicKey), chest: P.chest(clan), walletUsdc: usdcAta(v.publicKey) }).rpc();
    const prop = P.proposal(clan, 0);
    await programFor(v).methods.propose(0, 1, 2, 1_000, new BN(30)).accountsPartial({ wallet: v.publicKey, ...pay, clan, member: P.member(clan, v.publicKey), proposal: prop }).rpc();
    await programFor(v).methods.vote(true).accountsPartial({ wallet: v.publicKey, ...pay, clan, member: P.member(clan, v.publicKey), proposal: prop, vote: P.vote(prop, v.publicKey) }).rpc();
    const lock = P.voteLock(clan, v.publicKey);
    assert.ok(await baseProgram.account.voteLock.fetch(lock));
    const closeTx = async (price?: bigint) => {
      const t = new Transaction();
      if (price !== undefined) t.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: price }));
      t.add(await baseProgram.methods.closeVoteLock().accountsPartial({ voteLock: lock, rentPayer: sponsor.publicKey }).instruction());
      t.feePayer = sponsor.publicKey;
      t.recentBlockhash = (await base.getLatestBlockhash()).blockhash;
      return t.serialize({ requireAllSignatures: false }).toString('base64');
    };
    const send = async (tx: string, token: string) => fetch(`${url}/relay`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ tx }) });
    // PoC-R exactly: a key that never touched Clashy, its fresh SIWS token, a stranger's close_vote_lock at 100,000 µlamports/CU
    const stranger = Keypair.generate();
    const poc = await send(await closeTx(100_000n), siws(stranger));
    assert.equal(poc.status, 400);
    assert.match((await poc.json()).error, /compute budget/);
    // at the default price it is still not theirs
    const r = await send(await closeTx(), siws(stranger));
    assert.equal(r.status, 403);
    assert.match((await r.json()).error, /close_vote_lock: this vote lock is not yours/);
    assert.ok(await base.getAccountInfo(lock), 'the lock is still there');
    // V's own sign-in passes the relay (the program then decides: the lock runs until the vote is over)
    const own = await send(await closeTx(), siws(v));
    const body = await own.json();
    assert.notEqual(own.status, 403, JSON.stringify(body));
    assert.doesNotMatch(String(body.error ?? ''), /not yours/);
    console.log(`  PoC-R: stranger at 100,000 µlamports → 400 (compute budget), stranger at the default → 403, owner → ${own.status}${body.error ? ` (${String(body.error).slice(0, 60)})` : ''}`);
  });

  test('health: GET and HEAD /health and HEAD /info answer', async () => {
    const h = await fetch(`${url}/health`);
    const j = await h.json();
    assert.ok(h.status === 200 || h.status === 503);
    assert.equal(j.service, 'clashy-relay');
    assert.equal(typeof j.sponsorSol, 'number');
    // the commit the image was built from (null outside an image), whether X-Forwarded-For is trusted, and where the
    // day's counters are saved (in memory on the local stack)
    assert.equal(j.commit, process.env.CLASHY_GIT_SHA || null);
    assert.equal(j.trustProxy, process.env.CLASHY_TRUST_PROXY === '1');
    assert.deepEqual(Object.keys(j.limits).sort(), ['file', 'restored', 'savedAt']);
    assert.equal((await fetch(`${url}/health`, { method: 'HEAD' })).status, h.status);
    assert.equal((await fetch(`${url}/info`, { method: 'HEAD' })).status, 200);
  });
});
