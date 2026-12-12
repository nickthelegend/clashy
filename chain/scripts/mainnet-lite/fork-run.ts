// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * Mainnet Lite on a LOCAL mainnet fork, step 2 of 2 (run by scripts/mainnet-lite/fork-proof.sh, which starts the fork
 * on :18990 and the Mainnet Lite server on :18994). Two throwaway players play one clash the way the app does: each
 * asks the server for an unsigned order, signs it with its own key and sends it; the server reads both fills from the
 * fork's chain and scores the clash. Then each refusal is probed with a real transaction, and a squad call fans out to
 * one order per member, each signed by that member, with SPL Memo receipts. Refuses mainnet. Writes the raw chain
 * records it used to tests/fixtures/mainnet-lite-fork.json, so tests/mainnet-lite.test.ts replays real transactions.
 */
import fs from 'node:fs';
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js';
import * as Rise from '@ellipsis-labs/rise';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import * as V from '../phoenix/venue.ts';
import { legPosition } from '../phoenix/game-leg.ts';
import { MAINNET_GENESIS, MEMO, getTx, marketAccounts, traderPda, type RawTx } from './legs.ts';
import { clashMemo, squadMemo, voteMessage, type SquadCallInput } from './clash.ts';

const RPC = 'http://127.0.0.1:18990', LITE = 'http://127.0.0.1:18994';
const DIR = process.env.PHOENIX_FORK_DIR!;
const conn = new Connection(RPC, 'confirmed');
const genesis = await conn.getGenesisHash();
if (genesis === MAINNET_GENESIS) throw new Error('refusing: this is mainnet');
const key = (n: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(`${DIR}/${n}.json`, 'utf8'))));
const [onb, builder, maker, A, B, C] = ['onboarder', 'builder', 'maker', 'a', 'b', 'c'].map(key);
const QA = process.env.LITE_FORK_QA === '1' ? key('qa') : null;
const meta = JSON.parse(fs.readFileSync(`${DIR}/meta.json`, 'utf8'));
const flows = JSON.parse(fs.readFileSync(`${DIR}/flows.json`, 'utf8'));
const name = new Map([[A.publicKey.toBase58(), 'A'], [B.publicKey.toBase58(), 'B'], [C.publicKey.toBase58(), 'C']]);
const short = (s: string) => `${s.slice(0, 8)}…`;
const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[+${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s]`, ...a);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const checks: { check: string; ok: boolean; detail: string }[] = [];
const expect = (check: string, ok: boolean, detail: string) => { checks.push({ check, ok, detail }); log(`${ok ? 'PASS' : 'FAIL'} ${check}: ${detail}`); };
const recorded: Record<string, { signature: string; raw: RawTx | null }> = {};
const keep = async (label: string, sig: string) => { recorded[label] = { signature: sig, raw: await getTx(RPC, sig) }; };

async function api(method: 'GET' | 'POST', path: string, body?: unknown) {
  const r = await fetch(LITE + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() as any };
}
async function ok(method: 'GET' | 'POST', path: string, body?: unknown) {
  const r = await api(method, path, body);
  if (r.status !== 200) throw new Error(`${method} ${path} -> ${r.status} ${r.json.code}: ${r.json.error}`);
  return r.json;
}
async function confirm(sig: string, latest: { blockhash: string; lastValidBlockHeight: number }) {
  const c = await conn.confirmTransaction({ signature: sig, ...latest }, 'confirmed');
  if (c.value.err) throw new Error(`${short(sig)} failed: ${JSON.stringify(c.value.err)}`);
  return sig;
}
/** Setup steps the app never does (registration with the fork's onboarder, deposits, builder registration). */
async function setup(label: string, ixs: any[], signers: Keypair[]) {
  const latest = await conn.getLatestBlockhash('confirmed');
  const tx = new Transaction({ feePayer: signers[0].publicKey, ...latest }).add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }),
    ...ixs.map((i: any) => new TransactionInstruction({ programId: new PublicKey(i.programId), data: Buffer.from(i.data, 'base64'), keys: i.keys.map((k: any) => ({ ...k, pubkey: new PublicKey(k.pubkey) })) })));
  tx.sign(...signers);
  const sig = await confirm(await conn.sendRawTransaction(tx.serialize()), latest);
  log(`setup ${label}: ${short(sig)}`);
  return sig;
}
/** What the app does with a leg: sign the server's unsigned transaction with the player's own key, send it. */
async function signSend(built: { tx: string; blockhash: string; lastValidBlockHeight: number }, kp: Keypair, via: 'rpc' | 'lite' = 'rpc') {
  const tx = Transaction.from(Buffer.from(built.tx, 'base64'));
  tx.partialSign(kp);
  const raw = tx.serialize();
  const sig = via === 'lite' ? (await ok('POST', '/lite/send', { tx: Buffer.from(raw).toString('base64') })).signature : await conn.sendRawTransaction(raw);
  return confirm(sig, built);
}
/** A probe: the player's own order built here (not by the server), optionally carrying a memo. */
async function ownOrder(kp: Keypair, market: string, side: 'long' | 'short', lots: bigint, o: { reduceOnly?: boolean; memo?: string } = {}) {
  const order = await V.marketOrder({ authority: kp.publicKey.toBase58(), market, side, lots, reduceOnly: o.reduceOnly, flight: { builderAuthority: builder.publicKey.toBase58() } });
  const latest = await conn.getLatestBlockhash('confirmed');
  const tx = new Transaction({ feePayer: kp.publicKey, ...latest }).add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), order.instruction);
  if (o.memo) tx.add(new TransactionInstruction({ programId: new PublicKey(MEMO), keys: [{ pubkey: kp.publicKey, isSigner: true, isWritable: false }], data: Buffer.from(o.memo) }));
  tx.sign(kp);
  return confirm(await conn.sendRawTransaction(tx.serialize()), latest);
}
async function flatten(kp: Keypair, market: string) {
  const p = await legPosition(conn, kp.publicKey, market);
  const lots = BigInt(p.lots);
  if (lots === 0n) return null;
  return ownOrder(kp, market, lots > 0n ? 'short' : 'long', lots < 0n ? -lots : lots, { reduceOnly: true });
}
const collateral = async (kp: Keypair) => BigInt((Rise.decodeTrader((await conn.getAccountInfo(new PublicKey(traderPda(kp.publicKey.toBase58()))))!.data) as any).state.quoteLotCollateral);
async function refused(check: string, code: string, path: string, body: unknown) {
  const r = await api('POST', path, body);
  expect(check, r.status >= 400 && r.json.code === code, `${r.status} ${r.json.code}: ${r.json.error}`);
}

log(`fork genesis ${genesis}, forked from mainnet slot ${meta.slot}; players A ${short(A.publicKey.toBase58())} B ${short(B.publicKey.toBase58())} C ${short(C.publicKey.toBase58())} (throwaway keys)`);
for (const k of [builder, maker, A, B, C, ...(QA ? [QA] : [])]) await conn.confirmTransaction(await conn.requestAirdrop(k.publicKey, 2e9), 'confirmed');
const fresh = Keypair.generate().publicKey.toBase58();
const before = await ok('GET', `/lite/trader?wallet=${fresh}`);
expect('unregistered wallet asks to register', before.registered === false && /Register your Phoenix trader/.test(before.register), before.register);
const rent: Record<string, number> = {};
for (const [n, kp] of [['builder', builder], ['maker', maker], ['a', A], ['b', B], ['c', C], ...(QA ? [['qa', QA]] : [])] as [string, Keypair][]) {
  const lamports = await conn.getBalance(kp.publicKey);
  await setup(`${n} registers its Phoenix trader (fork onboarder co-signs)`, flows[`${n}-register`], [kp, onb]);
  const traderLamports = (await conn.getAccountInfo(new PublicKey(meta.traders[n])))!.lamports;
  rent[n] = traderLamports / 1e9;
  log(`  ${n}: trader account rent ${(traderLamports / 1e9).toFixed(6)} SOL; wallet paid ${((lamports - await conn.getBalance(kp.publicKey)) / 1e9).toFixed(6)} SOL in all (rent + fee)`);
  await setup(`${n} deposits its USDC into Phoenix margin`, flows[`${n}-deposit`], [kp]);
}
// The fork's rent rate is the local validator's, not mainnet's: price the same trader account at mainnet's rate (read-only)
const traderBytes = (await conn.getAccountInfo(new PublicKey(meta.traders.a)))!.data.length;
const mainnetRent = await V.mainnetConnection(process.env.CLASHY_PHOENIX_RPC!).getMinimumBalanceForRentExemption(traderBytes);
log(`Phoenix trader account: ${traderBytes} bytes; rent on this fork ${rent.a.toFixed(6)} SOL, at mainnet's rate ${(mainnetRent / 1e9).toFixed(6)} SOL (getMinimumBalanceForRentExemption on mainnet, read-only)`);
expect("the register copy states this cluster's live rent for a trader account", Math.round(before.rentSol * 1e9) === Math.round(rent.a * 1e9), `server says ≈${before.rentSol.toFixed(4)} SOL here; the account holds ${rent.a.toFixed(6)} SOL`);
await setup('Clashy registers as a Flight builder', flows['builder-register-builder'], [builder]);
const health = await ok('GET', '/lite/health');
expect('server reads the fork, not mainnet', health.cluster === 'fork' && health.genesis === genesis, `${health.cluster} ${short(health.genesis)}; "${health.noPot}"`);
const jup = await api('POST', '/lite/clash', { wallet: A.publicKey.toBase58(), side: 'long', usd: 10, windowSecs: 120, venue: 'jupiter' });
expect("a Jupiter Perps clash on a fork says Setup required (Jupiter's keepers and attester run on mainnet only)",
  jup.status === 503 && jup.json.code === 'setup' && /Jupiter/.test(jup.json.error) && !health.venues.includes('jupiter'), `${jup.status} ${jup.json.code}: ${jup.json.error}`);
const markets = await marketAccounts(RPC);
log(`markets read from the fork's chain: ${Object.keys(markets).length} (SOL ${short(markets.SOL)}, ETH ${short(markets.ETH)})`);
const lotUsd = (await legPosition(conn, A.publicKey, 'SOL')).lotUsd;
log(`SOL lot on the fork: ${lotUsd.toFixed(4)} USD`);

if (process.env.LITE_FORK_MAKER === '1') {
  // labelled fork-only liquidity: mainnet makers don't refresh quotes on a fork
  for (const sym of ['SOL', 'ETH']) {
    const mark = (await legPosition(conn, maker.publicKey, sym)).mark;
    const { lots } = await V.lotsFor(sym, 150);
    for (const side of ['long', 'short'] as const) {
      const o = await V.limitOrder({ authority: maker.publicKey.toBase58(), market: sym, side, lots, priceUsd: mark * (side === 'long' ? 0.9995 : 1.0005) });
      await setup(`fork-only maker quotes ${sym} ${side === 'long' ? 'bid' : 'ask'} ${lots} lots at ${(mark * (side === 'long' ? 0.9995 : 1.0005)).toFixed(3)}`, [{ programId: o.instruction.programId.toBase58(), data: Buffer.from(o.instruction.data).toString('base64'), keys: o.instruction.keys.map(k => ({ ...k, pubkey: k.pubkey.toBase58() })) }], [maker]);
    }
  }
}

/* ---------- the clash ---------- */
const USD = 10, WINDOW = Number(process.env.LITE_WINDOW ?? 120);
const clash = await ok('POST', '/lite/clash', { wallet: A.publicKey.toBase58(), side: 'long', windowSecs: WINDOW, usd: USD });
log(`A creates clash ${clash.id}: SOL, A long, ${USD} USD, ${WINDOW} s window; waiting for a rival`);
const legPath = `/lite/clash/${clash.id}/leg`;
const probeLots = BigInt(Math.max(1, Math.floor(USD / lotUsd)));
const early = await ownOrder(A, 'SOL', 'long', probeLots, { memo: clashMemo(clash.id) });
await keep('earlyOpenA', early);
await refused('a leg opened before the window is refused', 'window', legPath, { wallet: A.publicKey.toBase58(), action: 'open', signature: early, genesis });
await keep('earlyCloseA', (await flatten(A, 'SOL'))!);
await sleep(6000);
const joined = await ok('POST', `/lite/clash/${clash.id}/join`, { wallet: B.publicKey.toBase58() });
log(`B joins (short); window ${new Date(joined.startsAt * 1000).toISOString()} -> ${new Date(joined.endsAt * 1000).toISOString()}`);
await refused('a leg sent to another cluster is refused (genesis)', 'genesis', legPath, { wallet: A.publicKey.toBase58(), action: 'open', signature: early, genesis: MAINNET_GENESIS });
const wrongSide = await ownOrder(A, 'SOL', 'short', probeLots, { memo: clashMemo(clash.id) });
await keep('wrongSideA', wrongSide);
await refused('a leg on the wrong side is refused', 'side', legPath, { wallet: A.publicKey.toBase58(), action: 'open', signature: wrongSide, genesis });
await flatten(A, 'SOL');
const ethLots = (await V.lotsFor('ETH', USD)).lots || 1n;
const wrongMarket = await ownOrder(B, 'ETH', 'short', ethLots, { memo: clashMemo(clash.id) });
await keep('wrongMarketB', wrongMarket);
await refused('a leg on the wrong market is refused', 'market', legPath, { wallet: B.publicKey.toBase58(), action: 'open', signature: wrongMarket, genesis });
await flatten(B, 'ETH');

const a0 = await collateral(A), b0 = await collateral(B), builder0 = await collateral(builder);
const openA = await signSend(await ok('GET', `/lite/clash/${clash.id}/leg-tx?wallet=${A.publicKey.toBase58()}&action=open`), A);
await keep('openA', openA);
let c1 = await ok('POST', legPath, { wallet: A.publicKey.toBase58(), action: 'open', signature: openA, genesis });
const sa = c1.seats[0].open;
if (process.env.LITE_FORK_DEBUG === '1') for (const l of recorded.openA.raw?.meta?.logMessages ?? []) if (!/^Program (ComputeBudget|11111|Tokenkeg|ATokenGP)|consumed|success$/.test(l)) log('   log', l.slice(0, 200));
expect("A's open is read from the chain and accepted", sa?.signature === openA, `${sa.direction} ${sa.baseLots} lots for ${sa.quoteLots} quote lots via ${sa.via} at ${new Date(sa.blockTime * 1000).toISOString()}`);
const openB = await signSend(await ok('GET', `/lite/clash/${clash.id}/leg-tx?wallet=${B.publicKey.toBase58()}&action=open`), B, 'lite');
await keep('openB', openB);
c1 = await ok('POST', legPath, { wallet: B.publicKey.toBase58(), action: 'open', signature: openB, genesis });
const sb = c1.seats[1].open;
expect("B's open (sent through /lite/send) is read from the chain and accepted", sb?.signature === openB, `${sb.direction} ${sb.baseLots} lots for ${sb.quoteLots} quote lots via ${sb.via}`);
const notB = await ownOrder(C, 'SOL', 'short', probeLots, { memo: clashMemo(clash.id) });
await keep('notSignedByB', notB);
await refused("a leg not signed by the seat's wallet is refused", 'signer', legPath, { wallet: B.publicKey.toBase58(), action: 'close', signature: notB, genesis });
await flatten(C, 'SOL');
await refused('a replayed signature is refused', 'replay', legPath, { wallet: A.publicKey.toBase58(), action: 'close', signature: openA, genesis });

const wait = joined.endsAt * 1000 - Date.now();
log(`holding both positions until the bell (${Math.max(0, Math.round(wait / 1000))} s)`);
if (wait > 0) await sleep(wait + 1500);
const closeA = await signSend(await ok('GET', `/lite/clash/${clash.id}/leg-tx?wallet=${A.publicKey.toBase58()}&action=close`), A);
await keep('closeA', closeA);
await ok('POST', legPath, { wallet: A.publicKey.toBase58(), action: 'close', signature: closeA, genesis });
const closeB = await signSend(await ok('GET', `/lite/clash/${clash.id}/leg-tx?wallet=${B.publicKey.toBase58()}&action=close`), B);
await keep('closeB', closeB);
await ok('POST', legPath, { wallet: B.publicKey.toBase58(), action: 'close', signature: closeB, genesis });
const a1 = await collateral(A), b1 = await collateral(B), builder1 = await collateral(builder);
const done = await ok('GET', `/lite/clash/${clash.id}`);
const res = done.result;
for (const r of res.returns) log(`  ${name.get(r.wallet)} ${r.side}: P&L ${r.pnlQuoteLots} quote lots (1e-6 USD) on ${r.notionalQuoteLots}, ${r.returnBps} bps`);
expect('the server scored the clash from both chain fills', res.state === 'scored', `${res.why}: ${res.tie ? 'tie' : `${name.get(res.winner)} wins`}`);
const [ra, rb] = res.returns;
expect("A's P&L (fills less builder fees) matches A's Phoenix collateral change", BigInt(ra.pnlQuoteLots) === a1 - a0, `P&L ${ra.pnlQuoteLots}, collateral ${a1 - a0} (difference ${a1 - a0 - BigInt(ra.pnlQuoteLots)})`);
expect("B's P&L (fills less builder fees) matches B's Phoenix collateral change", BigInt(rb.pnlQuoteLots) === b1 - b0, `P&L ${rb.pnlQuoteLots}, collateral ${b1 - b0} (difference ${b1 - b0 - BigInt(rb.pnlQuoteLots)})`);
const legFees = [sa, sb, done.seats[0].close, done.seats[1].close].map((f: any) => BigInt(f.builderFeeQuoteLots));
log(`Flight builder fee logged per clash leg: ${legFees.join(', ')} quote lots (Clashy's own ${meta.flightBps} bps setting on this fork)`);
log(`Clashy's Flight builder account gained ${builder1 - builder0} quote lots meanwhile (the four legs plus C's probe order and its close)`);
const board = await ok('GET', '/lite/leaderboard');
for (const r of board) log(`  leaderboard ${name.get(r.wallet)}: Elo ${r.elo}, trophies ${r.trophies}, W${r.wins} L${r.losses} T${r.ties}`);
expect('Elo and trophies moved for a scored clash', board.length === 2 && board.some((r: any) => r.elo !== 1000) === !res.tie, board.map((r: any) => `${name.get(r.wallet)} ${r.elo}`).join(', '));
const receipt = await ok('GET', `/lite/clash/${clash.id}/receipt-tx?wallet=${A.publicKey.toBase58()}`);
const receiptSig = await signSend(receipt, A);
await keep('receiptA', receiptSig);
const withReceipt = await ok('POST', `/lite/clash/${clash.id}/receipt`, { wallet: A.publicKey.toBase58(), signature: receiptSig, genesis });
const rfee = (await conn.getTransaction(receiptSig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }))!.meta!.fee;
expect('the SPL Memo receipt links all four venue transactions', withReceipt.receipts.length === 1 && [openA, closeA, openB, closeB].every(s => receipt.memo.includes(s)),
  `${short(receiptSig)} paid by A (fee ${rfee} lamports): "${receipt.memo.slice(0, 70)}…"`);

