// The live prices a screen has seen, tied to the coin they belong to. Another coin's price is no price: right after a
// switch the old one is still in memory, and a round must never open or settle on it.
export type FeedPrice = { price: number; at: number };
export type Seen<K extends string = string> = { coin: K; last: FeedPrice | null; seen: { t: number; p: number }[]; error?: string };
const NONE: Seen['seen'] = [];
export const seenFor = <K extends string>(g: Seen<K>, coin: K): Seen<K> => (g.coin === coin ? g : { coin, last: null, seen: NONE });
export const addPrice = <K extends string>(g: Seen<K>, coin: K, f: FeedPrice): Seen<K> => {
  const { seen } = seenFor(g, coin), end = seen[seen.length - 1];
  return { coin, last: f, seen: end && end.t === f.at ? seen : [...seen, { t: f.at, p: f.price }].slice(-600) };
};
