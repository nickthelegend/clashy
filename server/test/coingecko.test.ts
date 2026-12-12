// Live contract checks hit the same proxy handlers as Expo, on whichever plan the environment selects: Pro or Demo with
// COINGECKO_API_KEY (+ COINGECKO_PLAN), or keyless (CoinGecko public API + GeckoTerminal). No credentials are logged.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GeckoLimit, gradePool, mintAuthorities, poolCheck as checkRaw, featuredCoins as featuredRaw, marketQuotes as quotesRaw, planOf, poolCandles as candlesRaw, solanaPools as poolsRaw, status } from '../src/coingecko.ts';
import { coinIds } from '../src/gecko-markets.ts';

const configured = (() => { try { return planOf(); } catch (e) { return (e as Error).message; } })();
const live = { skip: typeof configured === 'string' ? configured : false };
const plan = typeof configured === 'string' ? 'unconfigured' : configured.plan;
// The keyless plan shares CoinGecko's per-IP public limits: a 429 is waited out once, as its Retry-After asks, then fails.
const patient = <A extends unknown[], T>(read: (...a: A) => Promise<T>) => async (...a: A): Promise<T> => {
  try { return await read(...a); } catch (e) {
    if (!(e instanceof GeckoLimit) || e.seconds > 90) throw e;
    await new Promise((r) => setTimeout(r, e.seconds * 1000 + 1000));
    return read(...a);
  }
};
const marketQuotes = patient(quotesRaw), featuredCoins = patient(featuredRaw), solanaPools = patient(poolsRaw), poolCandles = patient(candlesRaw), poolCheck = patient(checkRaw);

test('the plan comes from COINGECKO_API_KEY and COINGECKO_PLAN', () => {
  const k = 'test-value';
  const pro = planOf({ COINGECKO_API_KEY: k, COINGECKO_PLAN: 'pro' });
  assert.equal(pro.rest.base, 'https://pro-api.coingecko.com/api/v3');
  assert.deepEqual(pro.rest.header, { 'x-cg-pro-api-key': k });
  assert.equal(pro.onchain.base, 'https://pro-api.coingecko.com/api/v3/onchain');
  assert.equal(planOf({ COINGECKO_API_KEY: k }).plan, 'pro', 'a key without a plan keeps the Analyst default');
  const demo = planOf({ COINGECKO_API_KEY: k, COINGECKO_PLAN: 'demo' });
  assert.equal(demo.rest.base, 'https://api.coingecko.com/api/v3');
  assert.deepEqual(demo.rest.header, { 'x-cg-demo-api-key': k });
  assert.equal(demo.onchain.base, 'https://api.coingecko.com/api/v3/onchain');
  const open = planOf({});
  assert.equal(open.plan, 'public');
  assert.equal(open.rest.header, undefined, 'keyless sends no key header');
  assert.equal(open.onchain.base, 'https://api.geckoterminal.com/api/v2');
  assert.equal(open.onchainSource, 'GeckoTerminal by CoinGecko');
  assert.ok(open.ttl.prices >= 45_000 && open.ttl.candles >= 20_000, 'keyless reads are cached longer');
  assert.throws(() => planOf({ COINGECKO_PLAN: 'demo' }), /Setup required: COINGECKO_API_KEY for COINGECKO_PLAN=demo/);
  assert.throws(() => planOf({ COINGECKO_PLAN: 'pro' }), /Setup required: COINGECKO_API_KEY for COINGECKO_PLAN=pro/);
  assert.throws(() => planOf({ COINGECKO_API_KEY: k, COINGECKO_PLAN: 'analyst' }), /COINGECKO_PLAN must be pro, demo or public/);
});

test(`CoinGecko supplies USD quotes and source times for every game coin and xStock (${plan})`, live, async () => {
  const prices = await marketQuotes();
  for (const [sym, id] of Object.entries(coinIds)) {
    const q = prices[sym];
    assert.ok(q, 'No CoinGecko quote for ' + id);
    assert.equal(q.id, id);
    assert.ok(q.p > 0 && q.t > 0 && q.t <= Date.now());
  }
});

test(`trending entrants have distinct CoinGecko IDs and at least two live quotes (${plan})`, live, async () => {
  const list = (await featuredCoins()).filter((coin) => coin.featured);
  assert.equal(new Set(list.map((coin) => coin.id)).size, list.length);
  assert.ok(list.every((coin) => coin.name && coin.symbol));
  assert.ok(list.filter((coin) => coin.quote && Date.now() - coin.quote.t < 90_000).length >= 2);
});

