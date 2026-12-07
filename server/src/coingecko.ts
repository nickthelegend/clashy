// The client can request game resources, never a caller-supplied upstream URL.
// The plan comes from the environment: COINGECKO_API_KEY with COINGECKO_PLAN=pro (Analyst and up, the default when a key
// is set) or demo, or no key at all (CoinGecko's keyless public API). Keyless, the Solana pool data comes from the public
// GeckoTerminal API, CoinGecko's own on-chain product, because api.coingecko.com refuses its onchain routes without a key.
import { HttpError } from './auth.ts';
import { coinIds } from './gecko-markets.ts';

export type Plan = 'pro' | 'demo' | 'public';
type Upstream = { base: string; header?: Record<string, string>; host: string };
export type PlanConfig = { plan: Plan; rest: Upstream; onchain: Upstream; onchainSource: 'CoinGecko' | 'GeckoTerminal by CoinGecko'; ttl: { prices: number; trending: number; pools: number; candles: number } };

const network = '/networks/solana';
const day = 86_400_000;
export const setup = 'Setup required: COINGECKO_API_KEY';

/** Which CoinGecko API this server reads, from COINGECKO_API_KEY and COINGECKO_PLAN. Throws a readable setup error. */
export function planOf(env: Record<string, string | undefined> = process.env): PlanConfig {
  const key = env.COINGECKO_API_KEY?.trim() ?? '';
  const named = (env.COINGECKO_PLAN ?? '').trim().toLowerCase();
  if (named && !['pro', 'demo', 'public'].includes(named)) throw new HttpError(503, 'Setup required: COINGECKO_PLAN must be pro, demo or public');
  if (!key && (named === 'pro' || named === 'demo')) throw new HttpError(503, `${setup} for COINGECKO_PLAN=${named}`);
  const plan: Plan = !key || named === 'public' ? 'public' : named === 'demo' ? 'demo' : 'pro';
  if (plan === 'pro') {
    const rest = { base: 'https://pro-api.coingecko.com/api/v3', header: { 'x-cg-pro-api-key': key }, host: 'pro-api.coingecko.com' };
    return { plan, rest, onchain: { ...rest, base: rest.base + '/onchain' }, onchainSource: 'CoinGecko', ttl: { prices: 10_000, trending: 300_000, pools: 60_000, candles: 10_000 } };
  }
  if (plan === 'demo') {
    // Demo: 30 calls a minute and a monthly cap, so prices are read at most twice a minute.
    const rest = { base: 'https://api.coingecko.com/api/v3', header: { 'x-cg-demo-api-key': key }, host: 'api.coingecko.com' };
    return { plan, rest, onchain: { ...rest, base: rest.base + '/onchain' }, onchainSource: 'CoinGecko', ttl: { prices: 30_000, trending: 600_000, pools: 120_000, candles: 20_000 } };
  }
  // Keyless: CoinGecko's public API refreshes simple/price about once a minute and asks for a few calls a minute;
  // GeckoTerminal's public API allows about 30 a minute.
  return {
    plan, rest: { base: 'https://api.coingecko.com/api/v3', host: 'api.coingecko.com' },
    // prices: CoinGecko's own times stay under the games' 90 s freshness window at a 45 s cache
    onchain: { base: 'https://api.geckoterminal.com/api/v2', header: { accept: 'application/json;version=20230302' }, host: 'api.geckoterminal.com' },
    onchainSource: 'GeckoTerminal by CoinGecko', ttl: { prices: 45_000, trending: 600_000, pools: 120_000, candles: 20_000 },
  };
}

const cache = new Map<string, { until: number; value: unknown }>();
/** During a rate-limit cooldown the last answer (at most this old) is served as it came: every quote and candle keeps
 *  CoinGecko's own timestamp, so the games still refuse a price that is too old to start or settle a round. */
const KEEP_MS = 300_000;
const pending = new Map<string, Promise<unknown>>();
const retryAt = new Map<string, number>();
/** Upstream calls and cache hits since start, per upstream host: the proxy's own evidence of how hard it reads. */
const counts: Record<string, { upstream: number; cached: number; coalesced: number; limited: number; keptDuringLimit: number }> = {};
const count = (host: string) => (counts[host] ??= { upstream: 0, cached: 0, coalesced: 0, limited: 0, keptDuringLimit: 0 });
export function status() {
  const config = planOf();
  return { plan: config.plan, rest: config.rest.host, onchain: config.onchain.host, onchainSource: config.onchainSource, ttlMs: config.ttl, counts: structuredClone(counts) };
}

export class GeckoLimit extends HttpError {
  seconds: number;
  constructor(ms: number, source = 'CoinGecko') {
    const seconds = Math.max(1, Math.ceil(ms / 1000));
    super(429, `${source} rate limit. Retry in ${seconds}s.`);
    this.seconds = seconds;
  }
}

