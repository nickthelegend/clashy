// The crank's auto-abort (scripts/stuck-duels.ts; judge 3 round 4, N-L1): a matched duel that never reached the rollup
// refunds both stakes once its setup window has passed, a duel on the rollup is left to the keeper, and the scan asks
// the RPC only for MATCHED and ROLLED duels (a memcmp filter on the status byte).
//   - No chain: the filter's offset is where the IDL puts `status`, and the window rule matches abort_duel's.
//   - Local stack (bash scripts/localnet.sh): a real matched duel is refunded by abortStuckDuels signed with the crank
//     key, after the program's real 10-minute setup window (this test waits it out, about 11 minutes); an open duel and
//     a delegated one are not picked.
// Run: npx tsx --test --test-concurrency=1 tests/crank-abort.test.ts
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import * as anchor from '@coral-xyz/anchor';
import bs58 from 'bs58';
import {
  BN, Keypair, LOCAL_ER_VALIDATOR, P, PublicKey, USDC, USDC_MINT, authority, base, baseProgram, crank as crankKey, ensureSetup, er,
  programFor, randomSeed, sha256, sleep, sponsor, tokenBalance, until, usdcAta, usdcOf, usdcPlayer,
} from './common.ts';
import {
  D_MATCHED, D_ROLLED, DUEL_REVEAL_SECS, DUEL_SETUP_SECS, DUEL_STATUS_OFFSET, abandonStuckDuels, abandonable, abortStuckDuels, abortable, duelExpired, duelStatusFilter, lobbyStale, refundExpiredGames, settleHomeGames, TOUR_LOBBY_SECS, stuckDuels,
  TOUR_STATUS_OFFSET, T_FINISHED, tourStatusFilter, D_FINISHED,
} from '../scripts/stuck-duels.ts';

/** An all-zero value of an IDL type (enough for the Duel account's fields). */
type IdlType = string | { array: [IdlType, number] };
const zero = (t: IdlType): unknown => typeof t === 'string'
  ? (t === 'pubkey' ? PublicKey.default : t === 'bool' ? false : /^[ui](64|128)$/.test(t) ? new BN(0) : 0)
  : Array.from({ length: t.array[1] }, () => zero(t.array[0]));
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

