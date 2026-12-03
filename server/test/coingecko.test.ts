// Live contract checks hit the same proxy handlers as Expo. No credentials are logged.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { featuredCoins, marketQuotes, poolCandles, setup, solanaPools } from '../src/coingecko.ts';
import { coinIds } from '../src/gecko-markets.ts';

const live = { skip: process.env.COINGECKO_API_KEY ? false : setup };

test('CoinGecko supplies USD quotes and source times for every game coin and xStock', live, async () => {
  const prices = await marketQuotes();
  for (const [sym, id] of Object.entries(coinIds)) {
    const q = prices[sym];
    assert.ok(q, 'No CoinGecko quote for ' + id);
    assert.equal(q.id, id);
    assert.ok(q.p > 0 && q.t > 0 && q.t <= Date.now());
  }
});

test('trending entrants have distinct CoinGecko IDs and at least two live quotes', live, async () => {
  const list = (await featuredCoins()).filter((coin) => coin.featured);
  assert.equal(new Set(list.map((coin) => coin.id)).size, list.length);
  assert.ok(list.every((coin) => coin.name && coin.symbol));
  assert.ok(list.filter((coin) => coin.quote && Date.now() - coin.quote.t < 90_000).length >= 2);
});

test('Solana discovery and OHLCV return eligible pools and closed traded candles', live, async () => {
  const { fresh, top } = await solanaPools();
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
});
