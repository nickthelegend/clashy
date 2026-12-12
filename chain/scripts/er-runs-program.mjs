// MIT · Copyright (c) 2026 Nivesh Gajengi
// Which Clashy ELF a rollup holds, and which Clashy instructions it has actually executed (reads only).
// Proof for the SBPF v3 upgrade (chain/UPGRADE.md): the ELF's e_flags (3 = SBPF v3) on the base layer and in the
// rollup, then the rollup's recent Clashy transactions grouped by instruction, with their compute units.
//
//   node scripts/er-runs-program.mjs <rollup-url> <base-url> [limit]
//   node scripts/er-runs-program.mjs http://127.0.0.1:7299 http://127.0.0.1:8299
//   node scripts/er-runs-program.mjs https://devnet-tee.magicblock.app https://api.devnet.solana.com
import { Connection, PublicKey } from '@solana/web3.js';

const [er, base, limitArg] = process.argv.slice(2);
if (!er || !base) {
  console.error('usage: node scripts/er-runs-program.mjs <rollup-url> <base-url> [limit]');
  process.exit(2);
}
const PID = new PublicKey('FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS');
const [PDATA] = PublicKey.findProgramAddressSync([PID.toBuffer()], new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'));

/** The ELF inside a loader account: after the 45-byte v3 ProgramData header, the 48-byte v4 header, or bare. */
function elfOf(data) {
  for (const off of [45, 48, 0]) {
    if (data.length > off + 52 && data.readUInt32BE(off) === 0x7f454c46) return { off, flags: data.readUInt32LE(off + 48), len: data.length - off };
  }
  return null;
}

/** getTransaction over raw JSON-RPC with version 1 allowed: web3.js parses only legacy and v0 transactions, and
 *  MagicBlock's validator 2.x records its own account patches as version-1 transactions. */
async function rawTx(url, sig) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: [sig, { maxSupportedTransactionVersion: 1, encoding: 'json', commitment: 'confirmed' }] }) });
  return (await r.json()).result ?? null;
}

for (const [name, url] of [['base', base], ['rollup', er]]) {
  const c = new Connection(url, 'confirmed');
  for (const key of [PID, PDATA]) {
    const a = await c.getAccountInfo(key);
    if (!a) { console.log(`${name.padEnd(6)} ${key.toBase58()}: no account`); continue; }
    const elf = elfOf(a.data);
    console.log(`${name.padEnd(6)} ${key.toBase58()}: owner ${a.owner.toBase58()}, ${a.data.length} bytes, ${elf ? `ELF ${elf.len} bytes, e_flags ${elf.flags}${elf.flags === 3 ? ' (SBPF v3)' : ''}` : 'no ELF'}`);
  }
}

const c = new Connection(er, 'confirmed');
const want = Number(limitArg ?? 300);
const sigs = [];
while (sigs.length < want) {
  const page = await c.getSignaturesForAddress(PID, { limit: Math.min(1000, want - sigs.length), before: sigs.at(-1)?.signature });
  if (!page.length) break;
  sigs.push(...page);
}
const byIx = new Map();
let failed = 0;
for (const s of sigs) {
  if (s.err) { failed++; continue; }
  const tx = await rawTx(er, s.signature);
  const logs = tx?.meta?.logMessages ?? [];
  if (!logs.some((l) => l === `Program ${PID.toBase58()} success`)) continue;
  // the instruction log right after Clashy's own invoke line
  const at = logs.findIndex((l) => l.startsWith(`Program ${PID.toBase58()} invoke`));
  const ix = logs.slice(at).find((l) => l.startsWith('Program log: Instruction:'))?.slice(26) ?? '?';
  const cu = logs.find((l) => l.startsWith(`Program ${PID.toBase58()} consumed`))?.match(/consumed (\d+)/)?.[1];
  const e = byIx.get(ix) ?? { n: 0, cu: cu ?? '?', sig: s.signature };
  e.n++;
  byIx.set(ix, e);
}
console.log(`rollup: last ${sigs.length} transactions naming Clashy, ${failed} failed (program errors are expected: the suites run attacks)`);
for (const [ix, e] of [...byIx].sort((a, b) => b[1].n - a[1].n)) {
  console.log(`  ${ix.padEnd(28)} ${String(e.n).padStart(4)} ok   e.g. ${e.cu} CU, ${e.sig.slice(0, 24)}…`);
}
