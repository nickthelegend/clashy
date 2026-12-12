// MIT · Copyright (c) 2026 Nivesh Gajengi
// Round 4 (R4-3): a squad war's positions still open at its end are marked by the crank, and only the crank, at a base
// price published within the program's bell window (10 s) after the end; nobody closes a war position during the war.
// Round 5 (R5-1): a war trade opens with no entry price; the crank pushes fresh base prices and prices the entry from a
// push published 1-10 s after the execution (mark_war_entries). If the market moved faster than the crank's band lets
// the feed follow (the pushed price is more than ENTRY_LAG_BPS off the market), it leaves the entry unpriced and the
// trade closes flat, so nobody profits from a lagging feed. Round 5 (R5-3): the bell is marked in slices of
// MARK_BATCH positions (mark_war_bell skips positions already marked), so any number of positions fits the window.
// scripts/crank.ts runs this every second: live wars are listed every 30 s (a memcmp on War.status, not every war the
// program ever made), and each live war's positions every tick; from a war's end it pushes fresh base prices once, marks
// the open positions and settles the war. A war whose position couldn't be marked within the void grace (120 s) of the
// end is voided (every ticket refunded), which anyone may do; the crank does it so no war waits on a player.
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
/** Positions per mark transaction (the program takes at most WAR_MARK_BATCH = 8 pairs). */
export const MARK_BATCH = 8;
/** The program's entry window: a price published 1 to 10 s after the execution (ENTRY_DELAY_SECS, WAR_ENTRY_PRICE_SECS). */
export const ENTRY_DELAY_SECS = 1, WAR_ENTRY_PRICE_SECS = 10;
/** A pushed base price further than this from the market (bps) is a feed the band holds back: no entry is priced at it. */
export const ENTRY_LAG_BPS = 10n;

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
  /** Pushes fresh Solana-side prices for every coin and returns the market prices it read (tests/common.ts pushBasePrices). */
  pushBasePrices: () => Promise<bigint[] | unknown>;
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
      const key = war.toBase58();
      try {
        const mine = (await Promise.all([w.clanA, w.clanB].map((clan) => d.program.account.clanPosition.all([{ memcmp: { offset: 8, bytes: clan.toBase58() } }]))))
          .flat().filter(({ account: p }) => p.open && Number(p.openedAt) >= Number(w.startTs));
        if (now < end) {
          // round 5 (R5-1): war trades waiting for their entry, inside the window where a fresh push can price them
          const due = mine.filter(({ account: p }) => Number(p.entryPrice) === 0 && now >= Number(p.openedAt) + ENTRY_DELAY_SECS + 1 && now <= Number(p.openedAt) + WAR_ENTRY_PRICE_SECS - 1);
          if (!due.length) continue;
          const market = await d.pushBasePrices();
          d.onPush?.();
          const priced = [];
          for (const row of due) {
            const coin = row.account.coin;
            const feed = await d.program.account.priceFeed.fetch(d.P.baseFeed(coin));
            const want = Array.isArray(market) ? (market[coin] as bigint | undefined) : undefined;
            const got = BigInt(feed.price.toString());
            if (want && (got > want ? got - want : want - got) * 10_000n > want * ENTRY_LAG_BPS) {
              log(`war ${key.slice(0, 6)}… entry of ${row.publicKey.toBase58().slice(0, 6)}… left unpriced: the feed (${got}) trails the market (${want}); the trade closes flat`);
              continue;
            }
            priced.push(row);
          }
          for (let i = 0; i < priced.length; i += MARK_BATCH) {
            const slice = priced.slice(i, i + MARK_BATCH);
            const ix = await d.program.methods.markWarEntries().accountsPartial({ crank: d.crank.publicKey, war })
              .remainingAccounts(slice.flatMap(({ publicKey, account: p }) => [{ pubkey: publicKey, isSigner: false, isWritable: true }, { pubkey: d.P.baseFeed(p.coin), isSigner: false, isWritable: false }]))
              .instruction();
            await sendAndConfirmTransaction(d.base, new Transaction().add(ix), [d.crank], { commitment: 'confirmed' });
            log(`war ${key.slice(0, 6)}… ${slice.length} entr${slice.length === 1 ? 'y' : 'ies'} priced`);
            acted += slice.length;
          }
          continue;
        }
        const open = mine;
        if (open.length && now <= end + d.voidGraceSecs) {
          // the bell price: one base push published after the end, then every open position is marked at it, in slices
          if (!bellPushed.has(key)) { await d.pushBasePrices(); d.onPush?.(); bellPushed.add(key); }
          try {
            for (let i = 0; i < open.length; i += MARK_BATCH) {
              const slice = open.slice(i, i + MARK_BATCH);
              const ix = await d.program.methods.markWarBell().accountsPartial({ crank: d.crank.publicKey, war, clanA: w.clanA, clanB: w.clanB })
                .remainingAccounts(slice.flatMap(({ publicKey, account: p }) => [{ pubkey: publicKey, isSigner: false, isWritable: true }, { pubkey: d.P.baseFeed(p.coin), isSigner: false, isWritable: false }]))
                .instruction();
              await sendAndConfirmTransaction(d.base, new Transaction().add(ix), [d.crank], { commitment: 'confirmed' });
              acted += slice.length;
            }
          } catch (e) {
            // a push that landed before the chain's end (clock skew) or a dropped one: push again on the next try (slices
            // already marked are skipped then)
            bellPushed.delete(key);
            throw e;
          }
          log(`war ${key.slice(0, 6)}… ${open.length} position(s) marked at the bell in ${Math.ceil(open.length / MARK_BATCH)} transaction(s)`);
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
