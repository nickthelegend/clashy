// MIT · Copyright (c) 2026 Nivesh Gajengi
// Squad-war helpers for the suites (round 3, R3-1): a war stakes only what members enlist. The captain declares (no
// money moves), members of both squads enlist their own chest shares as tickets, B's captain accepts after the notice
// (each side risks the smaller side's total), anyone settles after the war, and every ticket is claimed to its owner.
// Round 4 (R4-1/R4-2/R4-3): during the war, trades are proposed, voted and executed by ticket holders (weighted by their
// tickets), and the crank marks positions still open at the war's end at a price published right after it.
// Round 5 (R5-1/R5-3): a war trade's entry is a price published after its execution (the crank's mark_war_entries), and
// the bell is marked in slices (mark_war_bell).
import type { Program } from '@coral-xyz/anchor';
import type { Clashy } from '../target/types/clashy.ts';
import { BN, Keypair, P, PublicKey, USDC_MINT, base, baseProgram, crank, programFor, pushBasePrices, sleep, sponsor, sponsorProgram, usdcAta } from './common.ts';

const pay = { payer: sponsor.publicKey };
/** A read-only account meta (war context goes in as remaining accounts). */
export const ro = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: false });

export function declareWar(kp: Keypair, clanA: PublicKey, clanB: PublicKey, nonce: number, stake: number, secs = 300) {
  const war = P.war(clanA, clanB, nonce);
  return programFor(kp).methods.declareWar(new BN(nonce), new BN(stake), new BN(secs))
    .accountsPartial({ captain: kp.publicKey, ...pay, clanA, clanB, war, pool: P.warPool(war), vault: P.vault(war), usdcMint: USDC_MINT, termA: P.squadTerm(clanA) });
}

/** `kp` enlists `shares` of their chest shares in `clan` (one of the war's two squads). */
export function enlist(kp: Keypair, clan: PublicKey, war: PublicKey, shares: BN | number) {
  return programFor(kp).methods.enlistWar(new BN(shares.toString()))
    .accountsPartial({ wallet: kp.publicKey, ...pay, clan, member: P.member(clan, kp.publicKey), chest: P.chest(clan), war, pool: P.warPool(war), vault: P.vault(war), ticket: P.warTicket(war, kp.publicKey), voteLock: P.voteLock(clan, kp.publicKey) });
}

/** All of `kp`'s shares in `clan`. */
export const sharesOf = async (kp: Keypair | PublicKey, clan: PublicKey) =>
  (await baseProgram.account.member.fetch(P.member(clan, 'publicKey' in kp ? kp.publicKey : kp))).shares;

export async function acceptWar(kp: Keypair, war: PublicKey) {
  const w = await baseProgram.account.war.fetch(war);
  const [a, b] = [await baseProgram.account.clan.fetch(w.clanA), await baseProgram.account.clan.fetch(w.clanB)];
  return programFor(kp).methods.acceptWar().accountsPartial({
    captain: kp.publicKey, clanA: w.clanA, clanB: w.clanB, war, pool: P.warPool(war), termA: P.squadTerm(w.clanA), termB: P.squadTerm(w.clanB),
    aCaptainInB: P.member(w.clanB, a.captain), bCaptainInA: P.member(w.clanA, b.captain),
  });
}

export async function cancelWar(kp: Keypair, war: PublicKey) {
  const w = await baseProgram.account.war.fetch(war);
  return programFor(kp).methods.cancelWar().accountsPartial({ captain: kp.publicKey, clanA: w.clanA, chestA: P.chest(w.clanA), war, vault: P.vault(war), rentPayer: w.rentPayer, pool: P.warPool(war) });
}

export async function settleWar(war: PublicKey, treasury: PublicKey, prog: Program<Clashy> = sponsorProgram) {
  const w = await baseProgram.account.war.fetch(war);
  return prog.methods.settleWar().accountsPartial({ clanA: w.clanA, clanB: w.clanB, chestA: P.chest(w.clanA), chestB: P.chest(w.clanB), war, vault: P.vault(war), treasury, rentPayer: w.rentPayer, pool: P.warPool(war) });
}

/** Every unclaimed ticket of a war (WarTicket.war sits right after the 8-byte discriminator). */
export async function ticketsOf(war: PublicKey) {
  const rows = await baseProgram.account.warTicket.all([{ memcmp: { offset: 8, bytes: war.toBase58() } }]);
  return rows.map((r) => ({ key: r.publicKey, ...r.account }));
}

/** Claims one ticket (`signer` may be anyone once the war is over; only its owner while it is declared). */
export async function claim(war: PublicKey, wallet: PublicKey, treasury: PublicKey, signer?: Keypair) {
  const t = await baseProgram.account.warTicket.fetch(P.warTicket(war, wallet));
  const pool = await baseProgram.account.warPool.fetch(P.warPool(war));
  const prog = signer ? programFor(signer) : sponsorProgram;
  // round 4 (R4-6): taking a ticket back before the war needs the war (its roster closing time); later it is ignored
  return prog.methods.claimWar().accountsPartial({
    signer: signer ? signer.publicKey : sponsor.publicKey, pool: P.warPool(war), ticket: P.warTicket(war, wallet), ticketRentPayer: t.rentPayer,
    vault: P.vault(war), walletUsdc: usdcAta(wallet), treasury, poolRentPayer: pool.rentPayer,
  }).remainingAccounts([ro(war)]);
}

