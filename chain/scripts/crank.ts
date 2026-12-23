// Clashy price crank: pushes live Coinbase prices into the delegated feeds on the rollup every second,
// and into the never-delegated Solana base feeds every 5 s (one transaction for all coins) for
// Solana-side reads (clan trades). Rollup feeds are not committed back: MagicBlock sponsors only a
// few commits per delegated account.
// It also does first-time setup (config, feeds, delegation) on a fresh stack, and records one sample a minute of the
// prices it pushed to chain/.localnet/price-history.jsonl (last 7 days; served by the sponsor relay at GET /history).
// Every price is checked against a second source first (Kraken for crypto, GeckoTerminal for the tokenized stocks) and
// the program bounds each push (audit H-4). Health: GET /health on CLASHY_CRANK_HEALTH_PORT (default 8789) and a
// heartbeat file (CLASHY_CRANK_HEARTBEAT, default .localnet/crank-heartbeat.json) that scripts/watchdog.ts reads.
//
//   npx tsx scripts/crank.ts          (Ctrl-C to stop)
import { BASE_URL, COINS, IS_LOCAL, P, PRICE_SCALE, PublicKey, Transaction, authority, base, baseProgram, crank, ensureSetup, erProgram, pushBasePrices, pushPrices, sendEr, sleep, sourceStats } from '../tests/common.ts';
import { sendAndConfirmTransaction } from '@solana/web3.js';
import { createServer } from 'node:http';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HISTORY_FILE, SAMPLE_EVERY_SECS, appendSample, trimSamples } from './price-history.ts';
import { applyDueChanges } from './apply-due.ts';
import { abandonStuckDuels, abortStuckDuels, refundExpiredGames, settleHomeGames } from './stuck-duels.ts';
import { background, inTurn } from './send-fast.ts';
import { warBells as makeWarBells } from './war-bells.ts';

// The rake goes to the USDC account of CLASHY_TREASURY (a wallet address); locally, the admin key's.
const treasury = process.env.CLASHY_TREASURY ? new PublicKey(process.env.CLASHY_TREASURY)
  : IS_LOCAL ? authority.publicKey
  : !process.argv.includes('--setup-only') ? PublicKey.default
  : (() => { throw new Error(`Setup required: set CLASHY_TREASURY (rake wallet) to run against ${BASE_URL}`); })();
// Setup needs the admin key, so it runs only on the local stack or with --setup-only (a deploy step, run with
// CLASHY_ROLE=admin). The always-on crank holds only the crank key (audit C1) and just checks it is the config's crank.
const setup = IS_LOCAL || process.argv.includes('--setup-only');
const cfg = setup ? await ensureSetup(treasury) : await baseProgram.account.config.fetch(P.config);
if (!cfg.crank.equals(crank.publicKey)) throw new Error(`Setup required: this crank key (${crank.publicKey.toBase58()}) is not the program's crank; run the setup with the admin key`);
if (process.argv.includes('--setup-only')) {
  console.log(`setup done on ${BASE_URL} · vrf required ${cfg.vrfRequired} · queue ${cfg.vrfQueue.toBase58()} · ${cfg.coinCount} coins`);
  process.exit(0);
}
console.log(`crank up · treasury ${cfg.treasury.toBase58()} · crank ${crank.publicKey.toBase58()} · ${cfg.coinCount} coins`);
console.log(`price history: ${trimSamples()} samples kept (last 7 days) in ${HISTORY_FILE}`);
/** The backup keeper (audit M-H1/M-H2). Games started with start_*_cranked are finished on chain by a MagicBlock crank
 *  (tick_duel / tick_round every second, the keeper PDA sends them home with the payout); this loop sets entries still
 *  waiting and checks every game from its bell; games without a crank are checked every second. Round 3 (R3-2, R3-5):
 *  check_duel / resolve_round apply the ticks' rule, so a check past the bell window voids the game (refunds) rather
 *  than score it at a late price, and only this crank key may send them. A game nobody could finish within
 *  VOID_GRACE_SECS of its bell is voided (refunds / current leaders). */
