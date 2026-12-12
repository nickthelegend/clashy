// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * Mainnet Lite, step 3 of 3: the HTTP service. Real-money play with no Clashy program and no house capital: each
 * player's leg is their own Phoenix order from their own wallet, built here UNSIGNED, and the clash is scored from the
 * fills the chain recorded. It holds no keys and never signs. No pot: the stakes are Elo, trophies and the leaderboard.
 *
 *   CLASHY_LITE_RPC=<mainnet RPC> [CLASHY_FLIGHT_BUILDER=<builder pubkey>] npx tsx scripts/mainnet-lite/server.ts
 *   (CLASHY_PHOENIX_RPC is used when CLASHY_LITE_RPC is unset: the VPS's env/hedger.env)
 *   Local mainnet fork only: CLASHY_LITE_ALLOW_FORK=1 with a 127.0.0.1 RPC (scripts/mainnet-lite/fork-proof.sh).
 *   CLASHY_LITE_PORT (default 8794), CLASHY_LITE_BIND (default 127.0.0.1), CLASHY_LITE_DIR (state; default chain/.lite)
 *   CLASHY_LITE_ORIGINS (CORS allowlist, comma-separated, `https://*.vercel.app` style wildcards; default any origin)
 *
 *   GET  /lite/health                         cluster, genesis, builder, the no-pot rule
 *   GET  /lite/trader?wallet=                 the wallet's Phoenix trader on this cluster (registered, margin, SOL position)
 *   POST /lite/register { wallet }            mainnet: unsigned Phoenix registration (Phoenix co-signs on send)
 *   POST /lite/register/send { wallet, tx }   mainnet: the signed registration, to Phoenix's onboarder
 *   POST /lite/deposit { wallet, usd }        mainnet: unsigned USDC deposit into the player's Phoenix margin
 *   POST /lite/send { tx }                    a fully signed leg, deposit or receipt, sent to this cluster (never signed here)
 *   POST /lite/clash { wallet, side, windowSecs, usd }    a clash waiting for a rival
 *   GET  /lite/clash/<id>                     the clash, scored once both legs are closed (or the window and grace are over)
 *   POST /lite/clash/<id>/join { wallet }     the rival takes the other side; the window starts
 *   GET  /lite/clash/<id>/leg-tx?wallet=&action=open|close   unsigned order + the clash memo, for the player's wallet
 *   POST /lite/clash/<id>/leg { wallet, action, signature, genesis }   read the leg from the chain; accept or refuse
 *   GET  /lite/clash/<id>/receipt-tx?wallet=  unsigned SPL Memo receipt linking the venue transactions (optional, player pays)
 *   POST /lite/clash/<id>/receipt { wallet, signature, genesis }
 *   POST /lite/squad-call { squad, market, side, usd, members, expires, votes }   a passed vote -> one unsigned order per member
 *   POST /lite/squad-call/propose { squad, market, side, usd, members, expires, wallet, vote, signature }   a call open for votes
 *   POST /lite/squad-call/<id>/vote { wallet, vote, signature }   one member's signed vote; passes at more than half yes
 *   GET  /lite/squad-calls?squad=&wallet=     a squad's recent calls (or a wallet's), newest first
 *   GET  /lite/squad-call/<id>, GET .../leg-tx?wallet=&action=, POST .../leg, GET .../receipt-tx, POST .../receipt
 *   GET  /lite/leaderboard                    Elo and trophies from scored clashes
 *
 * Jupiter Perps clashes (POST /lite/clash { …, venue: "jupiter" }, mainnet only): leg-tx returns Jupiter's own
 * transaction for the player's wallet (instant orders are co-signed by Jupiter's attester), POST .../jupiter-send
 * { wallet, tx, action } forwards the player-signed instant order to Jupiter's relay, and POST .../leg reads the fill
 * from the chain (the instant transaction, or the keeper's that executed the player's request): jupiter-legs.ts.
 */
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ComputeBudgetProgram, Connection, PublicKey, Transaction, TransactionInstruction, VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { buildGameLeg, legPosition } from '../phoenix/game-leg.ts';
import * as R from '../real/orders.ts';
import * as JP from '../venues/jupiter-perps.ts';
import { historyFrom, readJupiterFill } from './jupiter-legs.ts';
import { COMPUTE_BUDGET, FLIGHT, LiteError, MAINNET_GENESIS, MEMO, PHOENIX, getTx, marketAccounts, memosSignedBy, readFill, signersOf, TRADER_BYTES, type Fill } from './legs.ts';
import { NO_POT, acceptLeg, admit, checkCall, clashMemo, countVotes, isWallet, joinClash, newClash, rate, score, seatOf, seatReturn, squadMemo, tallyVotes,
  verifyVote, type Clash, type Rating, type Side, type SquadCallInput, type SquadVote } from './clash.ts';

