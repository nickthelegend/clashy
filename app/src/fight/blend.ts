// One price out of several exchanges. Each venue's own move counts for its share, so the line keeps moving when one venue
// is still, a venue that drops out or joins late never makes it jump, and a venue blocked in some country isn't missed.
// Within a venue the price is the best bid and ask weighted by the size on the other side, the usual way to see where a
// price is leaning before it ticks: Solana moves in whole cents, its order book doesn't.
export type Quote = { bid: number; bidSize: number; ask: number; askSize: number };

export const leaning = (q: Quote): number | null => {
  const { bid, ask, bidSize: b, askSize: a } = q;
  if (!(bid > 0) || !(ask >= bid) || !Number.isFinite(ask)) return null;
  return a > 0 && b > 0 ? (bid * a + ask * b) / (a + b) : (bid + ask) / 2;
};

/** A venue this quiet no longer takes a share: the others carry the line. */
export const STALE_MS = 10_000;
export class Blend {
  private venues = new Map<string, { log: number; at: number }>();
  private level: number | null = null;
  /** A venue's price at `at` (ms). Returns the blended price, or null while there is none. */
  put(venue: string, p: number, at: number): number | null {
    if (!(p > 0) || !Number.isFinite(p)) return this.price;
    const log = Math.log(p), was = this.venues.get(venue);
    this.venues.set(venue, { log, at });
    if (this.level === null) this.level = log;                            // the first venue sets where the line starts
    else if (was && at - was.at <= STALE_MS) this.level += (log - was.log) / Math.max(1, this.active(at));
    return this.price;                                                   // a new or returning venue joins without a jump
  }
  drop(venue: string) { this.venues.delete(venue); }
  active(at: number) { let n = 0; for (const v of this.venues.values()) if (at - v.at <= STALE_MS) n++; return n; }
  get price() { return this.level === null ? null : Math.exp(this.level); }
}