/* ---------- the squad call ---------- */
const members = [A, B, C].map(k => k.publicKey.toBase58());
const call: SquadCallInput = { squad: 'fork-squad', market: 'SOL', side: 'long', usd: 5, members, expires: Math.floor(Date.now() / 1000) + 300 };
const sign = (kp: Keypair, vote: 'yes' | 'no') => ({ wallet: kp.publicKey.toBase58(), vote, signature: bs58.encode(nacl.sign.detached(Buffer.from(voteMessage(call, vote)), kp.secretKey)) });
const forged = { ...sign(A, 'yes'), wallet: C.publicKey.toBase58() };
await refused('a vote not signed by its member is refused', 'vote', '/lite/squad-call', { ...call, votes: [sign(A, 'yes'), sign(B, 'yes'), forged] });
const failing = [sign(A, 'yes'), sign(B, 'no'), sign(C, 'no')];
await refused('a call without a majority is refused', 'vote', '/lite/squad-call', { ...call, votes: failing });
const votes = [sign(A, 'yes'), sign(B, 'yes'), sign(C, 'no')];
const fan = await ok('POST', '/lite/squad-call', { ...call, votes });
const sq = fan.call;
expect('a passed vote fans out to one unsigned order per member', fan.orders.length === 3 && fan.orders.every((o: any) => o.tx),
  `call ${sq.id}: ${sq.tally.yes} yes / ${sq.tally.no} no of ${sq.tally.members}; orders for ${fan.orders.map((o: any) => name.get(o.wallet)).join(', ')}`);
