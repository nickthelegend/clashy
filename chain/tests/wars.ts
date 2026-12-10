// MIT · Copyright (c) 2026 Nivesh Gajengi
// Squad-war helpers for the suites (round 3, R3-1): a war stakes only what members enlist. The captain declares (no
// money moves), members of both squads enlist their own chest shares as tickets, B's captain accepts after the notice
// (each side risks the smaller side's total), anyone settles after the war, and every ticket is claimed to its owner.
import type { Program } from '@coral-xyz/anchor';
import type { Clashy } from '../target/types/clashy.ts';
import { BN, Keypair, P, PublicKey, USDC_MINT, base, baseProgram, programFor, sponsor, sponsorProgram, usdcAta } from './common.ts';

const pay = { payer: sponsor.publicKey };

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
  return prog.methods.claimWar().accountsPartial({
    signer: signer ? signer.publicKey : sponsor.publicKey, pool: P.warPool(war), ticket: P.warTicket(war, wallet), ticketRentPayer: t.rentPayer,
    vault: P.vault(war), walletUsdc: usdcAta(wallet), treasury, poolRentPayer: pool.rentPayer,
  });
}

/** Claims every ticket of a finished war; the last claim closes the pool and the vault. */
export async function claimAll(war: PublicKey, treasury: PublicKey) {
  for (const t of await ticketsOf(war)) await (await claim(war, t.wallet, treasury)).rpc();
  return { poolClosed: !(await base.getAccountInfo(P.warPool(war))), vaultClosed: !(await base.getAccountInfo(P.vault(war))) };
}
