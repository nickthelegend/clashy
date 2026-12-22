// Re-measures the live desk's volatilities (scripts/desk-vol.ts) and shows old and new. Writes only with --write (admin key):
//   CLASHY_ROLE=admin npx tsx scripts/desk-refresh-vol.ts [--write]
// Only the volatility changes, so set_market applies at once; a trade's odds are fixed when it opens. A market whose price
// account differs from chain/markets.json is refused, since that would queue a feed change.
import { readFileSync } from 'node:fs';
import { PublicKey, Transaction } from '@solana/web3.js';
import { authority, baseProgram } from '../tests/common.ts';
import { PERPS_ONLY, vol60 } from './desk-vol.ts';

const DESK = PublicKey.findProgramAddressSync([Buffer.from('desk')], baseProgram.programId)[0];
const { markets } = JSON.parse(readFileSync(new URL('../markets.json', import.meta.url), 'utf8')) as { markets: { sym: string; source: string; account: string }[] };
const desk = await baseProgram.account.desk.fetch(DESK);
const plan: { i: number; vol: number }[] = [];
for (const [i, m] of markets.entries()) {
  if (!desk.markets[i]?.equals(new PublicKey(m.account))) throw new Error(`${m.sym}: the desk's price account is not the one in chain/markets.json`);
  const old = Number(desk.volBps[i]);
  const { vol, from } = m.source === 'magicblock' && !PERPS_ONLY.includes(m.sym) ? await vol60(m.sym) : { vol: 0, from: 'perps only' };
  console.log(`${m.sym.padEnd(9)} ${String(old).padStart(4)} -> ${String(vol).padStart(4)}  ${from}`);
  if (vol !== old) plan.push({ i, vol });
}
if (!process.argv.includes('--write')) console.log(`${plan.length} would change; run with --write to set them`);
else {
  // a few markets per transaction: one each ran into the public RPC's rate limit half way through (Dec 23)
  for (let k = 0; k < plan.length; k += 6) {
    const ixs = await Promise.all(plan.slice(k, k + 6).map(({ i, vol }) => baseProgram.methods.setMarket(i, new PublicKey(markets[i]!.account), vol).accountsPartial({ authority: authority.publicKey }).instruction()));
    console.log(plan.slice(k, k + 6).map(({ i }) => markets[i]!.sym).join(' '), await baseProgram.provider.sendAndConfirm!(new Transaction().add(...ixs)));
  }
  const now = await baseProgram.account.desk.fetch(DESK);
  for (const { i, vol } of plan) if (Number(now.volBps[i]) !== vol) throw new Error(`${markets[i]!.sym} reads ${now.volBps[i]}, not ${vol}`);
  console.log(`${plan.length} set and read back`);
}
