// The feed a wallet round reads: the desk's markets from Solana's price accounts, the rest from the live stream. A desk market
// never falls back to the other price: until Solana's arrives it has none, and the game waits. Pure, so tests can run it.
import type { Feed, Mark, Tick } from '../feed';

const STALE_MS = 8000;
export function withOracle(live: Feed, syms: ReadonlySet<string>, marks: ReadonlyMap<string, Mark>, hist: ReadonlyMap<string, Tick[]>, v = 0): Feed {
  const mark = (s: string) => (syms.has(s) ? marks.get(s) : live.mark(s));
  return {
    ...live,
    v: (live.v ?? 0) * 1e6 + v,
    mark,
    price: (s) => mark(s)?.p,
    fresh: (s) => { if (!syms.has(s)) return live.fresh(s); const m = marks.get(s); return !!m && Date.now() - m.t < STALE_MS; },
    since: (s, from = 0) => (syms.has(s) ? (hist.get(s) ?? []).filter((x) => x.t >= from) : live.since(s, from)),
    snapshot: () => { const all = live.snapshot(); for (const s of syms) { const m = marks.get(s); if (m) all.set(s, m); else all.delete(s); } return all; },
  };
}
