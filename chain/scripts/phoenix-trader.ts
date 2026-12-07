// MIT · Copyright (c) 2026 Nivesh Gajengi
/**
 * The house's Phoenix trader (Nick's step; real money). Reads its state, registers it through Phoenix's no-referral
 * onboarding, deposits or withdraws USDC collateral. The hedger (scripts/phoenix-hedger.ts, live mode) then trades
 * with this key. Prints addresses and signatures only, never a key.
 *
 *   CLASHY_PHOENIX_RPC=<mainnet RPC> CLASHY_PHOENIX_TRADER=<keypair file> npx tsx scripts/phoenix-trader.ts status
 *   ... CLASHY_MAINNET_GO=yes npx tsx scripts/phoenix-trader.ts register        (about 0.04 SOL of account rent)
 *   ... CLASHY_MAINNET_GO=yes npx tsx scripts/phoenix-trader.ts deposit 100     (USDC from the trader's wallet)
 *   ... CLASHY_MAINNET_GO=yes npx tsx scripts/phoenix-trader.ts withdraw 100
 *   ... CLASHY_MAINNET_GO=yes npx tsx scripts/phoenix-trader.ts builder 5     (registers this trader as Clashy's Flight
 *       builder at 5 bps: every player order sent through Flight with this builder pays the fee into this account;
 *       proven on a mainnet fork, docs/proof/phoenix-fork.json "flight")
 * Every transaction is simulated on mainnet first and not sent if the simulation fails.
 */
import { existsSync } from 'node:fs';
import { PublicKey } from '@solana/web3.js';
import * as phx from './phoenix/venue.ts';

const [cmd, amount] = process.argv.slice(2);
const rpc = process.env.CLASHY_PHOENIX_RPC;
const file = process.env.CLASHY_PHOENIX_TRADER;
if (!rpc) throw new Error('Setup required: CLASHY_PHOENIX_RPC (a Solana mainnet RPC)');
const conn = phx.mainnetConnection(rpc);
if ((await conn.getGenesisHash()) !== phx.MAINNET_GENESIS) throw new Error('CLASHY_PHOENIX_RPC is not a mainnet RPC');
if (process.argv[4] === '--unsigned') {
  if (cmd !== 'builder') throw new Error('Unsigned usage: builder <bps> --unsigned <public address>');
  const payer = new PublicKey(process.argv[5]);
  const ix = await phx.registerBuilder(payer.toBase58(), Number(amount));
  const { tx } = await phx.transaction(conn, payer, [ix], { cuLimit: 600_000 });
  const sim = await phx.simulate(conn, tx);
  if (!sim.ok) throw new Error('Builder simulation failed: ' + JSON.stringify(sim.err));
  console.log(JSON.stringify({ tx: Buffer.from(tx.serialize()).toString('base64'), simulation: { ok: true, slot: sim.slot, units: sim.unitsConsumed }, builder: payer.toBase58(), feeBps: Number(amount) }));
  process.exit(0);
}
if (!file || !existsSync(file)) throw new Error('Setup required: CLASHY_PHOENIX_TRADER (the trader keypair file; make one with solana-keygen new --no-bip39-passphrase -o <file>)');
const { loadKeypair } = await import('../tests/common.ts');
const trader = loadKeypair(file);
const me = trader.publicKey.toBase58();

const st = await phx.traderStatus(me);
const sol = (await conn.getBalance(trader.publicKey)) / 1e9;
console.log(`trader ${me} · ${sol} SOL · Phoenix ${st.state} · collateral ${st.collateralUsd.toFixed(2)} USD · ${st.positions.length} open positions`);
if (!cmd || cmd === 'status') process.exit(0);
if (process.env.CLASHY_MAINNET_GO !== 'yes') throw new Error('Refusing: this moves real money on mainnet. Set CLASHY_MAINNET_GO=yes (Nick only).');

async function run(instructions: any[], budget = true) {
  const { tx, latest } = await phx.transaction(conn, trader.publicKey, instructions, { budget, cuLimit: 600_000 });
  const sim = await phx.simulate(conn, tx);
  if (!sim.ok) throw new Error(`simulation failed, nothing sent: ${JSON.stringify(sim.err)}\n${sim.logs.slice(-8).join('\n')}`);
  tx.sign([trader]);
  return { tx, latest };
}

if (cmd === 'register') {
  if (st.registered) { console.log('already registered'); process.exit(0); }
  const r = await phx.buildRegister(me, 32);
  const { tx } = await run(r.instructions, false);
  // Phoenix co-signs as onboarder, then sends (rise example 10)
  const res = await phx.sendRegister(Buffer.from(tx.serialize()).toString('base64'), me, 32);
  console.log('registered:', JSON.stringify(res));
} else if (cmd === 'builder') {
  const bps = Number(amount ?? 5);
  if (!st.registered) throw new Error('register first: the builder fee is paid into this trader account');
  const { tx, latest } = await run([await phx.registerBuilder(me, bps)]);
  const sig = await conn.sendTransaction(tx, { maxRetries: 3 });
  const c = await conn.confirmTransaction({ signature: sig, ...latest }, 'confirmed');
  if (c.value.err) throw new Error(`builder registration failed on chain: ${JSON.stringify(c.value.err)} (${sig})`);
  console.log(`Flight builder ${me} at ${bps} bps: https://solscan.io/tx/${sig}`);
} else if (cmd === 'deposit' || cmd === 'withdraw') {
  const usd = Number(amount);
  if (!(usd > 0)) throw new Error(`usage: ${cmd} <USDC amount>`);
  if (!st.registered) throw new Error('register first');
  const ixs = cmd === 'deposit' ? await phx.depositInstructions(me, usd) : await phx.withdrawInstructions(me, usd);
  const { tx, latest } = await run(ixs);
  const sig = await conn.sendTransaction(tx, { maxRetries: 3 });
  const c = await conn.confirmTransaction({ signature: sig, ...latest }, 'confirmed');
  if (c.value.err) throw new Error(`${cmd} failed on chain: ${JSON.stringify(c.value.err)} (${sig})`);
  console.log(`${cmd} ${usd} USDC: https://solscan.io/tx/${sig}`);
} else throw new Error('usage: status | register | deposit <usd> | withdraw <usd> | builder <bps>');
const after = await phx.traderStatus(me);
console.log(`now: Phoenix ${after.state} · collateral ${after.collateralUsd.toFixed(2)} USD`);
