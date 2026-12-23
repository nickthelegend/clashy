// MIT · Copyright (c) 2026 Nivesh Gajengi
// The crank's backup for matched duels that never reached the rollup (a lost coin roll, a player who left before the
// picks): both stakes stay in the duel's vault until someone sends abort_duel, which the program allows to anyone once
// the setup window (plus the reveal window, when both picks are in) has passed. Players can press Abort in the app;
// scripts/crank.ts calls abortStuckDuels once a minute so a stuck duel refunds on its own (Dec 10 hosted-relay run:
// duel 38uF6S… waited for a tap until this went live).
//
// The scan asks the RPC only for duels at status MATCHED or ROLLED (a memcmp filter on the status byte), not for every
// duel the program ever made (judge 3 round 4, N-L1). tests/crank-abort.test.ts checks the offset against the IDL and
// runs a real abort on the local stack.
//
// A private clash is on the rollup while the two calls are made. If a player walks away there, abort_duel can't reach it;
// abandon_private_duel can, once both windows are over, and its Magic Action pays both stakes back. Until Dec 23 nothing
// sent it, so those stakes stayed locked (devnet duel Gp7BpV…: 28 days). abandonStuckDuels does, once a minute.
//
// A finished game is paid by the settle Magic Action as it lands on Solana. Actions aren't atomic: when one fails, the
// game is home and unpaid, and only a player's open screen used to send the settlement. settleHomeGames is the backup
// (three devnet clashes had waited 31 days for their winners' money).
//
// A challenge nobody took and a Royale lobby that never started keep their entries until someone cancels them. The
// program lets anyone do that once they are over their time; refundExpiredGames does, so no player has to remember.
import type { Program } from '@coral-xyz/anchor';
import { PublicKey, type Connection, type Transaction } from '@solana/web3.js';
import bs58 from 'bs58';
import type { Clashy } from '../target/types/clashy.ts';

/** duel_status in programs/clashy/src/state.rs. */
export const D_MATCHED = 1, D_ROLLED = 2, D_FINISHED = 4;
/** tour_status::FINISHED in the same file. */
export const T_FINISHED = 2;
/** DUEL_SETUP_SECS and DUEL_REVEAL_SECS in programs/clashy/src/constants.rs. */
export const DUEL_SETUP_SECS = 600, DUEL_REVEAL_SECS = 300;
/** Where `status` sits in a Duel account: the 8-byte discriminator, creator and joiner (32 each), nonce and stake (8 each). */
export const DUEL_STATUS_OFFSET = 8 + 32 + 32 + 8 + 8;
/** A getProgramAccounts filter for duels at one status. */
export const duelStatusFilter = (status: number) => ({ memcmp: { offset: DUEL_STATUS_OFFSET, bytes: bs58.encode(Uint8Array.of(status)) } });

/** Where `status` sits in a Tournament account (tests/crank-abort.test.ts checks both offsets against the IDL). */
export const TOUR_STATUS_OFFSET = 630;
export const tourStatusFilter = (status: number) => ({ memcmp: { offset: TOUR_STATUS_OFFSET, bytes: bs58.encode(Uint8Array.of(status)) } });

type DuelFields = { status: number; matchedAt: { toString(): string } | number; picksCommitted: number };
/** Whether abort_duel is open for this duel at `now` (unix seconds), with 5 s of slack for the chain clock. */
export const abortable = (d: DuelFields, now: number) => (d.status === D_MATCHED || d.status === D_ROLLED)
  && now > Number(d.matchedAt) + DUEL_SETUP_SECS + (d.picksCommitted === 0b11 ? DUEL_REVEAL_SECS : 0) + 5;

/** Whether abandon_private_duel is open for a duel on the rollup at `now`: the setup and reveal windows are both over. */
export const abandonable = (d: Pick<DuelFields, 'status' | 'matchedAt'>, now: number) => d.status === D_ROLLED
  && now > Number(d.matchedAt) + DUEL_SETUP_SECS + DUEL_REVEAL_SECS + 5;

/** Sends abandon_private_duel for every private duel on the rollup whose calls were never both locked in time. `send`
 *  signs and pays with `payer`. Returns the duels it sent home; a failure on one is logged and the rest go on. */
