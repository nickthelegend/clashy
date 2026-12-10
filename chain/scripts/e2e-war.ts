// MIT · Copyright (c) 2026 Nivesh Gajengi
// One real squad war on devnet with round-3 enlistment (R3-1), every move signed by the player who makes it and
// sponsored through the relay (fee payer = the relay's sponsor, as in the app). Two phases, because devnet's squad
// rules make a declared war wait out its notice (86,400 s) before it can be accepted:
//
//   declare  five fresh test players (0 SOL; A1 captains squad A with A2 and A3, B1 captains squad B with B2) set up
//            their players, wait out the relay's 10-minute warm-up, found and join the two squads, deposit into the
//            chests; A1 declares the war; A1, A2, B1 and B2 enlist half their shares; B1's early accept is refused
//            on chain (WarNotice); A3, who did not enlist, withdraws from the chest while the war is declared.
//   fight    once the notice has run: B1 accepts, A3 withdraws the rest of their shares mid-war, each squad opens a
//            war trade voted by its tickets (round 4, R4-1/R4-2: A long SOL, B short SOL; only enlisted members
//            propose, vote and execute, weighted by their tickets, and a trade needs a majority of its side's tickets),
//            A3 (no ticket) is refused a vote and B1 a mid-war close (WarBell). Round 5 (R5-1/R5-2): each trade needs
//            yes from both of its side's members, opens with no entry price, and the crank key prices its entry from a
//            base push published after the execution; a vote window past the war's last call is refused (WarLastCall).
//            At the end the crank key marks both positions at a price published right after the bell (R4-3, in
//            slices: R5-3), anyone settles, and each ticket owner
//            claims: each side's payout split pro rata over its tickets. Then every member cashes out and the
//            leftover test USDC goes back to the bank.
//
// Needs the loopback relay in dev-open mode (CLASHY_RELAY_DEV_OPEN=1, port 8790; CLASHY_RELAY_URL to change), then
// from chain/ with .devnet.env sourced and `unset CLASHY_FAUCET; export CLASHY_TEST_USDC_FROM=.keys/devnet-deployer.json`:
//   npx tsx scripts/e2e-war.ts declare            → evidence/e2e-war-<date>.log, keys in .keys/e2e-war-<id>.json
//   npx tsx scripts/e2e-war.ts fight <id>         (after the notice; the declare run prints when)
// Every check reads the chain. The player keys stay in .keys/ (gitignored) and are never printed.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Transaction } from '@solana/web3.js';
import { BN, Keypair, P, PublicKey, USDC, USDC_MINT, base, baseProgram, programFor, returnUsdc, sleep, tokenBalance, usdcAta, usdcOf, usdcPlayer } from '../tests/common.ts';
import { pushBasePrices } from '../tests/common.ts';
import { markBell, openPositionsOf, priceEntries, ro, sharesOf, ticketsOf, yesVotesOf } from '../tests/wars.ts';

const RELAY = process.env.CLASHY_RELAY_URL ?? 'http://127.0.0.1:8790';
const LOG = process.env.E2E_LOG ?? new URL(`../evidence/e2e-war-${new Date().toISOString().slice(0, 10)}.log`, import.meta.url);
const log = (m: string) => { const l = `${new Date().toISOString()} ${m}`; console.log(l); appendFileSync(LOG, `${l}\n`); };
const ex = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

const info = (await (await fetch(`${RELAY}/info`)).json()) as { sponsor: string; authRequired: boolean };
if (info.authRequired) throw new Error(`the relay at ${RELAY} requires a sign-in; run the loopback relay with CLASHY_RELAY_DEV_OPEN=1`);
const relaySponsor = new PublicKey(info.sponsor);
const pay = { payer: relaySponsor };

