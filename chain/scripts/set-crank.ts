// Admin only: point the program's crank at a public key (the hosted crank lives on the VPS; its key never leaves it).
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
    console.log('updated crank', (await baseProgram.account.config.fetch(P.config)).crank.toBase58(), 'tx', sig);
  }
}
