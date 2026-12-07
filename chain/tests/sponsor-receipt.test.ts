// Round receipts (Long Tail edition): the sponsor relay pays the fee of a Clashy round-receipt memo signed by the player
// alone, on devnet, and refuses every other memo. vet() only reads the transaction, so no chain is needed: the relay is
// loaded with devnet settings and a throwaway sponsor key (it never sends here). A real devnet receipt is sent by
// app/scripts/round-receipt-devnet.mts.
// Run: npx tsx --test tests/sponsor-receipt.test.ts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';

const keyFile = join(mkdtempSync(join(tmpdir(), 'clashy-receipt-')), 'sponsor.json');
writeFileSync(keyFile, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
const devnet = {
  CLASHY_BASE: 'https://api.devnet.solana.com', CLASHY_ER: 'https://devnet.magicblock.app',
  CLASHY_ER_VALIDATOR: 'MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo', CLASHY_ROLE: 'relay', CLASHY_SPONSOR: keyFile,
};
Object.assign(process.env, devnet);
const { vet, MEMO_PROGRAM } = await import('../scripts/sponsor.ts');
const { sponsor } = await import('./common.ts');

const memo = (text: string | Buffer, ...signers: PublicKey[]) => new TransactionInstruction({
  programId: MEMO_PROGRAM, keys: signers.map((pubkey) => ({ pubkey, isSigner: true, isWritable: false })), data: Buffer.from(text),
});
const tx = (...ixs: TransactionInstruction[]) => { const t = new Transaction().add(...ixs); t.feePayer = sponsor.publicKey; return t; };
const receipt = JSON.stringify({ app: 'clashy', v: 1, m: 'tw', src: 'coingecko', you: ['bonk', 0.0000123, 1796637332, 0.0000124, 1796637392], bot: ['pepe', 0.0000071, 1796637330, 0.000007, 1796637390], res: 'won', x: 2 });

test('a Clashy round receipt signed by the player is sponsored on devnet', () => {
  const player = Keypair.generate().publicKey;
  assert.deepEqual(vet(tx(memo(receipt, player)), 'base'), [player.toBase58()]);
});

test('refuses other memos, the sponsor as signer, extra signers, the rollup and oversized receipts', () => {
  const player = Keypair.generate().publicKey;
  assert.throws(() => vet(tx(memo('gm', player)), 'base'), /is JSON/);
  assert.throws(() => vet(tx(memo(JSON.stringify({ app: 'other', v: 1 }), player)), 'base'), /only Clashy round receipts/);
  assert.throws(() => vet(tx(memo(receipt, sponsor.publicKey)), 'base'), /signed by the player alone/);
  assert.throws(() => vet(tx(memo(receipt)), 'base'), /signed by the player alone/);
  assert.throws(() => vet(tx(memo(receipt, player, Keypair.generate().publicKey)), 'base'), /signed by the player alone/);
  assert.throws(() => vet(tx(memo(receipt, player)), 'er'), /written on Solana/);
  assert.throws(() => vet(tx(memo(Buffer.from([0xff, 0xfe, 0x7b]), player)), 'base'), /is JSON/);
  const long = JSON.stringify({ app: 'clashy', v: 1, pad: 'x'.repeat(400) });
  assert.throws(() => vet(tx(memo(long, player)), 'base'), /1 to 400 bytes/);
  // a receipt cannot carry a SOL transfer out of the sponsor along with it
  assert.throws(() => vet(tx(memo(receipt, player), SystemProgram.transfer({ fromPubkey: sponsor.publicKey, toPubkey: player, lamports: 1 })), 'base'), /is not sponsored/);
});

test('a mainnet relay refuses round receipts', () => {
  const script = `const { vet, MEMO_PROGRAM } = await import(${JSON.stringify(fileURLToPath(new URL('../scripts/sponsor.ts', import.meta.url)))});
const { sponsor } = await import(${JSON.stringify(fileURLToPath(new URL('./common.ts', import.meta.url)))});
const w3 = await import('@solana/web3.js');
const p = w3.Keypair.generate().publicKey;
const t = new w3.Transaction().add(new w3.TransactionInstruction({ programId: MEMO_PROGRAM, keys: [{ pubkey: p, isSigner: true, isWritable: false }], data: Buffer.from(${JSON.stringify(receipt)}) }));
t.feePayer = sponsor.publicKey;
try { vet(t, 'base'); console.log('ACCEPTED'); } catch (e) { console.log('REFUSED ' + e.message); }`;
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), env: { ...process.env, ...devnet, CLASHY_NET: 'mainnet' }, encoding: 'utf8', timeout: 60_000,
  });
  assert.match(run.stdout, /REFUSED round receipts are written on devnet only/, run.stderr);
});
