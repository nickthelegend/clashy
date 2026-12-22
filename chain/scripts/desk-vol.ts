// A coin's 60-second volatility in bps, which prices the desk's yes/no calls (set_market). It must match how the coin's
// ORACLE moves, since that is what settles a trade. Coinbase alone did not: on a thin book the close hops between bid and
// ask, so JUP read 197 bps a minute when it really moves about 10, and "JUP stays within 0.2%" paid 10x for a near-certain
// win (audit R6-7, Dec 23). So the deep perp's 1 m candles (Pacifica) come first, and no reading that bounces is used.
const KILO: Record<string, string> = { BONK: 'kBONK', PEPE: 'kPEPE', SHIB: 'kSHIB' };
/** Fewer minutes than this in 24 h means too few trades to measure from. */
export const MIN_MINUTES = 900;
/** A real walk has the same volatility at 1 and 5 minutes (scaled by time); a bid-ask bounce is far wilder at 1. */
export const MAX_BOUNCE = 1.35;

/** Standard deviation of the k-minute log returns, scaled to one minute, in bps. */
export function sd60(closes: number[], k = 1): number {
  const c = closes.filter((_, i) => i % k === 0);
  const r = c.slice(1).map((x, i) => Math.log(x / c[i]!));
  if (r.length < 2) return 0;
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  return (Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1)) * 1e4) / Math.sqrt(k);
}

/** The volatility to set, or 0 (predictions off) when the closes can't be trusted. */
export function volFrom(closes: number[], need = MIN_MINUTES): number {
  if (closes.length < need || closes.some((c) => !(c > 0))) return 0;
  const [one, five] = [sd60(closes), sd60(closes, 5)];
  if (!(one > 0) || !(five > 0) || one > five * MAX_BOUNCE) return 0;
  // the program prices predictions with at least 5 bps (audit M: a near-zero vol made far strikes free)
  return Math.max(5, Math.round(one));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function pacifica(sym: string): Promise<number[]> {
  const url = `https://api.pacifica.fi/api/v1/kline?symbol=${KILO[sym] ?? sym}&interval=1m&start_time=${Date.now() - 86_400_000}`;
  for (let i = 0; i < 5; i++) {
    const r = await fetch(url);
    if (r.status === 429) { await sleep(Math.min(60, Number(r.headers.get('retry-after')) || 15) * 1000); continue; }
    if (!r.ok) throw new Error(`Pacifica answered HTTP ${r.status} for ${sym}`);
    return (((await r.json()) as { data?: { c: string }[] }).data ?? []).map((x) => Number(x.c));
  }
  throw new Error(`Pacifica kept rate-limiting ${sym}: run again in a minute`);
}
async function coinbase(sym: string): Promise<number[]> {
  const r = await fetch(`https://api.exchange.coinbase.com/products/${sym}-USD/candles?granularity=60`);
  if (r.status === 404) return [];
  if (!r.ok) throw new Error(`Coinbase answered HTTP ${r.status} for ${sym}`);
  return ((await r.json()) as number[][]).map((x) => x[4]!).reverse(); // newest first
}

/** Measures one coin. A venue that fails to answer throws: an outage must not quietly change the odds. */
export async function vol60(sym: string): Promise<{ vol: number; from: string }> {
  const p = volFrom(await pacifica(sym));
  await sleep(8_000); // a day of minutes costs 120 of the 1,000 credits Pacifica gives a minute
  if (p) return { vol: p, from: 'Pacifica' };
  const c = volFrom(await coinbase(sym), 240); // Coinbase returns its last 300 to 350 minutes
  return c ? { vol: c, from: 'Coinbase' } : { vol: 0, from: 'no clean candles' };
}

/** Stocks and metals stay perps-only: their sessions close, and a frozen price would make a yes/no call free. */
export const PERPS_ONLY = ['AAPL', 'NVDA', 'TSLA', 'XAU', 'XAG'];
