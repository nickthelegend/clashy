// MIT · Copyright (c) 2026 Nivesh Gajengi
// Admin only: the squad rules (audit N-1, round 2). A new captain waits <tenure> seconds before they can declare or
// accept a war, and a declared war waits <notice> seconds before it can be accepted (members can withdraw meanwhile).
// The first call sets them at once; after that, raising applies at once and lowering waits out the admin timelock.
//   CLASHY_ROLE=admin npx tsx scripts/set-squad-rules.ts                 (print the rules in force)
//   CLASHY_ROLE=admin npx tsx scripts/set-squad-rules.ts 259200 86400    (3 days of tenure, 1 day of notice)
import { BN, P, authority, baseProgram } from '../tests/common.ts';

const show = async () => {
  const g = await baseProgram.account.guard.fetch(P.guard);
  return g.squadRulesSet
    ? `tenure ${g.captainTenureSecs.toNumber()} s, notice ${g.warNoticeSecs.toNumber()} s`
    : 'not set: the program defaults apply (tenure 259200 s, notice 86400 s)';
};
console.log('squad rules:', await show());
const [tenure, notice] = process.argv.slice(2).map(Number);
if (tenure !== undefined) {
  if (!Number.isInteger(tenure) || !Number.isInteger(notice) || tenure < 0 || notice < 0) throw new Error('usage: set-squad-rules.ts <tenure secs> <notice secs>');
  const sig = await baseProgram.methods.setSquadRules(new BN(tenure), new BN(notice)).accountsPartial({ authority: authority.publicKey }).rpc();
  console.log(`tx ${sig}; now: ${await show()} (a lowering is queued: see the guard's changes, kind 10)`);
}
