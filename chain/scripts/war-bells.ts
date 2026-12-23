// MIT · Copyright (c) 2026 Nivesh Gajengi
// Round 4 (R4-3): a squad war's positions still open at its end are marked by the crank, and only the crank, at a base
// price published within the program's bell window (10 s) after the end; nobody closes a war position during the war.
// Round 5 (R5-1): a war trade opens with no entry price; the crank pushes fresh base prices and prices the entry from a
// push published 1-10 s after the execution (mark_war_entries). If the market moved faster than the crank's band lets
// the feed follow (the pushed price is more than ENTRY_LAG_BPS off the market), it leaves the entry unpriced and the
// trade closes flat, so nobody profits from a lagging feed. Round 5 (R5-3): the bell is marked in slices of
// MARK_BATCH positions (mark_war_bell skips positions already marked), so any number of positions fits the window.
// scripts/crank.ts runs this every second: live and declared wars are listed every 30 s (a memcmp on War.status, not every
// war the program ever made). A declared war goes live the moment its rival's captain starts it and its first trade can
// land seconds later, so while a war can be started it is read every tick: waiting for the next listing left every trade
// of a war's first half minute past its 10 s entry window, and it never counted (found Dec 23, playing a war through the
// app). Each live war's positions are read every tick; from a war's end it pushes fresh base prices once, marks
// the open positions and settles the war. Round 6 (R6-1): it also rings the war's bell (ring_war_bell: any coin's price from
// the bell window), and a position whose coin had no price then closes at that coin's last price once the marking window
// (120 s) is over (close_unmarked), so one dead feed never voids a war. Only a war with no bell price at all is voided
// (every ticket refunded). Round 6 (R6-4): every window here is read on the chain's clock, not this machine's.
// tests/crank-warbell.test.ts checks the offset against the IDL and runs a real war through it on the local stack.
import type { Program } from '@coral-xyz/anchor';
import { PublicKey, SYSVAR_CLOCK_PUBKEY, Transaction, sendAndConfirmTransaction, type Connection, type Keypair } from '@solana/web3.js';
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
/** The program's bell window: a price published 0 to 10 s after the end (WAR_BELL_PRICE_SECS). */
export const WAR_BELL_PRICE_SECS = 10;
/** War.winner of a live war whose bell price was shown on chain (WAR_BELL_RUNG): it can't be voided any more. */
export const WAR_BELL_RUNG = 4;
/** The rival's captain has this long to start a war once its notice is over (WAR_ACCEPT_SECS), so it can go live from
 *  `end_ts` minus this until `end_ts`. */
export const WAR_ACCEPT_SECS = 86_400;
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
  /** How many coins the config has: any of their base prices can ring a war's bell. */
  coinCount: number;
  onPush?: () => void;
  log?: (line: string) => void;
};

/** The crank's war-bell routine: call the returned function every second with the current unix time (it only paces the
 *  listing of live wars); it returns how many steps it took. */
