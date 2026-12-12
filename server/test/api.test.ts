// End to end against a real server process: wallets sign in with real ed25519 signatures over a sign-in transaction,
// then follow, request, accept, message and read. Nothing is mocked. Run: npm test (in server/).
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { b58decode, b58encode } from '../src/b58.ts';

const PORT = 18791 + Math.floor(Math.random() * 500);
const URL_ = `http://127.0.0.1:${PORT}`;
const INDEXER = 'i'.repeat(48);
const OPS = 'o'.repeat(48);
/** NFT pictures are checked on a real network: Solana devnet unless TEST_RPC says otherwise. */
const RPC = process.env.TEST_RPC ?? 'https://api.devnet.solana.com';
/** A real devnet NFT (a programmable NFT, "Animetardio #57") that none of the test wallets holds. */
const DEVNET_NFT = '14TaqRMuUYpUBhTBwXomMy7FHdyNANqv3i2T3W8DJwDz';
let proc: ChildProcess;
let dir: string;

type W = { addr: string; key: KeyObject; token?: string };
function wallet(): W {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return { addr: b58encode(raw), key: privateKey };
}
const cu16 = (n: number) => (n < 0x80 ? [n] : [(n & 0x7f) | 0x80, n >> 7]);
/** The sign-in transaction the app signs: a Memo with the text, the payer as signer, an all-zero blockhash. */
function signInTx(w: W, text: string, opts: { blockhash?: number } = {}) {
  const memo = b58decode('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
  const data = new TextEncoder().encode(text);
  const msg = Buffer.from([
    1, 0, 1, ...cu16(2), ...b58decode(w.addr), ...memo, ...new Array(32).fill(opts.blockhash ?? 0),
    ...cu16(1), 1, ...cu16(1), 0, ...cu16(data.length), ...data,
  ]);
  const sig = sign(null, msg, w.key);
  return Buffer.concat([Buffer.from(cu16(1)), sig, msg]).toString('base64');
}
async function call(method: string, path: string, w?: W, body?: unknown) {
  const r = await fetch(URL_ + path, { method, headers: { 'content-type': 'application/json', ...(w?.token ? { authorization: `Bearer ${w.token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: (await r.json()) as Record<string, any> };
}
async function signIn(w: W, tamper?: 'other' | 'sendable' | 'text') {
  const c = await call('POST', '/v1/auth/challenge', undefined, { wallet: w.addr });
  assert.equal(c.status, 200);
  const signer = tamper === 'other' ? { ...wallet(), addr: w.addr } : w;
  const tx = signInTx(signer, tamper === 'text' ? 'Sign in to something else' : c.json.message, { blockhash: tamper === 'sendable' ? 7 : 0 });
  return call('POST', '/v1/auth/verify', undefined, { nonce: c.json.nonce, tx });
}

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'clashy-social-'));
  proc = spawn(process.execPath, ['src/index.ts'], { env: { ...process.env, PORT: String(PORT), CLASHY_GIT_SHA: 'abc1234', CLASHY_DATA: dir, CLASHY_ENV: 'local', COINGECKO_API_KEY: '', COINGECKO_PLAN: 'demo', CLASHY_INDEXER_SECRET: INDEXER, CLASHY_OPS_TOKEN: OPS, CLASHY_RPC: RPC, ...(process.env.TEST_DATABASE_URL ? { CLASHY_DATABASE_URL: process.env.TEST_DATABASE_URL } : {}) }, stdio: 'pipe' });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(URL_ + '/health')).ok) return; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});
after(() => { proc.kill(); rmSync(dir, { recursive: true, force: true }); });


const ann = wallet(), bo = wallet(), cy = wallet();

test('sign-in accepts the wallet’s own signature and refuses forgeries', async () => {
  // /health names the commit the build came from
  assert.equal((await call('GET', '/health')).json.commit, 'abc1234');
  for (const [tamper, status] of [['other', 401], ['sendable', 400], ['text', 400]] as const) {
    const r = await signIn(ann, tamper);
    assert.equal(r.status, status, `${tamper}: ${JSON.stringify(r.json)}`);
  }
  for (const w of [ann, bo, cy]) {
    const r = await signIn(w);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    w.token = r.json.token;
  }
  // a nonce works once
  const c = await call('POST', '/v1/auth/challenge', undefined, { wallet: bo.addr });
  const tx = signInTx(bo, c.json.message);
  assert.equal((await call('POST', '/v1/auth/verify', undefined, { nonce: c.json.nonce, tx })).status, 200);
  assert.equal((await call('POST', '/v1/auth/verify', undefined, { nonce: c.json.nonce, tx })).status, 401);
  // a forged token is just signed out
  assert.equal((await call('GET', '/v1/inbox', { ...ann, token: ann.token!.slice(0, -2) + 'AA' })).status, 401);
});

test('public follow is instant; a private account gets a request it can accept', async () => {
  assert.equal((await call('POST', `/v1/follow/${bo.addr}`, ann)).json.follow, 'accepted');
  assert.equal((await call('PUT', '/v1/me/profile', cy, { bio: 'perps only', private: true })).status, 200);
  assert.equal((await call('POST', `/v1/follow/${cy.addr}`, ann)).json.follow, 'pending');
  const inbox = (await call('GET', '/v1/inbox', cy)).json;
  assert.equal(inbox.followRequests.length, 1);
  assert.equal(inbox.followRequests[0].who, ann.addr);
  assert.equal((await call('POST', `/v1/requests/${ann.addr}/accept`, cy)).status, 200);
  const prof = (await call('GET', `/v1/profile/${cy.addr}`, ann)).json;
  assert.equal(prof.followers, 1);
  assert.equal(prof.bio, 'perps only');
  assert.equal(prof.you.follow, 'accepted');
  const annNotes = (await call('GET', '/v1/inbox', ann)).json.notifications;
  assert.ok(annNotes.some((n: { kind: string; actor: string }) => n.kind === 'follow_accept' && n.actor === cy.addr));
  assert.equal((await call('PUT', '/v1/me/profile', cy, { link: 'javascript:alert(1)' })).status, 400);
  assert.equal((await call('POST', `/v1/follow/${ann.addr}`, ann)).status, 400);
});

test('18+ confirmation: only the signed-in wallet writes and reads its own; versions are checked; never on the public profile', async () => {
  assert.equal((await call('PUT', '/v1/me/attest', undefined, { version: 'age18-money-v1' })).status, 401);
  assert.equal((await call('GET', '/v1/me/attest', bo)).json.age18, null);
  assert.equal((await call('PUT', '/v1/me/attest', bo, { version: 'age13' })).status, 400);
  const put = await call('PUT', '/v1/me/attest', bo, { version: 'age18-money-v1' });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  const got = (await call('GET', '/v1/me/attest', bo)).json.age18;
  assert.equal(got.version, 'age18-money-v1');
  assert.ok(Math.abs(got.at - Date.now()) < 60_000);
  assert.equal((await call('GET', '/v1/me/attest', cy)).json.age18, null, "another wallet doesn't see it");
  assert.equal('age18' in (await call('GET', `/v1/profile/${bo.addr}`, ann)).json, false);
});

test('messages: requests until you reply, unread counts and read receipts', async () => {
  assert.equal((await call('GET', `/v1/dm/${bo.addr}`, cy)).json.request, false, 'an empty thread you open is not a request');
  const sent = await call('POST', `/v1/dm/${bo.addr}`, cy, { body: 'gm, want a 5 USDC clash?' });
  assert.equal(sent.status, 200);
  let inbox = (await call('GET', '/v1/inbox', bo)).json;
  assert.equal(inbox.counts.messageRequests, 1, 'bo does not follow cy: a request');
  assert.equal((await call('GET', `/v1/dm/${cy.addr}`, bo)).json.request, true, 'bo sees the thread as a request');
  assert.equal((await call('GET', `/v1/dm/${bo.addr}`, cy)).json.request, false, 'the sender never sees their own thread as a request');
  await call('POST', `/v1/dm/${cy.addr}`, bo, { body: 'you are on' });
  inbox = (await call('GET', '/v1/inbox', bo)).json;
  assert.equal(inbox.counts.messageRequests, 0, 'replying accepts it');
  const cyInbox = (await call('GET', '/v1/inbox', cy)).json;
  assert.equal(cyInbox.threads[0].unread, 1);
  const t = (await call('GET', `/v1/dm/${bo.addr}`, cy)).json;
  assert.deepEqual(t.messages.map((x: { body: string }) => x.body), ['gm, want a 5 USDC clash?', 'you are on']);
  await call('POST', `/v1/dm/${bo.addr}/read`, cy, { id: t.messages[1].id });
  assert.equal((await call('GET', '/v1/inbox', cy)).json.threads[0].unread, 0);
  assert.equal((await call('GET', `/v1/dm/${cy.addr}`, bo)).json.theirRead, t.messages[1].id, 'bo sees it was read');
  assert.equal((await call('POST', `/v1/dm/${bo.addr}`, cy, { body: '   ' })).status, 400);
  assert.equal((await call('GET', `/v1/dm/${bo.addr}`)).status, 401);
});

test('archive: only the indexer writes; posts are public; squad history is for members only', async () => {
  const clan = wallet().addr, refkey = wallet().addr;
  const seq = 1_000_000 + Math.floor(Math.random() * 1e6);
  const batch = {
    posts: [{ seq, author: ann.addr, ts: 1795000000, kind: 4, refkey, replyTo: null, text: 'SOL to 80', likes: 2, replies: 0 }],
    chat: [{ clan, ch: 0, i: 7, author: bo.addr, ts: 1795000001, kind: 0, refkey, text: 'gm squad' }],
    members: [{ clan, wallets: [bo.addr] }],
  };
  const post = (h: Record<string, string>, b: unknown) => fetch(URL_ + '/internal/archive', { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(b) });
  assert.equal((await post({}, batch)).status, 401);
  assert.equal((await post({ 'x-clashy-indexer': 'i'.repeat(47) + 'j' }, batch)).status, 401);
  assert.equal((await post({ 'x-clashy-indexer': INDEXER }, { posts: [{ ...batch.posts[0], author: 'not-a-wallet' }] })).status, 400);
  assert.equal((await post({ 'x-clashy-indexer': INDEXER }, batch)).status, 200);
  assert.equal((await post({ 'x-clashy-indexer': INDEXER }, { posts: [{ ...batch.posts[0], likes: 5 }] })).status, 200, 'likes update in place');
  const one = (await call('GET', `/v1/posts/${seq}`)).json;
  assert.equal(one.text, 'SOL to 80'); assert.equal(one.likes, 5); assert.equal(one.replyTo, null);
  const mine = (await call('GET', `/v1/posts?author=${ann.addr}`)).json.posts;
  assert.ok(mine.some((x: { seq: number }) => x.seq === seq));
  assert.equal((await call('GET', `/v1/chat/${clan}/0`, bo)).json.messages[0].text, 'gm squad');
  assert.equal((await call('GET', `/v1/chat/${clan}/0`, ann)).status, 403, 'not a member');
  assert.equal((await call('GET', `/v1/chat/${clan}/0`)).status, 401);
  assert.equal((await call('GET', '/v1/posts/999999999999')).status, 404);
});

test('waitlist: join, referral moves the referrer up, no emails leak, per-network cap', async () => {
  const a = await call('POST', '/v1/waitlist', undefined, { email: 'First@Example.com' });
  assert.equal(a.status, 200);
  assert.match(a.json.code, /^[a-z2-9]{8}$/);
  assert.equal(a.json.email, 'fi***@example.com', 'only a masked email comes back');
  const again = await call('POST', '/v1/waitlist', undefined, { email: 'first@example.com ' });
  assert.equal(again.json.already, true);
  assert.equal(again.json.code, a.json.code, 'the same email gets the same place, not a second entry');
  assert.equal((await call('POST', '/v1/waitlist', undefined, { email: 'nope' })).status, 400);
  const b = await call('POST', '/v1/waitlist', undefined, { email: 'second@example.com' });
  const c = await call('POST', '/v1/waitlist', undefined, { email: 'third@example.com', ref: b.json.code });
  assert.equal(c.status, 200);
  const bAfter = await call('GET', `/v1/waitlist/${b.json.code}`);
  assert.equal(bAfter.json.referrals, 1);
  assert.equal(bAfter.json.place, 1, 'one referral (25 places) moves #2 ahead of #1');
  assert.equal((await call('GET', `/v1/waitlist/${a.json.code}`)).json.place, 2);
  assert.equal((await call('GET', '/v1/waitlist/stats')).json.total, 3);
  assert.equal((await call('GET', '/v1/waitlist/zzzzzzzz')).status, 404);
  await call('POST', '/v1/waitlist', undefined, { email: 'fourth@example.com' });
  await call('POST', '/v1/waitlist', undefined, { email: 'fifth@example.com' });
  assert.equal((await call('POST', '/v1/waitlist', undefined, { email: 'sixth@example.com' })).status, 429, 'five sign-ups per network per day');
});

// The test server asks for the Demo plan without a key: a half-configured plan fails loudly instead of going keyless.
const demoSetup = 'Setup required: COINGECKO_API_KEY for COINGECKO_PLAN=demo';
test('game proxy reports missing setup over HTTP', async () => {
  for (const resource of ['quotes', 'featured', 'pools', 'status']) {
    const response = await fetch(URL_ + '/v1/coingecko/' + resource);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: demoSetup });
  }
});

test('Expo data client surfaces the real proxy setup response', async () => {
  process.env.EXPO_PUBLIC_CLASHY_SOCIAL = URL_;
  const { getGameQuotes, getFeatured, getSolanaPools } = await import('../../app/src/data/coingecko.ts');
  for (const read of [getGameQuotes, getFeatured, getSolanaPools]) {
    await assert.rejects(read(), { message: demoSetup });
  }
});

test('leaderboard: an empty day, and only a committed call memo can be submitted (real devnet reads)', async () => {
  const today = await fetch(URL_ + '/v1/leaderboard/today');
  assert.equal(today.status, 200);
  const body = await today.json();
  assert.equal(body.day, new Date().toISOString().slice(0, 10));
  assert.deepEqual(body.rows, []);
  const post = (signature: string) => fetch(URL_ + '/v1/leaderboard/rounds', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signature }) });
  assert.equal((await post('nope')).status, 400);
  // a real round RESULT receipt from Dec 7 (README): written after the round, so it is not a call and can't rank
  const receipt = await post('4JHKSSJoCbKzyEdQRPDwFZjJozTyV5PkN7RVqE1CXEbDnMH9E4GVhV9zvgVUWx36ZuGVFcQC3PSsoPRun8G9tTwH');
  assert.equal(receipt.status, 400);
  assert.match((await receipt.json()).error, /Not a Clashy call memo/);
});

test('NFT picture: refuses a mint the wallet does not hold, and drops one it no longer holds', async () => {
  const r = await call('PUT', '/v1/me/pfp', ann, { mint: DEVNET_NFT });
  assert.equal(r.status, 403, JSON.stringify(r.json));
  assert.match(r.json.error, /doesn't hold that NFT/);
  assert.deepEqual((await call('GET', `/v1/pfp?owners=${ann.addr}`)).json.pfps, {}, 'nothing was saved');
  assert.equal((await call('GET', `/v1/profile/${ann.addr}`)).json.pfp, null);
  assert.equal((await call('PUT', '/v1/me/pfp', ann, { mint: 'not-a-mint' })).status, 400);
  assert.equal((await call('PUT', '/v1/me/pfp', undefined, { mint: DEVNET_NFT })).status, 401, 'signed in only');
  assert.equal((await call('PUT', '/v1/me/pfp', ann, { mint: null })).json.pfp, null, 'clearing always works');
  assert.equal((await call('GET', '/v1/pfp?owners=bad')).status, 400);
  // the lazy re-check: a saved picture whose last check is old is checked again on read, and dropped if not held
  if (process.env.TEST_DATABASE_URL) return;
  const db = new DatabaseSync(join(dir, 'social.db'));
  db.prepare('INSERT INTO pfps (owner, mint, name, image, checked_at, updated_at) VALUES (?, ?, ?, ?, 0, 0)').run(cy.addr, DEVNET_NFT, 'Animetardio #57', 'https://example.com/57.png');
  assert.deepEqual((await call('GET', `/v1/pfp?owners=${cy.addr},${bo.addr}`)).json.pfps, {}, 'cy never held it: dropped on read');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM pfps WHERE owner = ?').get(cy.addr) as { n: number }).n, 0);
  db.close();
});

test('growth: sponsor/creator/press interest is validated, capped per network, and readable only by the founders', async () => {
  assert.equal((await call('POST', '/v1/interest', undefined, { kind: 'casino', org: 'x', contact: 'y' })).status, 400);
  assert.equal((await call('POST', '/v1/interest', undefined, { kind: 'sponsor', org: '', contact: 'y' })).status, 400);
  assert.equal((await call('POST', '/v1/interest', undefined, { kind: 'sponsor', org: 'x', contact: 'y'.repeat(201) })).status, 400);
  const ok = await call('POST', '/v1/interest', undefined, { kind: 'sponsor', org: 'Bonk squad', contact: '@bonk', size: '4k', message: 'Season in Feb' });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  for (let i = 0; i < 4; i++) assert.equal((await call('POST', '/v1/interest', undefined, { kind: 'creator', org: `c${i}`, contact: '@c' })).status, 200);
  assert.equal((await call('POST', '/v1/interest', undefined, { kind: 'press', org: 'p', contact: '@p' })).status, 429, 'sixth from one network today');
  assert.equal((await fetch(URL_ + '/v1/ops/interest')).status, 401);
  assert.equal((await fetch(URL_ + '/v1/ops/interest', { headers: { 'x-clashy-ops': 'o'.repeat(47) + 'x' } })).status, 401);
  const list = await (await fetch(URL_ + '/v1/ops/interest', { headers: { 'x-clashy-ops': OPS } })).json() as { interest: { kind: string; org: string; contact: string }[] };
  assert.equal(list.interest.length, 5);
  assert.deepEqual([list.interest.at(-1)!.kind, list.interest.at(-1)!.org, list.interest.at(-1)!.contact], ['sponsor', 'Bonk squad', '@bonk']);
});

test('growth: events are validated, a wallet is taken only from a signed-in token, and the scorecard counts players and invites', async () => {
  assert.equal((await call('POST', '/v1/events', undefined, { anon: 'short', name: 'visit' })).status, 400);
  assert.equal((await call('POST', '/v1/events', undefined, { anon: 'a'.repeat(20), name: 'bought_a_yacht' })).status, 400);
  const a = 'deviceaaaaaaaaaaaaaaaa', b = 'devicebbbbbbbbbbbbbbbb', d = 'devicedddddddddddddddd';
  for (const [anon, name, ref] of [[a, 'visit', null], [a, 'first_clash', null], [a, 'clash_done', null], [a, 'clash_done', null],
    [b, 'invite_open', 'ann_k'], [b, 'first_clash', null], [d, 'visit', null]] as const) {
    const r = await call('POST', '/v1/events', undefined, { anon, name, ...(ref ? { ref } : {}), wallet: bo.addr });
    assert.equal(r.status, 200, JSON.stringify(r.json));
  }
  assert.equal((await call('POST', '/v1/events', ann, { anon: a, name: 'signin' })).status, 200);
  const db = new DatabaseSync(join(dir, 'social.db'));
  const wallets = db.prepare('SELECT DISTINCT wallet FROM events WHERE wallet IS NOT NULL').all() as { wallet: string }[];
  db.close();
  assert.deepEqual(wallets.map((w) => w.wallet), [ann.addr], 'a wallet in the body is ignored; only the token sets it');
  const m = await (await fetch(URL_ + '/v1/ops/metrics', { headers: { 'x-clashy-ops': OPS } })).json() as Record<string, any>;
  assert.equal(m.players, 2, 'two devices finished a clash; the visitor who never played is not a player');
  assert.equal(m.weeklyActivePlayers, 2);
  assert.equal(m.invitedShare, 50);
  assert.deepEqual(m.topReferrers, [{ ref: 'ann_k', players: 1 }]);
  assert.equal(m.d1, null, 'no cohort is a day old yet');
  assert.equal(m.clashesPerActivePlayerDay, 1);
});
