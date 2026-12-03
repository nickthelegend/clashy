// MIT · Copyright (c) 2026 Nivesh Gajengi
// Real mode against live Phoenix on Solana mainnet: builds a player's own orders and simulates them (nothing is
// signed or sent). The player is a public Phoenix trader with collateral (CLASHY_PHOENIX_SIM_AS), used only as the
// simulation's account; a fresh keypair stands in for a new player. Needs CLASHY_PHOENIX_RPC (mainnet).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Connection, Keypair, VersionedTransaction } from '@solana/web3.js';
import * as R from '../scripts/real/orders.ts';

const rpc = process.env.CLASHY_PHOENIX_RPC;
const actor = process.env.CLASHY_PHOENIX_SIM_AS;
const skip = !rpc || !actor ? 'Setup required: CLASHY_PHOENIX_RPC (mainnet) and CLASHY_PHOENIX_SIM_AS' : false;
const conn = rpc ? new Connection(rpc, 'confirmed') : (null as unknown as Connection);

test('a registered player: account, limits and a real SOL-PERP long that simulates OK on mainnet', { skip }, async () => {
  const a = await R.account(actor!);
  assert.ok(a.registered && a.collateralUsd > 0, 'the stand-in player is a funded Phoenix trader');
  assert.ok(a.limits.maxNotionalUsd > 0);
  const o = await R.open(conn, actor!, 'SOL', 'long', 20);
  assert.equal(o.venue, 'phoenix');
  const tx = VersionedTransaction.deserialize(Buffer.from(o.tx, 'base64'));
  assert.equal(tx.message.staticAccountKeys[0].toBase58(), actor, "the player's wallet is the fee payer");
  assert.equal(tx.message.header.numRequiredSignatures, 1, "the player's wallet is the only signer: Clashy signs nothing");
  assert.ok(o.simulation.ok, `simulated on mainnet: ${JSON.stringify(o.simulation.err)}`);
  assert.ok(BigInt(o.order.lots) > 0n && o.order.notionalUsd > 15 && o.order.notionalUsd <= 20.5, `about 20 USD: ${o.order.notionalUsd}`);
  console.log(`  ${a.authority.slice(0, 6)}… collateral ${a.collateralUsd.toFixed(2)} USD · SOL long ${o.order.baseUnits} @ ${o.order.entryPrice} (${o.order.notionalUsd.toFixed(2)} USD, taker fee ${o.order.takerFeeUsd.toFixed(4)}) · simulated OK, ${o.simulation.units} CU · builder ${o.builder ? `${o.builder.bps} bps` : 'none set'}`);
});

test('a short on another market also simulates OK', { skip }, async () => {
  const o = await R.open(conn, actor!, 'BTC', 'short', 25);
  assert.ok(o.simulation.ok, JSON.stringify(o.simulation.err));
  assert.equal(o.order.side, 'short');
});

test('the rails refuse oversize orders, bad input and players who are not set up', { skip }, async () => {
  await assert.rejects(R.open(conn, actor!, 'SOL', 'long', R.MAX_USD + 1), /caps one order/);
  await assert.rejects(R.open(conn, actor!, 'SOL', 'sideways' as never, 10), /side must be long or short/);
  await assert.rejects(R.open(conn, actor!, 'NOTACOIN', 'long', 10), R.Refused);
  const fresh = Keypair.generate().publicKey.toBase58();
  await assert.rejects(R.open(conn, fresh, 'SOL', 'long', 10), /register on Phoenix first/);
  await assert.rejects(R.deposit(conn, fresh, 10), /register on Phoenix first/);
  await assert.rejects(R.open(conn, 'not-a-wallet', 'SOL', 'long', 10), /not a Solana address/);
});

test('a new player gets an unsigned Phoenix registration to sign', { skip }, async () => {
  const fresh = Keypair.generate().publicKey.toBase58();
  const r = await R.register(conn, fresh);
  const tx = VersionedTransaction.deserialize(Buffer.from(r.tx, 'base64'));
  assert.equal(tx.message.staticAccountKeys[0].toBase58(), fresh, 'the new player pays the trader account rent');
  assert.match(r.note!, /register\/send/);
  // a fresh keypair holds no SOL, so the simulation reports it cannot pay; a funded player's registration runs
  console.log(`  registration for a new wallet: ${tx.message.compiledInstructions.length} instructions; simulation ok=${r.simulation.ok} (unfunded wallet)`);
});