const KEEPER = PublicKey.findProgramAddressSync([Buffer.from('keeper')], baseProgram.programId)[0];
const cranked = !!(await erProgram.provider.connection.getAccountInfo(KEEPER).catch(() => null));
/** Each coin's price account as the config names it (a Clashy feed, or MagicBlock's oracle for crypto). */
const feedOf = (coin: number) => cfg.coins[coin]?.feed ?? P.feed(coin);
console.log(`keeper: ${cranked ? `MagicBlock cranks finish games (keeper ${KEEPER.toBase58().slice(0, 6)}…); this loop is the backup from the bell` : 'no on-chain keeper; checking every live game'}`);
const VOID_GRACE_SECS = 120;
const LIVE_DUEL = 3, LIVE_TOUR = 1;
let keeperOff = '';
async function keep() {
  const now = Date.now() / 1000;
  const [duels, tours] = await Promise.all([erProgram.account.duel.all(), erProgram.account.tournament.all()]);
  let acted = 0;
  for (const { publicKey: duel, account: d } of duels) {
    if (d.status !== LIVE_DUEL) continue;
    const bell = Number(d.startTs) + d.lenSecs;
    const late = now > bell + VOID_GRACE_SECS;
    // round 3: the entry (R3-6) and the bell window (R3-5) are seconds long, so the backup no longer waits: it sets a
    // waiting entry and checks every game from its bell on (a MagicBlock tick and this check apply the same rule)
    if (cranked && Number(d.entryPrice) > 0 && now < bell) continue;
    try {
      await sendEr(late ? erProgram.methods.voidDuel().accountsPartial({ payer: crank.publicKey, duel })
        : erProgram.methods.checkDuel().accountsPartial({ payer: crank.publicKey, duel, price: feedOf(d.coin) }), crank, crank);
      acted++;
    } catch (e) { if (now > bell) console.error(`keeper: duel ${duel.toBase58().slice(0, 6)}… ${(e as Error).message.split('\n')[0]}`); }
  }
  for (const { publicKey: tournament, account: t } of tours) {
    if (t.status !== LIVE_TOUR) continue;
    const bell = Number(t.roundStartedAt) + t.roundSecs;
    if (Number(t.roundPrice) > 0 && now < bell) continue;
    try {
      await sendEr(now > bell + VOID_GRACE_SECS ? erProgram.methods.voidTournament().accountsPartial({ payer: crank.publicKey, tournament })
        : erProgram.methods.resolveRound().accountsPartial({ payer: crank.publicKey, tournament, price: feedOf(t.coin) }), crank, crank);
      acted++;
    } catch (e) { console.error(`keeper: royale ${tournament.toBase58().slice(0, 6)}… ${(e as Error).message.split('\n')[0]}`); }
  }
  acted += await keepTrades(now);
  acted += await warBells(now);
  return acted;
}

/** Game trades (each mini-game round's real position) are scored at the bell by the MagicBlock crank start_trade
 *  schedules (audit C-1: nobody can score one later at a price they pick); this is the backup. On the rollup: void a
 *  live trade no tick finished by its bell window (only a refund is possible then), or one that never started within
 *  TRADE_SETUP_SECS. On Solana: settle a finished trade the Magic Action missed, and cancel one that was opened but never
 *  handed to the rollup (both refund in full). */