/** Signs as the player only, then the relay checks, co-signs as fee payer and sends it. A refusal throws with its logs. */
async function send(label: string, kp: Keypair | null, builder: { transaction(): Promise<Transaction> }) {
  const tx = await builder.transaction();
  tx.feePayer = relaySponsor;
  tx.recentBlockhash = (await base.getLatestBlockhash('confirmed')).blockhash;
  if (kp) tx.partialSign(kp);
  const r = await fetch(`${RELAY}/relay`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tx: tx.serialize({ requireAllSignatures: false }).toString('base64'), layer: 'base' }) });
  const j = (await r.json()) as { sig?: string; error?: string; logs?: string[] };
  if (!r.ok || !j.sig) {
    const why = (j.logs ?? []).filter((l) => /Error|failed/i.test(l)).slice(-2).join(' | ');
    throw new Error(`${label}: relay ${r.status} ${j.error ?? ''}${why ? ` · ${why}` : ''}`);
  }
  log(`${label}: ${j.sig}`);
  return j.sig;
}

const chestMove = (kp: Keypair, clan: PublicKey) => ({ wallet: kp.publicKey, clan, member: P.member(clan, kp.publicKey), chest: P.chest(clan), walletUsdc: usdcAta(kp.publicKey) });
const u = (n: number | BN | bigint) => (Number(n.toString()) / USDC).toFixed(6).replace(/\.?0+$/, '');

type State = { id: string; nameA: string; nameB: string; war: string; keys: Record<string, number[]> };
const phase = process.argv[2] ?? 'declare';
const rules = await baseProgram.account.guard.fetch(P.guard);
const notice = rules.squadRulesSet ? rules.warNoticeSecs.toNumber() : 86_400;