test(`repeat reads inside the cache window cost no upstream call (${plan})`, live, async () => {
  const host = status().rest;
  const before = status().counts[host]!;
  await marketQuotes();
  await Promise.all([marketQuotes(), featuredCoins(), marketQuotes()]);
  const after = status().counts[host]!;
  assert.equal(after.upstream, before.upstream, 'served from the cache');
  assert.ok(after.cached >= before.cached + 4);
});

test(`Solana discovery and OHLCV return eligible pools and closed traded candles (${plan})`, live, async () => {
  const { fresh, top, source } = await solanaPools();
  assert.equal(source, planOf().onchainSource);
  assert.ok(top.length, 'Solana top pools unavailable');
  for (const p of fresh) {
    assert.ok(Date.now() - p.createdAt < 86_400_000 && p.createdAt <= Date.now());
    assert.ok(p.dex === 'pump-fun' || p.mint.endsWith('pump'));
  }
  // Fresh launches can legitimately have no completed minute. An active top pool checks the same candle endpoint.
  if (fresh.length) await poolCandles(fresh[0].address);
  const bars = await poolCandles(top[0].address);
  assert.ok(bars.length, 'No completed traded minute for the leading pool');
  for (const [i, bar] of bars.entries()) {
    assert.ok(bar.t + 60_000 <= Date.now() && bar.v > 0);
    assert.ok(bar.l <= Math.min(bar.o, bar.c) && bar.h >= Math.max(bar.o, bar.c));
    if (i) assert.ok(bars[i - 1].t < bar.t);
  }
  const counts = status().counts[status().onchain]!;
  console.log(`# ${plan}: ${status().onchain} upstream ${counts.upstream}, cached ${counts.cached}, limited ${counts.limited}`);
});

test('the rug check grades red on a live authority, amber on thin or unreported data, green when every reading is clean', () => {
  const base = { pool: 'P', mint: 'M', createdAt: Date.now() - 5 * 3_600_000, source: 'CoinGecko' };
  const clean = { reserve_in_usd: '80000', volume_usd: { h1: '40000' }, transactions: { h1: { buyers: 300, sellers: 200 } } } as never;
  const info = { holders: { distribution_percentage: { top_10: '18' } }, developer_holding_percentage: '0.0', launchpad_details: { completed: true } };
  assert.equal(gradePool({ ...base, stats: clean, info, onchain: { mint: null, freeze: null } }).grade, 'green');
  const minting = gradePool({ ...base, stats: clean, info, onchain: { mint: 'Auth1111', freeze: null } });
  assert.equal(minting.grade, 'red');
  assert.deepEqual(minting.signals.find((x) => x.key === 'mint'), { key: 'mint', label: 'Mint authority', level: 'bad', value: 'Can mint more', source: 'Solana mint account' });
  assert.equal(gradePool({ ...base, stats: clean, info: { ...info, holders: { distribution_percentage: { top_10: '62' } } }, onchain: { mint: null, freeze: null } }).grade, 'red');
  assert.equal(gradePool({ ...base, stats: clean, info: { ...info, is_honeypot: 'yes' }, onchain: { mint: null, freeze: null } }).grade, 'red');
  const fresh = gradePool({ ...base, stats: clean, info: { holders: { distribution_percentage: null } }, onchain: { mint: null, freeze: null } });
  assert.equal(fresh.grade, 'amber', 'holders not reported yet is not a clean bill');
  // Solana unreachable: the authorities fall back to CoinGecko's token info and say so
  const fallback = gradePool({ ...base, stats: clean, info: { ...info, mint_authority: 'no', freeze_authority: 'yes' }, onchain: null });
  assert.equal(fallback.signals.find((x) => x.key === 'freeze')?.source, 'CoinGecko');
  assert.equal(fallback.grade, 'red');
  assert.equal(gradePool({ ...base, stats: { ...clean, reserve_in_usd: '3000' } as never, info, onchain: { mint: null, freeze: null } }).grade, 'red');
});

