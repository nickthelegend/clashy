// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * The non-Phoenix venues of the router, run with no money: Jupiter spot for the memes Phoenix doesn't list (buy the
 * hedge with USDC, then sell it back) and Jupiter Prediction (the live BTC/ETH Up/Down rounds, and an order in one).
 * Every transaction goes through simulateTransaction on Solana mainnet with signature checks off; nothing is signed or
 * sent. As in phoenix-sim.ts, the simulated signer is a PUBLIC mainnet wallet already holding what the step spends
 * (USDC for a buy, the token for a sell), named in the output.
 *
 *   CLASHY_PHOENIX_RPC=<mainnet RPC> npx tsx scripts/venues-sim.ts   -> ../docs/proof/venues-sim.json
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Connection, PublicKey } from '@solana/web3.js';
import * as jup from './venues/jupiter.ts';
import * as pac from './venues/pacifica.ts';
import { Keypair } from '@solana/web3.js';
import { MAINNET_GENESIS } from './phoenix/venue.ts';

const rpc = process.env.CLASHY_PHOENIX_RPC;
if (!rpc) throw new Error('Setup required: CLASHY_PHOENIX_RPC (a Solana mainnet RPC)');
const conn = new Connection(rpc, 'confirmed');
if ((await conn.getGenesisHash()) !== MAINNET_GENESIS) throw new Error('needs a mainnet RPC');
const { spotMints } = JSON.parse(readFileSync(new URL('../venues.json', import.meta.url), 'utf8'));
// a public wallet holding USDC in its own token account (one of Phoenix's depositors, seen in phoenix-sim.json)
const USDC_HOLDER = process.env.CLASHY_USDC_HOLDER ?? '1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba';
const out: any = { kind: 'Jupiter spot and Jupiter Prediction for the Clashy venue router, simulated on Solana mainnet (sigVerify off; nothing signed or sent)',
  rpc: new URL(rpc).host, started: new Date().toISOString(), usdcHolder: USDC_HOLDER, rounds: [], steps: [] };
