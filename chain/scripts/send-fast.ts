// MIT · Copyright (c) 2026 Nivesh Gajengi
// How the crank writes to Solana without ever standing still. web3.js's sendAndConfirmTransaction waits until the blockhash
// expires when a transaction is lost (up to a minute; about 1 in 100 on devnet, Dec 23). The crank used to wait with it, so
// prices, bells and squad-war entries all stopped for that long.
import type { Connection, Signer, Transaction } from '@solana/web3.js';

/** Sends `tx` and waits until it is confirmed. A lost one is sent again every `again` ms (the same signed bytes, so it can
 *  only land once), and after `ms` this gives up: the caller comes back with a fresh one. */
export async function sendFast(conn: Connection, tx: Transaction, signers: Signer[], { ms = 15_000, again = 2_000, poll = 500 } = {}): Promise<string> {
  tx.feePayer = signers[0]!.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash;
  tx.sign(...signers);
  const raw = tx.serialize();
  const sig = await conn.sendRawTransaction(raw); // checked by a preflight run, so a refused one throws here with its reason
  const start = Date.now();
  for (let last = start; ;) {
    const st = (await conn.getSignatureStatuses([sig]).catch(() => null))?.value[0];
    if (st?.err) throw new Error(`Solana refused ${sig.slice(0, 10)}…: ${JSON.stringify(st.err)}`);
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return sig;
    if (Date.now() - start > ms) throw new Error(`Solana hadn't confirmed ${sig.slice(0, 10)}… after ${ms / 1000} s`);
    if (Date.now() - last > again) { last = Date.now(); void conn.sendRawTransaction(raw, { skipPreflight: true }).catch(() => undefined); }
    await new Promise((r) => setTimeout(r, poll));
  }
}

/** Jobs that share something (the base feeds' time stamps) run one after another, in the order they came. */
export function inTurn() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(job: () => Promise<T>): Promise<T> => {
    const mine = tail.then(job, job);
    tail = mine.catch(() => undefined);
    return mine;
  };
}

/** A background job for a loop that must not wait: `kick()` starts it unless its last run is still going. */
export function background(failed: (e: Error) => void) {
  let busy = false;
  return (job: () => Promise<unknown>): boolean => {
    if (busy) return false;
    busy = true;
    void Promise.resolve().then(job).catch((e) => failed(e as Error)).finally(() => { busy = false; });
    return true;
  };
}
