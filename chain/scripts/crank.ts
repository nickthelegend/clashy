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
import { HISTORY_FILE, SAMPLE_EVERY_SECS, appendSample, trimSamples } from './price-history.ts';
import { applyDueChanges } from './apply-due.ts';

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
 *  (tick_duel / tick_round every second, the keeper PDA sends them home with the payout), so this loop only steps in
 *  BACKUP_SECS after a bell the crank missed; older games without a crank are checked every 2 s as before. A game nobody
 *  could finish within VOID_GRACE_SECS of its bell is voided (refunds / current leaders). */
const BACKUP_SECS = 10;
const KEEPER = PublicKey.findProgramAddressSync([Buffer.from('keeper')], baseProgram.programId)[0];
const cranked = !!(await erProgram.provider.connection.getAccountInfo(KEEPER).catch(() => null));
/** Each coin's price account as the config names it (a Clashy feed, or MagicBlock's oracle for crypto). */
const feedOf = (coin: number) => cfg.coins[coin]?.feed ?? P.feed(coin);
console.log(`keeper: ${cranked ? `MagicBlock cranks finish games (keeper ${KEEPER.toBase58().slice(0, 6)}…); this loop is the backup after ${BACKUP_SECS} s` : 'no on-chain keeper; checking every live game'}`);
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
    if (cranked && now < bell + BACKUP_SECS) continue;
    try {
      await sendEr(late ? erProgram.methods.voidDuel().accountsPartial({ payer: crank.publicKey, duel })
        : erProgram.methods.checkDuel().accountsPartial({ payer: crank.publicKey, duel, price: feedOf(d.coin) }), crank, crank);
      acted++;
    } catch (e) { if (now > bell) console.error(`keeper: duel ${duel.toBase58().slice(0, 6)}… ${(e as Error).message.split('\n')[0]}`); }
  }
  for (const { publicKey: tournament, account: t } of tours) {
    if (t.status !== LIVE_TOUR) continue;
    const bell = Number(t.roundStartedAt) + t.roundSecs;
    if (now < bell + (cranked ? BACKUP_SECS : 0)) continue;
    try {
      await sendEr(now > bell + VOID_GRACE_SECS ? erProgram.methods.voidTournament().accountsPartial({ payer: crank.publicKey, tournament })
        : erProgram.methods.resolveRound().accountsPartial({ payer: crank.publicKey, tournament, price: feedOf(t.coin) }), crank, crank);
      acted++;
    } catch (e) { console.error(`keeper: royale ${tournament.toBase58().slice(0, 6)}… ${(e as Error).message.split('\n')[0]}`); }
  }
  acted += await keepTrades(now);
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
    const stuckLive = t.status === T_LIVE && now > bell + BELL_WINDOW_SECS + BACKUP_SECS;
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
const W_SETTLED = 2, W_CANCELLED = 3, R_SETTLED = 3, R_CANCELLED = 4, TR_SETTLED = 3, TR_CANCELLED = 4;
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
const HEARTBEAT = process.env.CLASHY_CRANK_HEARTBEAT ?? new URL('../.localnet/crank-heartbeat.json', import.meta.url).pathname;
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
process.on('SIGINT', () => { stop = true; });
process.on('SIGTERM', () => { stop = true; });
while (!stop) {
  const t0 = Date.now();
  try {
    const px = await pushPrices().then((p) => { health.lastPushAt = Date.now(); return p; }, (e: Error) => { health.pushErrors++; health.lastError = e.message.split('\n')[0]; throw e; });
    if (n % 5 === 0) { await pushBasePrices(px); health.lastBasePushAt = Date.now(); }
    if (Date.now() - lastSample >= SAMPLE_EVERY_SECS * 1000) {
      lastSample = Date.now();
      appendSample({ t: Math.floor(lastSample / 1000), p: Object.fromEntries(COINS.map((c, i) => [c.symbol, Number(px[i]) / PRICE_SCALE])) });
    }
    if (Date.now() - lastTrim >= 3_600_000) { lastTrim = Date.now(); trimSamples(); }
    if (n % 2 === 0) {
      // the keeper never stops the price pushes: its own failures are logged once and the loop goes on
      await keep().then(() => { keeperOff = ''; health.lastKeepAt = Date.now(); }).catch((e: Error) => {
        const msg = e.message.split('\n')[0];
        if (msg !== keeperOff) console.error(`${new Date().toISOString()} keeper: ${msg}`);
        keeperOff = msg;
      });
    }
    // audit N-6 (round 2): a due admin change is applied within a minute, so it never holds up game starts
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