export async function abandonStuckDuels(rollup: Program<Clashy>, send: (b: { transaction(): Promise<Transaction> }) => Promise<string>, payer: PublicKey, now = Date.now() / 1000) {
  const pick = (duel: PublicKey, player: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from('pick'), duel.toBuffer(), player.toBuffer()], rollup.programId)[0];
  const done: PublicKey[] = [];
  for (const { publicKey: duel, account: d } of (await rollup.account.duel.all([duelStatusFilter(D_ROLLED)])).filter((x) => abandonable(x.account, now))) {
    const [pickA, pickB] = [pick(duel, d.creator), pick(duel, d.joiner)];
    // the rollup also answers for duels that are home on Solana; without their picks here they are abortStuckDuels' to refund
    if ((await rollup.provider.connection.getMultipleAccountsInfo([pickA, pickB])).some((x) => !x)) continue;
    try {
      await send(rollup.methods.abandonPrivateDuel().accountsPartial({ payer, duel, pickA, pickB }));
      done.push(duel);
      console.log(`${new Date().toISOString()} abandoned private duel ${duel.toBase58().slice(0, 6)}…: both stakes go back`);
    } catch (e) { console.error(`keeper: abandon duel ${duel.toBase58().slice(0, 6)}… ${(e as Error).message.split('\n')[0]}`); }
  }
  return done;
}

/** Matched or rolled duels on Solana whose abort window is open at `now`. A duel delegated to the rollup is owned by the
 *  delegation program, so the scan doesn't see it (abandonStuckDuels, or once it is live the keeper's void path). */
export async function stuckDuels(program: Program<Clashy>, now = Date.now() / 1000) {
  const lists = await Promise.all([D_MATCHED, D_ROLLED].map((s) => program.account.duel.all([duelStatusFilter(s)])));
  return lists.flat().filter(({ account }) => abortable(account, now));
}

const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const TOKEN_PROGRAM = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');

/** Sends abort_duel for every stuck duel, paid and signed by `program`'s wallet (the crank key on the VPS). Returns the
 *  duels it refunded; a failure on one duel is logged and the rest go on. */
export async function abortStuckDuels(program: Program<Clashy>, base: Connection, cfg: { usdcMint: PublicKey; treasury: PublicKey }, now = Date.now() / 1000) {
  const pda = (...s: Buffer[]) => PublicKey.findProgramAddressSync(s, program.programId)[0];
  const usdcOf = (owner: PublicKey) => PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), cfg.usdcMint.toBuffer()], ATA_PROGRAM)[0];
  const done: PublicKey[] = [];
  for (const { publicKey: duel, account: d } of await stuckDuels(program, now)) {
    const info = await base.getAccountInfo(duel);
    if (!info?.owner.equals(program.programId)) continue; // went to the rollup since the scan
    try {
      await program.methods.abortDuel().accountsPartial({
        duel, vault: pda(Buffer.from('vault'), duel.toBuffer()), creatorUsdc: usdcOf(d.creator), joinerUsdc: usdcOf(d.joiner),
        treasury: cfg.treasury, rentPayer: d.rentPayer,
      }).rpc();
      done.push(duel);
      console.log(`${new Date().toISOString()} aborted stuck duel ${duel.toBase58().slice(0, 6)}…: stakes refunded`);
    } catch (e) { console.error(`keeper: abort duel ${duel.toBase58().slice(0, 6)}… ${(e as Error).message.split('\n')[0]}`); }
  }
  return done;
}

/** TOUR_LOBBY_SECS in programs/clashy/src/constants.rs: how long a Royale lobby may stay open. */
export const TOUR_LOBBY_SECS = 3_600;
/** Whether anyone may cancel an open clash or Royale lobby at `now`, with a minute for its creator and the chain clock. */
export const duelExpired = (d: { status: number; expiresAt: { toString(): string } | number }, now: number) => d.status === 0 && now > Number(d.expiresAt) + 60;
export const lobbyStale = (t: { status: number; createdAt: { toString(): string } | number }, now: number) => t.status === 0 && now > Number(t.createdAt) + TOUR_LOBBY_SECS + 60;

