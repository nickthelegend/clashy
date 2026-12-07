// MIT · Copyright (c) 2026 Nivesh Gajengi
import fs from 'node:fs';
import { Keypair, type TransactionInstruction } from '@solana/web3.js';
import * as V from '../phoenix/venue.ts';

/** The stakes the app offers (app/src/games/kit/ui.tsx STAKES). */
const STAKES = [5, 10, 25, 100];

export function groups(report: any) {
  const grouped = new Map<string, any>();
  for (const game of report.games) {
    if (process.env.CLASHY_GAME_IDS && !process.env.CLASHY_GAME_IDS.split(',').includes(game.id)) continue;
    if (game.rehearsal?.length) {
      for (const [i, leg] of game.rehearsal.entries()) {
        const id = game.id + '-leg-' + (i + 1);
        const win = Number(game.settings?.callSecs ?? game.secs);
        const measured = win - Math.max(3, Math.round(win / 2));
        const secs = game.engine === 'royale' ? measured : game.secs;
        const variant = game.markets.find((m: any) => m.symbol === leg.symbol).variants.find((v: any) => v.call.side === leg.side);
        grouped.set(id, { ...variant, id, engine: game.engine, games: [game.id], secs, stakeUsd: game.stakeUsd,
          index: i, count: game.rehearsal.length, replication: leg.replication, weight: leg.weight, route: { ...variant.route, notionalUsd: game.stakeUsd * leg.weight },
          window: game.engine === 'royale' ? i + 1 : undefined, betweenWindows: win - measured,
          cutEvery: game.engine === 'elim' ? Number(game.settings.every) : undefined,
          lineup: game.engine === 'elim' ? game.eligible.slice(0, Math.min(game.eligible.length, Number(game.settings.n))) : undefined });
      }
      continue;
    }
    const market = game.markets.find((m: any) => m.variants.length);
    if (!market) continue;
    const { call, route, sigma60Bps, replication } = market.variants[0];
    const identity = JSON.stringify([game.engine, game.secs, call, route, sigma60Bps, game.stakeUsd]);
    if (!grouped.has(identity)) grouped.set(identity, { id: game.id, engine: game.engine, games: [], replication, secs: game.secs, stakeUsd: game.stakeUsd, call, route, sigma60Bps });
    grouped.get(identity).games.push(game.id);
  }
  return [...grouped.values()];
}

// Fork-only participants. Only public addresses and instructions leave the temporary rehearsal directory.
export async function prepareGames(report: any, builder: string, swap: (ix: TransactionInstruction) => TransactionInstruction) {
  const selection = process.env.CLASHY_GAME_IDS?.split(',');
  const runs = groups(report).filter(run => !selection || run.games.some((id: string) => selection.includes(id)));
  const instructions: Record<string, TransactionInstruction[]> = {};
  // Real mode refuses a stake that leaves any leg under one lot, so a basket is proven at the app's own minimum:
  // the smallest offered stake at which every leg is at least one lot at the live mark.
  const minimums = new Map<string, { minStakeUsd: number; stakeUsd: number | null }>();
  for (const run of runs) {
    if (run.weight === undefined || run.engine === 'royale') continue;
    const game = report.games.find((g: any) => g.id === run.games[0]);
    if (!minimums.has(game.id)) {
      const { minStakeUsd } = await V.minStake(game.rehearsal.map((l: any) => ({ symbol: l.symbol, weight: l.weight })));
      minimums.set(game.id, { minStakeUsd, stakeUsd: STAKES.find(s => s >= Math.max(game.stakeUsd, minStakeUsd)) ?? null });
    }
    const m = minimums.get(game.id)!;
    run.minRealStakeUsd = m.minStakeUsd;
    if (m.stakeUsd === null) { run.skipped = `Real money needs $${m.minStakeUsd} for one lot per leg, above the largest offered stake`; continue; }
    if (m.stakeUsd !== run.stakeUsd) {
      run.defaultStakeUsd = run.stakeUsd;
      run.stakeUsd = m.stakeUsd;
      run.route = { ...run.route, notionalUsd: m.stakeUsd * run.weight };
    }
  }
  for (const run of runs) {
    if (run.skipped) continue;
    if (!run.route.venue.startsWith('phoenix-')) continue;
    const player = Keypair.generate();
    fs.writeFileSync(run.id + '.fork-key', JSON.stringify([...player.secretKey]), { mode: 0o600, flag: 'wx' });
    const authority = player.publicKey.toBase58();
    for (let attempt = 0; ; attempt++) {
      try {
        const reg = await V.buildRegister(authority);
        run.authority = authority;
        run.traderPda = reg.traderPda;
        instructions[run.id + '-register'] = reg.instructions.map(swap);
        instructions[run.id + '-deposit'] = await V.depositInstructions(authority, 50);
        const delta = run.route.venue === 'phoenix-delta';
        // For a band, clone the book/spline accounts using a one-lot instruction. Do not place it.
        const lots = delta ? 1n : (await V.lotsFor(run.route.symbol, run.route.notionalUsd)).lots;
        if (lots <= 0n && run.engine === 'royale') { run.skipped = 'Below one Phoenix lot'; break; }
        const order = await V.marketOrder({ authority, market: run.route.symbol, lots, side: run.route.side ?? 'long', flight: { builderAuthority: builder } });
        instructions[run.id + '-open'] = [order.instruction];
        if (!delta) {
          const close = await V.marketOrder({ authority, market: run.route.symbol, lots, side: run.route.side === 'long' ? 'short' : 'long', reduceOnly: true, flight: { builderAuthority: builder } });
          instructions[run.id + '-close'] = [close.instruction];
        }
        // A fork-only maker, used only when the cloned book has no resting liquidity left for the close at the bell.
        const maker = Keypair.generate();
        fs.writeFileSync(run.id + '.maker-key', JSON.stringify([...maker.secretKey]), { mode: 0o600, flag: 'wx' });
        run.makerAuthority = maker.publicKey.toBase58();
        const makerReg = await V.buildRegister(run.makerAuthority);
        run.makerPda = makerReg.traderPda;
        instructions[run.id + '-maker-register'] = makerReg.instructions.map(swap);
        instructions[run.id + '-maker-deposit'] = await V.depositInstructions(run.makerAuthority, 50);
        run.requestedLots = delta ? '0' : lots.toString();
        break;
      } catch (e) {
        const message = (e as Error).message.replace(/https?:\/\/\S+/g, '[endpoint omitted]');
        if (!/HTTP 429/.test(message) || attempt >= 2) { run.prepareError = message; break; }
        (run.preparationErrors ??= []).push(message);
        const seconds = 30 * (attempt + 1);
        console.log(run.id, message, 'Preparing unsigned instructions again after', seconds, 'seconds');
        await new Promise(resolve => setTimeout(resolve, seconds * 1000));
      }
    }
    await new Promise(resolve => setTimeout(resolve, 1200));
  }
  fs.writeFileSync('game-runs.json', JSON.stringify(runs));
  return { runs, instructions };
}
