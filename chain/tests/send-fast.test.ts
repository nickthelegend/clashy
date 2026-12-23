// The crank never stands still for one lost transaction (scripts/send-fast.ts). No chain: a stand-in connection loses,
// refuses or confirms what it is sent.
// Run: npx tsx --test tests/send-fast.test.ts
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Keypair, SystemProgram, Transaction, type Connection } from '@solana/web3.js';
import { background, inTurn, sendFast } from '../scripts/send-fast.ts';

const me = Keypair.generate();
const tx = () => new Transaction().add(SystemProgram.transfer({ fromPubkey: me.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 }));
/** `lands`: which send makes it to the chain (0 = none ever does); `err`: what the chain says about it. */
function conn(lands: number, err: unknown = null) {
  const sends: { raw: string; skip: boolean }[] = [];
  return { sends, c: {
    getLatestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58() }),
    sendRawTransaction: async (raw: Buffer, o?: { skipPreflight?: boolean }) => { sends.push({ raw: raw.toString('base64'), skip: !!o?.skipPreflight }); return 'a-signature-here'; },
    getSignatureStatuses: async () => ({ value: [lands && sends.length >= lands ? { err, confirmationStatus: 'confirmed' } : null] }),
  } as unknown as Connection };
}
const quick = { ms: 200, again: 20, poll: 5 };

describe('sendFast', () => {
  test('confirmed at once: one send', async () => { const { c, sends } = conn(1); assert.equal(await sendFast(c, tx(), [me], quick), 'a-signature-here'); assert.equal(sends.length, 1); });
  test('lost: the same signed bytes are sent again until they land', async () => {
    const { c, sends } = conn(3); await sendFast(c, tx(), [me], quick);
    assert.equal(sends.length, 3); assert.equal(new Set(sends.map((s) => s.raw)).size, 1); assert.deepEqual(sends.map((s) => s.skip), [false, true, true]);
  });
  test('never lands: gives up in time, not at the blockhash', async () => { const t = Date.now(); await assert.rejects(sendFast(conn(0).c, tx(), [me], quick), /hadn't confirmed/); assert.ok(Date.now() - t < 1000); });
  test('refused on chain: says why', async () => { await assert.rejects(sendFast(conn(1, { InstructionError: [0, { Custom: 6001 }] }).c, tx(), [me], quick), /6001/); });
});

test('inTurn: one at a time and in order, also after a failure', async () => {
  const turn = inTurn(); const log: string[] = [];
  const job = (name: string, ms: number, fail = false) => turn(async () => { log.push(`${name} in`); await new Promise((r) => setTimeout(r, ms)); log.push(`${name} out`); if (fail) throw new Error(name); return name; });
  const all = await Promise.allSettled([job('a', 20), job('b', 5, true), job('c', 1)]);
  assert.deepEqual(log, ['a in', 'a out', 'b in', 'b out', 'c in', 'c out']);
  assert.deepEqual(all.map((r) => r.status), ['fulfilled', 'rejected', 'fulfilled']);
});

test('background: the loop goes on while a slow job runs, and a failed job does not block the next', async () => {
  const errors: string[] = []; const kick = background((e) => errors.push(e.message)); let let_go!: () => void; let runs = 0;
  assert.equal(kick(() => { runs++; return new Promise<void>((r) => { let_go = r; }); }), true);
  await new Promise((r) => setTimeout(r, 1));
  assert.equal(kick(async () => { runs++; }), false, 'the first is still running');
  let_go(); await new Promise((r) => setTimeout(r, 1));
  assert.equal(kick(async () => { runs++; throw new Error('lost'); }), true); await new Promise((r) => setTimeout(r, 1));
  assert.equal(kick(async () => { runs++; }), true); await new Promise((r) => setTimeout(r, 1));
  assert.equal(runs, 3); assert.deepEqual(errors, ['lost']);
});
