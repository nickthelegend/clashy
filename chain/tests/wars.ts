// MIT · Copyright (c) 2026 Nivesh Gajengi
// Squad-war helpers for the suites (round 3, R3-1): a war stakes only what members enlist. The captain declares (no
// money moves), members of both squads enlist their own chest shares as tickets, B's captain accepts after the notice
// (each side risks the smaller side's total), anyone settles after the war, and every ticket is claimed to its owner.
// Round 4 (R4-1/R4-2/R4-3): during the war, trades are proposed, voted and executed by ticket holders (weighted by their
// tickets), and the crank marks positions still open at the war's end at a price published right after it.
import type { Program } from '@coral-xyz/anchor';
import type { Clashy } from '../target/types/clashy.ts';
import { BN, Keypair, P, PublicKey, USDC_MINT, base, baseProgram, crank, programFor, sponsor, sponsorProgram, usdcAta } from './common.ts';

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

/** `kp` votes on a war trade with their ticket's weight. */
export function voteWarTrade(kp: Keypair, clan: PublicKey, war: PublicKey, id: number, yes: boolean) {
  const proposal = P.proposal(clan, id);
  return programFor(kp).methods.vote(yes)
    .accountsPartial({ wallet: kp.publicKey, ...pay, clan, member: P.member(clan, kp.publicKey), proposal, vote: P.vote(proposal, kp.publicKey) })
    .remainingAccounts([ro(war), ro(P.warTicket(war, kp.publicKey))]);
}

/** `kp` (enlisted on `clan`'s side) executes a war trade that has its ticket majority. */
export function executeWarTrade(kp: Keypair, clan: PublicKey, war: PublicKey, id: number, coin: number) {
  return programFor(kp).methods.executeProposal()
    .accountsPartial({ captain: kp.publicKey, ...pay, clan, proposal: P.proposal(clan, id), position: P.position(clan, id), price: P.baseFeed(coin), war })
    .remainingAccounts([ro(P.warTicket(war, kp.publicKey)), ro(P.warPool(war))]);
}

/** Closes a squad position (`closer` defaults to the crank, the only one who may close a war position, at the bell). */
export function closePositionAs(closer: Keypair, clan: PublicKey, war: PublicKey | null, id: number, coin: number) {
  return programFor(closer).methods.closePosition().accountsPartial({ closer: closer.publicKey, clan, position: P.position(clan, id), price: P.baseFeed(coin), war });
}
export const markAtBell = (clan: PublicKey, war: PublicKey, id: number, coin: number) => closePositionAs(crank, clan, war, id, coin);

export async function voidWar(war: PublicKey, clan: PublicKey, id: number, prog: Program<Clashy> = sponsorProgram) {
  const w = await baseProgram.account.war.fetch(war);
  const pos = await baseProgram.account.clanPosition.fetch(P.position(clan, id));
  return prog.methods.voidWar().accountsPartial({ clanA: w.clanA, clanB: w.clanB, war, pool: P.warPool(war), position: P.position(clan, id), baseFeed: P.baseFeed(pos.coin) });
}
