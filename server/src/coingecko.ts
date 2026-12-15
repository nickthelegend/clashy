// The client can request game resources, never a caller-supplied upstream URL.
// The plan comes from the environment: COINGECKO_API_KEY with COINGECKO_PLAN=pro (Analyst and up, the default when a key
// is set) or demo, or no key at all (CoinGecko's keyless public API). Keyless, the Solana pool data comes from the public
// GeckoTerminal API, CoinGecko's own on-chain product, because api.coingecko.com refuses its onchain routes without a key.
import { HttpError } from './auth.ts';
import { coinIds } from './gecko-markets.ts';
import { offensiveName } from './names.ts';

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
      // only a refusal points at the key: a 404 on a token minted minutes ago means CoinGecko hasn't indexed it yet
      if (response.status === 404) throw new HttpError(404, `${label} has no record of it yet. Tokens launched minutes ago can take a while to appear.`);
      const hint = response.status !== 401 && response.status !== 403 ? '' : config.plan === 'public' ? ' The keyless public API refused it; set COINGECKO_API_KEY.' : ` Check the server's ${config.plan === 'pro' ? 'Pro' : 'Demo'} key.`;
      throw new HttpError(502, `${label} returned HTTP ${response.status}.${hint}`);
    }
    let value: T;
    try { value = await response.json(); } catch (e) {
      // a body cut off by the timeout, or an HTML page in place of JSON: keep the last good answer like a rate limit does
      const last = kept();
      if (last !== undefined) return last;
      const slow = (e as Error)?.name === 'TimeoutError' || (e as Error)?.name === 'AbortError';
      throw new HttpError(502, slow ? `${label} took longer than 10 s to answer. Retry in a moment.` : `${label} returned unreadable data.`);
    }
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

type Featured = { id: string; symbol: string; name: string; thumb?: string; small?: string; large?: string };
const recent = new Map<string, { coin: Featured; at: number }>();
export async function featuredCoins() {
  const list = await get<{ coins: { item: Featured }[] }>('rest', '/search/trending', (t) => t.trending);
  if (!Array.isArray(list.coins)) throw new HttpError(502, 'CoinGecko returned an unreadable trending list.');
  const current = new Set<string>();
  const now = Date.now();
  for (const { item } of list.coins) {
    if (!item?.id || !item.symbol || !item.name || offensiveName(item.name) || offensiveName(item.symbol)) continue;
    current.add(item.id);
    // CoinGecko's thumb is 25 px: the game cards show the logo at 44 px, so prefer the large one
    recent.set(item.id, { coin: { id: item.id, name: item.name, symbol: item.symbol, thumb: item.large ?? item.small ?? item.thumb }, at: now });
  }
  // Keep quoting the previous lineup long enough for an open race to settle.
  for (const [id, row] of recent) if (now - row.at > 600_000) recent.delete(id);
  const ids = [...new Set([...current, ...recent.keys()])];
  const quotes = ids.length ? await prices() : {};
  return ids.map((id) => ({ ...recent.get(id)!.coin, featured: current.has(id), quote: quote(quotes[id]) }));
}

