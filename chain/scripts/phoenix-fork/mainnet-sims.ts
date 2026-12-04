// MIT · Copyright (c) 2026 Nivesh Gajengi
// For every proven Phoenix leg, build the player's open with the real-mode path (scripts/real/orders.ts) and simulate it
// against the live mainnet book. Nothing is signed or sent. The stand-in player is a funded public Phoenix trader
// (CLASHY_PHOENIX_SIM_AS, or one found from recent fills; flat if possible), as in tests/real-router.test.ts.
// Needs CLASHY_PHOENIX_RPC (mainnet). The RPC URL is never printed or written.
//   CLASHY_GAME_IDS=a,b (optional) npx tsx scripts/phoenix-fork/mainnet-sims.ts
import fs from 'node:fs';
import { Connection } from '@solana/web3.js';
import * as R from '../real/orders.ts';
import * as phx from '../phoenix/venue.ts';

const rpc = process.env.CLASHY_PHOENIX_RPC;
if (!rpc) throw new Error('Setup required: CLASHY_PHOENIX_RPC (mainnet)');
const conn = new Connection(rpc, 'confirmed');
const dir = new URL('../../../docs/proof/games/', import.meta.url);
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const clean = (s: string) => s.replace(/(https?|wss?):\/\/\S+/g, '[endpoint omitted]');

async function actor(): Promise<{ as: string; flat: boolean }> {
  if (process.env.CLASHY_PHOENIX_SIM_AS) return { as: process.env.CLASHY_PHOENIX_SIM_AS, flat: false };
  // Prefer a flat trader; a funded trader holding other positions still proves the open against the live book.
  const seen = new Set<string>();
  let funded: string | null = null;
  for (const market of ['SOL', 'BTC', 'ETH']) {
    for (const sig of await phx.recentFillSignatures(market, 25).catch(() => [] as string[])) {
      await pause(1500);
      const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0 }).catch(() => null);
      if (!tx) continue;
      const m = tx.transaction.message;
      for (const key of m.staticAccountKeys.slice(0, m.header.numRequiredSignatures)) {
        const a = key.toBase58();
        if (seen.has(a)) continue;
        seen.add(a);
        await pause(300);
        const st = await phx.traderStatus(a).catch(() => null);
        if (!st?.registered || st.collateralUsd < 500) continue;
        if (st.positions.length === 0) return { as: a, flat: true };
        if (!funded && st.collateralUsd >= 2000) funded = a;
      }
    }
    if (funded) return { as: funded, flat: false };
  }
  throw new Error('Setup required: no funded public Phoenix trader found in recent fills; set CLASHY_PHOENIX_SIM_AS');
}

async function simulate(as: string, flat: boolean, leg: any) {
  const at = new Date().toISOString();
  for (let attempt = 0; ; attempt++) {
    try {
      const o = await R.open(conn, as, leg.market, leg.side, leg.notionalUsd, { venue: 'phoenix' });
      return { at, as, actorFlat: flat, notionalUsd: leg.notionalUsd, lots: 'lots' in o.order ? o.order.lots : null, slot: o.simulation.slot, units: o.simulation.units, ok: o.simulation.ok, err: o.simulation.err ?? null };
    } catch (e) {
      const message = clean((e as Error).message);
      if (/429/.test(message) && attempt < 3) { await pause(15_000 * (attempt + 1)); continue; }
      return { at, as, actorFlat: flat, notionalUsd: leg.notionalUsd, ok: false, err: null, reason: message };
    }
  }
}

const { as, flat } = await actor();
console.log('stand-in trader', as, flat ? '(flat)' : '(holds other positions)');
const selection = process.env.CLASHY_GAME_IDS?.split(',');
const tally = { ok: 0, failed: 0 };
for (const name of fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
  const id = name.slice(0, -5);
  if (selection && !selection.includes(id)) continue;
  const path = new URL(name, dir);
  const receipt = JSON.parse(fs.readFileSync(path, 'utf8'));
  const legs = receipt.legs ?? [receipt];
  let touched = false;
  for (const leg of legs) {
    if (leg.venue !== 'phoenix-perp' || !leg.market || !(leg.notionalUsd > 0) || (leg.side !== 'long' && leg.side !== 'short')) continue;
    leg.mainnetSimulation = await simulate(as, flat, leg);
    touched = true;
    tally[leg.mainnetSimulation.ok ? 'ok' : 'failed']++;
    console.log(id, leg.market, leg.side, leg.notionalUsd, leg.mainnetSimulation.ok ? 'ok ' + leg.mainnetSimulation.units + ' CU' : 'failed ' + (leg.mainnetSimulation.reason ?? JSON.stringify(leg.mainnetSimulation.err)));
    await pause(1200);
  }
  if (touched) fs.writeFileSync(path, JSON.stringify(receipt, null, 2) + '\n');
}
console.log('mainnet simulations', tally);
process.exit(0);
