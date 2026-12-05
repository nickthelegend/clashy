// MIT · Copyright (c) 2026 Nivesh Gajengi
// Fork-only liquidity for signed app captures. Mainnet makers don't refresh their quotes on a local fork, so a cloned
// book can be empty when the app's order arrives. Here the fork's house trader rests a bid and an ask at the cloned
// mark on every market the captured games route to, and re-quotes when the mark moves. The game tests do the same
// per leg (tests/game-perps.test.ts, withForkMaker), and every capture made with it is labelled in
// docs/judge/signed-local.json. Refuses anything but the local fork.
//   PHOENIX_FORK_DIR=... CLASHY_GAME_IDS=a,b npx tsx scripts/phoenix-fork/capture-maker.ts
import fs from 'node:fs';
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import * as Rise from '@ellipsis-labs/rise';
import * as V from '../phoenix/venue.ts';

const dir = process.env.PHOENIX_FORK_DIR!;
const fork = new Connection('http://127.0.0.1:8960', 'confirmed');
if ((await fork.getGenesisHash()) === '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d') throw new Error('refusing: this is mainnet');
const meta = JSON.parse(fs.readFileSync(`${dir}/meta.json`, 'utf8'));
const house = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(`${dir}/trader.json`, 'utf8'))));
if (house.publicKey.toBase58() !== meta.trader) throw new Error('fork house trader mismatch');
/** Quote size per side, in USD: covers the largest single leg the app offers ($100 stake on one market). */
const QUOTE_USD = Number(process.env.CLASHY_CAPTURE_MAKER_USD ?? 150);
const REQUOTE_BPS = 5;
/** Quotes sit just off the mark so a resting order never crosses a cloned order (a crossing post would be refused); the
 *  app's orders carry slippage well beyond this, so they still fill against it. */
const SPREAD_BPS = 5;

const report = JSON.parse(fs.readFileSync(new URL('../../../docs/proof/game-perps.json', import.meta.url), 'utf8'));
const ids = process.env.CLASHY_GAME_IDS?.split(',');
const symbols = new Set<string>();
for (const g of report.games) {
  if (ids && !ids.includes(g.id)) continue;
  for (const m of g.markets) for (const v of m.variants) if (v.route.venue === 'phoenix-perp') symbols.add(v.route.symbol);
}

const root = await fork.getAccountInfo(new PublicKey('2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ'));
const map = new PublicKey(Rise.decodeGlobalConfiguration(root!.data).perpAssetMapKey);
async function marks() {
  const info = await fork.getAccountInfo(map);
  const out = new Map<string, number>();
  for (const e of Rise.decodePerpAssetMap(info!.data).metadata.entries) {
    const { baseLotDecimals, tickSize } = e.value.staticMarketParams;
    out.set(String(e.key), Number(e.value.oraclePrice.markPrice.price.ticks * tickSize) * 10 ** baseLotDecimals / 1e6);
  }
  return out;
}
async function send(ixs: any[]) {
  const { blockhash } = await fork.getLatestBlockhash('confirmed');
  const msg = new TransactionMessage({ payerKey: house.publicKey, recentBlockhash: blockhash,
    instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }), ...ixs] }).compileToV0Message();
  const tx = new VersionedTransaction(msg); tx.sign([house]);
  const sig = await fork.sendTransaction(tx, { skipPreflight: true });
  const conf = await fork.confirmTransaction(sig, 'confirmed');
  if (conf.value.err) throw new Error(JSON.stringify(conf.value.err));
  return sig;
}

const quoted = new Map<string, number>();
const log = (m: string) => console.log(new Date().toISOString(), m);
log(`capture maker: house ${meta.trader.slice(0, 6)}…, ${symbols.size} markets, ${QUOTE_USD} USD a side`);
// One venue session for every build (a fresh client per order refetches the exchange and trips Phoenix's rate limit),
// paced to a market a second; the fork's marks barely move, so after the first pass it stays quiet.
await V.withVenueSession(async () => {
for (;;) {
  const now = await marks().catch(() => null);
  for (const symbol of symbols) {
    const mark = now?.get(symbol);
    if (!mark) continue;
    const last = quoted.get(symbol);
    if (last && Math.abs(mark / last - 1) * 1e4 < REQUOTE_BPS) continue;
    try {
      const { lots } = await V.lotsFor(symbol, QUOTE_USD);
      const bid = await V.limitOrder({ authority: meta.trader, market: symbol, side: 'long', lots, priceUsd: mark * (1 - SPREAD_BPS / 1e4) });
      const ask = await V.limitOrder({ authority: meta.trader, market: symbol, side: 'short', lots, priceUsd: mark * (1 + SPREAD_BPS / 1e4) });
      // each side on its own, so a side the venue refuses doesn't take the other down with it
      const sig = (await Promise.all([send([bid.instruction]).catch(e => 'bid failed ' + (e as Error).message), send([ask.instruction]).catch(e => 'ask failed ' + (e as Error).message)])).join(' / ');
      quoted.set(symbol, mark);
      log(`${symbol} quoted ${lots} lots a side around ${mark}: ${sig.replace(/([1-9A-HJ-NP-Za-km-z]{10})[1-9A-HJ-NP-Za-km-z]{30,}/g, '$1…').slice(0, 300)}`);
    } catch (e) {
      const why = String((e as Error).message).replace(/(https?|wss?):\/\/\S+/g, '[endpoint omitted]');
      log(`${symbol} quote failed: ${why.slice(0, 200)}`);
      if (/429|rate/i.test(why)) await new Promise(r => setTimeout(r, 10_000)); // try this market again on the next pass
      else quoted.set(symbol, mark);
    }
    await new Promise(r => setTimeout(r, 1000));
  }
  await new Promise(r => setTimeout(r, 4000));
}
});
