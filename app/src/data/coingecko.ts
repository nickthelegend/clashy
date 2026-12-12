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
/** The daily leaderboard: calls committed on devnet before their minute, scored by the server on CoinGecko candles. */
export type BoardRow = { player: string; rounds: number; won: number; push: number; lost: number; last: number };
export async function getLeaderboard(): Promise<{ day: string; rows: BoardRow[]; rule: string }> {
  let res: Response;
  try { res = await fetch(`${server}/v1/leaderboard/today`); } catch { throw new Error("Can't reach Clashy's server."); }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? `Leaderboard returned HTTP ${res.status}.`);
  return body;
}
export async function submitRound(signature: string): Promise<{ counted: boolean; round: { outcome: string } }> {
  let res: Response;
  try { res = await fetch(`${server}/v1/leaderboard/rounds`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signature }) }); }
  catch { throw new Error("Can't reach Clashy's server."); }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(body?.error ?? `Leaderboard returned HTTP ${res.status}.`), { status: res.status });
  return body;
}
export const getPoolCheck = (address: string) => read<RugCheck>('check/' + encodeURIComponent(address));
/** Category War: CoinGecko categories as narratives, each a basket of its biggest coins with live USD quotes. */
export type NarrativeCoin = { id: string; symbol: string; name: string; thumb?: string; weight: number; quote: GeckoQuote | null };
export type Narrative = { id: string; label: string; name: string; marketCap: number | null; change24h: number | null; coins: NarrativeCoin[] };
export const getNarratives = () => read<{ source: 'CoinGecko'; narratives: Narrative[] }>('narratives');
/** Whale Call: trades of at least `minUsd` in the last ten minutes on CoinGecko's trending Solana pools. */
export type Whale = { pool: string; name: string; dex: string; liquidity: number | null; kind: 'buy' | 'sell'; usd: number; tx: string; wallet: string; at: number };
export const getWhales = () => read<{ whales: Whale[]; pools: number; minUsd: number; source: PoolSource }>('whales');
/** A fresh pool's token holder count over time, from CoinGecko's holders chart. */
export const getPoolHolders = (address: string) => read<{ mint: string; points: { t: number; n: number }[]; source: PoolSource }>('holders/' + encodeURIComponent(address));
