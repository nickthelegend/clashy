// Opens the game-trade desk on a cluster (admin key): creates the desk and its house vault, sets the edge, the payout
// cap and the market list from chain/markets.json with each market's 60-second volatility, and tops the house vault up with test USDC (devnet / local only).
//   CLASHY_ROLE=admin npx tsx scripts/desk-setup.ts [house USDC, default 2000]
// Volatility is the standard deviation of a coin's 60 s return in bps, measured from Coinbase 1 m candles (the last
// 24 h) by this script; a coin whose candles can't be read gets 0, which turns predictions off for it (perps stay on).
import { readFileSync } from 'node:fs';
import { getAssociatedTokenAddressSync, mintTo, transfer } from '@solana/spl-token';
import { IS_LOCAL, IS_MAINNET, PublicKey, USDC, USDC_MINT, authority, base, baseProgram, faucetAuthority, sponsor, tokenBalance } from '../tests/common.ts';

const EDGE_BPS = 300;
const MAX_MULT_BPS = 100_000;
const pda = (s: string) => PublicKey.findProgramAddressSync([Buffer.from(s)], baseProgram.programId)[0];
const DESK = pda('desk'), HOUSE = pda('house');

async function vol60(symbol: string): Promise<number> {
  const r = await fetch(`https://api.exchange.coinbase.com/products/${symbol}-USD/candles?granularity=60`);
  if (!r.ok) return 0;
  const rows = (await r.json()) as number[][]; // [time, low, high, open, close, volume], newest first
  const closes = rows.map((x) => x[4]!).reverse();
  const rets = closes.slice(1).map((c, i) => Math.log(c / closes[i]!));
  if (rets.length < 60) return 0;
  const m = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - m) ** 2, 0) / (rets.length - 1));
  return Math.max(1, Math.round(sd * 10_000));
}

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
  const raw = m.source === 'magicblock' && !['AAPL', 'NVDA', 'TSLA', 'XAU', 'XAG'].includes(m.sym) ? await vol60(m.sym) : 0;
  // the program prices predictions with at least 5 bps of 60 s volatility (audit M: a near-zero vol made far strikes free)
  const v = raw ? Math.max(5, raw) : 0;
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