describe('stuck-duel scan: filter and window (no chain)', () => {
  test('the memcmp offset is where the IDL lays out Duel.status, for every status the scan asks for', async () => {
    const duelType = baseProgram.idl.types!.find((t) => t.name === 'duel')!.type as { fields: { name: string; type: IdlType }[] };
    const blank = Object.fromEntries(duelType.fields.map((f) => [camel(f.name), zero(f.type)]));
    for (const status of [D_MATCHED, D_ROLLED, 0, 6]) {
      const buf = await baseProgram.coder.accounts.encode('duel', { ...blank, status, nonce: new BN(0xffffffff), stake: new BN(5 * USDC) });
      assert.equal(buf[DUEL_STATUS_OFFSET], status, `status byte at ${DUEL_STATUS_OFFSET}`);
      assert.deepEqual([...bs58.decode(duelStatusFilter(status).memcmp.bytes)], [status]);
      assert.equal(baseProgram.coder.accounts.decode('duel', buf).status, status);
    }
  });

  test('the same for Tournament.status', async () => {
    const type = baseProgram.idl.types!.find((t) => t.name === 'tournament')!.type as { fields: { name: string; type: IdlType }[] };
    const blank = Object.fromEntries(type.fields.map((f) => [camel(f.name), zero(f.type)]));
    const buf = await baseProgram.coder.accounts.encode('tournament', { ...blank, status: T_FINISHED });
    assert.equal(buf[TOUR_STATUS_OFFSET], T_FINISHED);
    assert.deepEqual([...bs58.decode(tourStatusFilter(T_FINISHED).memcmp.bytes)], [T_FINISHED]);
  });

  test('an unpaid finished game is settled on the second scan, not the first; one paid in between is forgotten', async () => {
    const [duel, paid, tour, a, b, c, rent, usdcMint, treasury] = Array.from({ length: 9 }, () => Keypair.generate().publicKey);
    const vault = (g: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from('vault'), g.toBuffer()], baseProgram.programId)[0];
    let duels = [duel!, paid!]; const sent: { what: string; x: Record<string, PublicKey>; rest?: { pubkey: PublicKey }[] }[] = []; const asked: unknown[] = [];
    const program = {
      programId: baseProgram.programId,
      account: {
        duel: { all: async (f: unknown) => { asked.push(f); return duels.map((publicKey) => ({ publicKey, account: { creator: a, joiner: b, rentPayer: rent } })); } },
        tournament: { all: async (f: unknown) => { asked.push(f); return [{ publicKey: tour, account: { players: [a, b, c, PublicKey.default], count: 3, rentPayer: rent } }]; } },
      },
      methods: {
        settleDuel: () => ({ accountsPartial: (x: Record<string, PublicKey>) => ({ rpc: async () => { sent.push({ what: 'duel', x }); return 'sig'; } }) }),
        settleTournament: () => ({ accountsPartial: (x: Record<string, PublicKey>) => ({ remainingAccounts: (rest: { pubkey: PublicKey }[]) => ({ rpc: async () => { sent.push({ what: 'tour', x, rest }); return 'sig'; } }) }) }),
      },
    } as unknown as typeof baseProgram;
    const seen = new Set<string>(); const cfg = { usdcMint: usdcMint!, treasury: treasury! };
    assert.deepEqual(await settleHomeGames(program, cfg, seen), []);
    assert.deepEqual(asked, [[duelStatusFilter(D_FINISHED)], [tourStatusFilter(T_FINISHED)]]);
    duels = [duel!]; // the other one's Magic Action landed
    assert.deepEqual((await settleHomeGames(program, cfg, seen)).map(String), [duel, tour].map(String));
    assert.deepEqual([...seen].sort(), [duel, tour].map(String).sort());
    assert.equal(sent.length, 2);
    assert.deepEqual([sent[0]!.x.vault, sent[0]!.x.rentPayer, sent[0]!.x.treasury].map(String), [vault(duel!), rent, treasury].map(String));
    assert.equal(sent[1]!.rest!.length, 3, 'one USDC account per player, in order, and none for empty seats');
  });

  test('expired challenges and stale Royale lobbies: every entry goes back; open ones still in time are left', async () => {
    const [old, open, stale, young, a, b, rent, me, usdcMint] = Array.from({ length: 9 }, () => Keypair.generate().publicKey); const now = 100_000;
    assert.equal(duelExpired({ status: 0, expiresAt: now - 60 }, now), false);
    assert.equal(duelExpired({ status: 0, expiresAt: now - 61 }, now), true);
    assert.equal(lobbyStale({ status: 0, createdAt: now - TOUR_LOBBY_SECS - 60 }, now), false);
    assert.equal(lobbyStale({ status: 0, createdAt: now - TOUR_LOBBY_SECS - 61 }, now), true);
    for (const s of [1, 2, 3, 4, 5, 6]) assert.equal(duelExpired({ status: s, expiresAt: 0 }, now) || lobbyStale({ status: s, createdAt: 0 }, now), false, `status ${s}`);
    const sent: { x: Record<string, PublicKey>; seats?: number }[] = [];
    const program = {
      programId: baseProgram.programId, provider: { publicKey: me },
      account: {
        duel: { all: async () => [{ publicKey: old, account: { status: 0, expiresAt: now - 500, creator: a, rentPayer: rent } }, { publicKey: open, account: { status: 0, expiresAt: now + 500, creator: a, rentPayer: rent } }] },
        tournament: { all: async () => [{ publicKey: stale, account: { status: 0, createdAt: 0, players: [a, b, PublicKey.default], count: 2, rentPayer: rent } }, { publicKey: young, account: { status: 0, createdAt: now - 10, players: [a], count: 1, rentPayer: rent } }] },
      },
      methods: {
        cancelDuel: () => ({ accountsPartial: (x: Record<string, PublicKey>) => ({ rpc: async () => { sent.push({ x }); return 'sig'; } }) }),
        cancelTournament: () => ({ accountsPartial: (x: Record<string, PublicKey>) => ({ remainingAccounts: (r: unknown[]) => ({ rpc: async () => { sent.push({ x, seats: r.length }); return 'sig'; } }) }) }),
      },
    } as unknown as typeof baseProgram;
    assert.deepEqual((await refundExpiredGames(program, { usdcMint: usdcMint! }, now)).map(String), [old, stale].map(String));
    assert.deepEqual(sent.map((s) => [String(s.x.signer), String(s.x.rentPayer), s.seats]), [[String(me), String(rent), undefined], [String(me), String(rent), 2]]);
  });

  test('the window: setup only, or setup plus reveal once both picks are in; only MATCHED and ROLLED', () => {
    const at = 1_000_000;
    const d = (status: number, picksCommitted = 0) => ({ status, matchedAt: at, picksCommitted });
    assert.equal(abortable(d(D_MATCHED), at + DUEL_SETUP_SECS), false);
    assert.equal(abortable(d(D_MATCHED), at + DUEL_SETUP_SECS + 6), true);
    assert.equal(abortable(d(D_ROLLED, 0b01), at + DUEL_SETUP_SECS + 6), true);
    assert.equal(abortable(d(D_ROLLED, 0b11), at + DUEL_SETUP_SECS + 6), false, 'both picks in: the reveal window first');
    assert.equal(abortable(d(D_ROLLED, 0b11), at + DUEL_SETUP_SECS + DUEL_REVEAL_SECS + 6), true);
    for (const s of [0, 3, 4, 5, 6]) assert.equal(abortable(d(s), at + 10 * DUEL_SETUP_SECS), false, `status ${s}`);
  });

  test('on the rollup: only a rolled duel, only once both windows are over', () => {
    const at = 1_000_000, over = at + DUEL_SETUP_SECS + DUEL_REVEAL_SECS;
    assert.equal(abandonable({ status: D_ROLLED, matchedAt: at }, over), false);
    assert.equal(abandonable({ status: D_ROLLED, matchedAt: at }, over + 6), true);
    for (const s of [0, 1, 3, 4, 5, 6]) assert.equal(abandonable({ status: s, matchedAt: at }, over + 6000), false, `status ${s}`);
  });

  test('a stuck private duel is sent home with its own two picks; one without picks there, and a fresh one, are left', async () => {
    const [k, home, fresh, a, b] = Array.from({ length: 5 }, () => Keypair.generate().publicKey);
    const pick = (d: PublicKey, w: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from('pick'), d.toBuffer(), w.toBuffer()], baseProgram.programId)[0];
    const row = (publicKey: PublicKey, matchedAt: number) => ({ publicKey, account: { status: D_ROLLED, matchedAt, creator: a, joiner: b } });
    const sent: Record<string, PublicKey>[] = []; let asked: unknown;
    const rollup = {
      programId: baseProgram.programId,
      account: { duel: { all: async (f: unknown) => { asked = f; return [row(k!, 1000), row(home!, 1000), row(fresh!, 9_500)]; } } },
      provider: { connection: { getMultipleAccountsInfo: async (ks: PublicKey[]) => ks.map((x) => (x.equals(pick(home!, a!)) || x.equals(pick(home!, b!)) ? null : {})) } },
      methods: { abandonPrivateDuel: () => ({ accountsPartial: (x: Record<string, PublicKey>) => { sent.push(x); return {}; } }) },
    } as unknown as typeof baseProgram;
    const done = await abandonStuckDuels(rollup, async () => 'sig', crankKey.publicKey, 10_000);
    assert.deepEqual(asked, [duelStatusFilter(D_ROLLED)]);
    assert.deepEqual(done.map(String), [String(k)]);
    assert.deepEqual(sent.map((x) => [x.payer, x.duel, x.pickA, x.pickB].map(String)), [[crankKey.publicKey, k, pick(k!, a!), pick(k!, b!)].map(String)]);
  });
});