const memberSigs: Record<string, string> = {};
for (const o of fan.orders) {
  const kp = [A, B, C].find(k => k.publicKey.toBase58() === o.wallet)!;
  const signers = Transaction.from(Buffer.from(o.tx, 'base64')).instructions.flatMap(i => i.keys.filter(k => k.isSigner).map(k => k.pubkey.toBase58()));
  expect(`${name.get(o.wallet)}'s order needs only ${name.get(o.wallet)}'s signature`, signers.every(s => s === o.wallet), `${new Set(signers).size} signer: ${short(o.wallet)}`);
  memberSigs[o.wallet] = await signSend(o, kp);
  await keep(`squadOpen${name.get(o.wallet)}`, memberSigs[o.wallet]);
}
const squadLeg = `/lite/squad-call/${sq.id}/leg`;
await refused("a member's order submitted for another member is refused", 'signer', squadLeg, { wallet: C.publicKey.toBase58(), action: 'open', signature: memberSigs[B.publicKey.toBase58()], genesis });
for (const w of members) await ok('POST', squadLeg, { wallet: w, action: 'open', signature: memberSigs[w], genesis });
for (const kp of [A, B, C]) {
  const w = kp.publicKey.toBase58();
  const sig = await signSend(await ok('GET', `/lite/squad-call/${sq.id}/leg-tx?wallet=${w}&action=close`), kp);
  await keep(`squadClose${name.get(w)}`, sig);
  await ok('POST', squadLeg, { wallet: w, action: 'close', signature: sig, genesis });
}
const sqDone = await ok('GET', `/lite/squad-call/${sq.id}`);
expect('every member copied the call with their own signed order, read back from the chain', sqDone.returns.length === 3 && sqDone.returns.every((r: any) => r.returnBps !== null),
  sqDone.returns.map((r: any) => `${name.get(r.wallet)} ${r.returnBps} bps`).join(', '));