/** Claims every ticket of a finished war; the last claim closes the pool and the vault. */
export async function claimAll(war: PublicKey, treasury: PublicKey) {
  for (const t of await ticketsOf(war)) await (await claim(war, t.wallet, treasury)).rpc();
  return { poolClosed: !(await base.getAccountInfo(P.warPool(war))), vaultClosed: !(await base.getAccountInfo(P.vault(war))) };
}

// ---- round 4: war trades (ticket-weighted) and the bell

/** When a declared war's enlisting closes (half the notice) and its roster closes (the end of the notice). */
export async function rosterTimes(war: PublicKey) {
  const w = await baseProgram.account.war.fetch(war);
  const close = w.endTs.toNumber() - 86_400; // WAR_ACCEPT_SECS
  return { enlistCloses: close - Math.floor((close - w.startTs.toNumber()) / 2), rosterCloses: close };
}

/** `kp` (enlisted on `clan`'s side) proposes a war trade as the clan's proposal number `id`. */
export function proposeWarTrade(kp: Keypair, clan: PublicKey, war: PublicKey, id: number, coin: number, dir: number, lev: number, sizeBps: number, voteSecs: number) {
  return programFor(kp).methods.propose(coin, dir, lev, sizeBps, new BN(voteSecs))
    .accountsPartial({ wallet: kp.publicKey, ...pay, clan, member: P.member(clan, kp.publicKey), proposal: P.proposal(clan, id) })
    .remainingAccounts([ro(war), ro(P.warTicket(war, kp.publicKey))]);
}

/** `kp` votes on a war trade with their ticket's weight (round 5: the pool goes along, so the vote that gives the trade
 *  its majority starts its WAR_EXECUTE_SECS execution clock). */
export function voteWarTrade(kp: Keypair, clan: PublicKey, war: PublicKey, id: number, yes: boolean) {
  const proposal = P.proposal(clan, id);
  return programFor(kp).methods.vote(yes)
    .accountsPartial({ wallet: kp.publicKey, ...pay, clan, member: P.member(clan, kp.publicKey), proposal, vote: P.vote(proposal, kp.publicKey) })
    .remainingAccounts([ro(war), ro(P.warTicket(war, kp.publicKey)), ro(P.warPool(war))]);
}

/** A squad's open positions (ClanPosition.clan sits right after the discriminator). */
export async function openPositionsOf(clan: PublicKey) {
  const rows = await baseProgram.account.clanPosition.all([{ memcmp: { offset: 8, bytes: clan.toBase58() } }]);
  return rows.filter((r) => r.account.open).map((r) => ({ key: r.publicKey, ...r.account }));
}

/** A proposal's yes votes (Vote.proposal sits right after the discriminator). */
export async function yesVotesOf(proposal: PublicKey) {
  const rows = await baseProgram.account.vote.all([{ memcmp: { offset: 8, bytes: proposal.toBase58() } }]);
  return rows.filter((r) => r.account.yes).map((r) => r.publicKey);
}

/** `kp` (enlisted on `clan`'s side) executes a war trade that has its ticket majority. Round 5 (R5-1/R5-2/R5-3): after
 *  the ticket and the pool go every open position of the squad, then (with two or more members enlisted on the side)
 *  two yes votes from two members. `over` replaces either list (attack tests). */
export async function executeWarTrade(kp: Keypair, clan: PublicKey, war: PublicKey, id: number, coin: number, over: { positions?: PublicKey[]; votes?: PublicKey[] } = {}) {
  const proposal = P.proposal(clan, id);
  const positions = over.positions ?? (await openPositionsOf(clan)).map((p) => p.key);
  let votes = over.votes;
  if (!votes) {
    const w = await baseProgram.account.war.fetch(war);
    const pool = await baseProgram.account.warPool.fetch(P.warPool(war));
    votes = pool.tickets[w.clanA.equals(clan) ? 0 : 1]! >= 2 ? (await yesVotesOf(proposal)).slice(0, 2) : [];
  }
  return programFor(kp).methods.executeProposal()
    .accountsPartial({ captain: kp.publicKey, ...pay, clan, proposal, position: P.position(clan, id), price: P.baseFeed(coin), war })
    .remainingAccounts([ro(P.warTicket(war, kp.publicKey)), ro(P.warPool(war)), ...positions.map(ro), ...votes.map(ro)]);
}