test('a real Solana mint account reads its mint and freeze authority (USDC keeps both)', async () => {
  const usdc = await mintAuthorities('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
  if (!usdc) return assert.fail('Solana mainnet RPC unreachable (set CLASHY_MAINNET_READ_RPC)');
  assert.ok(usdc.mint && usdc.freeze, 'USDC is a managed mint: both authorities are set');
});

test(`the rug check grades a live fresh pool from Solana and CoinGecko readings (${plan})`, live, async () => {
  const { fresh } = await solanaPools();
  if (!fresh.length) return;
  const check = await poolCheck(fresh[0].address);
  assert.equal(check.pool, fresh[0].address);
  assert.ok(['green', 'amber', 'red'].includes(check.grade));
  for (const key of ['mint', 'freeze', 'liquidity', 'age', 'holders']) assert.ok(check.signals.some((x) => x.key === key), 'missing ' + key);
  await assert.rejects(poolCheck('So11111111111111111111111111111111111111112'), /current Solana meme pool|fresh pools only/);
});

// ── Dec 12: Category War baskets, Whale Call trades, holder counts ─────────────────────────────────────────────────
test('a narrative basket keeps the biggest real coins and leaves out stablecoins and wrapped copies', async () => {
  const { basketOf, BASKET } = await import('../src/coingecko.ts');
  const row = (id: string, symbol: string, name: string, market_cap: number, current_price = 5) => ({ id, symbol, name, market_cap, current_price });
  const coins = basketOf([row('tether', 'usdt', 'Tether', 9e10, 1), row('fetch-ai', 'fet', 'Fetch.ai', 3e9), row('wrapped-bitcoin', 'wbtc', 'Wrapped Bitcoin', 8e9),
    row('stasis-eurs', 'eurs', 'STASIS EURO', 1e8, 1.17), row('virtual-protocol', 'virtual', 'Virtuals', 1e9), row('zero', 'zero', 'Zero', 0)]);
  assert.deepEqual(coins.map((c) => c.id), ['fetch-ai', 'virtual-protocol']);
  assert.equal(coins[0]!.symbol, 'FET');
  assert.ok(Math.abs(coins.reduce((a, c) => a + c.weight, 0) - 1) < 1e-12 && Math.abs(coins[0]!.weight - 0.75) < 1e-12);
  assert.equal(basketOf(Array.from({ length: 20 }, (_, i) => row('c' + i, 'c' + i, 'Coin ' + i, 1e9 - i))).length, BASKET);
});

test('whale trades are big, recent, ordinary buys or sells with a real transaction', async () => {
  const { whalesOf, WHALE_USD } = await import('../src/coingecko.ts');
  const now = Date.parse('2026-12-12T05:10:00Z');
  const pool = { address: 'HBrSbaiVC3aMwbMLgz3HgjfmA2oftSoPShweqY1Bfq6M', name: 'MERKLE / SOL', dex: 'raydium', liquidity: 24_645 };
  const tx = '4x4QborVdi3imPxww6Qt7QoyDA9Dnpyb1LNLk7FDfmCR8EEsJBWbYDqFA5wPrVe4CYtqiPiHtFvoHNdp4gL2k6Bo';
  const t = (over: Record<string, unknown>) => ({ attributes: { tx_hash: tx, tx_from_address: 'FHpcNSe6tb2n15bAdq4BkeYWGyZKFD7yLYrH92ng7wCT', kind: 'buy', volume_in_usd: '1250.5', block_timestamp: '2026-12-12T05:06:05Z', ...over } });
  const out = whalesOf(pool, [t({}), t({ volume_in_usd: String(WHALE_USD - 1) }), t({ block_timestamp: '2026-12-12T04:50:00Z' }), t({ is_anomalous: true }),
    t({ kind: 'add' }), t({ tx_hash: 'short' }), t({ block_timestamp: '2026-12-12T05:11:00Z' }), t({ kind: 'sell', volume_in_usd: '5000' })], now);
  assert.deepEqual(out.map((w) => [w.kind, w.usd]), [['buy', 1250.5], ['sell', 5000]]);
  assert.equal(out[0]!.at, Date.parse('2026-12-12T05:06:05Z'));
  assert.equal(out[0]!.pool, pool.address);
});

test(`Category War narratives come from CoinGecko categories with live basket quotes (${plan})`, live, async () => {
  const { narratives } = await import('../src/coingecko.ts');
  const { narratives: list } = await narratives();
  assert.ok(list.length >= 4, 'at least four narratives have a basket');
  for (const n of list) {
    assert.ok(n.coins.length >= 3 && n.name);
    assert.ok(Math.abs(n.coins.reduce((a, c) => a + c.weight, 0) - 1) < 1e-9);
    assert.ok(n.coins.filter((c) => c.quote && Date.now() - c.quote.t < 300_000).length >= 3, `${n.id} has at least three recent quotes`);
  }
});

test(`Whale Call reads trending Solana pools and registers their candles (${plan})`, live, async () => {
  const { whaleTrades, poolCandles } = await import('../src/coingecko.ts');
  const r = await whaleTrades();
  assert.ok(r.pools > 0, 'CoinGecko lists trending Solana pools');
  for (const w of r.whales) assert.ok(w.usd >= r.minUsd && Date.now() - w.at <= 600_000 && (w.kind === 'buy' || w.kind === 'sell'));
  if (r.whales[0]) assert.ok(Array.isArray(await poolCandles(r.whales[0].pool)), 'a whale pool is readable for settling');
});
