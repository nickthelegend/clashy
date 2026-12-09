// Admin only: point the program's crank at a public key (the hosted crank lives on the VPS; its key never leaves it).
// Round 2 (H-4): a new crank key is queued behind the admin timelock (apply it once due: scripts/apply-due.ts); the
// default key (11111111111111111111111111111111) pauses the crank at once.
//   source .devnet.env && npx tsx scripts/set-crank.ts <crank pubkey>     (no argument: print the current crank)
import { PublicKey } from '@solana/web3.js';
import { P, authority, baseProgram } from '../tests/common.ts';
const c = await baseProgram.account.config.fetch(P.config);
console.log('current crank', c.crank.toBase58());
const arg = process.argv[2];
if (arg) {
  const next = new PublicKey(arg);
  if (next.equals(authority.publicKey)) throw new Error('the crank must not be the admin key');
  if (c.crank.equals(next)) console.log('already set');
  else {
    const sig = await baseProgram.methods.updateConfig(c.rakeBps, c.vrfRequired, next, c.treasury).accountsPartial({ authority: authority.publicKey }).rpc();
    const now = (await baseProgram.account.config.fetch(P.config)).crank;
    if (now.equals(next)) console.log('crank set', now.toBase58(), 'tx', sig);
    else {
      const g = await baseProgram.account.guard.fetch(PublicKey.findProgramAddressSync([Buffer.from('guard')], baseProgram.programId)[0]);
      const c9 = g.changes.find((x) => x.kind === 9 && x.key.equals(next));
      console.log(`crank change queued (tx ${sig}); it lands ${c9 ? new Date(c9.eta.toNumber() * 1000).toISOString() : 'after the timelock'}: then run scripts/apply-due.ts`);
    }
  }
}
