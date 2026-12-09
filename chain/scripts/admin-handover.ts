// MIT · Copyright (c) 2026 Nivesh Gajengi
// Moves Clashy's admin role to a new key, for example a Squads multisig vault (docs/MAINNET.md, audit H-3).
// Step 1 (this script, signed by the current admin key): transfer_admin names the new admin in the guard.
// Step 2 (signed by the new admin): accept_admin. For a Squads vault the script prints that instruction so it can be
// proposed and approved in Squads (Transaction Builder → import, or `squads-multisig-cli`); nothing else changes until
// the multisig signs it.
//
//   CLASHY_ROLE=admin CLASHY_BASE=<rpc> CLASHY_AUTHORITY=<admin keypair path> npx tsx scripts/admin-handover.ts <new admin>
//   ... --cancel      clears a pending handover
// It refuses to run against mainnet unless CLASHY_MAINNET_GO=yes.
import bs58 from 'bs58';
import { IS_MAINNET, P, PublicKey, authority, baseProgram } from '../tests/common.ts';

if (IS_MAINNET && process.env.CLASHY_MAINNET_GO !== 'yes') throw new Error('mainnet: set CLASHY_MAINNET_GO=yes to hand over the admin role');
const cancel = process.argv.includes('--cancel');
const arg = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!cancel && !arg) throw new Error('usage: admin-handover.ts <new admin address> | --cancel');
const next = cancel ? PublicKey.default : new PublicKey(arg!);
const cfg = await baseProgram.account.config.fetch(P.config);
if (!cfg.authority.equals(authority.publicKey)) throw new Error(`this key is not the admin (${cfg.authority.toBase58()} is)`);
const sig = await baseProgram.methods.transferAdmin(next).accountsPartial({ authority: authority.publicKey }).rpc();
console.log(cancel ? `pending handover cleared (${sig})` : `transfer_admin → ${next.toBase58()} (${sig})`);
if (!cancel) {
  const ix = await baseProgram.methods.acceptAdmin().accountsPartial({ newAdmin: next }).instruction();
  console.log('\nStep 2, signed by the new admin (propose this instruction in Squads):');
  console.log(JSON.stringify({
    programId: ix.programId.toBase58(),
    accounts: ix.keys.map((k) => ({ pubkey: k.pubkey.toBase58(), isSigner: k.isSigner, isWritable: k.isWritable })),
    data: bs58.encode(ix.data),
  }, null, 2));
}