/** Gives every entry of an expired challenge or a stale Royale lobby back, signed and paid by `program`'s wallet. */
export async function refundExpiredGames(program: Program<Clashy>, cfg: { usdcMint: PublicKey }, now = Date.now() / 1000) {
  const vaultOf = (game: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from('vault'), game.toBuffer()], program.programId)[0];
  const usdcOf = (owner: PublicKey) => PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), cfg.usdcMint.toBuffer()], ATA_PROGRAM)[0];
  const signer = program.provider.publicKey!;
  const [duels, tours] = await Promise.all([program.account.duel.all([duelStatusFilter(0)]), program.account.tournament.all([tourStatusFilter(0)])]);
  const jobs = [
    ...duels.filter((x) => duelExpired(x.account, now)).map(({ publicKey: game, account: d }) => ({ game, what: 'challenge', send: () => program.methods.cancelDuel()
      .accountsPartial({ signer, duel: game, vault: vaultOf(game), creatorUsdc: usdcOf(d.creator), rentPayer: d.rentPayer }).rpc() })),
    ...tours.filter((x) => lobbyStale(x.account, now)).map(({ publicKey: game, account: t }) => ({ game, what: 'Royale lobby', send: () => program.methods.cancelTournament()
      .accountsPartial({ signer, tournament: game, vault: vaultOf(game), rentPayer: t.rentPayer })
      .remainingAccounts(t.players.slice(0, t.count).map((p) => ({ pubkey: usdcOf(p), isSigner: false, isWritable: true }))).rpc() })),
  ];
  const done: PublicKey[] = [];
  for (const { game, what, send } of jobs) {
    try {
      await send();
      done.push(game);
      console.log(`${new Date().toISOString()} refunded expired ${what} ${game.toBase58().slice(0, 6)}…`);
    } catch (e) { console.error(`keeper: refund ${what} ${game.toBase58().slice(0, 6)}… ${(e as Error).message.split('\n')[0]}`); }
  }
  return done;
}

/** Pays out finished clashes and Royales that are home on Solana but unpaid (their Magic Action failed). A game is settled
 *  the second time a scan finds it, so the action and the players' own screens go first; `seen` carries that between
 *  scans. Anyone may settle: the program pays the winners it recorded. Returns the games it paid. */
export async function settleHomeGames(program: Program<Clashy>, cfg: { usdcMint: PublicKey; treasury: PublicKey }, seen: Set<string>) {
  const pda = (...s: Buffer[]) => PublicKey.findProgramAddressSync(s, program.programId)[0];
  const usdcOf = (owner: PublicKey) => PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), cfg.usdcMint.toBuffer()], ATA_PROGRAM)[0];
  const vaultOf = (game: PublicKey) => pda(Buffer.from('vault'), game.toBuffer());
  const playerOf = (owner: PublicKey) => pda(Buffer.from('player'), owner.toBuffer());
  const [duels, tours] = await Promise.all([program.account.duel.all([duelStatusFilter(D_FINISHED)]), program.account.tournament.all([tourStatusFilter(T_FINISHED)])]);
  const jobs = [
    ...duels.map(({ publicKey: game, account: d }) => ({ game, what: 'clash', send: () => program.methods.settleDuel().accountsPartial({
      duel: game, vault: vaultOf(game), creatorUsdc: usdcOf(d.creator), joinerUsdc: usdcOf(d.joiner), creatorPlayer: playerOf(d.creator), joinerPlayer: playerOf(d.joiner),
      treasury: cfg.treasury, rentPayer: d.rentPayer }).rpc() })),
    ...tours.map(({ publicKey: game, account: t }) => ({ game, what: 'Royale', send: () => program.methods.settleTournament().accountsPartial({
      tournament: game, vault: vaultOf(game), treasury: cfg.treasury, rentPayer: t.rentPayer })
      .remainingAccounts(t.players.slice(0, t.count).map((p) => ({ pubkey: usdcOf(p), isSigner: false, isWritable: true }))).rpc() })),
  ];
  const now = new Set(jobs.map((j) => j.game.toBase58()));
  for (const k of seen) if (!now.has(k)) seen.delete(k);
  const done: PublicKey[] = [];
  for (const { game, what, send } of jobs) {
    if (!seen.has(game.toBase58())) { seen.add(game.toBase58()); continue; }
    try {
      await send();
      done.push(game);
      console.log(`${new Date().toISOString()} settled ${what} ${game.toBase58().slice(0, 6)}…: its Magic Action had not paid`);
    } catch (e) { console.error(`keeper: settle ${what} ${game.toBase58().slice(0, 6)}… ${(e as Error).message.split('\n')[0]}`); }
  }
  return done;
}
