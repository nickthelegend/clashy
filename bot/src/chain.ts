// MIT · Copyright (c) 2026 Nivesh Gajengi
// Read-only views of the Clashy program for the Telegram bot. Every number comes from a program account on chain
// (the same reads as app/src/chain/reads.ts); when the chain cannot be read the caller gets the error, never rows.
import anchor from '@coral-xyz/anchor';
import { Connection, PublicKey } from '@solana/web3.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const IDL_PATH = process.env.CLASHY_IDL ?? fileURLToPath(new URL('../../app/src/chain/idl.json', import.meta.url));
const idl = JSON.parse(readFileSync(IDL_PATH, 'utf8'));
/** How many instructions the loaded IDL has (the watch logs it, so an image built from an old IDL is visible). */
export const IDL_INSTRUCTIONS: number = idl.instructions.length;
export const RPC = process.env.CLASHY_BASE ?? 'https://rpc.magicblock.app/devnet';
export const connection = new Connection(RPC, 'confirmed');
export const program = new anchor.Program(idl, { connection } as unknown as anchor.Provider);
const acc = program.account as any;

/** Coin index → symbol, in the order the crank pushes them (chain/tests/common.ts COINS). */
export const COINS = ['SOL', 'BTC', 'ETH', 'NVDA', 'TSLA', 'AAPL', 'SPY', 'GOOGL'];
export const PRICE_SCALE = 1_000_000;
const DUEL_SETTLED = 5;
const DUEL_OPEN = 0;
const pda = (...s: Buffer[]) => PublicKey.findProgramAddressSync(s, program.programId)[0];

export type Player = { owner: string; rating: number; rp: number; wins: number; losses: number; bestStreak: number };
export async function leaderboard(limit = 10): Promise<Player[]> {
  const all = await acc.player.all();
  return all.map(({ account: p }: any) => ({ owner: p.owner.toBase58(), rating: p.rating, rp: p.rp, wins: p.wins, losses: p.losses, bestStreak: p.bestStreak }))
    .filter((p: Player) => p.wins + p.losses > 0)
    .sort((a: Player, b: Player) => b.rp - a.rp || b.rating - a.rating || b.wins - a.wins)
    .slice(0, limit);
}

export type Knockout = {
  key: string; winner: string; loser: string; coin: string; stakeUsd: number; winnerPnlBps: number; loserPnlBps: number;
  ko: boolean; draw: boolean; endTs: number;
};
/** Settled duels, newest first. `ko` = the loser was liquidated (knocked out) before the bell. */
export async function settledDuels(since = 0): Promise<Knockout[]> {
  const all = await acc.duel.all();
  return all.filter(({ account: d }: any) => d.status === DUEL_SETTLED && d.winner !== 0 && Number(d.endTs) > since) // no winner: refunded, nobody beat anybody
    .map(({ publicKey, account: d }: any) => {
      const w = d.winner === 2 ? 1 : 0;
      const players = [d.creator.toBase58(), d.joiner.toBase58()];
      return {
        key: publicKey.toBase58(), winner: players[w], loser: players[1 - w], coin: COINS[d.coin] ?? `#${d.coin}`,
        stakeUsd: Number(d.stake) / 1e6, winnerPnlBps: Number(d.pnlBps[w]), loserPnlBps: Number(d.pnlBps[1 - w]),
        ko: !!(d.ko & (1 << (1 - w))), draw: d.winner === 3, endTs: Number(d.endTs),
      };
    }).sort((a: Knockout, b: Knockout) => b.endTs - a.endTs);
}

export type Live = { openDuels: number; openRoyales: number; squads: number; players: number };
export async function live(): Promise<Live> {
  const now = Date.now() / 1000;
  const [duels, tours, clans, players] = await Promise.all([acc.duel.all(), acc.tournament.all(), acc.clan.all(), acc.player.all()]);
  return {
    openDuels: duels.filter(({ account: d }: any) => d.status === DUEL_OPEN && Number(d.expiresAt) > now).length,
    openRoyales: tours.filter(({ account: t }: any) => t.status === 0).length,
    squads: clans.length,
    players: players.length,
  };
}

export type Price = { symbol: string; price: number; ageSecs: number };
/** The crank's Solana base feeds (written every 5 s while the crank is healthy). */
export async function prices(): Promise<Price[]> {
  const keys = COINS.map((_, i) => pda(Buffer.from('bfeed'), Buffer.from([i])));
  const feeds = await acc.priceFeed.fetchMultiple(keys);
  const now = Date.now() / 1000;
  return feeds.flatMap((f: any, i: number) => (f ? [{ symbol: COINS[i], price: Number(f.price) / PRICE_SCALE, ageSecs: Math.max(0, Math.round(now - Number(f.updatedAt))) }] : []));
}

/** A player's display name from their Profile account, or a short wallet. */
export async function names(owners: string[]): Promise<Record<string, string>> {
  const uniq = [...new Set(owners)];
  const profiles = await acc.profile.fetchMultiple(uniq.map((o) => pda(Buffer.from('profile'), new PublicKey(o).toBuffer())));
  return Object.fromEntries(uniq.map((o, i) => {
    const raw = profiles[i]?.name as number[] | undefined;
    const n = raw ? Buffer.from(raw.filter((b) => b !== 0)).toString('utf8').trim() : '';
    return [o, n || `${o.slice(0, 4)}…${o.slice(-4)}`];
  }));
}
