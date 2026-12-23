// Reads transactions back from Solana, in every version. @solana/web3.js 1.x stops at version 0, and MagicBlock pays clash
// winners in version 1 transactions (seen Dec 23): the wallet's history showed every stake that left and none of the wins.
// So this asks the RPC itself. No app imports: tests/read-tx.test.ts runs it on a real payout.
import { within } from './within.ts';

type Balance = { accountIndex: number; uiTokenAmount: { amount: string } };
export type ChainTx = {
  blockTime: number | null;
  transaction: { signatures: string[]; message: { accountKeys: string[]; instructions: { programIdIndex: number; accounts: number[]; /** base58 */ data: string }[] } };
  meta: { err: unknown; logMessages?: string[] | null; preTokenBalances?: Balance[] | null; postTokenBalances?: Balance[] | null; loadedAddresses?: { writable: string[]; readonly: string[] } | null } | null;
};
type Answer = { id: number; result?: ChainTx | null; error?: { message?: string } };

/** The transactions behind `sigs`, in that order; null where the RPC has none. Throws when it can't read one. */
export async function readTxs(rpc: string, sigs: string[], ms = 15_000): Promise<(ChainTx | null)[]> {
  if (!sigs.length) return [];
  const body = JSON.stringify(sigs.map((s, id) => ({ jsonrpc: '2.0', id, method: 'getTransaction', params: [s, { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 1 }] })));
  const all = await within(ms, async (signal) => {
    for (let wait = 500; ; wait *= 2) {
      const r = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal });
      if (r.ok) return (await r.json()) as Answer[] | Answer;
      if (r.status !== 429 || wait > 2000) throw new Error(`Solana answered ${r.status}.`);
      await new Promise((go) => setTimeout(go, wait));
    }
  });
  if (!Array.isArray(all)) throw new Error(all.error?.message ?? 'Solana sent an answer Clashy can’t read.');
  const byId = new Map(all.map((a) => [a.id, a])); // a batch can come back in any order
  return sigs.map((_, i) => {
    const a = byId.get(i);
    if (!a || a.error) throw new Error(a?.error?.message ?? 'Solana left a transaction out.');
    return a.result ?? null;
  });
}

/** Every account the transaction names, in the order its instructions count them. */
export const keysOf = (tx: ChainTx) => [...tx.transaction.message.accountKeys, ...(tx.meta?.loadedAddresses?.writable ?? []), ...(tx.meta?.loadedAddresses?.readonly ?? [])];

/** What the transaction added to (or took from) one token account, in the token's smallest units. */
export function tokenMove(tx: ChainTx, account: string): number {
  const i = keysOf(tx).indexOf(account);
  const of = (list?: Balance[] | null) => Number(list?.find((b) => b.accountIndex === i)?.uiTokenAmount.amount ?? 0);
  return i < 0 ? 0 : of(tx.meta?.postTokenBalances) - of(tx.meta?.preTokenBalances);
}
