import { useEffect, useState } from 'react';
import { COIN_SYMBOLS, P, er, base } from './client';
import { getGameQuotes } from '@/data/coingecko';
import { reader } from './reads';

export const BOT_NAME = 'Clashy Bot';
export const PRACTICE_COINS = ['SOL', 'BTC', 'ETH'] as const;
export type PracticeCoin = (typeof PRACTICE_COINS)[number];
export const CLASH_SECS = 60;
/** 1 is a classic clash (right call takes the stake); more is a perps clash. */
export const PRACTICE_LEVERAGE = [1, 5, 10, 25, 50] as const;
export const PRACTICE_STAKES = [5, 10, 25, 100] as const;
/** A price older than this can't start or settle a practice clash. */
export const FEED_FRESH_S = 90;

export type { Call, PaperClash } from './clash-rules';
export { CASH_OUT_CUT, CASH_OUT_FROM, CASH_OUT_UNTIL, botCall, canCashOut, cashOut, cashOutIsMaxLoss, fairValue, knockout, koPrice, settle, sideReturns, sigmaPerSec } from './clash-rules';

// Preserve the price source for a round already stored on this device.
export type FeedPrice = { price: number; at: number };
export async function readFeedPrice(coin: PracticeCoin, legacy = false): Promise<FeedPrice | null> {
  if (!legacy) {
    const q = (await getGameQuotes())[coin];
    return q ? { price: q.p, at: q.t / 1000 } : null;
  }
  const i = COIN_SYMBOLS.indexOf(coin);
  const info = (await er.getAccountInfo(P.feed(i)).catch(() => null)) ?? (await base.getAccountInfo(P.feed(i)).catch(() => null));
  if (!info) return null;
  const f = reader.coder.accounts.decode('priceFeed', info.data) as { price: { toString(): string }; updatedAt: { toNumber(): number } };
  const price = Number(f.price.toString()) / 1e6;
  return price > 0 ? { price, at: f.updatedAt.toNumber() } : null;
}
export const feedFresh = (f?: FeedPrice | null, legacy = false) => !!f && Date.now() / 1000 - f.at <= (legacy ? 10 : FEED_FRESH_S);

type Tape = { coin: PracticeCoin; legacy: boolean; last?: FeedPrice; seen: { t: number; p: number }[]; error?: string };
export function useFeedPrice(coin: PracticeCoin, legacy = false) {
  const [tape, set] = useState<Tape>();
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    let seen: Tape['seen'] = [];
    const run = async () => {
      try {
        const f = await readFeedPrice(coin, legacy);
        if (!alive) return;
        if (!f) throw new Error(`No USD quote for ${coin} right now.`);
        if (!seen.length || seen[seen.length - 1].t < f.at) seen = [...seen, { t: f.at, p: f.price }].slice(-600);
        set({ coin, legacy, last: f, seen });
      } catch (e) {
        if (alive) set({ coin, legacy, seen, error: (e as Error).message });
      } finally {
        if (alive) timer = setTimeout(run, legacy ? 1000 : 5000);
      }
    };
    void run();
    return () => { alive = false; clearTimeout(timer); };
  }, [coin, legacy]);
  const current = tape?.coin === coin && tape.legacy === legacy ? tape : undefined;
  return { last: current?.last, seen: current?.seen ?? [], error: current?.error, fresh: feedFresh(current?.last, legacy) };
}
