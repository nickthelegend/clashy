// MIT · Copyright (c) 2026 Nivesh Gajengi
// Round 5 (R3-9): Proposal, Vote and ClanPosition records now end with `rent_payer`, so they can be closed once over and
// their rent goes back to whoever paid it (close_proposal, close_vote, close_clan_position). Records made before round 5
// are 32 bytes shorter: the program (and the app's IDL) can't read them until they are grown. This script finds every
// record of the old size and grows it with the admin's migrate_record, naming as rent payer the fee payer of the
// transaction that created it (the relay's sponsor for everything the app or the suites made). The admin pays the
// extra rent (32 bytes, about 0.00022 SOL a record). Safe to run again: records of the current size are skipped.
//   source .devnet.env && CLASHY_ROLE=admin npx tsx scripts/migrate-records.ts          (dry run: lists, sends nothing)
//   source .devnet.env && CLASHY_ROLE=admin npx tsx scripts/migrate-records.ts --send
import { PublicKey, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { authority, base, baseProgram } from '../tests/common.ts';

const send = process.argv.includes('--send');
const TYPES = [
  { name: 'proposal', old: 8 + 104 },
  { name: 'vote', old: 8 + 74 },
  { name: 'clanPosition', old: 8 + 94 },
] as const;
const disc = (name: string) => baseProgram.idl.accounts!.find((a) => a.name === name)!.discriminator;

/** Who paid an account's rent: the fee payer of its oldest transaction (the one that created it). */
async function creator(key: PublicKey): Promise<PublicKey> {
  let before: string | undefined;
  let oldest: string | undefined;
  for (;;) {
    const page = await base.getSignaturesForAddress(key, { before, limit: 1000 }, 'confirmed');
    if (!page.length) break;
    oldest = page[page.length - 1]!.signature;
    if (page.length < 1000) break;
    before = oldest;
  }
  if (!oldest) throw new Error(`no transactions for ${key.toBase58()}`);
  const tx = await base.getTransaction(oldest, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
  if (!tx) throw new Error(`creating transaction of ${key.toBase58()} not found`);
  return tx.transaction.message.staticAccountKeys[0]!;
}

const todo: { kind: string; key: PublicKey; payer: PublicKey }[] = [];
for (const t of TYPES) {
  const rows = await base.getProgramAccounts(baseProgram.programId, {
    commitment: 'confirmed', dataSlice: { offset: 0, length: 0 },
    filters: [{ dataSize: t.old }, { memcmp: { offset: 0, bytes: bs58.encode(Uint8Array.from(disc(t.name))) } }],
  });
  for (const r of rows) todo.push({ kind: t.name, key: r.pubkey, payer: await creator(r.pubkey) });
  console.log(`${t.name}: ${rows.length} record(s) of the old size (${t.old} bytes)`);
}
const byPayer = new Map<string, number>();
for (const r of todo) byPayer.set(r.payer.toBase58(), (byPayer.get(r.payer.toBase58()) ?? 0) + 1);
for (const [k, n] of byPayer) console.log(`  rent payer ${k}: ${n}`);
if (!send) {
  console.log(`dry run: ${todo.length} to migrate; pass --send to grow them`);
  process.exit(0);
}
let done = 0;
for (let i = 0; i < todo.length; i += 6) {
  const batch = todo.slice(i, i + 6);
  const ixs = await Promise.all(batch.map((r) => baseProgram.methods.migrateRecord()
    .accountsPartial({ authority: authority.publicKey, record: r.key, rentPayer: r.payer }).instruction()));
  const sig = await sendAndConfirmTransaction(base, new Transaction().add(...ixs), [authority], { commitment: 'confirmed' });
  done += batch.length;
  console.log(`migrated ${done}/${todo.length}: ${sig}`);
}
// every record now reads with the current layout
for (const t of TYPES) {
  const n = (await (baseProgram.account[t.name] as { all(): Promise<unknown[]> }).all()).length;
  console.log(`${t.name}: ${n} record(s) read with the round-5 layout`);
}