const flush = (final = false) => {
  out.summary = { simulated: out.steps.length, passed: out.steps.filter((s: any) => s.ok).length, partial: !final };
  mkdirSync(new URL('../../docs/proof/', import.meta.url), { recursive: true });
  writeFileSync(new URL('../../docs/proof/venues-sim.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
};
async function sim(tx: any) {
  const r = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
  return { ok: !r.value.err, err: r.value.err, unitsConsumed: r.value.unitsConsumed ?? null, slot: r.context.slot, logTail: (r.value.logs ?? []).slice(-5) };
}
async function step(name: string, fn: () => Promise<any>) {
  const row: any = { step: name };
  try { Object.assign(row, await fn()); } catch (e: any) { Object.assign(row, { ok: false, error: String(e.message).slice(0, 400) }); }
  out.steps.push(row); flush();
  console.log(row.ok ? 'PASS' : 'FAIL', name, row.unitsConsumed ?? '', row.err ? JSON.stringify(row.err) : row.error ?? '');
  return row;
}

// 1. Jupiter spot: a 5 USDC stake at 5x is 25 USDC of the meme, bought then sold back in one transaction
for (const [sym, mint] of Object.entries(spotMints as Record<string, string>)) {
  await step(`spot hedge round trip: 25 USDC -> ${sym} -> USDC in one transaction (Jupiter /swap/v2/build, as ${USDC_HOLDER.slice(0, 6)}…)`, async () => {
    const s = await jup.spotRoundTrip({ connection: conn, taker: USDC_HOLDER, mint, usdc: 25_000_000n, slippageBps: 200 });
    return { ...(await sim(s.tx)), symbol: sym, mint, txBytes: s.size, boughtAtLeast: s.boughtMin.toString(), soldBackForUsdc: Number(s.sellOutUsdc) / 1e6,
      // the sell spends only the buy's guaranteed minimum, so the slippage buffer of tokens is kept, not lost
      keptTokens: (s.buyOut - s.boughtMin).toString(), usdcNotSoldBack: +(25 - Number(s.sellOutUsdc) / 1e6).toFixed(6),
      estimatedRoundTripCostUsdc: +(25 - Number(s.sellOutUsdc) / 1e6 * Number(s.buyOut) / Number(s.boughtMin)).toFixed(6), route: s.route, actor: USDC_HOLDER };
  });
}

// 2. Jupiter Prediction: the live Up/Down rounds, and a 5 USDC "Up" order in the BTC 5-minute round
const rounds = await jup.upDownRounds();
out.rounds = rounds.map((r) => ({ title: r.title, asset: r.asset, minutes: r.minutes, opensAt: new Date(r.opensAt).toISOString(), closesAt: new Date(r.closesAt).toISOString(), upPriceUsd: r.upPriceUsd, downPriceUsd: r.downPriceUsd }));
console.log(`live Up/Down rounds: ${rounds.length} (${rounds.map((r) => `${r.asset} ${r.minutes}m`).join(', ')})`);
const btc = rounds.filter((r) => r.asset === 'BTC' && r.closesAt > Date.now() + 90_000).sort((a, b) => a.closesAt - b.closesAt)[0];
await step('prediction: buy 5 USDC of "Up" in the open BTC Up/Down round (Jupiter /prediction/v1/orders)', async () => {
  if (!btc) throw new Error('no BTC Up/Down round with more than 90 s left right now');
  const o = await jup.predictionOrder({ owner: USDC_HOLDER, marketId: btc.upOutcome, depositUsd: 5 });
  return { ...(await sim(o.tx)), round: btc.title, minutes: btc.minutes, marketId: btc.upOutcome, upPriceUsd: btc.upPriceUsd, executionModel: o.executionModel,
    note: o.executionModel ? 'atomic' : 'keeper-filled: the transaction creates the order and its escrow; Jupiter\'s keeper fills it on the venue', contractsMicro: o.order?.contractsMicro ?? null, actor: USDC_HOLDER };
});

// 3. Pacifica (shorts on memes Phoenix doesn't list; gold and silver): the hedge priced on the live book, and the order
// signing checked against Pacifica's testnet API (a throwaway wallet: a correct signature gets past verification and is
// stopped only by "first deposit"; a forged one is refused)
const pm = await pac.markets();
for (const [sym, side, usd] of [['WIF', 'short', 25], ['TRUMP', 'short', 25], ['PENGU', 'short', 25], ['USELESS', 'short', 25], ['XAU', 'long', 50], ['XAG', 'long', 50]] as const) {
  await step(`pacifica: ${side} ${usd} USD of ${sym}, priced on the live book`, async () => {
    const m = pm.find((x) => x.symbol === sym);
    if (!m) throw new Error(`Pacifica doesn't list ${sym}`);
    const q = await pac.quote(sym, side, usd, m.lotSize);
    return { ok: true, venue: 'pacifica', symbol: sym, side, amount: q.amount, avgPrice: q.avgPrice, worstPrice: q.worstPrice, notionalUsd: q.notionalUsd, minOrderUsd: m.minOrderUsd, maxLeverage: m.maxLeverage };
  });
}
await step('pacifica: order signing accepted by the testnet API (stopped only at "first deposit"); a forged signature refused', async () => {
  const kp = Keypair.generate();
  const testnet = 'https://test-api.pacifica.fi';
  const post = (body: any) => fetch(`${testnet}/api/v1/orders/create_market`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  const good = await post(pac.signed(kp, 'create_market_order', { symbol: 'WIF', amount: '200', side: 'ask', slippage_percent: '1', reduce_only: false, client_order_id: crypto.randomUUID() }));
  const forged = await post({ ...pac.signed(kp, 'create_market_order', { symbol: 'WIF', amount: '200', side: 'ask', slippage_percent: '1', reduce_only: false, client_order_id: crypto.randomUUID() }), amount: '201' });
  const ok = good.status === 403 && /first deposit/i.test(good.body.error ?? '') && forged.status === 400 && /signature/i.test(forged.body.error ?? '');
  return { ok, testnet, signedOrder: { status: good.status, error: good.body.error }, tamperedOrder: { status: forged.status, error: forged.body.error } };
});

out.finished = new Date().toISOString();
flush(true);
console.log(`${out.summary.passed}/${out.summary.simulated} simulated OK -> docs/proof/venues-sim.json`);