/** Round 5 (R5-1): the crank prices war entries (pairs of [position, its coin's base feed]); `signer` defaults to it. */
export async function markEntries(war: PublicKey, positions: PublicKey[], signer: Keypair = crank) {
  const rows = await Promise.all(positions.map((k) => baseProgram.account.clanPosition.fetch(k)));
  return programFor(signer).methods.markWarEntries().accountsPartial({ crank: signer.publicKey, war })
    .remainingAccounts(positions.flatMap((k, i) => [{ pubkey: k, isSigner: false, isWritable: true }, ro(P.baseFeed(rows[i]!.coin))]));
}

/** Round 5 (R5-1): what the crank does after a war trade: pushes base prices (`prices`, or the live ones) published at
 *  least a second after the latest execution and prices the entries with them, trying again the next second if a push
 *  landed too early. Returns each position's entry. */
export async function priceEntries(war: PublicKey, positions: PublicKey[], prices?: () => bigint[] | Promise<bigint[]>) {
  for (let i = 0; i < 9; i++) {
    await sleep(1_100);
    await pushBasePrices(prices ? await prices() : undefined).catch(() => undefined);
    try {
      await (await markEntries(war, positions)).rpc();
      break;
    } catch (e) {
      if (i === 8) throw e;
    }
  }
  return Promise.all(positions.map(async (k) => BigInt((await baseProgram.account.clanPosition.fetch(k)).entryPrice.toString())));
}

/** Round 5 (R5-3): the crank marks a slice of a war's positions at the bell. */
export async function markBell(war: PublicKey, positions: PublicKey[], signer: Keypair = crank) {
  const w = await baseProgram.account.war.fetch(war);
  const rows = await Promise.all(positions.map((k) => baseProgram.account.clanPosition.fetch(k)));
  return programFor(signer).methods.markWarBell().accountsPartial({ crank: signer.publicKey, war, clanA: w.clanA, clanB: w.clanB })
    .remainingAccounts(positions.flatMap((k, i) => [{ pubkey: k, isSigner: false, isWritable: true }, ro(P.baseFeed(rows[i]!.coin))]));
}

/** Closes a squad position (`closer` defaults to the crank, the only one who may close a war position, at the bell). */
export function closePositionAs(closer: Keypair, clan: PublicKey, war: PublicKey | null, id: number, coin: number) {
  return programFor(closer).methods.closePosition().accountsPartial({ closer: closer.publicKey, clan, position: P.position(clan, id), price: P.baseFeed(coin), war });
}
export const markAtBell = (clan: PublicKey, war: PublicKey, id: number, coin: number) => closePositionAs(crank, clan, war, id, coin);

/** Round 6 (N6-M2): what the crank does at the bell for one position: pushes base prices until `coin`'s base feed
 *  carries one published at or after the war's end (a push can be skipped: the two price sources disagreed, the feed
 *  already had that second, or the source clock was a second behind the chain), then marks it. One push followed by
 *  one mark failed `WarBell` in CI (nickthelegend 943d2ae) when that push hadn't landed a price after the end. */
export async function markAtBellWhenPriced(clan: PublicKey, war: PublicKey, id: number, coin: number) {
  const end = (await baseProgram.account.war.fetch(war)).endTs.toNumber();
  let published = 0;
  for (let i = 0; i < 8 && published < end; i++) {
    if (i) await sleep(1_100);
    await pushBasePrices().catch(() => undefined);
    published = (await baseProgram.account.priceFeed.fetch(P.baseFeed(coin))).updatedAt.toNumber();
  }
  if (published < end) throw new Error(`no base price for coin ${coin} published after the war's end (${end}) in 8 pushes; last ${published}`);
  await markAtBell(clan, war, id, coin).rpc();
  return published;
}

export async function voidWar(war: PublicKey, clan: PublicKey, id: number, prog: Program<Clashy> = sponsorProgram) {
  const w = await baseProgram.account.war.fetch(war);
  const pos = await baseProgram.account.clanPosition.fetch(P.position(clan, id));
  return prog.methods.voidWar().accountsPartial({ clanA: w.clanA, clanB: w.clanB, war, pool: P.warPool(war), position: P.position(clan, id), baseFeed: P.baseFeed(pos.coin) });
}

/** Round 6 (R6-1): anyone shows the war a base price of `coin` published in its bell window. */
export const ringBell = (war: PublicKey, coin: number, prog: Program<Clashy> = sponsorProgram) => prog.methods.ringWarBell(coin).accountsPartial({ war, baseFeed: P.baseFeed(coin) });

/** Round 6 (R6-1): anyone closes what the crank couldn't mark, at each coin's last price. */
export async function closeUnmarked(war: PublicKey, positions: PublicKey[], prog: Program<Clashy> = sponsorProgram) {
  const w = await baseProgram.account.war.fetch(war);
  const rows = await Promise.all(positions.map((k) => baseProgram.account.clanPosition.fetch(k)));
  return prog.methods.closeUnmarked().accountsPartial({ war, clanA: w.clanA, clanB: w.clanB })
    .remainingAccounts(positions.flatMap((k, i) => [{ pubkey: k, isSigner: false, isWritable: true }, ro(P.baseFeed(rows[i]!.coin))]));
}