const TRADE_SETUP_SECS = 120;
const BELL_WINDOW_SECS = 5;
const T_OPEN = 0, T_LIVE = 1, T_FINISHED = 2;
const pdaOf = (...s: Buffer[]) => PublicKey.findProgramAddressSync(s, baseProgram.programId)[0];
const HOUSE = pdaOf(Buffer.from('house'));
const tVault = (t: PublicKey) => pdaOf(Buffer.from('gtvault'), t.toBuffer());
const usdcAtaOf = (owner: PublicKey) => PublicKey.findProgramAddressSync([owner.toBuffer(), new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA').toBuffer(), cfg.usdcMint.toBuffer()], new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'))[0];
async function keepTrades(now: number) {
  let acted = 0;
  const onEr = await erProgram.account.gameTrade.all().catch(() => []);
  const desk = onEr.length ? await baseProgram.account.desk.fetch(pdaOf(Buffer.from('desk'))) : null;
  for (const { publicKey: trade, account: t } of onEr) {
    const bell = Number(t.startTs) + t.lenSecs;
    const stuckLive = t.status === T_LIVE && now > bell + BELL_WINDOW_SECS + 10; // void_trade allows it 5 s after the window
    const neverStarted = t.status === T_OPEN && now > Number(t.openedAt) + TRADE_SETUP_SECS;
    // before the bell a perp may be knocked out: check it (only a -100% knockout can finish it early)
    const perpCheck = t.status === T_LIVE && t.kind === 0 && now < bell && !cranked;
    if (!(stuckLive || neverStarted || perpCheck)) continue;
    try {
      await sendEr(stuckLive || neverStarted ? erProgram.methods.voidTrade().accountsPartial({ payer: crank.publicKey, trade })
        : erProgram.methods.checkTrade().accountsPartial({ payer: crank.publicKey, trade, price: desk!.markets[t.market]! }), crank, crank);
      acted++;
      if (stuckLive) health.tradesVoided++;
    } catch (e) { console.error(`keeper: trade ${trade.toBase58().slice(0, 6)}… ${(e as Error).message.split('\n')[0]}`); }
  }
  const home = await baseProgram.account.gameTrade.all().catch(() => []);
  for (const { publicKey: trade, account: t } of home) {
    const accounts = { trade, vault: tVault(trade), playerUsdc: usdcAtaOf(t.player), house: HOUSE, rentPayer: t.rentPayer };
    try {
      if (t.status === T_FINISHED && now > Number(t.endTs) + 30) {
        await baseProgram.methods.settleTrade().accountsPartial({ ...accounts, treasury: cfg.treasury }).rpc(); // the crank role pays: baseProgram signs with the crank key
        acted++;
      } else if (t.status === T_OPEN && now > Number(t.openedAt) + TRADE_SETUP_SECS) {
        const info = await base.getAccountInfo(trade);
        if (info?.owner.equals(baseProgram.programId)) {
          await baseProgram.methods.cancelTrade().accountsPartial(accounts).rpc(); // the crank role pays: baseProgram signs with the crank key
          acted++;
        }
      }
    } catch (e) { console.error(`keeper: trade ${trade.toBase58().slice(0, 6)}… ${(e as Error).message.split('\n')[0]}`); }
  }
  return acted;
}

/** Round 4 (R4-3): squad wars' open positions are marked at the bell and the war settled (or voided when no coin
 *  had a price at the bell) by this crank: scripts/war-bells.ts, tested in tests/crank-warbell.test.ts. Round 5 (R5-1): it also prices
 *  each war trade's entry from a push published after the execution. */
/** Solana price pushes go one after another: the loop's every 5 s and the wars' own. */
const baseTurn = inTurn();
const warBells = makeWarBells({
  program: baseProgram, base, crank, treasury: cfg.treasury, P, pushBasePrices: () => baseTurn(() => pushBasePrices()), voidGraceSecs: VOID_GRACE_SECS, coinCount: cfg.coinCount,
  onPush: () => { health.lastBasePushAt = Date.now(); },
});

/** Rent back for the sponsor: settled and cancelled duels older than DUEL_KEEP_SECS (14 days, kept for match pages,
 *  history and the weekly cup) are closed, up to 8 per transaction, once an hour. The crank pays the fee (5,000
 *  lamports a signature); each duel's rent (about 0.0028 SOL) goes to whoever paid it. */
const DUEL_KEEP_SECS = 14 * 86_400;
const SETTLED = 5, CANCELLED = 6;
async function sweepDuels() {
  const now = Date.now() / 1000;
  const old = (await baseProgram.account.duel.all()).filter(({ account: d }) => (d.status === SETTLED || d.status === CANCELLED) && !d.vrfPending
    && now > Math.max(Number(d.endTs), Number(d.expiresAt), Number(d.matchedAt)) + DUEL_KEEP_SECS + 60);
  let closed = 0;
  for (let i = 0; i < old.length; i += 8) {
    const batch = old.slice(i, i + 8);
    const ixs = await Promise.all(batch.map(({ publicKey: duel, account: d }) => baseProgram.methods.closeDuel().accountsPartial({ duel, rentPayer: d.rentPayer }).instruction()));
    try { await sendAndConfirmTransaction(base, new Transaction().add(...ixs), [crank], { commitment: 'confirmed' }); closed += batch.length; }
    catch (e) { console.error(`sweep: ${(e as Error).message.split('\n')[0]}`); }
  }
  if (closed) console.log(`${new Date().toISOString()} closed ${closed} old duels; their rent went back to the sponsor`);
  await sweepRest(now);
}