if (phase === 'declare') {
  const id = Date.now().toString(36).slice(-6);
  // e2e- squads are kept off the app's public lists (app/src/data/hidden.ts); older runs were w3a…/w3b…, also hidden
  const nameA = `e2e-war-a-${id}`, nameB = `e2e-war-b-${id}`;
  const clanA = P.clan(nameA), clanB = P.clan(nameB);
  log(`== declare · relay ${RELAY} (sponsor ${relaySponsor.toBase58()}) · squad rules: tenure ${rules.captainTenureSecs} s, notice ${notice} s`);
  // A3 never enlists; it shows a member outside the war keeps full use of the chest
  const funds: Record<string, number> = { A1: 3, A2: 3, A3: 2, B1: 3, B2: 3 };
  const kp: Record<string, Keypair> = {};
  for (const [k, n] of Object.entries(funds)) {
    kp[k] = await usdcPlayer(n * USDC);
    log(`${k} ${kp[k]!.publicKey.toBase58()} · ${u(await usdcOf(kp[k]!.publicKey))} USDC · ${await base.getBalance(kp[k]!.publicKey)} lamports`);
  }
  const statePath = new URL(`../.keys/e2e-war-${id}.json`, import.meta.url);
  const save = (war: string) => writeFileSync(statePath, JSON.stringify({ id, nameA, nameB, war, keys: Object.fromEntries(Object.entries(kp).map(([k, v]) => [k, [...v.secretKey]])) } satisfies State), { mode: 0o600 });
  save(''); // keys first, so a failure later still lets the leftovers be recovered
  for (const [k, p] of Object.entries(kp)) await send(`${k} init_player`, p, programFor(p).methods.initPlayer().accountsPartial({ owner: p.publicKey, ...pay }));
  // the relay sponsors squads and wars only for players at least CLASHY_RENT_WARMUP_MIN (10) minutes old (audit N-4)
  log('waiting out the relay warm-up (10 min after each player account was made)');
  await sleep(10 * 60_000 + 30_000);

  await send('A1 create_clan', kp.A1!, programFor(kp.A1!).methods.createClan(nameA, 2).accountsPartial({ founder: kp.A1!.publicKey, ...pay, clan: clanA, chest: P.chest(clanA), member: P.member(clanA, kp.A1!.publicKey), usdcMint: USDC_MINT }));
  await send('B1 create_clan', kp.B1!, programFor(kp.B1!).methods.createClan(nameB, 0).accountsPartial({ founder: kp.B1!.publicKey, ...pay, clan: clanB, chest: P.chest(clanB), member: P.member(clanB, kp.B1!.publicKey), usdcMint: USDC_MINT }));
  for (const [k, clan] of [['A2', clanA], ['A3', clanA], ['B2', clanB]] as const) {
    await send(`${k} join_clan`, kp[k]!, programFor(kp[k]!).methods.joinClan().accountsPartial({ wallet: kp[k]!.publicKey, ...pay, clan, member: P.member(clan, kp[k]!.publicKey) }));
  }
  for (const [k, clan] of [['A1', clanA], ['A2', clanA], ['A3', clanA], ['B1', clanB], ['B2', clanB]] as const) {
    await send(`${k} deposit_chest 2 USDC`, kp[k]!, programFor(kp[k]!).methods.depositChest(new BN(2 * USDC)).accountsPartial(chestMove(kp[k]!, clan)));
  }
  log(`chests: A ${u(await tokenBalance(P.chest(clanA)))} USDC (${nameA} ${clanA.toBase58()}), B ${u(await tokenBalance(P.chest(clanB)))} USDC (${nameB} ${clanB.toBase58()})`);

  const war = P.war(clanA, clanB, 1);
  save(war.toBase58());
  const STAKE = 3 * USDC, SECS = 300;
  await send(`A1 declare_war (each side at most ${u(STAKE)} USDC, ${SECS} s)`, kp.A1!, programFor(kp.A1!).methods.declareWar(new BN(1), new BN(STAKE), new BN(SECS))
    .accountsPartial({ captain: kp.A1!.publicKey, ...pay, clanA, clanB, war, pool: P.warPool(war), vault: P.vault(war), usdcMint: USDC_MINT, termA: P.squadTerm(clanA) }));
  const vault0 = await tokenBalance(P.vault(war));
  const chestA0 = await tokenBalance(P.chest(clanA));
  log(`war ${war.toBase58()} declared · war vault holds ${u(vault0)} USDC (declaring moves no money) · chest A ${u(chestA0)} USDC`);

  // each enlisting member puts half of their own shares in as a ticket; A3 doesn't
  const enlisted: Record<string, number> = {};
  for (const [k, clan] of [['A1', clanA], ['A2', clanA], ['B1', clanB], ['B2', clanB]] as const) {
    const sh = (await sharesOf(kp[k]!, clan)).divn(2);
    const before = await usdcOf(kp[k]!.publicKey);
    await send(`${k} enlist_war ${sh} shares`, kp[k]!, programFor(kp[k]!).methods.enlistWar(sh)
      .accountsPartial({ wallet: kp[k]!.publicKey, ...pay, clan, member: P.member(clan, kp[k]!.publicKey), chest: P.chest(clan), war, pool: P.warPool(war), vault: P.vault(war), ticket: P.warTicket(war, kp[k]!.publicKey), voteLock: P.voteLock(clan, kp[k]!.publicKey) }));
    const t = await baseProgram.account.warTicket.fetch(P.warTicket(war, kp[k]!.publicKey));
    enlisted[k] = Number(t.amount);
    if ((await usdcOf(kp[k]!.publicKey)) !== before) throw new Error(`${k}: enlisting moved the wallet's own USDC`);
  }
  const pool = await baseProgram.account.warPool.fetch(P.warPool(war));
  const vault = await tokenBalance(P.vault(war));
  log(`pool: enlisted A ${u(pool.enlisted[0]!)} / B ${u(pool.enlisted[1]!)} USDC · tickets ${pool.tickets.join('/')} · vault ${u(vault)} USDC · tickets ${Object.entries(enlisted).map(([k, v]) => `${k} ${u(v)}`).join(', ')}`);
  const okEnlist = vault === Object.values(enlisted).reduce((a, b) => a + b, 0) && Number(pool.enlisted[0]) === enlisted.A1! + enlisted.A2! && Number(pool.enlisted[1]) === enlisted.B1! + enlisted.B2!;

  // the notice: B1's accept now must be refused on chain
  const a = await baseProgram.account.clan.fetch(clanA), b = await baseProgram.account.clan.fetch(clanB);
  const accept = programFor(kp.B1!).methods.acceptWar().accountsPartial({ captain: kp.B1!.publicKey, clanA, clanB, war, pool: P.warPool(war), termA: P.squadTerm(clanA), termB: P.squadTerm(clanB), aCaptainInB: P.member(clanB, a.captain), bCaptainInA: P.member(clanA, b.captain) });
  let refused = '';
  try { await send('B1 accept_war (early)', kp.B1!, accept); } catch (e) { refused = (e as Error).message; }
  const okNotice = /WarNotice/.test(refused);
  log(`B1 accept before the notice: ${okNotice ? 'refused by the program (WarNotice, in the relay\'s preflight simulation; nothing landed)' : `NOT refused as expected: ${refused || 'it landed'}`}`);

  // A3 is not enlisted: the chest stays open to them while the war is declared
  const a3Sh = await sharesOf(kp.A3!, clanA);
  const a3Before = await usdcOf(kp.A3!.publicKey);
  await send(`A3 (not enlisted) withdraw_chest ${a3Sh.divn(2)} of ${a3Sh} shares`, kp.A3!, programFor(kp.A3!).methods.withdrawChest(a3Sh.divn(2)).accountsPartial(chestMove(kp.A3!, clanA)));
  const a3Got = (await usdcOf(kp.A3!.publicKey)) - a3Before;
  const vaultAfter = await tokenBalance(P.vault(war));
  const okWithdraw = a3Got > 0 && vaultAfter === vault;
  log(`A3 received ${u(a3Got)} USDC from the chest; the war vault still holds ${u(vaultAfter)} USDC (untouched)`);

  const w = await baseProgram.account.war.fetch(war);
  const from = w.startTs.toNumber() + notice;
  log(`war status ${w.status} (0 = declared) · declared ${new Date(w.startTs.toNumber() * 1000).toISOString()} · accept from ${new Date(from * 1000).toISOString()} · accept by ${new Date(w.endTs.toNumber() * 1000).toISOString()}`);
  log(`${okEnlist && okNotice && okWithdraw ? 'PASS' : 'FAIL'} declare phase: enlist moved only tickets ${okEnlist}, early accept refused ${okNotice}, non-enlisted withdraw mid-declare ${okWithdraw}`);
  log(`PENDING fight phase: runnable from ${new Date(from * 1000).toISOString()}: npx tsx scripts/e2e-war.ts fight ${id}`);
  process.exit(okEnlist && okNotice && okWithdraw ? 0 : 1);
}

