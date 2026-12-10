// Round 4 (R4-3): a squad war's positions still open at its end are marked at the bell by the crank alone, at a base
// price published within 10 s after the end, no later than 120 s after it (lib.rs close_position). The running crank
// does this by itself (scripts/crank.ts, warBells); this is the manual fallback with the crank key: it pushes fresh base
// prices and marks every open position of one squad's live war. Past the window the war can only be voided (void_war,
// every ticket refunded), which the crank also does.
//   source .devnet.env && CLASHY_ROLE=crank npx tsx scripts/close-war-trades.ts <squad address>
import { PublicKey, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import { P, base, baseProgram, crank, pushBasePrices } from '../tests/common.ts';

const clan = new PublicKey(process.argv[2] ?? '');
const c = await baseProgram.account.clan.fetch(clan);
if (c.war.equals(PublicKey.default)) throw new Error('this squad is not in a war: its captain closes its positions');
const w = await baseProgram.account.war.fetch(c.war);
const now = Math.floor(Date.now() / 1000);
if (now < w.endTs.toNumber()) throw new Error(`the war ends at ${new Date(w.endTs.toNumber() * 1000).toISOString()}; nobody closes a war position before`);
if (now > w.endTs.toNumber() + 120) throw new Error('the bell window is over: the war can only be voided now (void_war)');
const open = (await baseProgram.account.clanPosition.all([{ memcmp: { offset: 8, bytes: clan.toBase58() } }])).filter(({ account: p }) => p.open);
if (!open.length) { console.log('no open positions'); process.exit(0); }
await pushBasePrices();
const ixs = await Promise.all(open.map(({ publicKey: position, account: p }) => baseProgram.methods.closePosition()
  .accountsPartial({ closer: crank.publicKey, clan, position, price: P.baseFeed(p.coin), war: c.war }).instruction()));
const sig = await sendAndConfirmTransaction(base, new Transaction().add(...ixs), [crank], { commitment: 'confirmed' });
console.log(`${open.length} position(s) of ${clan.toBase58()} marked at the bell: https://explorer.solana.com/tx/${sig}?cluster=devnet`);