/** Rent back for the rest (audit H-2): trades a day after they settle, wars and Royales DUEL_KEEP_SECS after they end. */
const TRADE_KEEP_SECS = 86_400;
/** Account sizes of the round-5 squad records (8-byte discriminator + InitSpace; state.rs, rent_payer appended). */
const PROPOSAL_LEN = 8 + 136, VOTE_LEN = 8 + 106, POSITION_LEN = 8 + 126;
const W_SETTLED = 2, W_CANCELLED = 3, R_SETTLED = 3, R_CANCELLED = 4, TR_SETTLED = 3, TR_CANCELLED = 4, POOL_SETTLED = 2, POOL_REFUND = 3;
let cfgTreasury: PublicKey | undefined;
async function sweepRest(now: number) {
  const ixs: { what: string; ix: Promise<import('@solana/web3.js').TransactionInstruction> }[] = [];
  for (const { publicKey: trade, account: t } of await baseProgram.account.gameTrade.all().catch(() => [])) {
    if ((t.status === TR_SETTLED || t.status === TR_CANCELLED) && now > Math.max(Number(t.endTs), Number(t.openedAt)) + TRADE_KEEP_SECS + 60) {
      ixs.push({ what: 'trade', ix: baseProgram.methods.closeTrade().accountsPartial({ trade, rentPayer: t.rentPayer }).instruction() });
    }
  }
  for (const { publicKey: war, account: w } of await baseProgram.account.war.all().catch(() => [])) {
    if ((w.status === W_SETTLED || w.status === W_CANCELLED) && now > Math.max(Number(w.endTs), Number(w.startTs)) + DUEL_KEEP_SECS + 60) {
      ixs.push({ what: 'war', ix: baseProgram.methods.closeWar().accountsPartial({ war, rentPayer: w.rentPayer }).instruction() });
    }
  }
  // round 3 (R3-1): every ticket of a settled, cancelled or voided war is paid to its owner's own USDC account (the last
  // claim closes the pool and the vault); vote locks whose last vote has closed give their rent back (R3-9)
  const pools = (await baseProgram.account.warPool.all().catch(() => [])).filter(({ account: p }) => p.state === POOL_SETTLED || p.state === POOL_REFUND);
  if (pools.length) {
    const tickets = await baseProgram.account.warTicket.all().catch(() => []);
    for (const { publicKey: pool, account: p } of pools) {
      for (const { publicKey: ticket, account: t } of tickets.filter(({ account: t }) => t.war.equals(p.war))) {
        ixs.push({ what: 'war ticket', ix: baseProgram.methods.claimWar().accountsPartial({
          signer: crank.publicKey, pool, ticket, ticketRentPayer: t.rentPayer, vault: PublicKey.findProgramAddressSync([Buffer.from('vault'), p.war.toBuffer()], baseProgram.programId)[0],
          walletUsdc: usdcAtaOf(t.wallet), treasury: cfgTreasury ??= (await baseProgram.account.config.fetch(P.config)).treasury, poolRentPayer: p.rentPayer,
        }).instruction() });
      }
    }
  }
  for (const { publicKey: voteLock, account: l } of await baseProgram.account.voteLock.all().catch(() => [])) {
    if (now > Number(l.lockedUntil) + 60) ixs.push({ what: 'vote lock', ix: baseProgram.methods.closeVoteLock().accountsPartial({ voteLock, rentPayer: l.rentPayer }).instruction() });
  }
  // round 5 (R3-9): squad records give their rent back once over: votes when their proposal is over, proposals and
  // positions a day after they ended (the squad screen shows them until then). Only records of the current size are
  // read (a record made before round 5 is closable once migrate_record has grown it).
  const P_EXECUTED = 1, P_REJECTED = 2;
  const props = await baseProgram.account.proposal.all([{ dataSize: PROPOSAL_LEN }]).catch(() => []);
  const over = new Set(props.filter(({ account: p }) => p.status === P_EXECUTED || p.status === P_REJECTED).map(({ publicKey }) => publicKey.toBase58()));
  for (const { publicKey: proposal, account: p } of props) {
    if (over.has(proposal.toBase58()) && now > Number(p.deadline) + TRADE_KEEP_SECS + 60) {
      ixs.push({ what: 'proposal', ix: baseProgram.methods.closeProposal().accountsPartial({ proposal, rentPayer: p.rentPayer }).instruction() });
    }
  }
  for (const { publicKey: vote, account: v } of await baseProgram.account.vote.all([{ dataSize: VOTE_LEN }]).catch(() => [])) {
    if (over.has(v.proposal.toBase58())) ixs.push({ what: 'vote', ix: baseProgram.methods.closeVote().accountsPartial({ vote, proposal: v.proposal, rentPayer: v.rentPayer }).instruction() });
  }
  for (const { publicKey: position, account: q } of await baseProgram.account.clanPosition.all([{ dataSize: POSITION_LEN }]).catch(() => [])) {
    if (!q.open && now > Number(q.closedAt) + TRADE_KEEP_SECS + 60) {
      ixs.push({ what: 'squad position', ix: baseProgram.methods.closeClanPosition().accountsPartial({ position, rentPayer: q.rentPayer }).instruction() });
    }
  }
  for (const { publicKey: tournament, account: r } of await baseProgram.account.tournament.all().catch(() => [])) {
    if ((r.status === R_SETTLED || r.status === R_CANCELLED) && !r.vrfPending && now > Math.max(Number(r.createdAt), Number(r.roundStartedAt)) + DUEL_KEEP_SECS + 60) {
      ixs.push({ what: 'royale', ix: baseProgram.methods.closeTournament().accountsPartial({ tournament, rentPayer: r.rentPayer }).instruction() });
    }
  }
  const counts: Record<string, number> = {};
  for (let i = 0; i < ixs.length; i += 8) {
    const batch = ixs.slice(i, i + 8);
    try {
      await sendAndConfirmTransaction(base, new Transaction().add(...(await Promise.all(batch.map((b) => b.ix)))), [crank], { commitment: 'confirmed' });
      for (const b of batch) counts[b.what] = (counts[b.what] ?? 0) + 1;
    } catch (e) { console.error(`sweep: ${(e as Error).message.split('\n')[0]}`); }
  }
  if (Object.keys(counts).length) console.log(`${new Date().toISOString()} closed ${Object.entries(counts).map(([k, v]) => `${v} ${k}s`).join(', ')}; rent back to who paid it`);
}