if (phase === 'fight') {
  const id = process.argv[3];
  const path = new URL(`../.keys/e2e-war-${id}.json`, import.meta.url);
  if (!id || !existsSync(path)) throw new Error('usage: e2e-war.ts fight <id> (the id the declare run printed)');
  const st = JSON.parse(readFileSync(path, 'utf8')) as State;
  const kp = Object.fromEntries(Object.entries(st.keys).map(([k, v]) => [k, Keypair.fromSecretKey(Uint8Array.from(v))])) as Record<'A1' | 'A2' | 'A3' | 'B1' | 'B2', Keypair>;
  const clanA = P.clan(st.nameA), clanB = P.clan(st.nameB), war = new PublicKey(st.war);
  const cfg = await baseProgram.account.config.fetch(P.config);
  const treasury = cfg.treasury;
  let w = await baseProgram.account.war.fetch(war);
  const from = w.startTs.toNumber() + notice;
  log(`== fight · war ${war.toBase58()} · relay ${RELAY}`);
  if (w.status === 0 && Date.now() / 1000 < from) { log(`PENDING: the notice runs until ${new Date(from * 1000).toISOString()}`); process.exit(2); }
  const results: string[] = [];

  if (w.status === 0) {
    const a = await baseProgram.account.clan.fetch(clanA), b = await baseProgram.account.clan.fetch(clanB);
    await send('B1 accept_war', kp.B1, programFor(kp.B1).methods.acceptWar().accountsPartial({ captain: kp.B1.publicKey, clanA, clanB, war, pool: P.warPool(war), termA: P.squadTerm(clanA), termB: P.squadTerm(clanB), aCaptainInB: P.member(clanB, a.captain), bCaptainInA: P.member(clanA, b.captain) }));
    w = await baseProgram.account.war.fetch(war);
  }
  const pool0 = await baseProgram.account.warPool.fetch(P.warPool(war));
  log(`live: stake ${u(w.stake)} USDC a side · capital at the start A ${u(w.chestA)} / B ${u(w.chestB)} · ends ${new Date(w.endTs.toNumber() * 1000).toISOString()}`);

  // A3 (not enlisted) withdraws the rest of their shares while the war is live
  const a3Sh = await sharesOf(kp.A3, clanA);
  const a3Before = await usdcOf(kp.A3.publicKey);
  const vaultLive = await tokenBalance(P.vault(war));
  await send(`A3 (not enlisted) withdraw_chest ${a3Sh} shares mid-war`, kp.A3, programFor(kp.A3).methods.withdrawChest(a3Sh).accountsPartial(chestMove(kp.A3, clanA)));
  const okA3 = (await usdcOf(kp.A3.publicKey)) > a3Before && (await tokenBalance(P.vault(war))) === vaultLive;
  results.push(`non-enlisted withdraw mid-war ${okA3}`);

  // each squad trades by a ticket vote on the crank's Solana prices: A long SOL 5x, B short SOL 5x, 50% of the war
  // capital. Round 4: the proposal carries the war and the proposer's ticket; each vote is weighted by the voter's
  // ticket; any ticket holder of the side executes once yes is over half of the side's tickets
  const entries: boolean[] = [];
  const trade = async (clan: PublicKey, cap: Keypair, mate: Keypair, dir: 1 | 2, tag: string) => {
    const c = await baseProgram.account.clan.fetch(clan);
    const id = c.proposals.toNumber();
    const prop = P.proposal(clan, id);
    const seat = (k: Keypair) => [ro(war), ro(P.warTicket(war, k.publicKey))];
    await send(`${tag} propose war trade ${dir === 1 ? 'long' : 'short'} SOL 5x 50%`, cap, programFor(cap).methods.propose(0, dir, 5, 5000, new BN(90))
      .accountsPartial({ wallet: cap.publicKey, ...pay, clan, member: P.member(clan, cap.publicKey), proposal: prop }).remainingAccounts(seat(cap)));
    // round 5 (R5-1): the pool goes along with a war vote (the vote that gives the majority starts a 120 s execution clock)
    for (const v of [cap, mate]) await send(`${tag} vote yes (ticket weight)`, v, programFor(v).methods.vote(true).accountsPartial({ wallet: v.publicKey, ...pay, clan, member: P.member(clan, v.publicKey), proposal: prop, vote: P.vote(prop, v.publicKey) }).remainingAccounts([...seat(v), ro(P.warPool(war))]));
    const p = await baseProgram.account.proposal.fetch(prop);
    log(`${tag} proposal ${id}: status ${p.status} (3 = war trade) · yes ${u(p.yes)} of ${u(pool0.enlisted[clan.equals(clanA) ? 0 : 1]!)} USDC of tickets · execute by ${new Date(p.deadline.toNumber() * 1000).toISOString()}`);
    const pos = P.position(clan, id);
    // round 5 (R5-2/R5-3): the squad's open positions (none yet) and two yes votes from two members go along
    const open = (await openPositionsOf(clan)).map((x) => ro(x.key));
    const votes = (await yesVotesOf(prop)).slice(0, 2).map(ro);
    await send(`${tag} execute war trade (by ${tag}2, a ticket holder)`, mate, programFor(mate).methods.executeProposal().accountsPartial({ captain: mate.publicKey, ...pay, clan, proposal: prop, position: pos, price: P.baseFeed(0), war })
      .remainingAccounts([ro(P.warTicket(war, mate.publicKey)), ro(P.warPool(war)), ...open, ...votes]));
    const opened = await baseProgram.account.clanPosition.fetch(pos);
    // the entry: a base price published after the execution, priced with the crank key (the hosted crank does the same)
    const [entry] = await priceEntries(war, [pos]);
    const feed = await baseProgram.account.priceFeed.fetch(P.baseFeed(0));
    log(`${tag} entry: opened ${new Date(opened.openedAt.toNumber() * 1000).toISOString()} with entry ${opened.entryPrice} → priced at ${entry} (feed published ${new Date(feed.updatedAt.toNumber() * 1000).toISOString()})`);
    entries.push(Number(opened.entryPrice) === 0 && entry! > 0n);
    return { pos, prop, id };
  };
  const { pos: posA, prop: propA } = await trade(clanA, kp.A1, kp.A2, 1, 'A');
  const { pos: posB } = await trade(clanB, kp.B1, kp.B2, 2, 'B');
  // A3 holds A shares but no ticket: no vote in the war (the relay's preflight simulation runs the program)
  let a3Vote = '';
  try {
    await send('A3 (no ticket) vote', kp.A3, programFor(kp.A3).methods.vote(false).accountsPartial({ wallet: kp.A3.publicKey, ...pay, clan: clanA, member: P.member(clanA, kp.A3.publicKey), proposal: propA, vote: P.vote(propA, kp.A3.publicKey) })
      .remainingAccounts([ro(war), ro(P.warTicket(war, kp.A3.publicKey)), ro(P.warPool(war))]));
  } catch (e) { a3Vote = (e as Error).message; }
  const okNoTicket = /NoTicket|AccountNotInitialized|VotingClosed/.test(a3Vote);
  log(`A3 vote without a ticket: ${okNoTicket ? `refused by the program (${a3Vote.match(/NoTicket|AccountNotInitialized|VotingClosed/)![0]})` : `NOT refused as expected: ${a3Vote || 'it landed'}`}`);
  // nobody closes a war position mid-war: the captain's close is refused (R4-3)
  let midClose = '';
  try { await send('B1 close_position mid-war', kp.B1, programFor(kp.B1).methods.closePosition().accountsPartial({ closer: kp.B1.publicKey, clan: clanB, position: posB, price: P.baseFeed(0), war })); } catch (e) { midClose = (e as Error).message; }
  const okNoClose = /WarBell/.test(midClose);
  log(`B1 mid-war close: ${okNoClose ? 'refused by the program (WarBell)' : `NOT refused as expected: ${midClose || 'it landed'}`}`);
  // round 5 (R5-1): no vote window reaches past the war's last call (a minute before the bell)
  let lastCall = '';
  try {
    const left = w.endTs.toNumber() - Math.floor(Date.now() / 1000);
    const c = await baseProgram.account.clan.fetch(clanA);
    await send('A1 propose with a vote window past the last call', kp.A1, programFor(kp.A1).methods.propose(0, 1, 2, 1000, new BN(Math.max(30, left - 30)))
      .accountsPartial({ wallet: kp.A1.publicKey, ...pay, clan: clanA, member: P.member(clanA, kp.A1.publicKey), proposal: P.proposal(clanA, c.proposals.toNumber()) }).remainingAccounts([ro(war), ro(P.warTicket(war, kp.A1.publicKey))]));
  } catch (e) { lastCall = (e as Error).message; }
  const okLastCall = /WarLastCall/.test(lastCall);
  log(`A1 vote window past the last call: ${okLastCall ? 'refused by the program (WarLastCall)' : `NOT refused as expected: ${lastCall || 'it landed'}`}`);
  results.push(`ticket-only vote ${okNoTicket}`, `no mid-war close ${okNoClose}`, `entries priced after execution ${entries.length === 2 && entries.every(Boolean)}`, `last call ${okLastCall}`);

  // the bell: from the war's end the crank marks every open position at a base price published within 10 s after it
  // (the hosted crank does this by itself; this run marks with the crank key so it doesn't depend on it)
  while (Date.now() / 1000 < w.endTs.toNumber() + 2) await sleep(2_000);
  let marked = 0;
  const still = (await Promise.all([posA, posB].map(async (k) => ({ k, p: await baseProgram.account.clanPosition.fetch(k) })))).filter((x) => x.p.open).map((x) => x.k);
  if (still.length) {
    for (let i = 0; i < 8; i++) {
      await pushBasePrices().catch(() => undefined);
      try { log(`marked ${still.length} at the bell by the crank: ${await (await markBell(war, still)).rpc()}`); break; } catch (e) {
        if (!(await Promise.all(still.map((k) => baseProgram.account.clanPosition.fetch(k)))).some((p) => p.open)) { log('already marked by the hosted crank'); break; }
        if (i === 7) throw e;
        await sleep(1_500);
      }
    }
  } else log('both already marked by the hosted crank');
  for (const [pos, tag] of [[posA, 'A'], [posB, 'B']] as const) {
    const p = await baseProgram.account.clanPosition.fetch(pos);
    const okBell = !p.open && p.closedAt.toNumber() >= w.endTs.toNumber() && p.closedAt.toNumber() <= w.endTs.toNumber() + 120;
    if (okBell) marked++;
    log(`${tag} position: entry ${p.entryPrice} → exit ${p.exitPrice} at ${new Date(p.closedAt.toNumber() * 1000).toISOString()} (bell ${new Date(w.endTs.toNumber() * 1000).toISOString()}) · notional ${u(p.notional)} · P&L ${u(p.pnl)} USDC`);
  }
  results.push(`both marked at the bell ${marked === 2}`);

  const tickets = await ticketsOf(war);
  const before = Object.fromEntries(await Promise.all(tickets.map(async (t) => [t.wallet.toBase58(), await usdcOf(t.wallet)] as const)));
  const tr0 = await tokenBalance(treasury);
  await send('B2 settle_war', kp.B2, programFor(kp.B2).methods.settleWar().accountsPartial({ clanA, clanB, chestA: P.chest(clanA), chestB: P.chest(clanB), war, vault: P.vault(war), treasury, rentPayer: w.rentPayer, pool: P.warPool(war) }));
  w = await baseProgram.account.war.fetch(war);
  const pool = await baseProgram.account.warPool.fetch(P.warPool(war));
  log(`settled: winner ${w.winner} (1 = A, 2 = B, 3 = tie) · returns ${w.returnBps.join('/')} bps · payout A ${u(pool.payout[0]!)} / B ${u(pool.payout[1]!)} · rake ${u((await tokenBalance(treasury)) - tr0)} USDC`);

  // each ticket owner claims their own (the crank would sweep any left); each side's payout is split pro rata
  const byWallet = new Map(Object.values(kp).map((k) => [k.publicKey.toBase58(), k]));
  let okClaims = true;
  for (const t of tickets) {
    const k = byWallet.get(t.wallet.toBase58());
    const exists = await base.getAccountInfo(P.warTicket(war, t.wallet));
    if (!exists) { log(`ticket of ${t.wallet.toBase58().slice(0, 8)} already claimed (crank sweep)`); }
    else if (k) {
      const pl = await baseProgram.account.warPool.fetch(P.warPool(war));
      await send(`claim_war (side ${t.side === 0 ? 'A' : 'B'}, ticket ${u(t.amount)})`, k, programFor(k).methods.claimWar().accountsPartial({
        signer: k.publicKey, pool: P.warPool(war), ticket: P.warTicket(war, t.wallet), ticketRentPayer: t.rentPayer, vault: P.vault(war), walletUsdc: usdcAta(t.wallet), treasury, poolRentPayer: pl.rentPayer }));
    }
    const got = (await usdcOf(t.wallet)) - before[t.wallet.toBase58()]!;
    const want = Math.floor((Number(pool.payout[t.side]!) * Number(t.amount)) / Number(pool0.enlisted[t.side]!));
    const ok = Math.abs(got - want) <= 1; // the side's last ticket takes the rounding remainder
    okClaims &&= ok;
    log(`  ${t.wallet.toBase58().slice(0, 8)} side ${t.side === 0 ? 'A' : 'B'}: ticket ${u(t.amount)} of ${u(pool0.enlisted[t.side]!)} → paid ${u(got)} (pro rata ${u(want)}) ${ok ? 'ok' : 'MISMATCH'}`);
  }
  const closed = !(await base.getAccountInfo(P.warPool(war))) && !(await base.getAccountInfo(P.vault(war)));
  results.push(`claims pro rata ${okClaims}`, `pool and vault closed ${closed}`);

  // cash out: every member withdraws their shares, then the leftover test USDC goes back to the bank
  for (const [k, clan] of [['A1', clanA], ['A2', clanA], ['B1', clanB], ['B2', clanB]] as const) {
    const sh = await sharesOf(kp[k], clan);
    if (sh.gtn(0)) await send(`${k} withdraw_chest ${sh}`, kp[k], programFor(kp[k]).methods.withdrawChest(sh).accountsPartial(chestMove(kp[k], clan)));
  }
  let back = 0;
  for (const k of Object.values(kp)) back += await returnUsdc(k);
  log(`returned ${u(back)} test USDC to the bank`);
  const pass = okA3 && okNoTicket && okNoClose && okLastCall && entries.length === 2 && entries.every(Boolean) && marked === 2 && okClaims && closed;
  log(`${pass ? 'PASS' : 'FAIL'} fight phase: ${results.join(', ')}`);
  process.exit(pass ? 0 : 1);
}
throw new Error(`unknown phase ${phase} (declare | fight <id>)`);
