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
const detail = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'object' && e ? JSON.stringify(e, (_k, v) => typeof v === 'bigint' ? v.toString() : v) : String(e)).replace(/https?:\/\/\S+/g, '[endpoint omitted]');
const load = (name: string) => JSON.parse(fs.readFileSync(path.join(dir!, name), 'utf8'));
const freshSigner = (name: string) => Keypair.fromSecretKey(Uint8Array.from(load(name)));
const fork = new Connection('http://127.0.0.1:8960', 'confirmed');

function evidence(run: any) {
  return { replication: run.replication ?? (run.route.approx || run.call.kind !== 'perp' ? 'approximate' : 'exact'), time: new Date().toISOString(), sharedRun: run.id, engine: run.engine,
    durationSeconds: run.secs, stakeUsd: run.stakeUsd,
    ...(run.defaultStakeUsd ? { defaultStakeUsd: run.defaultStakeUsd, minRealStakeUsd: run.minRealStakeUsd,
      stakeReason: 'Real mode refuses a stake that leaves any leg under one lot; proven at the smallest offered stake above that minimum' } : {}),
    call: run.call, venue: run.route.venue,
    market: run.route.symbol, side: run.route.side ?? 'dynamic', notionalUsd: run.route.notionalUsd ?? 0,
    open: null, position: null, close: null, realisedPnlUsd: null, status: 'failed' };
}

function record(run: any, result: any) {
  fs.mkdirSync(output, { recursive: true });
  for (const id of run.games) {
    const file = new URL(id + '.json', output);
    const previous = process.env.CLASHY_GAME_IDS && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    const { previousAttempts: history = [], ...lastAttempt } = previous ?? {};
    const previousAttempts = previous && [...history, lastAttempt];
    fs.writeFileSync(file, JSON.stringify({ game: id, ...result, ...(previousAttempts ? { previousAttempts } : {}) }, null, 2) + '\n');
    console.log(id, result.status, result.error ?? ('realised USDC ' + result.realisedPnlUsd));
  }
}

test('Quiz rows cannot generate venue orders from the published inventory', () => {
  const inventory = JSON.parse(fs.readFileSync(new URL('../../docs/proof/game-perps.json', import.meta.url), 'utf8'));
  const quiz = inventory.games.filter((g: any) => g.status === 'quiz');
  assert.ok(quiz.length > 0);
  // the 13 quiz engines, plus tower, roulette and cashout for the towers, wheels and Gold Rush (PRACTICE_GAMES)
  assert.equal(new Set(quiz.map((g: any) => g.engine)).size, 16);
  for (const g of quiz) {
    assert.deepEqual(g.eligible, []);
    assert.deepEqual(g.markets, []);
    assert.equal(g.rehearsal?.length ?? 0, 0);
  }
  assert.deepEqual(groups({ games: quiz }), []);
});

test('the published player selections produce complete eligible legs with the correct per-side budget', () => {
  const inventory = JSON.parse(fs.readFileSync(new URL('../../docs/proof/game-perps.json', import.meta.url), 'utf8'));
  const games = inventory.games.filter((g: any) => g.rehearsal?.length);
  assert.equal(new Set(games.map((g: any) => g.engine)).size, 7);
  for (const g of games) {
    const legs = g.rehearsal;
    assert.ok(legs.every((l: any) => g.eligible.includes(l.symbol) && ['exact', 'approximate'].includes(l.replication)));
    if (g.engine === 'royale') {
      assert.ok(legs.every((l: any) => l.weight === 1));
      assert.equal(new Set(legs.map((l: any) => l.symbol)).size, 1);
    } else {
      assert.ok(Math.abs(legs.reduce((sum: number, l: any) => sum + l.weight, 0) - 1) < 1e-9, g.id);
    }
    if (['race', 'leader', 'draft', 'elim'].includes(g.engine)) {
      assert.equal(new Set(legs.map((l: any) => l.symbol)).size, legs.length);
      for (const side of ['long', 'short']) {
        const half = legs.filter((l: any) => l.side === side);
        assert.ok(Math.abs(half.reduce((sum: number, l: any) => sum + l.weight, 0) - 0.5) < 1e-9, g.id);
      }
    }
    if (g.engine === 'elim') assert.ok(legs.every((l: any) => l.replication === 'approximate'));
    if (g.engine === 'snipe') assert.equal(legs[0].side, g.settings.side === 'sell' ? 'short' : 'long');
  }
});

