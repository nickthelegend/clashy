// MIT · Copyright (c) 2026 Nivesh Gajengi
// Round 4 (R4-3): a squad war's positions still open at its end are marked by the crank, and only the crank, at a base
// price published within the program's bell window (10 s) after the end; nobody closes a war position during the war.
// scripts/crank.ts runs this every second: live wars are listed every 30 s (a memcmp on War.status, not every war the
// program ever made); from a war's end it pushes fresh base prices once, marks the open positions in one transaction
// and settles the war. A war whose position couldn't be marked within the void grace (120 s) of the end is voided
// (every ticket refunded), which anyone may do; the crank does it so no war waits on a player.
// tests/crank-warbell.test.ts checks the offset against the IDL and runs a real war through it on the local stack.
import type { Program } from '@coral-xyz/anchor';
import { PublicKey, Transaction, sendAndConfirmTransaction, type Connection, type Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import type { Clashy } from '../target/types/clashy.ts';

/** war_status in programs/clashy/src/state.rs: 0 declared, 1 live. */
export const W_DECLARED = 0, W_LIVE = 1;
/** Where `status` sits in a War account: discriminator, clan_a, clan_b, then nonce…chest_b (9 × 8 bytes) and
 *  return_bps (2 × i64). */
export const WAR_STATUS_OFFSET = 8 + 32 + 32 + 8 * 9 + 16;
/** A getProgramAccounts filter for wars at one status. */
export const warStatusFilter = (status: number) => ({ memcmp: { offset: WAR_STATUS_OFFSET, bytes: bs58.encode(Uint8Array.of(status)) } });

type Pdas = {
  baseFeed(coin: number): PublicKey; warPool(war: PublicKey): PublicKey; chest(clan: PublicKey): PublicKey; vault(owner: PublicKey): PublicKey;
};
export type WarBellDeps = {
  /** Signs and pays with the crank key (CLASHY_ROLE=crank on the VPS). */
  program: Program<Clashy>;
  base: Connection;
  crank: Keypair;
  treasury: PublicKey;
  P: Pdas;
  /** Pushes fresh Solana-side prices for every coin (tests/common.ts pushBasePrices). */
  pushBasePrices: () => Promise<unknown>;
  voidGraceSecs: number;
  onPush?: () => void;
  log?: (line: string) => void;
};

/** The crank's war-bell routine: call the returned function with the current unix time; it returns how many
 *  positions it marked plus wars it settled or voided. */
export function warBells(d: WarBellDeps) {
  const log = d.log ?? ((s: string) => console.log(`${new Date().toISOString()} ${s}`));
  let liveWars: Awaited<ReturnType<typeof d.program.account.war.all>> = [];
  let liveWarsAt = 0;
  const bellPushed = new Set<string>();
  const warErr = new Map<string, string>();
  return async function tick(now: number) {
    if (now - liveWarsAt > 30) {
      liveWars = await d.program.account.war.all([warStatusFilter(W_LIVE)]);
      liveWarsAt = now;
    }
    let acted = 0;
    for (const { publicKey: war, account: w } of liveWars) {
      const end = Number(w.endTs);
      if (now < end) continue;
      const key = war.toBase58();
      try {
        const open = (await Promise.all([w.clanA, w.clanB].map((clan) => d.program.account.clanPosition.all([{ memcmp: { offset: 8, bytes: clan.toBase58() } }]))))
          .flat().filter(({ account: p }) => p.open);
        if (open.length && now <= end + d.voidGraceSecs) {
          // the bell price: one base push published after the end, then every open position is marked at it
          if (!bellPushed.has(key)) { await d.pushBasePrices(); d.onPush?.(); bellPushed.add(key); }
          const ixs = await Promise.all(open.map(({ publicKey: position, account: p }) => d.program.methods.closePosition()
            .accountsPartial({ closer: d.crank.publicKey, clan: p.clan, position, price: d.P.baseFeed(p.coin), war }).instruction()));
          try {
            await sendAndConfirmTransaction(d.base, new Transaction().add(...ixs), [d.crank], { commitment: 'confirmed' });
          } catch (e) {
            // a push that landed before the chain's end (clock skew) or a dropped one: push again on the next try
            bellPushed.delete(key);
            throw e;
          }
          log(`war ${key.slice(0, 6)}… ${open.length} position(s) marked at the bell`);
          acted += open.length;
        } else if (open.length) {
          const { publicKey: position, account: p } = open[0]!;
          await d.program.methods.voidWar().accountsPartial({ clanA: w.clanA, clanB: w.clanB, war, pool: d.P.warPool(war), position, baseFeed: d.P.baseFeed(p.coin) }).rpc();
          log(`war ${key.slice(0, 6)}… voided: a position could not be marked at the bell; every ticket is refunded`);
          liveWarsAt = 0;
          acted++;
        } else {
          await d.program.methods.settleWar().accountsPartial({
            clanA: w.clanA, clanB: w.clanB, chestA: d.P.chest(w.clanA), chestB: d.P.chest(w.clanB), war, vault: d.P.vault(war), treasury: d.treasury, rentPayer: w.rentPayer, pool: d.P.warPool(war),
          }).rpc();
          log(`war ${key.slice(0, 6)}… settled`);
          liveWarsAt = 0;
          bellPushed.delete(key);
          acted++;
        }
      } catch (e) {
        // someone else settled it, or a mark missed its window (the void follows): look again at the next listing
        const msg = (e as Error).message.split('\n')[0]!;
        if (warErr.get(key) !== msg) console.error(`keeper: war ${key.slice(0, 6)}… ${msg}`);
        warErr.set(key, msg);
        liveWarsAt = Math.min(liveWarsAt, now - 25);
      }
    }
    return acted;
  };
}