const sqReceipt = await ok('GET', `/lite/squad-call/${sq.id}/receipt-tx?wallet=${A.publicKey.toBase58()}`);
const sqReceiptSig = await signSend(sqReceipt, A);
await keep('squadReceiptA', sqReceiptSig);
const sqWith = await ok('POST', `/lite/squad-call/${sq.id}/receipt`, { wallet: A.publicKey.toBase58(), signature: sqReceiptSig, genesis });
expect('the squad receipt memo links every member order', sqWith.receipts.length === 1 && members.every(w => sqReceipt.memo.includes(memberSigs[w])), `${short(sqReceiptSig)}: "${sqReceipt.memo.slice(0, 60)}…"`);

/* ---------- a squad call voted one member at a time (the app's path) ---------- */
const call2: SquadCallInput = { squad: Keypair.generate().publicKey.toBase58(), market: 'SOL', side: 'short', usd: 5, members, expires: Math.floor(Date.now() / 1000) + 600 };
const sign2 = (kp: Keypair, vote: 'yes' | 'no', c = call2) => ({ wallet: kp.publicKey.toBase58(), vote, signature: bs58.encode(nacl.sign.detached(Buffer.from(voteMessage(c, vote)), kp.secretKey)) });
const pending = await ok('POST', '/lite/squad-call/propose', { ...call2, ...sign2(A, 'yes') });
const tooEarly = await api('GET', `/lite/squad-call/${pending.id}/leg-tx?wallet=${A.publicKey.toBase58()}&action=open`);
expect('a proposed call waits for the squad: no member order before it passes', pending.status === 'voting' && tooEarly.status === 400 && tooEarly.json.code === 'vote',
  `call ${pending.id} ${pending.status} with ${pending.tally.yes} of ${call2.members.length}; order -> ${tooEarly.status} ${tooEarly.json.code}`);