export type SquadCall = SquadCallInput & { id: string; genesis: string; createdAt: number;
  /** voting → passed (members may copy until openUntil) or failed; a call still voting after `expires` reads as expired */
  status?: 'voting' | 'passed' | 'failed'; proposer?: string; votes?: SquadVote[]; passedAt?: number;
  openUntil: number; tally: { yes: number; no: number; members: number };
  legs: Record<string, { open?: Fill; close?: Fill }>; receipts: { wallet: string; signature: string; slot: number; memo: string }[] };
type State = { clashes: Record<string, Clash>; squadCalls: Record<string, SquadCall>; used: Record<string, string>; ratings: Record<string, Rating> };

const SEND_PROGRAMS = new Set([COMPUTE_BUDGET, PHOENIX, FLIGHT, MEMO, '11111111111111111111111111111111', 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', 'EMBERpYNE6ehWmXymZZS2skiFmCa9V5dp14e1iduM5qy']);
const SQUAD_OPEN_SECS = 300;
const memoIx = (wallet: string, text: string) => new TransactionInstruction({ programId: new PublicKey(MEMO), keys: [{ pubkey: new PublicKey(wallet), isSigner: true, isWritable: false }], data: Buffer.from(text, 'utf8') });
const scrub = (m: string) => m.replace(/(https?|wss?):\/\/\S+/g, '[endpoint omitted]').slice(0, 400);

export async function startLite(o: { rpc: string; allowFork?: boolean; dir: string; port: number; bind?: string; builder?: string | null; origins?: string; now?: () => number }) {
  const now = o.now ?? (() => Math.floor(Date.now() / 1000));
  const conn = new Connection(o.rpc, 'confirmed');
  let genesis: string;
  try { genesis = await conn.getGenesisHash(); } catch { throw new LiteError('setup', 'Setup required: CLASHY_LITE_RPC is unreachable', 503); }
  const local = ['127.0.0.1', 'localhost'].includes(new URL(o.rpc).hostname);
  const cluster: 'mainnet' | 'fork' = genesis === MAINNET_GENESIS ? 'mainnet' : 'fork';
  if (cluster === 'fork' && !(o.allowFork && local)) throw new LiteError('setup', 'Setup required: CLASHY_LITE_RPC is not Solana mainnet (a local fork needs CLASHY_LITE_ALLOW_FORK=1 and a 127.0.0.1 RPC)', 503);
  if (cluster === 'mainnet' && o.allowFork) throw new LiteError('setup', 'CLASHY_LITE_ALLOW_FORK is for a local fork; this RPC is mainnet', 503);

  mkdirSync(o.dir, { recursive: true });
  const file = resolve(o.dir, 'lite.json');
  const st: State = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { clashes: {}, squadCalls: {}, used: {}, ratings: {} };
  const save = () => { writeFileSync(file + '.tmp', JSON.stringify(st, null, 1) + '\n'); renameSync(file + '.tmp', file); };
  let lock: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => { const p = lock.then(fn, fn); lock = p.catch(() => undefined); return p; };
  let marketsCache: { at: number; v: Record<string, string> } | null = null;
  const markets = async () => {
    if (!marketsCache || Date.now() - marketsCache.at > 60_000) marketsCache = { at: Date.now(), v: await marketAccounts(o.rpc) };
    return marketsCache.v;
  };
  const mainnetOnly = (what: string, why = "Phoenix's onboarder co-signs there; the fork proof registers with a throwaway onboarder") => {
    if (cluster !== 'mainnet') throw new LiteError('setup', `Setup required: ${what} runs on Solana mainnet only (${why})`, 503);
  };
  const JUP_WHY = "Jupiter's keepers and attester don't run on a fork";
  const admitted = (b: any, recorded: string) => admit({ signature: b.signature, claimedGenesis: b.genesis, clashGenesis: recorded, serverGenesis: genesis, used: st.used });
  const scoreNow = (c: Clash) => {
    if (c.result) return;
    const r = score(c, now());
    if (r) { rate(st.ratings, r); save(); }
  };
  /** Jupiter Perps: the player's own order, built by Jupiter's API for their wallet (1x: the USDC collateral is the size). */
  const jupiterLegTx = async (wallet: string, side: Side, usd: number, action: 'open' | 'close', position: string | undefined) => {
    let order: JP.PerpsOrder;
    if (action === 'open') order = await JP.increase(wallet, 'SOL', side, usd, usd);
    else {
      const pos = (await JP.positions(wallet)).find(x => x.positionPubkey === position);
      if (!pos) throw new LiteError('state', 'Your Jupiter position from the open is already closed or not found');
      order = await JP.decrease(wallet, pos);
    }
    return { tx: Buffer.from(order.tx.serialize()).toString('base64'), genesis, cluster, venue: 'jupiter', action: order.action,
      position: order.position, request: order.request ?? null, quote: order.quote,
      send: order.request ? 'wallet: a market request a Jupiter keeper executes' : "jupiter-send: Jupiter's relay co-signs and sends" };
  };
  const legTx = async (wallet: string, market: string, side: Side, usd: number, action: 'open' | 'close', lots: string | undefined, memo: string) => {
    const params = new URLSearchParams({ wallet, symbol: market, action, side, usd: String(usd), lots: lots ?? '0' });
    const built: any = await buildGameLeg(conn, params, o.builder ?? undefined);
    if (built.skipped) throw new LiteError('size', `${built.skipped}: raise the size`);
    const tx = Transaction.from(Buffer.from(built.tx, 'base64')).add(memoIx(wallet, memo));
    return { tx: tx.serialize({ requireAllSignatures: false }).toString('base64'), genesis, cluster, blockhash: built.blockhash,
      lastValidBlockHeight: built.lastValidBlockHeight, lots: built.lots, memo, builder: o.builder ?? null };
  };
  const receiptTx = async (wallet: string, memo: string) => {
    const latest = await conn.getLatestBlockhash('confirmed');
    const tx = new Transaction({ feePayer: new PublicKey(wallet), ...latest }).add(ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }), memoIx(wallet, memo));
    return { tx: tx.serialize({ requireAllSignatures: false }).toString('base64'), genesis, cluster, memo, ...latest };
  };
  const readReceipt = async (sig: string, wallet: string, memo: string) => {
    const tx = await getTx(o.rpc, sig);
    if (!tx) throw new LiteError('not-found', 'Receipt not found on this cluster yet', 404);
    if (!tx.meta || tx.meta.err) throw new LiteError('failed', 'The receipt failed on chain');
    if (!signersOf(tx).includes(wallet)) throw new LiteError('signer', 'Not signed by the registered wallet');
    const keys = tx.transaction.message.accountKeys;
    if (tx.transaction.message.instructions.some(ix => ![COMPUTE_BUDGET, MEMO].includes(keys[ix.programIdIndex]))) throw new LiteError('program', 'A receipt is a Memo only');
    if (!memosSignedBy(tx, wallet).includes(memo)) throw new LiteError('binding', 'The receipt memo differs from this result');
    return { wallet, signature: sig, slot: tx.slot, memo };
  };
  const clashReceiptMemo = (c: Clash) => {
    const sigs = c.seats.flatMap(s => [s.open?.signature, s.close?.signature]).filter(Boolean).join(',');
    const outcome = c.result!.state === 'void' ? 'void' : c.result!.tie ? 'tie' : `winner=${c.result!.winner}`;
    return `clashy-lite:receipt:${c.id}:${outcome}:${sigs}`;
  };
  const squadReceiptMemo = (s: SquadCall) => {
    const sigs = Object.values(s.legs).flatMap(l => [l.open?.signature]).filter(Boolean);
    return `clashy-lite:squad-receipt:${s.id}:${sigs.length} orders:${sigs.join(',')}`;
  };
  const id = () => bs58.encode(randomBytes(6));
  /** A voting call's tally from its verified votes: passed opens the copy window, failed closes the call. */
  const settle = (s: SquadCall) => {
    const t = countVotes(s, s.votes ?? []);
    s.tally = { yes: t.yes, no: t.no, members: t.members };
    if (t.passed) { s.status = 'passed'; s.passedAt = now(); s.openUntil = now() + SQUAD_OPEN_SECS; }
    else if (t.failed) s.status = 'failed';
  };
  const callView = (s: SquadCall) => {
    const status = s.status === 'voting' && now() > s.expires ? 'expired' : (s.status ?? 'passed');
    const returns = Object.entries(s.legs).map(([wallet, l]) => ({ wallet, r: seatReturn({ wallet, side: s.side, ...l }) }))
      .map(({ wallet, r }) => ({ wallet, returnBps: r ? Number((r.pnl * 1_000_000n) / r.notional) / 100 : null }));
    return { ...s, status, voted: (s.votes ?? []).map(v => ({ wallet: v.wallet, vote: v.vote })), votes: undefined, copyOpen: status === 'passed' && now() <= s.openUntil, returns, noPot: NO_POT };
  };

  async function route(method: string, url: URL, b: any) {
    const p = url.pathname, q = url.searchParams;
    if (p === '/lite/health') return { cluster, genesis, venue: 'phoenix', venues: cluster === 'mainnet' ? ['phoenix', 'jupiter'] : ['phoenix'], builder: o.builder ?? null, noPot: NO_POT, custody: 'none: every order is the player’s own, signed by their wallet' };
    if (p === '/lite/leaderboard') return Object.entries(st.ratings).map(([wallet, r]) => ({ wallet, ...r })).sort((a, b) => b.elo - a.elo || b.trophies - a.trophies);
    if (p === '/lite/trader' && method === 'GET') {
      const wallet = q.get('wallet');
      if (!isWallet(wallet)) throw new LiteError('input', 'Not a Solana address');
      try { return { wallet, registered: true, ...(await legPosition(conn, new PublicKey(wallet), 'SOL')) }; }
      catch (e) {
        if (!/Register and fund/.test((e as Error).message)) throw e;
        // the rent is this cluster's own rate for a trader account, read now (never a remembered number)
        const rentSol = (await conn.getMinimumBalanceForRentExemption(TRADER_BYTES)) / 1e9;
        return { wallet, registered: false, rentSol, register: `Register your Phoenix trader (≈${rentSol.toFixed(4)} SOL rent, paid by you)` };
      }
    }
    if (method === 'POST' && p === '/lite/register') { mainnetOnly('registration'); return R.register(conn, b.wallet); }
    if (method === 'POST' && p === '/lite/register/send') { mainnetOnly('registration'); return R.sendRegister(String(b.tx), b.wallet); }
    if (method === 'POST' && p === '/lite/deposit') { mainnetOnly('the deposit builder'); return R.deposit(conn, b.wallet, Number(b.usd)); }
    if (method === 'POST' && p === '/lite/send') {
      let tx: VersionedTransaction;
      try { tx = VersionedTransaction.deserialize(Buffer.from(String(b.tx), 'base64')); } catch { throw new LiteError('input', 'Not a serialized transaction'); }
      const keys = tx.message.staticAccountKeys.map(k => k.toBase58());
      const stray = tx.message.compiledInstructions.map(ix => keys[ix.programIdIndex]).find(k => !SEND_PROGRAMS.has(k));
      if (stray) throw new LiteError('program', `Mainnet Lite only forwards Phoenix, Flight, deposit and Memo transactions (found ${stray})`);
      if (tx.signatures.slice(0, tx.message.header.numRequiredSignatures).some(s => s.every(x => x === 0))) throw new LiteError('signer', 'The transaction is missing a signature');
      return { signature: await conn.sendRawTransaction(tx.serialize(), { maxRetries: 2 }) };
    }

    if (method === 'POST' && p === '/lite/clash') return serial(async () => {
      if (b.venue === 'jupiter') mainnetOnly('a Jupiter Perps clash', JUP_WHY);
      const c = newClash({ id: id(), genesis, cluster, market: 'SOL', usd: Number(b.usd), windowSecs: Number(b.windowSecs), wallet: b.wallet, side: b.side, now: now(),
        venue: b.venue ?? 'phoenix' });
      st.clashes[c.id] = c; save(); return c;
    });
    const cm = p.match(/^\/lite\/clash\/([1-9A-HJ-NP-Za-km-z]{4,16})(\/[a-z-]+)?$/);
    if (cm) {
      const c = st.clashes[cm[1]];
      if (!c) throw new LiteError('input', 'No such clash', 404);
      const sub = cm[2] ?? '';
      if (method === 'GET' && sub === '') { scoreNow(c); return c; }
      if (method === 'POST' && sub === '/join') return serial(async () => { joinClash(c, b.wallet, now()); save(); return c; });
      if (method === 'GET' && sub === '/leg-tx') {
        const wallet = String(q.get('wallet')), action = q.get('action');
        if (action !== 'open' && action !== 'close') throw new LiteError('input', 'action is open or close');
        const seat = seatOf(c, wallet);
        if (c.startsAt === null || c.endsAt === null) throw new LiteError('window', 'Waiting for a rival: the window starts when they join');
        if (action === 'open' && (now() > c.endsAt || seat.open)) throw new LiteError('window', seat.open ? 'Your open is already recorded' : 'The window closed before your open');
        if (action === 'close' && !seat.open) throw new LiteError('state', 'Record your open first');
        if (c.venue === 'jupiter') { mainnetOnly('Jupiter Perps legs', JUP_WHY); return jupiterLegTx(wallet, seat.side, c.usd, action, seat.open?.position); }
        return legTx(wallet, c.market, seat.side, c.usd, action, seat.open?.baseLots, clashMemo(c.id));
      }
      if (method === 'POST' && sub === '/jupiter-send') {
        mainnetOnly('Jupiter Perps legs', JUP_WHY);
        if (c.venue !== 'jupiter') throw new LiteError('venue', 'This clash trades on Phoenix');
        seatOf(c, b.wallet);
        const action = b.action === 'increase-position' || b.action === 'decrease-position' ? b.action : null;
        if (!action) throw new LiteError('input', 'action is increase-position or decrease-position');
        const tx = VersionedTransaction.deserialize(Buffer.from(String(b.tx), 'base64'));
        if (tx.message.staticAccountKeys[0].toBase58() !== b.wallet) throw new LiteError('signer', "The order's first signer is not your wallet");
        // execute() checks the owner's signature over the message before Jupiter's relay adds its own and sends
        return { signature: await JP.execute({ owner: b.wallet, tx, action } as JP.PerpsOrder) };
      }
      if (method === 'POST' && sub === '/leg') return serial(async () => {
        const action = b.action;
        if (action !== 'open' && action !== 'close') throw new LiteError('input', 'action is open or close');
        const sig = admitted(b, c.genesis);
        seatOf(c, b.wallet);
        const fill = c.venue === 'jupiter'
          ? await readJupiterFill(sig, await getTx(o.rpc, sig, 1), { wallet: b.wallet, market: c.market, get: s => getTx(o.rpc, s, 1), history: historyFrom(o.rpc) })
          : readFill(sig, await getTx(o.rpc, sig), { wallet: b.wallet, market: c.market, markets: await markets(), bind: clashMemo(c.id) });
        // a keeper's fill counts once too: it can't be claimed again through another request transaction
        if (fill.fillSignature && fill.fillSignature !== sig && st.used[fill.fillSignature]) throw new LiteError('replay', `Fill already used (${st.used[fill.fillSignature]})`);
        acceptLeg(c, action, fill);
        st.used[sig] = `clash ${c.id} ${action} by ${b.wallet.slice(0, 6)}…`;
        if (fill.fillSignature && fill.fillSignature !== sig) st.used[fill.fillSignature] = `clash ${c.id} ${action} fill`;
        save(); scoreNow(c); return c;
      });
      if (method === 'GET' && sub === '/receipt-tx') {
        scoreNow(c);
        const wallet = String(q.get('wallet'));
        seatOf(c, wallet);
        if (!c.result) throw new LiteError('state', 'The clash is not scored yet');
        return receiptTx(wallet, clashReceiptMemo(c));
      }
      if (method === 'POST' && sub === '/receipt') return serial(async () => {
        const sig = admitted(b, c.genesis);
        seatOf(c, b.wallet);
        if (!c.result) throw new LiteError('state', 'The clash is not scored yet');
        const r = await readReceipt(sig, b.wallet, clashReceiptMemo(c));
        c.receipts.push(r); st.used[sig] = `clash ${c.id} receipt`; save(); return c;
      });
    }

    const callInput = (): SquadCallInput => {
      const input: SquadCallInput = { squad: String(b.squad ?? ''), market: String(b.market ?? 'SOL'), side: b.side, usd: Number(b.usd), members: b.members, expires: Number(b.expires) };
      if (input.market !== 'SOL') throw new LiteError('market', 'Mainnet Lite squad calls trade SOL');
      if (input.side !== 'long' && input.side !== 'short') throw new LiteError('input', 'Pick long or short');
      if (!(input.usd > 0 && input.usd <= 250)) throw new LiteError('input', 'Size must be above 0 and at most 250 USD per member');
      if (!Array.isArray(b.members)) throw new LiteError('input', 'members is a list');
      if (input.expires > now() + 24 * 3600) throw new LiteError('input', 'A call expires within 24 hours');
      return input;
    };
    if (method === 'GET' && p === '/lite/squad-calls') {
      const squad = q.get('squad'), wallet = q.get('wallet');
      if (!squad && !isWallet(wallet)) throw new LiteError('input', 'Ask for a squad or a wallet');
      return Object.values(st.squadCalls).filter(s => (!squad || s.squad === squad) && (!wallet || s.members.includes(wallet)))
        .sort((x, y) => y.createdAt - x.createdAt).slice(0, 20).map(callView);
    }
    if (method === 'POST' && p === '/lite/squad-call/propose') return serial(async () => {
      const input = callInput();
      checkCall(input, now());
      const first: SquadVote = { wallet: b.wallet, vote: b.vote, signature: b.signature };
      verifyVote(input, first);
      const s: SquadCall = { ...input, id: id(), genesis, createdAt: now(), status: 'voting', proposer: first.wallet, votes: [first], openUntil: 0,
        tally: { yes: 0, no: 0, members: input.members.length }, legs: {}, receipts: [] };
      settle(s);
      st.squadCalls[s.id] = s; save(); return callView(s);
    });
    if (method === 'POST' && p === '/lite/squad-call') return serial(async () => {
      const input = callInput();
      if (!Array.isArray(b.votes)) throw new LiteError('input', 'votes is a list');
      const tally = tallyVotes(input, b.votes, now());
      const s: SquadCall = { ...input, id: id(), genesis, createdAt: now(), status: 'passed', votes: b.votes, passedAt: now(), openUntil: now() + SQUAD_OPEN_SECS, tally, legs: {}, receipts: [] };
      st.squadCalls[s.id] = s; save();
      // one order per member, each for that member's own wallet; a member who can't trade yet gets the reason instead
      const orders = [];
      for (const wallet of s.members) {
        try { orders.push({ wallet, ...(await legTx(wallet, s.market, s.side, s.usd, 'open', undefined, squadMemo(s.id))) }); }
        catch (e) { orders.push({ wallet, setupRequired: scrub((e as Error).message) }); }
      }
      return { call: s, orders };
    });
    const sm = p.match(/^\/lite\/squad-call\/([1-9A-HJ-NP-Za-km-z]{4,16})(\/[a-z-]+)?$/);
    if (sm) {
      const s = st.squadCalls[sm[1]];
      if (!s) throw new LiteError('input', 'No such squad call', 404);
      const sub = sm[2] ?? '';
      const member = (w: unknown) => { if (typeof w !== 'string' || !s.members.includes(w)) throw new LiteError('seat', 'This wallet is not a member of the call'); return w; };
      if (method === 'GET' && sub === '') return callView(s);
      if (method === 'POST' && sub === '/vote') return serial(async () => {
        if (callView(s).status !== 'voting') throw new LiteError('vote', `The call is ${callView(s).status}`);
        const v: SquadVote = { wallet: member(b.wallet), vote: b.vote, signature: b.signature };
        if (s.votes!.some(x => x.wallet === v.wallet)) throw new LiteError('vote', 'You already voted on this call');
        verifyVote(s, v);
        s.votes!.push(v); settle(s); save(); return callView(s);
      });
      if (method === 'GET' && sub === '/leg-tx') {
        const wallet = member(q.get('wallet')), action = q.get('action');
        if (action !== 'open' && action !== 'close') throw new LiteError('input', 'action is open or close');
        if (callView(s).status !== 'passed') throw new LiteError('vote', 'The squad has not passed this call yet');
        const leg = s.legs[wallet];
        if (action === 'open' && (leg?.open || now() > s.openUntil)) throw new LiteError('window', leg?.open ? 'Your copy is already recorded' : 'The call closed for new copies');
        if (action === 'close' && !leg?.open) throw new LiteError('state', 'Record your copy first');
        return legTx(wallet, s.market, s.side, s.usd, action, leg?.open?.baseLots, squadMemo(s.id));
      }
      if (method === 'POST' && sub === '/leg') return serial(async () => {
        const action = b.action;
        if (action !== 'open' && action !== 'close') throw new LiteError('input', 'action is open or close');
        if (callView(s).status !== 'passed') throw new LiteError('vote', 'The squad has not passed this call yet');
        const sig = admitted(b, s.genesis);
        const wallet = member(b.wallet);
        const fill = readFill(sig, await getTx(o.rpc, sig), { wallet, market: s.market, markets: await markets(), bind: squadMemo(s.id) });
        // the same rules as a clash seat, on a one-seat clash whose window is the call's copy window
        const shadow: Clash = { id: s.id, genesis: s.genesis, cluster, venue: 'phoenix', market: s.market, usd: s.usd, windowSecs: SQUAD_OPEN_SECS, graceSecs: 365 * 86400,
          createdAt: s.createdAt, startsAt: s.createdAt, endsAt: s.openUntil, seats: [{ wallet, side: s.side, ...s.legs[wallet] }], result: null, receipts: [] };
        acceptLeg(shadow, action, fill);
        s.legs[wallet] = { open: shadow.seats[0].open, close: shadow.seats[0].close };
        st.used[sig] = `squad call ${s.id} ${action} by ${wallet.slice(0, 6)}…`;
        save(); return s;
      });
      if (method === 'GET' && sub === '/receipt-tx') {
        const wallet = member(q.get('wallet'));
        if (!Object.values(s.legs).some(l => l.open)) throw new LiteError('state', 'No member order recorded yet');
        return receiptTx(wallet, squadReceiptMemo(s));
      }
      if (method === 'POST' && sub === '/receipt') return serial(async () => {
        const sig = admitted(b, s.genesis);
        const wallet = member(b.wallet);
        s.receipts.push(await readReceipt(sig, wallet, squadReceiptMemo(s)));
        st.used[sig] = `squad call ${s.id} receipt`; save(); return s;
      });
    }
    throw new LiteError('input', 'not found', 404);
  }

  const body = (req: http.IncomingMessage) => new Promise<any>((ok, bad) => {
    let s = ''; req.on('data', (ch) => { s += ch; if (s.length > 64_000) { bad(new LiteError('input', 'Body too large', 413)); req.destroy(); } });
    req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch { bad(new LiteError('input', 'Body must be JSON')); } });
  });
  // CORS: any origin by default (no cookies or credentials here); CLASHY_LITE_ORIGINS narrows it to a list
  // (exact origins, or *.example.app for any subdomain)
  const origins = (o.origins ?? '').split(',').map(x => x.trim()).filter(Boolean);
  const allowed = (origin: string) => origins.some(a => a === origin || (a.startsWith('https://*.') && origin.startsWith('https://') && origin.endsWith(a.slice('https://*'.length))));
  const server = http.createServer(async (req, res) => {
    const origin = String(req.headers.origin ?? '');
    if (!origins.length) res.setHeader('Access-Control-Allow-Origin', '*');
    else if (allowed(origin)) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
    res.setHeader('Access-Control-Allow-Headers', 'content-type');
    res.setHeader('content-type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') return res.end();
    const send = (code: number, x: unknown) => { res.statusCode = code; res.end(JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))); };
    try {
      const url = new URL(req.url ?? '/', 'http://x');
      return send(200, await route(req.method ?? 'GET', url, req.method === 'POST' ? await body(req) : {}));
    } catch (e) {
      if (e instanceof LiteError) return send(e.status, { error: e.message, code: e.code });
      if (e instanceof R.Refused) return send(400, { error: e.message, code: 'input' });
      return send(502, { error: scrub((e as Error).message ?? String(e)), code: 'setup' });
    }
  });
  await new Promise<void>((ok) => server.listen(o.port, o.bind ?? '127.0.0.1', ok));
  return { server, cluster, genesis, close: () => new Promise<void>((ok) => server.close(() => ok())) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // its own CLASHY_LITE_RPC, else the venues' read-only mainnet RPC the hedger and router use (env/hedger.env on the VPS)
  const rpc = process.env.CLASHY_LITE_RPC || process.env.CLASHY_PHOENIX_RPC;
  if (!rpc) { console.error('Setup required: CLASHY_LITE_RPC or CLASHY_PHOENIX_RPC (a Solana mainnet RPC; read and forward only, never signs)'); process.exit(1); }
  const port = Number(process.env.CLASHY_LITE_PORT ?? 8794);
  const dir = process.env.CLASHY_LITE_DIR ?? fileURLToPath(new URL('../../.lite/', import.meta.url));
  try {
    const lite = await startLite({ rpc, allowFork: process.env.CLASHY_LITE_ALLOW_FORK === '1', dir, port, bind: process.env.CLASHY_LITE_BIND, builder: process.env.CLASHY_FLIGHT_BUILDER ?? null, origins: process.env.CLASHY_LITE_ORIGINS });
    console.log(`[lite] Mainnet Lite on :${port} (${lite.cluster}, genesis ${lite.genesis.slice(0, 8)}…, builder ${process.env.CLASHY_FLIGHT_BUILDER ? 'set' : 'none'})`);
  } catch (e) { console.error(scrub((e as Error).message)); process.exit(1); }
}
