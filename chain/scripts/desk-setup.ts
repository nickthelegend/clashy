// Opens the game-trade desk on a cluster (admin key): creates the desk and its house vault, sets the edge, the payout
// cap and the market list from chain/markets.json with each market's 60-second volatility, and tops the house vault up with test USDC (devnet / local only).
//   CLASHY_ROLE=admin npx tsx scripts/desk-setup.ts [house USDC, default 2000]
// Volatility is the standard deviation of a coin's 60 s return in bps, measured by scripts/desk-vol.ts; a coin with no
// clean candles gets 0, which turns predictions off for it (perps stay on). Refresh it later with scripts/desk-refresh-vol.ts.
import { readFileSync } from 'node:fs';
import { getAssociatedTokenAddressSync, mintTo, transfer } from '@solana/spl-token';
import { IS_LOCAL, IS_MAINNET, PublicKey, USDC, USDC_MINT, authority, base, baseProgram, faucetAuthority, sponsor, tokenBalance } from '../tests/common.ts';
import { PERPS_ONLY, vol60 } from './desk-vol.ts';

const EDGE_BPS = 300;
const MAX_MULT_BPS = 100_000;
const pda = (s: string) => PublicKey.findProgramAddressSync([Buffer.from(s)], baseProgram.programId)[0];
const DESK = pda('desk'), HOUSE = pda('house');

if (!(await base.getAccountInfo(DESK))) {
  await baseProgram.methods.initDesk(EDGE_BPS, MAX_MULT_BPS).accountsPartial({ authority: authority.publicKey, usdcMint: USDC_MINT, house: HOUSE }).rpc();
  console.log(`desk opened: ${DESK.toBase58()} · house vault ${HOUSE.toBase58()}`);
}
await baseProgram.methods.setDesk(EDGE_BPS, MAX_MULT_BPS).accountsPartial({ authority: authority.publicKey }).rpc();
// the market list (chain/markets.json, in desk order): each market's price account and its 60 s volatility
const { markets } = JSON.parse(readFileSync(new URL('../markets.json', import.meta.url), 'utf8')) as { markets: { sym: string; source: string; account: string }[] };
const set: string[] = [];
for (const [i, m] of markets.entries()) {
  // predictions are priced only where volatility can be measured from a public 1 m candle feed; stocks and metals
  // stay perps-only (their sessions close, so a 24 h of minutes isn't one volatility)
  const v = m.source === 'magicblock' && !PERPS_ONLY.includes(m.sym) ? (await vol60(m.sym)).vol : 0;
  await baseProgram.methods.setMarket(i, new PublicKey(m.account), v).accountsPartial({ authority: authority.publicKey }).rpc();
  // a new market applies now; moving a live market to another price account waits out the timelock (audit H-3)
  const d = await baseProgram.account.desk.fetch(PublicKey.findProgramAddressSync([Buffer.from('desk')], baseProgram.programId)[0]);
  if (!d.markets[i]!.equals(new PublicKey(m.account))) console.log(`market ${i}: feed change queued behind the admin timelock; apply_change lands it`);
  set.push(`${m.sym} ${v || '-'}`);
}
console.log(`edge ${EDGE_BPS} bps · cap ${MAX_MULT_BPS / 10_000}x · ${markets.length} markets, 60 s volatility in bps ('-' = perps only): ${set.join(', ')}`);
const want = Number(process.argv[2] ?? 2000) * USDC;
const have = await tokenBalance(HOUSE);
if (have < want && IS_MAINNET) {
  // mainnet: real USDC moves from the admin wallet's USDC account into the house vault; it is never minted
  const from = getAssociatedTokenAddressSync(USDC_MINT, authority.publicKey);
  const own = await tokenBalance(from);
  if (own < want - have) throw new Error(`Setup required: the admin wallet ${authority.publicKey.toBase58()} holds ${own / USDC} USDC; the house needs ${(want - have) / USDC} more`);
  const sig = await transfer(base, sponsor, from, HOUSE, authority, want - have, [], { commitment: 'confirmed' });
  console.log(`house funded with ${(want - have) / USDC} USDC from the admin wallet (${sig})`);
} else if (have < want) {
  if (!IS_LOCAL && !faucetAuthority) throw new Error('Setup required: CLASHY_FAUCET (the test USDC mint authority) to fund the house vault');
  await mintTo(base, sponsor, USDC_MINT, HOUSE, IS_LOCAL ? authority : faucetAuthority!, want - have, [], { commitment: 'confirmed' });
}
console.log(`house vault holds ${(await tokenBalance(HOUSE)) / USDC} ${IS_MAINNET ? '' : 'test '}USDC`);