await refused('a vote signed for a different call is refused', 'vote', `/lite/squad-call/${pending.id}/vote`, sign2(B, 'yes', { ...call2, usd: 6 }));
const passedCall = await ok('POST', `/lite/squad-call/${pending.id}/vote`, sign2(B, 'yes'));
const order2 = await ok('GET', `/lite/squad-call/${pending.id}/leg-tx?wallet=${B.publicKey.toBase58()}&action=open`);
const order2Signers = Transaction.from(Buffer.from(order2.tx, 'base64')).instructions.flatMap(i => i.keys.filter(k => k.isSigner).map(k => k.pubkey.toBase58()));
expect("the second member's signed vote passes it (2 of 3) and B's own order is ready", passedCall.status === 'passed' && passedCall.copyOpen && order2Signers.every(w => w === B.publicKey.toBase58()),
  `${passedCall.status}: ${passedCall.tally.yes} yes of ${passedCall.tally.members}; B's order needs only B`);
await refused('a vote after the call passed is refused', 'vote', `/lite/squad-call/${pending.id}/vote`, sign2(C, 'no'));
const listed = await ok('GET', `/lite/squad-calls?squad=${call2.squad}`);
expect("the squad's calls are listed for its members", listed.length === 1 && listed[0].id === pending.id && !('signature' in (listed[0].voted[0] ?? {})), `${listed.length} call, votes shown without signatures`);

