// Live contract checks hit the same proxy handlers as Expo, on whichever plan the environment selects: Pro or Demo with
// COINGECKO_API_KEY (+ COINGECKO_PLAN), or keyless (CoinGecko public API + GeckoTerminal). No credentials are logged.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GeckoLimit, featuredCoins as featuredRaw, marketQuotes as quotesRaw, planOf, poolCandles as candlesRaw, solanaPools as poolsRaw, status } from '../src/coingecko.ts';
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
const marketQuotes = patient(quotesRaw), featuredCoins = patient(featuredRaw), solanaPools = patient(poolsRaw), poolCandles = patient(candlesRaw);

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
