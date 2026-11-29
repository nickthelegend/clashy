// MIT · Copyright (c) 2026 Nivesh Gajengi
// One pass of the crank's game-trade backup (scripts/crank.ts keepTrades), without the price pushes: check a live trade
// left past its bell, void one stuck 120 s past it or never started, settle one the Magic Action missed, cancel one
// never handed to the rollup. Every path refunds or pays in full. CLASHY_ROLE=crank npx tsx scripts/sweep-trades.ts
import { P, PublicKey, base, baseProgram, crank, erProgram, sendEr } from '../tests/common.ts';

const BACKUP_SECS = 10, VOID_GRACE_SECS = 120, TRADE_SETUP_SECS = 120;
const T_OPEN = 0, T_LIVE = 1, T_FINISHED = 2;
const pdaOf = (...s: Buffer[]) => PublicKey.findProgramAddressSync(s, baseProgram.programId)[0];
const HOUSE = pdaOf(Buffer.from('house'));
const tVault = (t: PublicKey) => pdaOf(Buffer.from('gtvault'), t.toBuffer());
const cfg = await baseProgram.account.config.fetch(P.config);
const usdcAtaOf = (owner: PublicKey) => PublicKey.findProgramAddressSync([owner.toBuffer(), new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA').toBuffer(), cfg.usdcMint.toBuffer()], new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'))[0];
const now = Math.floor(Date.now() / 1000);
const desk = await baseProgram.account.desk.fetch(pdaOf(Buffer.from('desk')));
let acted = 0;
for (const { publicKey: trade, account: t } of await erProgram.account.gameTrade.all()) {
  if ((await base.getAccountInfo(trade))?.owner.equals(baseProgram.programId)) continue; // already home: a stale rollup copy
  const bell = Number(t.startTs) + t.lenSecs;
  const stuckLive = t.status === T_LIVE && now > bell + VOID_GRACE_SECS;
  const neverStarted = t.status === T_OPEN && now > Number(t.openedAt) + TRADE_SETUP_SECS;
  if (!(stuckLive || neverStarted || (t.status === T_LIVE && now > bell + BACKUP_SECS))) continue;
  try {
    await sendEr(stuckLive || neverStarted ? erProgram.methods.voidTrade().accountsPartial({ payer: crank.publicKey, trade })
      : erProgram.methods.checkTrade().accountsPartial({ payer: crank.publicKey, trade, price: desk.markets[t.market]! }), crank, crank);
    console.log(`rollup: ${stuckLive || neverStarted ? 'voided' : 'checked'} ${trade.toBase58()}`); acted++;
  } catch (e) { console.error(`rollup: ${trade.toBase58().slice(0, 6)}… ${(e as Error).message.split('\n')[0]}`); }
}
await new Promise((r) => setTimeout(r, 15_000)); // committed trades come home
for (const { publicKey: trade, account: t } of await baseProgram.account.gameTrade.all()) {
  const accounts = { trade, vault: tVault(trade), playerUsdc: usdcAtaOf(t.player), house: HOUSE, rentPayer: t.rentPayer };
  try {
    if (t.status === T_FINISHED) { await baseProgram.methods.settleTrade().accountsPartial({ ...accounts, treasury: cfg.treasury }).rpc(); console.log(`solana: settled ${trade.toBase58()}`); acted++; }
    else if (t.status === T_OPEN && now > Number(t.openedAt) + TRADE_SETUP_SECS) { await baseProgram.methods.cancelTrade().accountsPartial(accounts).rpc(); console.log(`solana: cancelled ${trade.toBase58()}`); acted++; }
  } catch (e) { console.error(`solana: ${trade.toBase58().slice(0, 6)}… ${(e as Error).message.split('\n')[0]}`); }
}
console.log(`${acted} trades acted on`);
process.exit(0);