export function warBells(d: WarBellDeps) {
  const log = d.log ?? ((s: string) => console.log(`${new Date().toISOString()} ${s}`));
  let liveWars: Awaited<ReturnType<typeof d.program.account.war.all>> = [];
  let declared: typeof liveWars = [];
  let liveWarsAt = 0;
  const bellPushed = new Set<string>(), rung = new Set<string>(), warned = new Set<string>();
  const warErr = new Map<string, string>();
  const chainClock = async () => {
    const info = await d.base.getAccountInfo(SYSVAR_CLOCK_PUBKEY, 'confirmed');
    if (!info) throw new Error('cannot read the Clock sysvar');
    return Number(info.data.readBigInt64LE(32));
  };
  type Row = { publicKey: PublicKey; account: { coin: number } };
  const pairs = (rows: Row[]) => rows.flatMap(({ publicKey, account: p }) => [{ pubkey: publicKey, isSigner: false, isWritable: true }, { pubkey: d.P.baseFeed(p.coin), isSigner: false, isWritable: false }]);
  const slices = <T,>(rows: T[]) => Array.from({ length: Math.ceil(rows.length / MARK_BATCH) }, (_, i) => rows.slice(i * MARK_BATCH, (i + 1) * MARK_BATCH));
  return async function tick(wall: number) {
    if (wall - liveWarsAt > 30) {
      // declared first, live second: a war that starts between the two reads is in at least one of them
      declared = await d.program.account.war.all([warStatusFilter(W_DECLARED)]);
      liveWars = await d.program.account.war.all([warStatusFilter(W_LIVE)]);
      liveWarsAt = wall;
    }
    let acted = 0;
    if (!liveWars.length && !declared.length) return acted;
    const now = await chainClock();
    // the declared wars that can be started right now: one that has been is live from this tick, not from the next listing
    const startable = declared.filter(({ account: w }) => now >= Number(w.endTs) - WAR_ACCEPT_SECS && now <= Number(w.endTs));
    if (startable.length) {
      const fresh = await d.program.account.war.fetchMultiple(startable.map((w) => w.publicKey));
      startable.forEach((w, i) => {
        const account = fresh[i];
        if (account?.status === W_DECLARED) return;
        declared = declared.filter((x) => x !== w);
        if (account?.status === W_LIVE && !liveWars.some((x) => x.publicKey.equals(w.publicKey))) liveWars.push({ publicKey: w.publicKey, account });
      });
    }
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
          for (const slice of slices(priced)) {
            const ix = await d.program.methods.markWarEntries().accountsPartial({ crank: d.crank.publicKey, war }).remainingAccounts(pairs(slice)).instruction();
            await sendAndConfirmTransaction(d.base, new Transaction().add(ix), [d.crank], { commitment: 'confirmed' });
            log(`war ${key.slice(0, 6)}… ${slice.length} entr${slice.length === 1 ? 'y' : 'ies'} priced`);
            acted += slice.length;
          }
          continue;
        }
        const open = mine;
        const clans = { clanA: w.clanA, clanB: w.clanB };
        if (open.length && now <= end + d.voidGraceSecs) {
          // the bell price: base prices pushed after the end; every coin that has one marks its positions, in slices
          if (!bellPushed.has(key)) { await d.pushBasePrices(); d.onPush?.(); bellPushed.add(key); }
          const feeds = await d.program.account.priceFeed.fetchMultiple(Array.from({ length: d.coinCount }, (_, coin) => d.P.baseFeed(coin)));
          const atBell = (coin: number) => { const at = Number(feeds[coin]?.updatedAt ?? 0); return at >= end && at <= end + WAR_BELL_PRICE_SECS; };
          const ringer = feeds.findIndex((_, coin) => atBell(coin));
          if (ringer >= 0 && !rung.has(key)) {
            // a failed ring is tried again next second and never holds up the marks
            await d.program.methods.ringWarBell(ringer).accountsPartial({ war, baseFeed: d.P.baseFeed(ringer) }).rpc().then(() => {
              rung.add(key);
              log(`war ${key.slice(0, 6)}… bell rung`);
              acted++;
            }, (e: Error) => console.error(`keeper: war ${key.slice(0, 6)}… ring: ${e.message.split('\n')[0]}`));
          }
          // a position whose entry was never priced closes flat, price or not
          const ready = open.filter(({ account: p }) => atBell(p.coin) || Number(p.entryPrice) === 0);
          for (const slice of slices(ready)) {
            const ix = await d.program.methods.markWarBell().accountsPartial({ crank: d.crank.publicKey, war, ...clans }).remainingAccounts(pairs(slice)).instruction();
            await sendAndConfirmTransaction(d.base, new Transaction().add(ix), [d.crank], { commitment: 'confirmed' });
            acted += slice.length;
          }
          if (ready.length) log(`war ${key.slice(0, 6)}… ${ready.length} position(s) marked at the bell in ${slices(ready).length} transaction(s)`);
          // a coin with no price from the window yet: push again while one can still land
          if (ready.length < open.length) {
            if (now < end + WAR_BELL_PRICE_SECS) bellPushed.delete(key);
            else if (!warned.has(key)) {
              warned.add(key);
              log(`war ${key.slice(0, 6)}… ${open.length - ready.length} position(s) had no price at the bell; they close at their coin's last price after the window`);
            }
          }
        } else if (open.length) {
          if ((await d.program.account.war.fetch(war)).winner === WAR_BELL_RUNG) {
            for (const slice of slices(open)) {
              await d.program.methods.closeUnmarked().accountsPartial({ war, ...clans }).remainingAccounts(pairs(slice)).rpc();
              acted += slice.length;
            }
            log(`war ${key.slice(0, 6)}… ${open.length} position(s) closed at their coin's last price`);
          } else {
            const { publicKey: position, account: p } = open[0]!;
            await d.program.methods.voidWar().accountsPartial({ ...clans, war, pool: d.P.warPool(war), position, baseFeed: d.P.baseFeed(p.coin) }).rpc();
            log(`war ${key.slice(0, 6)}… voided: no coin had a price at the bell; every ticket is refunded`);
            liveWarsAt = 0;
            acted++;
          }
        } else {
          await d.program.methods.settleWar().accountsPartial({
            clanA: w.clanA, clanB: w.clanB, chestA: d.P.chest(w.clanA), chestB: d.P.chest(w.clanB), war, vault: d.P.vault(war), treasury: d.treasury, rentPayer: w.rentPayer, pool: d.P.warPool(war),
          }).rpc();
          log(`war ${key.slice(0, 6)}… settled`);
          liveWarsAt = 0;
          for (const set of [bellPushed, rung, warned]) set.delete(key);
          acted++;
        }
      } catch (e) {
        // a push that landed before the chain's end or a dropped one: push again on the next try. Someone else settled it,
        // or a mark missed its window: look again at the next listing
        bellPushed.delete(key);
        const msg = (e as Error).message.split('\n')[0]!;
        if (warErr.get(key) !== msg) console.error(`keeper: war ${key.slice(0, 6)}… ${msg}`);
        warErr.set(key, msg);
        liveWarsAt = Math.min(liveWarsAt, wall - 25);
      }
    }
    return acted;
  };
}