describe('the crank refunds a matched duel stuck before the rollup (local stack)', () => {
  const STAKE = 5 * USDC;
  const chainNow = async () => (await base.getBlockTime(await base.getSlot('confirmed'))) ?? Date.now() / 1000;
  async function newPlayer() {
    const kp = await usdcPlayer(100 * USDC);
    await programFor(kp).methods.initPlayer().accountsPartial({ owner: kp.publicKey, payer: sponsor.publicKey }).rpc();
    const name = `t_${kp.publicKey.toBase58().slice(0, 10).toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
    await programFor(kp).methods.createProfile(name, 0).accountsPartial({ owner: kp.publicKey, payer: sponsor.publicKey, handle: P.handle(name) }).rpc();
    return kp;
  }
  async function openDuel(creator: Keypair, joiner?: Keypair) {
    const nonce = Date.now() + Math.floor(Math.random() * 1000);
    const duel = P.duel(creator.publicKey, nonce);
    const seeds = [randomSeed(), randomSeed()];
    await programFor(creator).methods.openDuel(new BN(nonce), new BN(STAKE), 0b111, 30, new BN(3600), [...sha256(seeds[0]!)])
      .accountsPartial({ creator: creator.publicKey, payer: sponsor.publicKey, duel, vault: P.vault(duel), creatorUsdc: usdcAta(creator.publicKey), usdcMint: USDC_MINT }).rpc();
    if (joiner) await programFor(joiner).methods.joinDuel([...sha256(seeds[1]!)]).accountsPartial({ joiner: joiner.publicKey, duel, vault: P.vault(duel), joinerUsdc: usdcAta(joiner.publicKey) }).rpc();
    return { duel, nonce, seeds };
  }

  test('matched past setup: refunded by the crank key; open and delegated duels: not picked', { timeout: 20 * 60_000 }, async (ctx) => {
    if (!(await base.getAccountInfo(P.config).catch(() => null))) return ctx.skip('needs the local stack (bash scripts/localnet.sh)');
    const cfg = await ensureSetup(authority.publicKey);
    // the crank's own program: the crank key signs and pays, as on the VPS (CLASHY_ROLE=crank)
    const crankProgram = new anchor.Program(baseProgram.idl, new anchor.AnchorProvider(base, new anchor.Wallet(crankKey), { commitment: 'confirmed' })) as unknown as typeof baseProgram;
    const [a, b, c, e] = [await newPlayer(), await newPlayer(), await newPlayer(), await newPlayer()];
    const [a0, b0] = [await usdcOf(a.publicKey), await usdcOf(b.publicKey)];

    // 1. a matched duel (status MATCHED, no roll, no picks): the one to refund
    const stuck = await openDuel(a, b);
    const vault = P.vault(stuck.duel);
    assert.equal(await tokenBalance(vault), 2 * STAKE);
    // 2. an open duel nobody joined: status OPEN, never picked
    const open = await openDuel(e);
    // 3. a delegated duel: rolled, both picks in and revealed, handed to the rollup
    const del = await openDuel(c, a);
    const cfg0 = await baseProgram.account.config.fetch(P.config);
    if (cfg0.vrfRequired) {
      await programFor(a).methods.requestCoinRoll([...randomSeed()]).accountsPartial({ player: a.publicKey, payer: sponsor.publicKey, duel: del.duel, oracleQueue: cfg0.vrfQueue }).rpc();
      await until('MagicBlock VRF callback', 90_000, async () => ((await baseProgram.account.duel.fetch(del.duel)).status === D_ROLLED ? true : null));
    } else {
      await programFor(c).methods.revealSeed([...del.seeds[0]!]).accountsPartial({ signer: c.publicKey, duel: del.duel }).rpc();
      // the joiner's seed: openDuel hashed seeds[1] for it
      await programFor(a).methods.revealSeed([...del.seeds[1]!]).accountsPartial({ signer: a.publicKey, duel: del.duel }).rpc();
    }
    const salts = [randomSeed(), randomSeed()];
    const commit = (p: Keypair, side: number, lev: number, salt: Buffer) =>
      [...sha256(del.duel.toBuffer(), p.publicKey.toBuffer(), Buffer.from([side]), Buffer.from(new Uint16Array([lev]).buffer), salt)];
    await programFor(c).methods.commitPick(commit(c, 1, 10, salts[0]!)).accountsPartial({ signer: c.publicKey, duel: del.duel }).rpc();
    await programFor(a).methods.commitPick(commit(a, 2, 10, salts[1]!)).accountsPartial({ signer: a.publicKey, duel: del.duel }).rpc();
    await programFor(c).methods.revealPick(1, 10, [...salts[0]!]).accountsPartial({ signer: c.publicKey, duel: del.duel }).rpc();
    await programFor(a).methods.revealPick(2, 10, [...salts[1]!]).accountsPartial({ signer: a.publicKey, duel: del.duel }).rpc();
    await programFor(c).methods.delegateDuel(c.publicKey, new BN(del.nonce)).accountsPartial({ player: c.publicKey, payer: sponsor.publicKey, duel: del.duel })
      .remainingAccounts([{ pubkey: LOCAL_ER_VALIDATOR, isSigner: false, isWritable: false }]).rpc();
    await until('delegated duel on the rollup', 30_000, () => er.getAccountInfo(del.duel));

    const d1 = await baseProgram.account.duel.fetch(stuck.duel);
    assert.equal(d1.status, D_MATCHED);
    const opensAt = Number(d1.matchedAt) + DUEL_SETUP_SECS + 6;
    const keys = (xs: ({ publicKey: PublicKey } | PublicKey)[]) => xs.map((x) => (x instanceof PublicKey ? x : x.publicKey).toBase58());
    // inside the window: nothing to do, nothing sent
    assert.ok(!keys(await stuckDuels(crankProgram, await chainNow())).includes(stuck.duel.toBase58()));
    assert.deepEqual(keys(await abortStuckDuels(crankProgram, base, cfg, await chainNow())).filter((k) => k === stuck.duel.toBase58()), []);
    // with the window open (and far past every window), the filtered scan holds the matched duel and neither of the others
    const later = keys(await stuckDuels(crankProgram, opensAt + 10_000));
    assert.ok(later.includes(stuck.duel.toBase58()), 'the matched duel is picked once its window is open');
    assert.ok(!later.includes(open.duel.toBase58()), 'an open duel is never picked');
    assert.ok(!later.includes(del.duel.toBase58()), 'a delegated duel is not on Solana for the scan: the keeper handles it');

    // wait out the program's real setup window (DUEL_SETUP_SECS, 10 minutes) on the chain's clock
    console.log(`  waiting ${Math.max(0, Math.ceil(opensAt - (await chainNow())))} s for the setup window of ${stuck.duel.toBase58().slice(0, 6)}…`);
    await until('the setup window to pass on chain', (DUEL_SETUP_SECS + 120) * 1000, async () => ((await chainNow()) > opensAt ? true : null));
    const sponsorBefore = await base.getBalance(sponsor.publicKey, 'confirmed');
    const done = keys(await abortStuckDuels(crankProgram, base, cfg, await chainNow()));
    assert.ok(done.includes(stuck.duel.toBase58()), 'the crank sent abort_duel for it');
    assert.ok(!done.includes(del.duel.toBase58()) && !done.includes(open.duel.toBase58()));

    const after = await baseProgram.account.duel.fetch(stuck.duel);
    assert.equal(after.status, 6, 'cancelled');
    assert.equal(await base.getAccountInfo(vault), null, 'the vault is closed');
    // both stakes back: a's balance also carries its stake in the delegated duel, which stays escrowed
    assert.equal(await usdcOf(b.publicKey), b0, 'the joiner has its stake back');
    assert.equal(await usdcOf(a.publicKey), a0 - STAKE, 'the creator has its stake back (minus its stake in the delegated duel)');
    assert.ok((await base.getBalance(sponsor.publicKey, 'confirmed')) > sponsorBefore, 'the vault rent went back to the sponsor that paid it');
    // the delegated duel is untouched: still on the rollup with both stakes
    assert.ok(await er.getAccountInfo(del.duel));
    assert.equal(await tokenBalance(P.vault(del.duel)), 2 * STAKE);
    // a second pass finds nothing for these duels
    await sleep(1000);
    const again = keys(await abortStuckDuels(crankProgram, base, cfg, await chainNow()));
    assert.ok(!again.includes(stuck.duel.toBase58()));
  });
});
