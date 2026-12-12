// MIT · Copyright (c) 2026 Nivesh Gajengi
// Applies every queued admin change whose timelock is over (audit N-6, round 2). apply_change is permissionless; until a
// due change is applied, starts it could reach stay refused (ChangePending), so the crank runs this every minute and the
// watchdog alerts if one stays overdue. The signer only pays the fee.
//   npx tsx scripts/apply-due.ts            (once; the crank also calls applyDueChanges)
import { Keypair, PublicKey, sendAndConfirmTransaction, Transaction } from '@solana/web3.js';
import { base, baseProgram } from '../tests/common.ts';

const pda = (s: string) => PublicKey.findProgramAddressSync([Buffer.from(s)], baseProgram.programId)[0];
const TREASURY_CHANGE = 5, BAND_CHANGE = 11;

/** Applies due changes, signed and paid by `payer`. Returns the slots applied; a failing slot is logged, never fatal. */
export async function applyDueChanges(payer: Keypair): Promise<number[]> {
  const guard = await baseProgram.account.guard.fetch(pda('guard')).catch(() => null);
  if (!guard) return [];
  const clock = await base.getAccountInfo(new PublicKey('SysvarC1ock11111111111111111111111111111111'), 'confirmed');
  const now = Number(clock!.data.readBigInt64LE(32));
  const desk = (await base.getAccountInfo(pda('desk'))) ? pda('desk') : null;
  const done: number[] = [];
  for (const [slot, c] of guard.changes.entries()) {
    if (c.kind === 0 || c.eta.toNumber() > now) continue;
    try {
      const ix = await baseProgram.methods.applyChange(slot)
        .accountsPartial({ desk, treasury: c.kind === TREASURY_CHANGE ? c.key : null })
        // round 3 (R3-4): a band change writes the coin's band account
        .remainingAccounts(c.kind === BAND_CHANGE ? [{ pubkey: PublicKey.findProgramAddressSync([Buffer.from('band'), Buffer.from([c.index])], baseProgram.programId)[0], isSigner: false, isWritable: true }] : [])
        .instruction();
      await sendAndConfirmTransaction(base, new Transaction().add(ix), [payer], { commitment: 'confirmed' });
      done.push(slot);
      console.log(`applied due admin change in slot ${slot} (kind ${c.kind}, index ${c.index})`);
    } catch (e) {
      console.error(`apply_change slot ${slot} (kind ${c.kind}) failed: ${(e as Error).message.split('\n')[0]}`);
    }
  }
  return done;
}

if (process.argv[1]?.endsWith('apply-due.ts')) {
  const { crank } = await import('../tests/common.ts');
  console.log(`applied: ${JSON.stringify(await applyDueChanges(crank))}`);
}
