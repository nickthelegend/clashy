// MIT · Copyright (c) 2026 Nivesh Gajengi
// Read-only integration checks. The only transaction operation used here is simulation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mainnetConnection, simulate, lotsFor, marketOrder, transaction } from '../scripts/phoenix/venue.ts';
import { PublicKey } from '@solana/web3.js';
import { spotRoundTrip, upDownRounds, predictionOrder } from '../scripts/venues/jupiter.ts';
import { markets, quote } from '../scripts/venues/pacifica.ts';

const rpc = process.env.CLASHY_PHOENIX_RPC;
const conn = rpc ? mainnetConnection(rpc) : undefined;
const phoenixActor = process.env.CLASHY_PHOENIX_SIM_AS;
const usdActor = process.env.CLASHY_USDC_SIM_AS ?? '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const needsRpc = !rpc && 'Setup required: CLASHY_PHOENIX_RPC';

test('Phoenix builds a SOL long and a reduce-only close in one mainnet simulation', {
  skip: needsRpc || (!phoenixActor && 'Setup required: CLASHY_PHOENIX_SIM_AS'),
}, async () => {
  const { lots } = await lotsFor('SOL', 25);
  const params = { authority: phoenixActor!, market: 'SOL', lots };
  const open = await marketOrder({ ...params, side: 'long' });
  const close = await marketOrder({ ...params, side: 'short', reduceOnly: true });
  const { tx } = await transaction(conn!, new PublicKey(phoenixActor!), [open.instruction, close.instruction], { cuLimit: 1_400_000 });
  const s = await simulate(conn!, tx);
  assert.ok(s.ok, JSON.stringify(s.err));
  console.log(`Phoenix SOL ${lots} lots, slot ${s.slot}, ${s.unitsConsumed} CU`);
});

test('Jupiter spot simulates a WIF buy and sell on mainnet', { skip: needsRpc }, async () => {
  const swap = await spotRoundTrip({ connection: conn!, taker: usdActor, mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', usdc: 25_000_000n, slippageBps: 200 });
  const s = await simulate(conn!, swap.tx);
  assert.ok(s.ok, JSON.stringify(s.err));
  assert.ok(swap.sellOutUsdc > 0n);
  console.log(`Jupiter spot ${swap.route.join(' / ')}, slot ${s.slot}, ${s.unitsConsumed} CU`);
});

test('Jupiter Prediction simulates a 5 USDC order in a live Up/Down round on mainnet', { skip: needsRpc }, async () => {
  const round = (await upDownRounds()).find(r => r.opensAt <= Date.now() && r.closesAt > Date.now() + 30_000);
  assert.ok(round, 'Jupiter has no open BTC or ETH round with at least 30 seconds left');
  const order = await predictionOrder({ owner: usdActor, marketId: round.upOutcome, depositUsd: 5 });
  const s = await simulate(conn!, order.tx);
  assert.ok(s.ok, JSON.stringify(s.err));
  console.log(`Jupiter Prediction ${round.upOutcome}, slot ${s.slot}, ${s.unitsConsumed} CU`);
});

test('Pacifica prices both sides of a 25 USD WIF trade on its live book', {
  skip: !process.env.CLASHY_PACIFICA_API && 'Setup required: CLASHY_PACIFICA_API',
}, async () => {
  const m = (await markets()).find(row => row.symbol === 'WIF');
  assert.ok(m && m.minOrderUsd <= 25, 'WIF unavailable at 25 USD on Pacifica');
  for (const side of ['short', 'long'] as const) {
    const fill = await quote(m.symbol, side, 25, m.lotSize);
    assert.ok(fill.amount > 0 && fill.avgPrice > 0 && fill.notionalUsd >= m.minOrderUsd);
    console.log(`Pacifica WIF ${side} ${fill.amount} at ${fill.avgPrice}`);
  }
});
