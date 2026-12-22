// Round 4 (R4-3): a squad war's positions still open at its end are marked at the bell by the crank alone, at a base
// price published within 10 s after the end, no later than 120 s after it (lib.rs mark_war_bell; round 5, R5-3: in
// slices of 8, positions already marked are skipped). The running crank
// does this by itself (scripts/crank.ts, warBells); this is the manual fallback with the crank key: it pushes fresh base
// prices and marks every open position of one squad's live war. Past the window what is left closes at its coin's last price
// (close_unmarked, once the bell was rung) or, with no bell price at all, the war is voided (void_war,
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
if (now > w.endTs.toNumber() + 120) throw new Error('the bell window is over: close_unmarked closes what is left (or void_war, if no coin had a price at the bell)');
const open = (await baseProgram.account.clanPosition.all([{ memcmp: { offset: 8, bytes: clan.toBase58() } }])).filter(({ account: p }) => p.open);
if (!open.length) { console.log('no open positions'); process.exit(0); }
await pushBasePrices();
for (let i = 0; i < open.length; i += 8) {
  const slice = open.slice(i, i + 8);
  const ix = await baseProgram.methods.markWarBell().accountsPartial({ crank: crank.publicKey, war: c.war, clanA: w.clanA, clanB: w.clanB })
    .remainingAccounts(slice.flatMap(({ publicKey, account: p }) => [{ pubkey: publicKey, isSigner: false, isWritable: true }, { pubkey: P.baseFeed(p.coin), isSigner: false, isWritable: false }]))
    .instruction();
  const sig = await sendAndConfirmTransaction(base, new Transaction().add(ix), [crank], { commitment: 'confirmed' });
  console.log(`${slice.length} position(s) of ${clan.toBase58()} marked at the bell: https://explorer.solana.com/tx/${sig}?cluster=devnet`);
}
