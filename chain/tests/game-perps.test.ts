// MIT · Copyright (c) 2026 Nivesh Gajengi
// Run with scripts/phoenix-fork/game-rounds.sh, under both shared locks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import * as Rise from '@ellipsis-labs/rise';
import * as V from '../scripts/phoenix/venue.ts';
import * as pac from '../scripts/venues/pacifica.ts';
import * as jupiter from '../scripts/venues/jupiter-perps.ts';
import { groups } from '../scripts/phoenix-fork/game-runs.ts';
import { insideDelta } from '../scripts/venues/route.ts';

const dir = process.env.PHOENIX_FORK_DIR;
const pause = (ms: number) => new Promise(ok => setTimeout(ok, ms));
const output = new URL('../../docs/proof/games/', import.meta.url);
const detail = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/https?:\/\/\S+/g, '[endpoint omitted]');
const load = (name: string) => JSON.parse(fs.readFileSync(path.join(dir!, name), 'utf8'));
const freshSigner = (name: string) => Keypair.fromSecretKey(Uint8Array.from(load(name)));
const fork = new Connection('http://127.0.0.1:8960', 'confirmed');

function evidence(run: any) {
  return { time: new Date().toISOString(), sharedRun: run.id, engine: run.engine,
    durationSeconds: run.secs, stakeUsd: run.stakeUsd, call: run.call, venue: run.route.venue,
    market: run.route.symbol, side: run.route.side ?? 'dynamic', notionalUsd: run.route.notionalUsd ?? 0,
    open: null, position: null, close: null, realisedPnlUsd: null, status: 'failed' };
}

function record(run: any, result: any) {
  fs.mkdirSync(output, { recursive: true });
  for (const id of run.games) {
    const file = new URL(id + '.json', output);
    const previous = process.env.CLASHY_GAME_IDS && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    const previousAttempts = previous && [...(previous.previousAttempts ?? []), { time: previous.time, attemptedMethod: 'fork', error: previous.error }];
    fs.writeFileSync(file, JSON.stringify({ game: id, ...result, ...(previousAttempts ? { previousAttempts } : {}) }, null, 2) + '\n');
    console.log(id, result.status, result.error ?? ('realised USDC ' + result.realisedPnlUsd));
  }
}

test('public venue game proofs', { skip: !dir && !process.env.CLASHY_PUBLIC_GAME_PROOFS && 'Run explicitly against live venues' }, async () => {
  const report = JSON.parse(fs.readFileSync(new URL('../../docs/proof/game-perps.json', import.meta.url), 'utf8'));
  const rejected = [];
  for (const run of groups(report).filter(r => !r.route.venue.startsWith('phoenix-'))) {
    const route = run.route;
    const result: any = { ...evidence(run), attemptedMethod: 'mainnet-sim' };
    try {
      if (route.venue === 'pacifica-perp') {
        const market = (await pac.markets()).find(m => m.symbol === route.symbol);
        assert.ok(market, 'Pacifica market no longer listed');
        result.bookQuote = await pac.quote(market.symbol, route.side, route.notionalUsd, market.lotSize);
        throw new Error('Pacifica matches signed orders off-chain. Its book returned a quote but supplies no unsigned Solana order for simulateTransaction.');
      }
      assert.equal(route.venue, 'jupiter-perps');
      const conn = V.mainnetConnection(process.env.CLASHY_PHOENIX_RPC!);
      const owner = process.env.CLASHY_USDC_SIM_AS ?? '1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba';
      const order = await jupiter.increase(owner, route.symbol, route.side, route.collateralUsd, route.notionalUsd);
      const receipt = await V.simulate(conn, order.tx, { replaceRecentBlockhash: false });
      result.rpcKind = 'mainnet-sim';
      result.open = { owner, positionAddress: order.position, slot: receipt.slot, units: receipt.unitsConsumed, err: receipt.err };
      if (!receipt.ok) throw new Error('Jupiter increase simulation: ' + JSON.stringify(receipt.err));
      throw new Error('The unsigned Jupiter increase simulated. Standard RPC discards its position changes, so a close of that same round and realised P&L cannot be verified.');
    } catch (err) { result.error = detail(err); rejected.push(run.id); }
    record(run, result);
  }
  assert.equal(rejected.length, 0, rejected.join(', ') + ': see per-game venue errors');
});