// ---- health (audit M6: the crank was dead for two days and nobody noticed)
const health = {
  startedAt: new Date().toISOString(), lastPushAt: 0, lastBasePushAt: 0, lastKeepAt: 0, pushErrors: 0, lastError: '', tradesVoided: 0,
  crank: crank.publicKey.toBase58(),
};
const HEARTBEAT = process.env.CLASHY_CRANK_HEARTBEAT ?? fileURLToPath(new URL('../.localnet/crank-heartbeat.json', import.meta.url));
mkdirSync(dirname(HEARTBEAT), { recursive: true });
async function snapshot() {
  const now = Date.now();
  const lamports = await base.getBalance(crank.publicKey).catch(() => -1);
  const pushAge = health.lastPushAt ? Math.round((now - health.lastPushAt) / 1000) : null;
  return {
    ok: pushAge !== null && pushAge < 30, service: 'clashy-crank', at: new Date(now).toISOString(), ...health,
    pushAgeSecs: pushAge, basePushAgeSecs: health.lastBasePushAt ? Math.round((now - health.lastBasePushAt) / 1000) : null,
    crankSol: lamports >= 0 ? lamports / 1e9 : null, sources: { ...sourceStats },
  };
}
function beat() {
  void snapshot().then((s) => { writeFileSync(`${HEARTBEAT}.tmp`, JSON.stringify(s)); renameSync(`${HEARTBEAT}.tmp`, HEARTBEAT); }).catch(() => undefined);
}
const HEALTH_PORT = Number(process.env.CLASHY_CRANK_HEALTH_PORT ?? 8789);
const healthServer = createServer((req, res) => {
  if (req.url?.split('?')[0] !== '/health') { res.writeHead(404).end(); return; }
  void snapshot().then((s) => {
    res.writeHead(s.ok ? 200 : 503, { 'content-type': 'application/json' });
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify(s));
  });
});
healthServer.on('error', (e) => console.error(`health: ${(e as Error).message} (port ${HEALTH_PORT}); the heartbeat file still works`));
healthServer.listen(HEALTH_PORT, process.env.CLASHY_CRANK_HEALTH_HOST ?? '127.0.0.1');