const fixture = { recordedAt: new Date().toISOString(), note: 'Real transactions from a local mainnet fork (scripts/mainnet-lite/fork-proof.sh); throwaway keys, public data only',
  genesis, forkedFromSlot: meta.slot, markets, rentSol: { fork: rent.a, mainnetRate: mainnetRent / 1e9, traderBytes }, flightBps: meta.flightBps,
  clash: { id: clash.id, market: 'SOL', usd: USD, windowSecs: WINDOW, graceSecs: done.graceSecs, startsAt: joined.startsAt, endsAt: joined.endsAt, seats: joined.seats.map((s: any) => ({ wallet: s.wallet, side: s.side })), result: res },
  collateral: { a: { before: String(a0), after: String(a1) }, b: { before: String(b0), after: String(b1) } },
  squad: { id: sq.id, input: call, createdAt: sq.createdAt, openUntil: sq.openUntil, votes, forged, failing },
  receipts: { clash: receipt.memo, squad: sqReceipt.memo }, txs: recorded };
fs.writeFileSync(new URL('../../tests/fixtures/mainnet-lite-fork.json', import.meta.url), JSON.stringify(fixture, null, 1) + '\n');
const failed = checks.filter(c => !c.ok);
log(`${checks.length - failed.length}/${checks.length} checks pass; ${Object.keys(recorded).length} fork transactions recorded to tests/fixtures/mainnet-lite-fork.json`);
if (failed.length) process.exit(1);

if (QA) {
  // UI QA (LITE_FORK_QA=1): a clash waiting for a rival and a squad call waiting for the browser player's vote
  const qa = QA.publicKey.toBase58();
  const qaClash = await ok('POST', '/lite/clash', { wallet: A.publicKey.toBase58(), side: 'long', windowSecs: 120, usd: 10 });
  const qaCall: SquadCallInput = { squad: Keypair.generate().publicKey.toBase58(), market: 'SOL', side: 'long', usd: 10, members: [A.publicKey.toBase58(), B.publicKey.toBase58(), qa], expires: Math.floor(Date.now() / 1000) + 3600 };
  const qaVote = { wallet: A.publicKey.toBase58(), vote: 'yes' as const, signature: bs58.encode(nacl.sign.detached(Buffer.from(voteMessage(qaCall, 'yes')), A.secretKey)) };
  const qaPending = await ok('POST', '/lite/squad-call/propose', { ...qaCall, ...qaVote });
  log(`QA ready: browser player ${qa}, A's clash ${qaClash.id} waits for a rival, squad call ${qaPending.id} (${qaCall.squad}) waits for the browser's vote`);
}