async function send(ixs: TransactionInstruction[], keys: Keypair[]) {
  const latest = await fork.getLatestBlockhash();
  const msg = new TransactionMessage({ payerKey: keys[0].publicKey, recentBlockhash: latest.blockhash,
    instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs] }).compileToV0Message();
  const tx = new VersionedTransaction(msg); tx.sign(keys);
  const signature = await fork.sendTransaction(tx, { skipPreflight: true, maxRetries: 0 });
  const confirmation = await fork.confirmTransaction({ ...latest, signature }, 'confirmed');
  const txInfo = await fork.getTransaction(signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
  if (confirmation.value.err || !txInfo?.meta || txInfo.meta.err) throw new Error(JSON.stringify({ signature, error: confirmation.value.err ?? txInfo?.meta?.err ?? 'no transaction metadata', logs: txInfo?.meta?.logMessages?.filter(l => l.includes('log:')).slice(-6) }));
  return { signature, slot: txInfo.slot, units: txInfo.meta.computeUnitsConsumed, time: new Date().toISOString() };
}

test('game round venue proofs', { skip: !dir && 'Run the lock-protected local fork rehearsal' }, async () => {
  assert.notEqual(await fork.getGenesisHash(), V.MAINNET_GENESIS);
  const meta = load('meta.json'), runs = load('game-runs.json').filter((r: any) => r.route.venue.startsWith('phoenix-')), flows = load('flows.json');
  const program = await fork.getAccountInfo(V.PROGRAM);
  assert.ok(program?.executable, 'local Phoenix program missing');
  const house = freshSigner('trader.json'), onboarder = freshSigner('onboarder.json');
  assert.equal(house.publicKey.toBase58(), meta.trader);
  const instructions = (key: string) => flows[key].map((i: any) => new TransactionInstruction({ programId: new PublicKey(i.programId),
    data: Buffer.from(i.data, 'base64'), keys: i.keys.map((k: any) => ({ ...k, pubkey: new PublicKey(k.pubkey) })) }));
  const root = await fork.getAccountInfo(new PublicKey('2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ'));
  const map = new PublicKey(Rise.decodeGlobalConfiguration(root!.data).perpAssetMapKey);
  const readMark = async (symbol: string) => {
    const info = await fork.getAccountInfoAndContext(map);
    const row = Rise.decodePerpAssetMap(info.value!.data).metadata.entries.find(e => String(e.key) === symbol);
    assert.ok(row, 'fork asset map missing ' + symbol);
    const { assetId, baseLotDecimals, tickSize } = row.value.staticMarketParams;
    const price = Number(row.value.oraclePrice.markPrice.price.ticks * tickSize) * 10 ** baseLotDecimals / 1e6;
    assert.ok(price > 0, 'invalid mark in fork asset map');
    return { assetId, baseLotDecimals, price, slot: info.context.slot };
  };
  let setupError = '';
  try {
    for (const signer of [house, onboarder]) {
      const sig = await fork.requestAirdrop(signer.publicKey, 2e9);
      await fork.confirmTransaction(sig, 'confirmed');
    }
    await send(instructions('register'), [house, onboarder]);
    await send(instructions('registerBuilder'), [house]);
  } catch (e) { setupError = detail(e); }

  const rejected: string[] = [];
  const round = async (run: any) => {
    const { route, call } = run;
    const result: any = { ...evidence(run), rpcKind: 'fork', forkedFromSlot: meta.slot };
    try {
      if (run.preparationErrors) result.preparationErrors = run.preparationErrors;
      if (run.prepareError) {
        delete result.rpcKind;
        result.attemptedMethod = 'fork';
        throw new Error(run.prepareError);
      }
      if (setupError) throw new Error(setupError);
      const player = freshSigner(run.id + '.fork-key');
      const trader = new PublicKey(run.traderPda);
      const read = async () => {
        const info = await fork.getAccountInfoAndContext(trader);
        const account = Rise.decodeTrader(info.value!.data);
        assert.equal(account.authority, run.authority);
        return { slot: info.context.slot, collateral: Number(account.state.quoteLotCollateral) / 1e6, positions: account.positions.entries };
      };
      await send(instructions(run.id + '-register'), [player, onboarder]);
      await send(instructions(run.id + '-deposit'), [player]);
      const before = await read();
      assert.equal(before.positions.length, 0);
      const first = await readMark(route.symbol);
      const band = route.venue === 'phoenix-delta';
      const order = async (lots: bigint, reduceOnly: boolean) => {
        const o = await V.marketOrder({ authority: run.authority, market: route.symbol, side: lots > 0n ? 'long' : 'short',
          lots: lots > 0n ? lots : -lots, reduceOnly, flight: { builderAuthority: meta.trader } });
        return send([o.instruction], [player]);
      };
      const position = async () => {
        const [m, t] = await Promise.all([readMark(route.symbol), read()]);
        const pos = t.positions.find(p => Number(p.key) === m.assetId)?.value;
        const lots = BigInt(pos?.baseLotPosition ?? 0);
        const size = Number(lots) * 10 ** -m.baseLotDecimals;
        const quote = Number(pos?.virtualQuoteLotPosition ?? 0) / 1e6;
        return { slot: t.slot, markSlot: m.slot, lots: lots.toString(), size, entry: size ? -quote / size : null, mark: m.price, unrealisedPnlUsd: size * m.price + quote };
      };
      result.player = run.authority;
      if (!band) result.open = await send(instructions(run.id + '-open'), [player]);
      const bell = Date.now() + run.secs * 1000;
      result.bell = new Date(bell).toISOString();
      result.position = await position();
      if (!band) {
        const expected = BigInt(run.requestedLots) * (route.side === 'short' ? -1n : 1n);
        assert.ok(BigInt(result.position.lots) * expected > 0n, 'IOC confirmed without opening a position');
        result.filledNotionalUsd = Math.abs(result.position.entry * result.position.size);
      }
      do {
        await pause(Math.min(band ? 4000 : Math.max(1000, run.secs * 500), Math.max(0, bell - Date.now())));
        result.latestPosition = await position();
        if (band && Date.now() < bell) {
          const fraction = call.bandBps / 1e4;
          const sigma = run.sigma60Bps / 1e4 * Math.sqrt(Math.max(1, (bell - Date.now()) / 1000) / 60);
          const delta = (call.side === 'yes' ? 1 : -1) * insideDelta(route.payoutUsd, result.latestPosition.mark, first.price * (1 - fraction), first.price * (1 + fraction), sigma);
          const usd = Math.min(Math.abs(delta), route.capUsd);
          const target = (await V.lotsFor(route.symbol, usd)).lots * (delta < 0 ? -1n : 1n);
          const previous = BigInt(result.latestPosition.lots);
          const diff = target - previous;
          if (diff && (target === 0n || Math.abs(Number(diff)) * 4 >= Math.abs(Number(target)))) {
            const reducing = previous !== 0n && (target === 0n || (target * previous > 0n && diff * previous < 0n));
            const leg = await order(diff, reducing);
            const after = await position();
            (result.rebalances ??= []).push({ ...leg, after });
            if (after.lots === previous.toString()) throw new Error('Band IOC confirmed without changing position size');
            if (!result.open) {
              result.open = leg;
              result.position = after;
              result.filledNotionalUsd = Math.abs(after.entry! * after.size);
            }
            result.close = after.lots === '0' ? leg : null;
          }
        }
      } while (Date.now() < bell);
      const remaining = BigInt((await position()).lots);
      if (remaining) {
        const whole = remaining < 0n ? -remaining : remaining;
        result.close = !band && whole === BigInt(run.requestedLots)
          ? await send(instructions(run.id + '-close'), [player]) : await order(-remaining, true);
      }
      result.finalPosition = await position();
      assert.equal(result.finalPosition.lots, '0', 'reduce-only close left exposure');
      if (!result.open) throw new Error('Band delta never reached a tradable lot on the fork during this round');
      result.realisedPnlUsd = Number(((await read()).collateral - before.collateral).toFixed(6));
      result.status = 'closed';
    } catch (e) { result.error = detail(e); rejected.push(run.id); }
    record(run, result);
  };
  // Independent, freshly funded accounts allow overlapping real clocks on the same validator.
  // Stagger registrations to keep the local RPC responsive.
  const pending = [];
  for (const run of runs) { pending.push(round(run)); await pause(500); }
  await Promise.all(pending);
  assert.equal(rejected.length, 0, rejected.length + ' shared runs incomplete; see per-game errors');
});
