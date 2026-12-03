// The client can request game resources, never a caller-supplied upstream URL.
import { HttpError } from './auth.ts';
import { coinIds } from './gecko-markets.ts';

const base = 'https://pro-api.coingecko.com/api/v3';
const network = '/onchain/networks/solana';
const day = 86_400_000;
export const setup = 'Setup required: COINGECKO_API_KEY';
const cache = new Map<string, { until: number; value: unknown }>();
const pending = new Map<string, Promise<unknown>>();
let retryAt = 0;

export class GeckoLimit extends HttpError {
  seconds: number;
  constructor(ms: number) {
    const seconds = Math.max(1, Math.ceil(ms / 1000));
    super(429, `CoinGecko rate limit. Retry in ${seconds}s.`);
    this.seconds = seconds;
  }
}

async function get<T>(path: string, ttl: number): Promise<T> {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new HttpError(503, setup);
  const now = Date.now();
  const hit = cache.get(path);
  if (hit && hit.until > now) return hit.value as T;
  if (now < retryAt) throw new GeckoLimit(retryAt - now);
  const existing = pending.get(path);
  if (existing) return existing as Promise<T>;
  const request = (async () => {
    let response: Response;
    try {
      response = await fetch(base + path, { headers: { 'x-cg-pro-api-key': key }, redirect: 'error', signal: AbortSignal.timeout(10_000) });
    } catch { throw new HttpError(502, 'CoinGecko could not be reached.'); }
    if (response.status === 429) {
      const value = response.headers.get('retry-after');
      const ms = value && /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value ?? '') - Date.now();
      retryAt = Math.max(retryAt, Date.now() + (ms > 0 ? ms : 60_000));
      throw new GeckoLimit(retryAt - Date.now());
    }
    if (!response.ok) throw new HttpError(502, `CoinGecko returned HTTP ${response.status}. Check the server's Analyst access.`);
    const value: T = await response.json().catch(() => { throw new HttpError(502, 'CoinGecko returned unreadable data.'); });
    for (const [k, entry] of cache) if (entry.until <= now) cache.delete(k);
    cache.set(path, { until: Date.now() + ttl, value });
    return value;
  })();
  pending.set(path, request);
  try { return await request; } finally { pending.delete(path); }
}

type Price = { usd?: number; last_updated_at?: number; usd_24h_change?: number | null };
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
async function prices(ids: string[]) {
  const query = new URLSearchParams({
    ids: [...new Set(ids)].sort().join(','), vs_currencies: 'usd',
    include_last_updated_at: 'true', include_24hr_change: 'true',
  });
  return get<Record<string, Price>>('/simple/price?' + query, 10_000);
}
function quote(row?: Price) {
  if (!positive(row?.usd) || !positive(row.last_updated_at) || row.last_updated_at * 1000 > Date.now()) return null;
  return { p: row.usd, t: row.last_updated_at * 1000, ...(Number.isFinite(row.usd_24h_change) && { ch24: row.usd_24h_change! }) };
}
export async function marketQuotes() {
  const rows = await prices(Object.values(coinIds));
  return Object.fromEntries(Object.entries(coinIds).flatMap(([sym, id]) => {
    const mark = quote(rows[id]);
    return mark ? [[sym, { ...mark, id }]] : [];
  }));
}

type Featured = { id: string; symbol: string; name: string; thumb?: string };
const recent = new Map<string, { coin: Featured; at: number }>();
export async function featuredCoins() {
  const list = await get<{ coins: { item: Featured }[] }>('/search/trending', 300_000);
  if (!Array.isArray(list.coins)) throw new HttpError(502, 'CoinGecko returned an unreadable trending list.');
  const current = new Set<string>();
  const now = Date.now();
  for (const { item } of list.coins) {
    if (!item?.id || !item.symbol || !item.name) continue;
    current.add(item.id);
    recent.set(item.id, { coin: { id: item.id, name: item.name, symbol: item.symbol, thumb: item.thumb }, at: now });
  }
  // Keep quoting the previous lineup long enough for an open race to settle.
  for (const [id, row] of recent) if (now - row.at > 600_000) recent.delete(id);
  const ids = [...new Set([...current, ...recent.keys()])];
  const quotes = ids.length ? await prices(ids) : {};
  return ids.map((id) => ({ ...recent.get(id)!.coin, featured: current.has(id), quote: quote(quotes[id]) }));
}

