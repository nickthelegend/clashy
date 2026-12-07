// The app only speaks to Clashy's game proxy. CoinGecko timestamps are milliseconds at this boundary.
const server = (process.env.EXPO_PUBLIC_CLASHY_SOCIAL ?? 'http://127.0.0.1:8791').replace(/\/$/, '');
export type GeckoQuote = { p: number; t: number; ch24?: number };
export type FeaturedCoin = { id: string; name: string; symbol: string; thumb?: string; featured: boolean; quote: GeckoQuote | null };
export type GeckoPool = { address: string; name: string; dex: string; mint: string; createdAt: number; liquidity: number | null; trades1h?: number | null };
export type GeckoCandle = { t: number; o: number; h: number; l: number; c: number; v: number };

let limitedUntil = 0;
async function read<T>(resource: string): Promise<T> {
  if (Date.now() < limitedUntil) throw new Error(`CoinGecko rate limit. Retry in ${Math.ceil((limitedUntil - Date.now()) / 1000)}s.`);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  try {
    let res: Response;
    try { res = await fetch(`${server}/v1/coingecko/${resource}`, { signal: controller.signal }); }
    catch { throw new Error("Can't reach Clashy's CoinGecko proxy."); }
    if (res.status === 429) limitedUntil = Date.now() + (Number(res.headers.get('Retry-After')) || 60) * 1000;
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(body?.error ?? `CoinGecko proxy returned HTTP ${res.status}.`);
    }
    return await res.json();
  } finally { clearTimeout(timeout); }
}

export const getGameQuotes = () => read<Record<string, GeckoQuote & { id: string }>>('quotes');
export const getFeatured = () => read<FeaturedCoin[]>('featured');
/** `source` names who served the pool data: CoinGecko's onchain API (with a key) or GeckoTerminal (keyless). */
export type PoolSource = 'CoinGecko' | 'GeckoTerminal by CoinGecko';
export const getSolanaPools = () => read<{ fresh: GeckoPool[]; top: GeckoPool[]; source: PoolSource }>('pools');
export const getPoolCandles = (address: string) => read<GeckoCandle[]>('candles/' + encodeURIComponent(address));
/** A fresh pool's rug check: each signal says which source read it (the Solana mint account or CoinGecko). */
export type RugSignal = { key: string; label: string; level: 'ok' | 'warn' | 'bad' | 'unknown'; value: string; source: string };
export type RugCheck = { pool: string; mint: string; grade: 'green' | 'amber' | 'red'; signals: RugSignal[]; checkedAt: number };
export const getPoolCheck = (address: string) => read<RugCheck>('check/' + encodeURIComponent(address));
