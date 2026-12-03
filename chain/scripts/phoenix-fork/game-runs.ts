// MIT · Copyright (c) 2026 Nivesh Gajengi
import fs from 'node:fs';
import { Keypair, type TransactionInstruction } from '@solana/web3.js';
import * as V from '../phoenix/venue.ts';

export function groups(report: any) {
  const grouped = new Map<string, any>();
  for (const game of report.games) {
    const market = game.markets.find((m: any) => m.variants.length);
    if (!market) continue;
    const { call, route, sigma60Bps } = market.variants[0];
    const identity = JSON.stringify([game.engine, game.secs, call, route, sigma60Bps, game.stakeUsd]);
    if (!grouped.has(identity)) grouped.set(identity, { id: game.id, engine: game.engine, games: [], secs: game.secs, stakeUsd: game.stakeUsd, call, route, sigma60Bps });
    grouped.get(identity).games.push(game.id);
  }
  return [...grouped.values()];
}

// Fork-only participants. Only public addresses and instructions leave the temporary rehearsal directory.
export async function prepareGames(report: any, builder: string, swap: (ix: TransactionInstruction) => TransactionInstruction) {
  const runs = groups(report);
  const instructions: Record<string, TransactionInstruction[]> = {};
  for (const run of runs) {
    if (!run.route.venue.startsWith('phoenix-')) continue;
    try {
      const player = Keypair.generate();
      fs.writeFileSync(run.id + '.fork-key', JSON.stringify([...player.secretKey]), { mode: 0o600, flag: 'wx' });
      const authority = player.publicKey.toBase58();
      const reg = await V.buildRegister(authority);
      run.authority = authority;
      run.traderPda = reg.traderPda;
      instructions[run.id + '-register'] = reg.instructions.map(swap);
      instructions[run.id + '-deposit'] = await V.depositInstructions(authority, 50);
      const delta = run.route.venue === 'phoenix-delta';
      // For a band, clone the book/spline accounts using a one-lot instruction. Do not place it.
      const lots = delta ? 1n : (await V.lotsFor(run.route.symbol, run.route.notionalUsd)).lots;
      const order = await V.marketOrder({ authority, market: run.route.symbol, lots, side: run.route.side ?? 'long', flight: { builderAuthority: builder } });
      instructions[run.id + '-open'] = [order.instruction];
      if (!delta) {
        const close = await V.marketOrder({ authority, market: run.route.symbol, lots, side: run.route.side === 'long' ? 'short' : 'long', reduceOnly: true, flight: { builderAuthority: builder } });
        instructions[run.id + '-close'] = [close.instruction];
      }
      run.requestedLots = delta ? '0' : lots.toString();
    } catch (e) { run.prepareError = (e as Error).message; }
  }
  fs.writeFileSync('game-runs.json', JSON.stringify(runs));
  return { runs, instructions };
}
