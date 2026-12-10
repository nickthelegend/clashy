// MIT · Copyright (c) 2026 Nivesh Gajengi
// Clip pipeline: reads a finished clash back from Solana devnet (the duel account and its own transactions, named by
// their instruction logs) so every number in the clip comes from the chain, not from the page.
import { baseProgram, base, sleep, type PublicKey } from '../../chain/tests/common.ts';

export type Tx = { ix: string; sig: string; blockTime: number | null; url: string };
export const explorer = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

/** getTransaction over raw JSON-RPC with version 1 allowed (the Magic Action settle MagicBlock sends home is v1). */
async function txLogs(sig: string): Promise<string[]> {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(base.rpcEndpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000),
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: [sig, { maxSupportedTransactionVersion: 1, encoding: 'json', commitment: 'confirmed' }] }) });
      const logs = ((await r.json()) as { result?: { meta?: { logMessages?: string[] } } }).result?.meta?.logMessages;
      if (logs) return logs;
    } catch { /* retried below */ }
    await sleep(1500);
  }
  return [];
}

/** Waits (up to 3 min) for the duel to be home on Solana and settled, then lists its Solana transactions. */
export async function readDuel(duel: PublicKey) {
  let d: Awaited<ReturnType<typeof baseProgram.account.duel.fetch>> | null = null;
  for (let i = 0; i < 60; i++) {
    const info = await base.getAccountInfo(duel);
    if (info && info.owner.equals(baseProgram.programId)) { d = await baseProgram.account.duel.fetch(duel); if (d.status === 5) break; }
    if (!info) throw new Error(`duel ${duel.toBase58()} account is gone from Solana devnet`);
    await sleep(3000);
  }
  if (!d || d.status !== 5) throw new Error(`duel ${duel.toBase58()} did not settle on Solana (status ${d?.status ?? 'unknown'})`);
  const sigs = (await base.getSignaturesForAddress(duel, { limit: 100 })).reverse();
  const txs: Tx[] = [];
  for (const s of sigs) {
    if (s.err) continue;
    const names = [...new Set((await txLogs(s.signature)).filter((l) => l.startsWith('Program log: Instruction: ')).map((l) => l.slice(26)))];
    if (names.length) txs.push({ ix: names.join(' + '), sig: s.signature, blockTime: s.blockTime ?? null, url: explorer(s.signature) });
  }
  const settle = txs.find((t) => /SettleDuel/.test(t.ix));
  if (!settle) throw new Error(`no SettleDuel transaction found for duel ${duel.toBase58()} on Solana devnet`);
  return { d, txs, settle };
}
export const sideName = (s: number) => (s === 1 ? 'UP' : s === 2 ? 'DOWN' : 'none');