type PoolRow = {
  attributes: { address: string; name: string; pool_created_at: string; reserve_in_usd?: string | null };
  relationships: { dex: { data: { id: string } }; base_token: { data: { id: string } } };
};
const knownPools = new Map<string, number>();
const poolAddress = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
function pool(row: PoolRow) {
  const a = row.attributes;
  const dex = row.relationships.dex.data.id;
  const mint = row.relationships.base_token.data.id.replace(/^solana_/, '');
  return { address: a.address, name: a.name, createdAt: Date.parse(a.pool_created_at), dex, mint,
    liquidity: a.reserve_in_usd && Number.isFinite(Number(a.reserve_in_usd)) ? Number(a.reserve_in_usd) : null };
}
export async function solanaPools() {
  const [latest, top] = await Promise.all([
    get<{ data: PoolRow[] }>(network + '/new_pools', 60_000),
    get<{ data: PoolRow[] }>(network + '/pools', 60_000),
  ]);
  if (!Array.isArray(latest.data) || !Array.isArray(top.data)) throw new HttpError(502, 'CoinGecko returned unreadable Solana pools.');
  const leaders = top.data.map(pool);
  const now = Date.now();
  for (const [a, until] of knownPools) if (until < now) knownPools.delete(a);
  for (const leader of leaders.slice(0, 3)) if (poolAddress.test(leader.address)) knownPools.set(leader.address, now + 600_000);
  const fresh = new Map<string, ReturnType<typeof pool>>();
  for (const p of [...leaders, ...latest.data.map(pool)]) {
    if (poolAddress.test(p.address) && poolAddress.test(p.mint) && p.createdAt <= now && now - p.createdAt < day
        && (p.dex === 'pump-fun' || p.mint.endsWith('pump'))) {
      fresh.set(p.address, p);
      knownPools.set(p.address, now + 600_000);
    }
  }
  return { fresh: [...fresh.values()], top: leaders.slice(0, 3) };
}
export async function poolCandles(address: string) {
  if (!poolAddress.test(address)) throw new HttpError(400, 'Invalid Solana pool address.');
  if ((knownPools.get(address) ?? 0) < Date.now()) await solanaPools();
  if ((knownPools.get(address) ?? 0) < Date.now()) throw new HttpError(404, 'Pick a current Solana meme pool.');
  const path = network + '/pools/' + address + '/ohlcv/minute?aggregate=1&limit=30&currency=usd&token=base&include_empty_intervals=false';
  const raw = await get<{ data: { attributes: { ohlcv_list: number[][] } } }>(path, 10_000);
  const rows = raw.data?.attributes?.ohlcv_list;
  if (!Array.isArray(rows)) throw new HttpError(502, 'CoinGecko returned unreadable OHLCV.');
  const now = Date.now();
  return rows.filter(([t,o,h,l,c,v]) => [t,o,h,l,c,v].every(positive) && t % 60 === 0 && (t + 60) * 1000 <= now)
    .map(([t,o,h,l,c,v]) => ({ t: t * 1000, o,h,l,c,v })).sort((a,b) => a.t - b.t);
}

export function geckoRoute(parts: string[]) {
  const [resource, address] = parts;
  if (parts.length === 1 && resource === 'quotes') return marketQuotes();
  if (parts.length === 1 && resource === 'featured') return featuredCoins();
  if (parts.length === 1 && resource === 'pools') return solanaPools();
  if (parts.length === 2 && resource === 'candles') return poolCandles(address);
  throw new HttpError(404, 'Unknown CoinGecko game resource.');
}
