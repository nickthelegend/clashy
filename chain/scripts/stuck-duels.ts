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
import type { Program } from '@coral-xyz/anchor';
import { PublicKey, type Connection } from '@solana/web3.js';
import bs58 from 'bs58';
import type { Clashy } from '../target/types/clashy.ts';

/** duel_status in programs/clashy/src/state.rs. */
export const D_MATCHED = 1, D_ROLLED = 2;
/** DUEL_SETUP_SECS and DUEL_REVEAL_SECS in programs/clashy/src/constants.rs. */
export const DUEL_SETUP_SECS = 600, DUEL_REVEAL_SECS = 300;
/** Where `status` sits in a Duel account: the 8-byte discriminator, creator and joiner (32 each), nonce and stake (8 each). */
export const DUEL_STATUS_OFFSET = 8 + 32 + 32 + 8 + 8;
/** A getProgramAccounts filter for duels at one status. */
export const duelStatusFilter = (status: number) => ({ memcmp: { offset: DUEL_STATUS_OFFSET, bytes: bs58.encode(Uint8Array.of(status)) } });

type DuelFields = { status: number; matchedAt: { toString(): string } | number; picksCommitted: number };
/** Whether abort_duel is open for this duel at `now` (unix seconds), with 5 s of slack for the chain clock. */
export const abortable = (d: DuelFields, now: number) => (d.status === D_MATCHED || d.status === D_ROLLED)
  && now > Number(d.matchedAt) + DUEL_SETUP_SECS + (d.picksCommitted === 0b11 ? DUEL_REVEAL_SECS : 0) + 5;

/** Matched or rolled duels on Solana whose abort window is open at `now`. A duel delegated to the rollup is owned by the
 *  delegation program, so the scan doesn't see it (the keeper's void path handles those). */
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
