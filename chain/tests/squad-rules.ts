// MIT · Copyright (c) 2026 Nivesh Gajengi
// Squad rules for the war tests (audit N-1, round 2): a new captain waits `tenure` seconds before a war, and a declared
// war waits `notice` seconds before it can be accepted. Devnet and mainnet use days (3 and 1 by default); the local
// stack sets a few seconds the first time (set_squad_rules applies at once only on its first call), so the suites
// can walk the whole flow.
import { BN, IS_LOCAL, P, PublicKey, authority, base, baseProgram, sleep } from './common.ts';

export const LOCAL_TENURE_SECS = 8;
// round 4 (R4-6): enlisting is open for the first half of the notice and tickets come back until its end
export const LOCAL_NOTICE_SECS = 20;

/** The squad rules in force (setting the local ones if none are set yet). */
export async function squadRules(): Promise<{ tenure: number; notice: number }> {
  let g = await baseProgram.account.guard.fetch(P.guard);
  if (!g.squadRulesSet && IS_LOCAL) {
    await baseProgram.methods.setSquadRules(new BN(LOCAL_TENURE_SECS), new BN(LOCAL_NOTICE_SECS)).accountsPartial({ authority: authority.publicKey }).rpc();
    g = await baseProgram.account.guard.fetch(P.guard);
  }
  if (!g.squadRulesSet) return { tenure: 3 * 86_400, notice: 86_400 };
  return { tenure: g.captainTenureSecs.toNumber(), notice: g.warNoticeSecs.toNumber() };
}

/** Solana's clock (unix seconds). */
export async function chainNow() {
  const info = await base.getAccountInfo(new PublicKey('SysvarC1ock11111111111111111111111111111111'), 'confirmed');
  return Number(info!.data.readBigInt64LE(32));
}

/** Waits until Solana's clock reaches `ts`. */
export async function untilChain(ts: number) {
  while ((await chainNow()) < ts) await sleep(500);
}