test('public venue game proofs', { skip: !dir && !process.env.CLASHY_PUBLIC_GAME_PROOFS && 'Run explicitly against live venues' }, async () => {
  const report = JSON.parse(fs.readFileSync(process.env.CLASHY_GAME_REPORT ?? new URL('../../docs/proof/game-perps.json', import.meta.url), 'utf8'));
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
  const signature = await fork.sendTransaction(tx, { skipPreflight: true, maxRetries: 3 });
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
  const cutClocks = new Map<string, Promise<string>>();
  async function firstCut(run: any) {
    const lineup: string[] = run.lineup;
    const marks = await Promise.all(lineup.map(readMark));
    let remaining = lineup.map((symbol, i) => ({ symbol, entry: marks[i].price }));
    const picks = runs.filter((r: any) => r.games[0] === run.games[0]).map((r: any) => r.route.symbol);
    while (remaining.length >= 2) {
      await pause(run.cutEvery * 1000);
      const moves = await Promise.all(remaining.map(async r => ({ ...r, move: (await readMark(r.symbol)).price / r.entry - 1 })));
      const worst = Math.min(...moves.map(r => r.move));
      const tied = moves.filter(r => r.move === worst);
      const cut = tied[Math.floor(Math.random() * tied.length)].symbol;
      if (picks.includes(cut)) return cut;
      remaining = remaining.filter(r => r.symbol !== cut);
    }
    throw new Error('No backed market was cut');
  }
  const round = async (run: any) => {
    const { route, call } = run;
    const result: any = { ...evidence(run), rpcKind: 'fork', forkedFromSlot: meta.slot };
    try {
      if (run.skipped) return { ...result, status: 'skipped', reason: run.skipped };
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
      // Mainnet makers do not refresh their quotes on a fork, so a cloned book can be empty when an order arrives.
      // Keep the real rejection, have a fork-only maker rest the opposite side at the cloned mark, then send again.
      let makerReady = false;
      const withForkMaker = async (stage: 'open' | 'close', takerSide: 'long' | 'short', lots: bigint, attempt: () => Promise<any>) => {
        try { return await attempt(); } catch (e) {
          const message = detail(e);
          if (!/OrderIocMinimumNotMet/.test(message) || !run.makerAuthority) throw e;
          result[stage + 'FirstAttempt'] = { error: message };
          const maker = freshSigner(run.id + '.maker-key');
          if (!makerReady) {
            await send(instructions(run.id + '-maker-register'), [maker, onboarder]);
            await send(instructions(run.id + '-maker-deposit'), [maker]);
            makerReady = true;
          }
          const mark = await readMark(route.symbol);
          const quote = await V.limitOrder({ authority: run.makerAuthority, market: route.symbol, side: takerSide === 'long' ? 'short' : 'long', lots, priceUsd: mark.price });
          const posted = await send([quote.instruction], [maker]);
          result[stage + 'Liquidity'] = { kind: 'fork-maker', maker: run.makerAuthority, side: quote.side, lots: quote.lots, priceUsd: quote.priceUsd, markSlot: mark.slot, order: posted,
            reason: 'The cloned book had no resting liquidity for the ' + stage + '; a fork-only maker quoted the cloned mark' };
          return attempt();
        }
      };
      result.player = run.authority;
      if (!band) result.open = await withForkMaker('open', route.side ?? 'long', BigInt(run.requestedLots), () => send(instructions(run.id + '-open'), [player]));
      if (run.cutEvery) {
        const id = run.games[0];
        if (!cutClocks.has(id)) cutClocks.set(id, firstCut(run));
      }
      const bell = Date.now() + run.secs * 1000;
      result.bell = new Date(bell).toISOString();
      result.position = await position();
      if (!band) {
        const expected = BigInt(run.requestedLots) * (route.side === 'short' ? -1n : 1n);
        assert.ok(BigInt(result.position.lots) * expected > 0n, 'IOC confirmed without opening a position');
        result.filledNotionalUsd = Math.abs(result.position.entry * result.position.size);
      }
      if (run.cutEvery) {
        result.cutMarket = await cutClocks.get(run.games[0]);
        result.bell = new Date().toISOString();
        result.latestPosition = await position();
      } else do {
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
        const closeNow = () => !band && whole === BigInt(run.requestedLots)
          ? send(instructions(run.id + '-close'), [player]) : order(-remaining, true);
        result.close = await withForkMaker('close', remaining > 0n ? 'short' : 'long', whole, closeNow);
      }
      result.finalPosition = await position();
      assert.equal(result.finalPosition.lots, '0', 'reduce-only close left exposure');
      if (!result.open) {
        result.status = 'no-position';
        result.reason = 'No position this round: the hedge stayed under one lot';
        return result;
      }
      result.realisedPnlUsd = Number(((await read()).collateral - before.collateral).toFixed(6));
      result.status = 'closed';
    } catch (e) { result.error = detail(e); rejected.push(run.id); }
    return result;
  };
  const byGame = new Map<string, any[]>();
  for (const run of runs) {
    const key = run.games[0];
    byGame.set(key, [...(byGame.get(key) ?? []), run]);
  }
  for (const legs of byGame.values()) {
    const first = legs[0];
    if (first.index === undefined) { record(first, await round(first)); continue; }
    const results = [];
    if (first.engine === 'royale') {
      for (const run of legs) {
        if (run.window > 1) await pause(run.betweenWindows * 1000);
        results.push({ ...(await round(run)), window: run.window });
      }
    } else {
      results.push(...await Promise.all(legs.map(round)));
    }
    const complete = results.every(r => r.status === 'closed');
    const failed = results.some(r => r.status === 'failed');
    record(first, { time: new Date().toISOString(), engine: first.engine, rpcKind: 'fork', forkedFromSlot: meta.slot,
      status: complete ? 'closed' : failed ? 'failed' : 'skipped', legs: results,
      realisedPnlUsd: complete ? results.reduce((sum, r) => sum + r.realisedPnlUsd, 0) : null,
      ...(failed ? { error: results.filter(r => r.error).map(r => r.market + ': ' + r.error).join(' / ') } : {}) });
  }
  assert.equal(rejected.length, 0, rejected.length + ' shared runs incomplete; see per-game errors');
});