let n = 0;
let stop = false;
let lastSweep = 0;
let lastSample = 0;
let lastTrim = Date.now();
const unpaid = new Set<string>(); // finished games seen home but unpaid on the last scan (settleHomeGames)
process.on('SIGINT', () => { stop = true; });
process.on('SIGTERM', () => { stop = true; });
// Neither may hold up the rollup prices: a game is scored only at a price published within 2 s of its bell
const failOnce = (e: Error) => {
  const msg = e.message.split('\n')[0]!;
  if (msg !== keeperOff) console.error(`${new Date().toISOString()} keeper: ${msg}`);
  keeperOff = msg;
};
const inBackground = background(failOnce);
const basePush = background((e) => { health.pushErrors++; health.lastError = e.message.split('\n')[0]!; console.error(`${new Date().toISOString()} Solana prices: ${health.lastError}`); });
while (!stop) {
  const t0 = Date.now();
  try {
    const px = await pushPrices().then((p) => { health.lastPushAt = Date.now(); return p; }, (e: Error) => { health.pushErrors++; health.lastError = e.message.split('\n')[0]; throw e; });
    if (n % 5 === 0) basePush(() => baseTurn(() => pushBasePrices(px)).then(() => { health.lastBasePushAt = Date.now(); }));
    if (Date.now() - lastSample >= SAMPLE_EVERY_SECS * 1000) {
      lastSample = Date.now();
      appendSample({ t: Math.floor(lastSample / 1000), p: Object.fromEntries(COINS.map((c, i) => [c.symbol, Number(px[i]) / PRICE_SCALE])) });
    }
    if (Date.now() - lastTrim >= 3_600_000) { lastTrim = Date.now(); trimSamples(); }
    {
      // every second (round 3, R3-5: a bell is scored only at a price published within 2 s after it, so a backup check
      // every 2 s could miss it and void the game). The keeper never stops the price pushes: it runs beside them, one pass
      // at a time, and its own failures are logged once
      inBackground(() => keep().then(() => { keeperOff = ''; health.lastKeepAt = Date.now(); }));
    }
    // audit N-6 (round 2): a due admin change is applied within a minute, so it never holds up game starts
    // a matched duel that never reached the rollup refunds both stakes once its setup window has passed (scripts/stuck-duels.ts)
    if (n % 60 === 45) void abortStuckDuels(baseProgram, base, cfg).catch((e: Error) => console.error(`abort: ${e.message.split('\n')[0]}`));
    // the same for a private clash on the rollup where a player never made a call
    if (n % 60 === 15) void abandonStuckDuels(erProgram, (b) => sendEr(b, crank, crank), crank.publicKey).catch((e: Error) => console.error(`abandon: ${e.message.split('\n')[0]}`));
    // a finished game whose settle Magic Action failed: the keeper pays it out, nobody has to come back for it
    if (n % 60 === 0) void settleHomeGames(baseProgram, cfg, unpaid).catch((e: Error) => console.error(`settle: ${e.message.split('\n')[0]}`));
    if (n % 60 === 50) void refundExpiredGames(baseProgram, cfg).catch((e: Error) => console.error(`refund: ${e.message.split('\n')[0]}`));
    if (n % 60 === 30) void applyDueChanges(crank).catch((e: Error) => console.error(`apply-due: ${e.message.split('\n')[0]}`));
    if (Date.now() - lastSweep >= 3_600_000) { lastSweep = Date.now(); void sweepDuels().catch((e: Error) => console.error(`sweep: ${e.message.split('\n')[0]}`)); }
    if (n % 30 === 0) console.log(`${new Date().toISOString()} pushed ${px.map((p) => (Number(p) / 1e6).toFixed(2)).join(' / ')} · rollup every 1 s, Solana every 5 s`);
  } catch (e) {
    console.error(`${new Date().toISOString()} crank error: ${(e as Error).message.split('\n')[0]}`);
  }
  if (n % 5 === 0) beat();
  n++;
  await sleep(Math.max(0, 1000 - (Date.now() - t0)));
}
healthServer.close();
console.log('crank stopped');
