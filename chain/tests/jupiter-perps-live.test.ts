// MIT · Copyright (c) 2026 Nivesh Gajengi
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VersionedTransaction } from '@solana/web3.js';
import * as perps from '../scripts/venues/jupiter-perps.ts';
import { mainnetConnection, simulate } from '../scripts/phoenix/venue.ts';
import * as real from '../scripts/real/orders.ts';

const actor = process.env.CLASHY_JUPITER_PERPS_SIM_AS;
const rpc = process.env.CLASHY_PHOENIX_RPC;
const conn = rpc ? mainnetConnection(rpc) : undefined;
const needsActor = !actor && 'Setup required: CLASHY_JUPITER_PERPS_SIM_AS';
const needsRpc = !rpc && 'Setup required: CLASHY_PHOENIX_RPC';

for (const symbol of ['SOL', 'ETH', 'BTC'] as const) {
  for (const side of ['long', 'short'] as const) {
    let holder: Awaited<ReturnType<typeof perps.simulationHolder>>;
    for (const leg of ['open', 'reduce', 'close'] as const) {
      test(`Jupiter Perps builds ${symbol} ${side} ${leg}`, { skip: needsActor }, async t => {
        if (leg !== 'open') holder ??= await perps.simulationHolder(symbol, side, 21);
        const order = leg === 'open' ? await perps.increase(actor!, symbol, side, 10, 20)
          : await perps.decrease(holder.owner, holder.pos, leg === 'reduce' ? 20 : undefined);
        if (order.request) assert.equal(leg, 'reduce', 'only sized reductions may return a keeper request');
        const signers = order.tx.message.header.numRequiredSignatures;
        assert.equal(signers, order.request ? 1 : 3);
        assert.equal(order.tx.signatures.filter(s => s.some(Boolean)).length, order.request ? 0 : 1);
        assert.equal(order.tx.message.staticAccountKeys[0].toBase58(), leg === 'open' ? actor : holder.owner);
        assert.equal(order.action, leg === 'open' ? 'increase-position' : 'decrease-position');
        assert.equal(BigInt(order.quote.sizeUsdDelta), leg === 'close' ? BigInt(holder.pos.sizeUsd) : 20_000_000n);
        console.log(`${symbol} ${side} ${leg} owner=${order.owner} position=${order.position} microUSD=${order.quote.sizeUsdDelta} signers=${signers} ${order.request ? 'keeperRequest=' + order.request : 'attested=1'}`);
        await t.test('mainnet simulation', { skip: needsRpc }, async () => {
          const s = await simulate(conn!, order.tx, { replaceRecentBlockhash: false });
          console.log(`${symbol} ${side} ${leg} slot=${s.slot} CU=${s.unitsConsumed} err=${JSON.stringify(s.err)}`);
          assert.ok(s.ok, JSON.stringify({ err: s.err, logs: s.logs.slice(-6) }));
        });
      });
    }
  }
}

test('player receives a Jupiter open and full close with the original attestation and relay instructions', {
  skip: needsRpc || needsActor,
}, async () => {
  const { owner, pos } = await perps.simulationHolder('SOL', 'long', 1);
  const orders = [
    await real.open(conn!, actor!, 'SOL', 'long', 20, { venue: 'jupiter', collateralUsd: 10 }),
    await real.close(conn!, owner, 'SOL', { venue: 'jupiter', position: pos.positionPubkey }),
  ];
  for (const order of orders) {
    assert.equal(order.venue, 'jupiter');
    assert.equal(order.builder, null);
    assert.equal(order.execution.url, perps.EXECUTE_URL);
    assert.equal(order.execution.action, order.order.reduceOnly ? 'decrease-position' : 'increase-position');
    assert.ok(order.simulation.ok, JSON.stringify(order.simulation.err));
    const tx = VersionedTransaction.deserialize(Buffer.from(order.tx, 'base64'));
    assert.equal(tx.signatures.filter(sig => sig.some(Boolean)).length, 1);
  }
});