type Window = 'm5' | 'h1' | 'h24';
type PoolRow = {
  attributes: { address: string; name: string; pool_created_at: string; reserve_in_usd?: string | null;
    volume_usd?: Partial<Record<Window, string | null>>; transactions?: Partial<Record<Window, { buys?: number; sells?: number; buyers?: number; sellers?: number }>> };
  relationships: { dex: { data: { id: string } }; base_token: { data: { id: string } } };
};
const knownPools = new Map<string, number>();
/** The last row each listed pool came with: its volume and trade counts feed the rug check without another call. */
const poolStats = new Map<string, PoolRow['attributes']>();
const poolAddress = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** Trending pools the whale feed listed: Whale Call shows their rug check too (kept 10 minutes, like knownPools). */
const whalePools = new Map<string, { until: number; pool: ReturnType<typeof pool> }>();
function pool(row: PoolRow) {
  const a = row.attributes;
  const dex = row.relationships.dex.data.id;
  const mint = row.relationships.base_token.data.id.replace(/^solana_/, '');
  const h1 = a.transactions?.h1;
  return { address: a.address, name: a.name, createdAt: Date.parse(a.pool_created_at), dex, mint,
    liquidity: a.reserve_in_usd && Number.isFinite(Number(a.reserve_in_usd)) ? Number(a.reserve_in_usd) : null,
    // trades in the last hour, as CoinGecko counts them: Pick the Pump deals the busiest fresh pools
    trades1h: h1 ? Math.max(0, h1.buys ?? 0) + Math.max(0, h1.sells ?? 0) : null };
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
  for (const row of [...top.data, ...latest.data]) if (row?.attributes?.address) poolStats.set(row.attributes.address, row.attributes);
  for (const p of [...leaders, ...latest.data.map(pool)]) {
    if (poolAddress.test(p.address) && poolAddress.test(p.mint) && p.createdAt <= now && now - p.createdAt < day && !offensiveName(p.name)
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
  return candlesOf(address);
}
/** Closed one-minute candles of any Solana pool (the last 30 minutes). Not routed: the leaderboard calls it only for a
 *  pool named in a call the player committed on Solana. */
export async function candlesOf(address: string) {
  if (!poolAddress.test(address)) throw new HttpError(400, 'Invalid Solana pool address.');
  const path = network + '/pools/' + address + '/ohlcv/minute?aggregate=1&limit=30&currency=usd&token=base&include_empty_intervals=false';
  const raw = await get<{ data: { attributes: { ohlcv_list: number[][] } } }>('onchain', path, (t) => t.candles);
  const rows = raw.data?.attributes?.ohlcv_list;
  if (!Array.isArray(rows)) throw new HttpError(502, `${planOf().onchainSource} returned unreadable OHLCV.`);
  const now = Date.now();
  return rows.filter(([t,o,h,l,c,v]) => [t,o,h,l,c,v].every(positive) && t % 60 === 0 && (t + 60) * 1000 <= now)
    .map(([t,o,h,l,c,v]) => ({ t: t * 1000, o,h,l,c,v })).sort((a,b) => a.t - b.t);
}

// Rug check: a plain green / amber / red read of a fresh pool before a player picks it. The token's mint and freeze
// authority come from its mint account on Solana itself (CoinGecko's token info when Solana can't be reached); holder
// concentration, developer holding, honeypot flag and launchpad state from CoinGecko's onchain token info; liquidity,
// trading and volume from the pool row CoinGecko listed it with.
export type Level = 'ok' | 'warn' | 'bad' | 'unknown';
export type Signal = { key: string; label: string; level: Level; value: string; source: string };
export type Check = { pool: string; mint: string; grade: 'green' | 'amber' | 'red'; signals: Signal[]; checkedAt: number };
type TokenInfo = { mint_authority?: string | null; freeze_authority?: string | null; is_honeypot?: string | null;
  developer_holding_percentage?: string | null; holders?: { count?: number | null; distribution_percentage?: { top_10?: string | number | null } | null };
  launchpad_details?: { graduation_percentage?: number | null; completed?: boolean | null } | null };
export type MintAuthorities = { mint: string | null; freeze: string | null };

const num = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const usd = (n: number) => '$' + (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : n.toFixed(0));
const pct = (n: number) => (n < 10 ? n.toFixed(1) : n.toFixed(0)) + '%';
const solana = 'Solana mint account';

/** Grades one pool from what Solana and CoinGecko report. Pure: every input is a real reading passed in. */
export function gradePool(input: { pool: string; mint: string; createdAt: number; stats?: PoolRow['attributes']; info?: TokenInfo | null; onchain?: MintAuthorities | null; source: string; now?: number }): Check {
  const { stats, info, onchain, source } = input;
  const now = input.now ?? Date.now();
  const s: Signal[] = [];
  const authority = (key: 'mint' | 'freeze', label: string, bad: string) => {
    if (onchain) return s.push(onchain[key] ? { key, label, level: 'bad', value: bad, source: solana } : { key, label, level: 'ok', value: 'Revoked', source: solana });
    const v = info?.[key === 'mint' ? 'mint_authority' : 'freeze_authority'];
    s.push(v === 'no' ? { key, label, level: 'ok', value: 'Revoked', source } : v === 'yes' ? { key, label, level: 'bad', value: bad, source } : { key, label, level: 'unknown', value: 'Not reported', source });
  };
  authority('mint', 'Mint authority', 'Can mint more');
  authority('freeze', 'Freeze authority', 'Can freeze wallets');
  const liq = num(stats?.reserve_in_usd);
  s.push(liq === null ? { key: 'liquidity', label: 'Liquidity', level: 'warn', value: 'Not reported', source }
    : { key: 'liquidity', label: 'Liquidity', level: liq < 5_000 ? 'bad' : liq < 25_000 ? 'warn' : 'ok', value: usd(liq), source });
  const ageMin = Math.max(0, (now - input.createdAt) / 60_000);
  s.push({ key: 'age', label: 'Pool age', level: ageMin < 30 ? 'warn' : 'ok', value: ageMin < 60 ? `${Math.floor(ageMin)} min` : `${Math.floor(ageMin / 60)} h`, source });
  const tx = stats?.transactions?.h1;
  const traders = tx ? Math.max(tx.buyers ?? 0, 0) + Math.max(tx.sellers ?? 0, 0) : null;
  if (tx) s.push({ key: 'traders', label: 'Traders, last hour', level: (traders ?? 0) < 10 ? 'warn' : 'ok', value: `${tx.buyers ?? 0} buyers · ${tx.sellers ?? 0} sellers`, source });
  const vol = num(stats?.volume_usd?.h1);
  if (vol !== null && liq) {
    const churn = vol / liq;
    s.push({ key: 'churn', label: 'Volume ÷ liquidity, 1 h', level: churn > 20 ? 'warn' : 'ok', value: `${churn.toFixed(churn < 10 ? 1 : 0)}×`, source });
  }
  const top10 = num(info?.holders?.distribution_percentage?.top_10);
  s.push(top10 === null ? { key: 'holders', label: 'Top 10 holders', level: 'unknown', value: 'Not reported yet', source }
    : { key: 'holders', label: 'Top 10 holders', level: top10 > 50 ? 'bad' : top10 > 30 ? 'warn' : 'ok', value: pct(top10), source });
  const dev = num(info?.developer_holding_percentage);
  if (dev !== null) s.push({ key: 'dev', label: 'Developer holds', level: dev > 20 ? 'bad' : dev > 5 ? 'warn' : 'ok', value: pct(dev), source });
  if (info?.is_honeypot === 'yes') s.push({ key: 'honeypot', label: 'Honeypot', level: 'bad', value: 'Flagged: sells may fail', source });
  const grad = num(info?.launchpad_details?.graduation_percentage);
  if (info?.launchpad_details?.completed) s.push({ key: 'launchpad', label: 'Launchpad', level: 'ok', value: 'Graduated', source });
  else if (grad !== null) s.push({ key: 'launchpad', label: 'Launchpad', level: 'warn', value: `Bonding curve ${pct(grad)}`, source });
  const grade = s.some((x) => x.level === 'bad') ? 'red' : s.some((x) => x.level === 'warn' || x.level === 'unknown') ? 'amber' : 'green';
  return { pool: input.pool, mint: input.mint, grade, signals: s, checkedAt: now };
}

const MINT_RPC = () => (process.env.CLASHY_MAINNET_READ_RPC || 'https://api.mainnet-beta.solana.com');
const mintCache = new Map<string, { until: number; value: MintAuthorities }>();
/** The SPL mint account on Solana mainnet: who may still mint or freeze. Null when Solana can't be read. */
export async function mintAuthorities(mint: string): Promise<MintAuthorities | null> {
  const hit = mintCache.get(mint);
  if (hit && hit.until > Date.now()) return hit.value;
  try {
    const r = await fetch(MINT_RPC(), { method: 'POST', headers: { 'content-type': 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(8_000),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [mint, { encoding: 'jsonParsed', commitment: 'confirmed' }] }) });
    if (!r.ok) return null;
    const info = (await r.json())?.result?.value?.data?.parsed;
    if (info?.type !== 'mint') return null;
    const value = { mint: info.info.mintAuthority ?? null, freeze: info.info.freezeAuthority ?? null };
    mintCache.set(mint, { until: Date.now() + 600_000, value });
    return value;
  } catch { return null; }
}

/** One pool's rug check. Only a pool this proxy listed can be checked, so the endpoint can't be pointed elsewhere. */
export async function poolCheck(address: string): Promise<Check> {
  if (!poolAddress.test(address)) throw new HttpError(400, 'Invalid Solana pool address.');
  if ((knownPools.get(address) ?? 0) < Date.now() || !poolStats.has(address)) await solanaPools();
  const stats = poolStats.get(address);
  if ((knownPools.get(address) ?? 0) < Date.now() || !stats) throw new HttpError(404, 'Pick a current Solana meme pool.');
  const w = whalePools.get(address);
  const p = (await solanaPools()).fresh.find((x) => x.address === address) ?? (w && w.until >= Date.now() && poolAddress.test(w.pool.mint) ? w.pool : undefined);
  if (!p) throw new HttpError(404, 'Rug check covers the fresh pools and the whale feed\'s pools only.');
  const config = planOf();
  // CoinGecko's keyless API has no token info; GeckoTerminal's public API serves the same record.
  const path = network + '/tokens/' + p.mint + '/info';
  const [info, onchain] = await Promise.all([
    get<{ data?: { attributes?: TokenInfo } }>('onchain', path, () => 600_000).then((j) => j.data?.attributes ?? null)
      // a token minted minutes ago may not be indexed yet: grade it on Solana's reading and the pool row (unreported → amber)
      .catch((e: unknown) => { if (e instanceof HttpError && e.status === 404) return null; throw e; }),
    mintAuthorities(p.mint),
  ]);
  return gradePool({ pool: address, mint: p.mint, createdAt: p.createdAt, stats, info, onchain, source: config.onchainSource });
}

// ── Category Wars: CoinGecko's own categories as narratives ─────────────────────────────────────────────────────────
// Each narrative is a basket of its biggest coins by market cap (CoinGecko's /coins/markets for that category), weighted
// by market cap when the round starts. Stablecoins and wrapped or staked copies are left out so a basket moves like its
// narrative. One /simple/price read quotes every basket coin with CoinGecko's own last_updated_at.
export const NARRATIVES = [
  { id: 'ai-agents', label: 'AI agents' }, { id: 'solana-meme-coins', label: 'Solana memes' }, { id: 'depin', label: 'DePIN' },
  { id: 'gaming', label: 'Gaming' }, { id: 'decentralized-finance-defi', label: 'DeFi' }, { id: 'layer-1', label: 'Layer 1s' },
  { id: 'pump-fun', label: 'pump.fun' },
] as const;
export const BASKET = 8;
type MarketRow = { id: string; symbol: string; name: string; image?: string; market_cap?: number | null; current_price?: number | null };
type CategoryRow = { id: string; name: string; market_cap?: number | null; market_cap_change_24h?: number | null; updated_at?: string };
const notNarrative = (c: MarketRow) => /wrapped|staked|bridged|tether|usd-coin|stablecoin/.test(c.id) || /usd|eur/i.test(c.symbol)
  || /^(wrapped|staked|bridged)\b/i.test(c.name) || (positive(c.current_price) && Math.abs(c.current_price - 1) < 0.02);
/** The basket for one category: its biggest coins by market cap, cleaned. Pure, so it is tested without the network. */
export function basketOf(rows: MarketRow[]) {
  const coins = rows.filter((c) => c?.id && c.symbol && c.name && positive(c.market_cap) && !notNarrative(c) && !offensiveName(c.name) && !offensiveName(c.symbol)).slice(0, BASKET);
  const total = coins.reduce((a, c) => a + c.market_cap!, 0);
  return coins.map((c) => ({ id: c.id, symbol: c.symbol.toUpperCase(), name: c.name, thumb: c.image, weight: c.market_cap! / total }));
}
export async function narratives() {
  const [cats, ...markets] = await Promise.all([
    get<CategoryRow[]>('rest', '/coins/categories', () => 600_000),
    ...NARRATIVES.map((n) => get<MarketRow[]>('rest', '/coins/markets?' + new URLSearchParams({ vs_currency: 'usd', category: n.id, order: 'market_cap_desc', per_page: '15', page: '1' }), () => 1_800_000)),
  ]);
  if (!Array.isArray(cats) || markets.some((m) => !Array.isArray(m))) throw new HttpError(502, 'CoinGecko returned unreadable categories.');
  const baskets = NARRATIVES.map((n, i) => ({ ...n, coins: basketOf(markets[i]!) }));
  const ids = [...new Set(baskets.flatMap((b) => b.coins.map((c) => c.id)))].sort();
  const query = new URLSearchParams({ ids: ids.join(','), vs_currencies: 'usd', include_last_updated_at: 'true' });
  const quotes = ids.length ? await get<Record<string, Price>>('rest', '/simple/price?' + query, (t) => t.prices) : {};
  return { source: 'CoinGecko' as const, narratives: baskets.filter((b) => b.coins.length >= 3).map((b) => {
    const cat = cats.find((c) => c.id === b.id);
    return { id: b.id, label: b.label, name: cat?.name ?? b.label, marketCap: num(cat?.market_cap), change24h: num(cat?.market_cap_change_24h),
      coins: b.coins.map((c) => ({ ...c, quote: quote(quotes[c.id]) })) };
  }) };
}

// ── Whale Call: big trades on Solana's trending pools ───────────────────────────────────────────────────────────────
// CoinGecko's trending Solana pools (last 5 minutes), then each one's trades of at least WHALE_USD. A whale's pool is
// registered like a fresh pool, so its closed one-minute candles can settle the round.
export const WHALE_USD = 1_000;
const WHALE_WINDOW = 10 * 60_000;
type TradeRow = { attributes: { tx_hash: string; tx_from_address: string; kind: string; volume_in_usd: string; block_timestamp: string; is_anomalous?: boolean } };
export type Whale = { pool: string; name: string; dex: string; liquidity: number | null; kind: 'buy' | 'sell'; usd: number; tx: string; wallet: string; at: number };
/** Big, recent, ordinary trades only. Pure: the rows are what CoinGecko returned. */
export function whalesOf(p: { address: string; name: string; dex: string; liquidity: number | null }, rows: TradeRow[], now = Date.now()): Whale[] {
  return rows.flatMap((r) => {
    const a = r?.attributes;
    const usd = Number(a?.volume_in_usd), at = Date.parse(a?.block_timestamp ?? '');
    if (!a || a.is_anomalous || (a.kind !== 'buy' && a.kind !== 'sell') || !(usd >= WHALE_USD) || !Number.isFinite(at) || at > now || now - at > WHALE_WINDOW
        || !/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(a.tx_hash) || !poolAddress.test(a.tx_from_address)) return [];
    return [{ pool: p.address, name: p.name, dex: p.dex, liquidity: p.liquidity, kind: a.kind, usd, tx: a.tx_hash, wallet: a.tx_from_address, at }];
  });
}
export async function whaleTrades() {
  const trending = await get<{ data: PoolRow[] }>('onchain', network + '/trending_pools?duration=5m', (t) => t.pools);
  const source = planOf().onchainSource;
  if (!Array.isArray(trending.data)) throw new HttpError(502, `${source} returned unreadable trending pools.`);
  const now = Date.now();
  for (const row of trending.data) if (row?.attributes?.address) poolStats.set(row.attributes.address, row.attributes);
  for (const [a, v] of whalePools) if (v.until < now) whalePools.delete(a);
  const pools = trending.data.map(pool).filter((p) => poolAddress.test(p.address) && !offensiveName(p.name) && (p.liquidity ?? 0) >= 10_000).slice(0, 6);
  const lists = await Promise.allSettled(pools.map((p) =>
    get<{ data: TradeRow[] }>('onchain', network + '/pools/' + p.address + '/trades?trade_volume_in_usd_greater_than=' + WHALE_USD, (t) => t.candles)));
  const whales = pools.flatMap((p, i) => {
    const r = lists[i]!;
    if (r.status !== 'fulfilled' || !Array.isArray(r.value.data)) return [];
    knownPools.set(p.address, now + 600_000);
    whalePools.set(p.address, { until: now + 600_000, pool: p });
    return whalesOf(p, r.value.data, now);
  }).sort((a, b) => b.at - a.at).slice(0, 12);
  return { whales, pools: pools.length, minUsd: WHALE_USD, source };
}

// ── Survive Ten: a fresh token's holder count, from CoinGecko's holders chart ───────────────────────────────────────
export async function poolHolders(address: string) {
  if (!poolAddress.test(address)) throw new HttpError(400, 'Invalid Solana pool address.');
  const p = (await solanaPools()).fresh.find((x) => x.address === address);
  if (!p) throw new HttpError(404, 'Holder counts cover the fresh pools only.');
  const raw = await get<{ data?: { attributes?: { token_holders_list?: [string, number][] } } }>('onchain', network + '/tokens/' + p.mint + '/holders_chart', () => 300_000)
    .catch((e: unknown) => { if (e instanceof HttpError && e.status === 404) return null; throw e; });
  const points = (raw?.data?.attributes?.token_holders_list ?? []).flatMap(([t, n]) => (Number.isFinite(Date.parse(t)) && Number.isFinite(n) && n >= 0 ? [{ t: Date.parse(t), n }] : []));
  return { mint: p.mint, points: points.sort((a, b) => a.t - b.t).slice(-48), source: planOf().onchainSource };
}

export function geckoRoute(parts: string[]) {
  const [resource, address] = parts;
  if (parts.length === 1 && resource === 'quotes') return marketQuotes();
  if (parts.length === 1 && resource === 'featured') return featuredCoins();
  if (parts.length === 1 && resource === 'pools') return solanaPools();
  if (parts.length === 1 && resource === 'status') return status();
  if (parts.length === 1 && resource === 'narratives') return narratives();
  if (parts.length === 1 && resource === 'whales') return whaleTrades();
  if (parts.length === 2 && resource === 'holders') return poolHolders(address);
  if (parts.length === 2 && resource === 'candles') return poolCandles(address);
  if (parts.length === 2 && resource === 'check') return poolCheck(address);
  throw new HttpError(404, 'Unknown CoinGecko game resource.');
}