async function get<T>(api: 'rest' | 'onchain', path: string, ttl: (t: PlanConfig['ttl']) => number): Promise<T> {
  const config = planOf();
  const up = config[api];
  const label = api === 'onchain' ? config.onchainSource : 'CoinGecko';
  const url = up.base + path;
  const c = count(up.host);
  const now = Date.now();
  const hit = cache.get(url);
  if (hit && hit.until > now) { c.cached++; return hit.value as T; }
  const kept = () => (hit && now - hit.until < KEEP_MS ? (c.keptDuringLimit++, hit.value as T) : undefined);
  const blocked = retryAt.get(up.host) ?? 0;
  if (now < blocked) return kept() ?? Promise.reject(new GeckoLimit(blocked - now, label));
  const existing = pending.get(url);
  if (existing) { c.coalesced++; return existing as Promise<T>; }
  const request = (async () => {
    let response: Response;
    c.upstream++;
    try {
      response = await fetch(url, { headers: up.header ?? {}, redirect: 'error', signal: AbortSignal.timeout(10_000) });
    } catch { throw new HttpError(502, `${label} could not be reached.`); }
    if (response.status === 429) {
      c.limited++;
      const value = response.headers.get('retry-after');
      const ms = value && /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value ?? '') - Date.now();
      const until = Math.max(retryAt.get(up.host) ?? 0, Date.now() + (ms > 0 ? ms : 60_000));
      retryAt.set(up.host, until);
      const last = kept();
      if (last !== undefined) return last;
      throw new GeckoLimit(until - Date.now(), label);
    }
    if (!response.ok) {
      const hint = config.plan === 'public' ? 'The keyless public API refused it; set COINGECKO_API_KEY.' : `Check the server's ${config.plan === 'pro' ? 'Pro' : 'Demo'} key.`;
      throw new HttpError(502, `${label} returned HTTP ${response.status}. ${hint}`);
    }
    const value: T = await response.json().catch(() => { throw new HttpError(502, `${label} returned unreadable data.`); });
    for (const [k, entry] of cache) if (Date.now() - entry.until >= KEEP_MS) cache.delete(k);
    cache.set(url, { until: Date.now() + ttl(config.ttl), value });
    return value;
  })();
  pending.set(url, request);
  try { return await request; } finally { pending.delete(url); }
}

type Price = { usd?: number; last_updated_at?: number; usd_24h_change?: number | null };
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
/** One /simple/price read covers every game coin and the current trending lineup, so the two never cost two calls. */
async function prices() {
  const ids = [...new Set([...Object.values(coinIds), ...recent.keys()])].sort();
  const query = new URLSearchParams({ ids: ids.join(','), vs_currencies: 'usd', include_last_updated_at: 'true', include_24hr_change: 'true' });
  return get<Record<string, Price>>('rest', '/simple/price?' + query, (t) => t.prices);
}
function quote(row?: Price) {
  if (!positive(row?.usd) || !positive(row.last_updated_at) || row.last_updated_at * 1000 > Date.now()) return null;
  return { p: row.usd, t: row.last_updated_at * 1000, ...(Number.isFinite(row.usd_24h_change) && { ch24: row.usd_24h_change! }) };
}
export async function marketQuotes() {
  const rows = await prices();
  return Object.fromEntries(Object.entries(coinIds).flatMap(([sym, id]) => {
    const mark = quote(rows[id]);
    return mark ? [[sym, { ...mark, id }]] : [];
  }));
}

type Featured = { id: string; symbol: string; name: string; thumb?: string };
const recent = new Map<string, { coin: Featured; at: number }>();
export async function featuredCoins() {
  const list = await get<{ coins: { item: Featured }[] }>('rest', '/search/trending', (t) => t.trending);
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
  const quotes = ids.length ? await prices() : {};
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
    get<{ data: PoolRow[] }>('onchain', network + '/new_pools', (t) => t.pools),
    get<{ data: PoolRow[] }>('onchain', network + '/pools', (t) => t.pools),
  ]);
  const source = planOf().onchainSource;
  if (!Array.isArray(latest.data) || !Array.isArray(top.data)) throw new HttpError(502, `${source} returned unreadable Solana pools.`);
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
  return { fresh: [...fresh.values()], top: leaders.slice(0, 3), source };
}
export async function poolCandles(address: string) {
  if (!poolAddress.test(address)) throw new HttpError(400, 'Invalid Solana pool address.');
  if ((knownPools.get(address) ?? 0) < Date.now()) await solanaPools();
  if ((knownPools.get(address) ?? 0) < Date.now()) throw new HttpError(404, 'Pick a current Solana meme pool.');
  const path = network + '/pools/' + address + '/ohlcv/minute?aggregate=1&limit=30&currency=usd&token=base&include_empty_intervals=false';
  const raw = await get<{ data: { attributes: { ohlcv_list: number[][] } } }>('onchain', path, (t) => t.candles);
  const rows = raw.data?.attributes?.ohlcv_list;
  if (!Array.isArray(rows)) throw new HttpError(502, `${planOf().onchainSource} returned unreadable OHLCV.`);
  const now = Date.now();
  return rows.filter(([t,o,h,l,c,v]) => [t,o,h,l,c,v].every(positive) && t % 60 === 0 && (t + 60) * 1000 <= now)
    .map(([t,o,h,l,c,v]) => ({ t: t * 1000, o,h,l,c,v })).sort((a,b) => a.t - b.t);
}

export function geckoRoute(parts: string[]) {
  const [resource, address] = parts;
  if (parts.length === 1 && resource === 'quotes') return marketQuotes();
  if (parts.length === 1 && resource === 'featured') return featuredCoins();
  if (parts.length === 1 && resource === 'pools') return solanaPools();
  if (parts.length === 1 && resource === 'status') return status();
  if (parts.length === 2 && resource === 'candles') return poolCandles(address);
  throw new HttpError(404, 'Unknown CoinGecko game resource.');
}
