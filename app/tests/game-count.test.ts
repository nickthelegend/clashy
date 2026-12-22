// One game count everywhere: the landing's GAME_COUNT (landing/src/facts.ts, used by the hero, rail, download, press
// pages) and its static meta tags must match the app's catalog, which the Play tab, Games and the Terms read directly.
// Run: node --test --experimental-strip-types tests/game-count.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GAMES } from '../src/games/catalog.ts';
import { GAME_COUNT } from '../../landing/src/facts.ts';
import { TRADE_MARKETS } from '../src/games/kit/trade-call.ts';
import { needsOdds, walletKind, walletPool } from '../src/games/kit/wallet-round.ts';
import { poolOf } from '../src/games/pools.ts';
import { isQuiz } from '../src/games/types.ts';

test('the landing states the same game count as the catalog', () => {
  assert.equal(GAME_COUNT, GAMES.length);
});

test("the landing's static meta tags use that count and no stale one", () => {
  const html = readFileSync(new URL('../../landing/index.html', import.meta.url), 'utf8');
  assert.ok(html.includes(`${GAMES.length} games`), `index.html should say ${GAMES.length} games`);
  assert.ok(!/\b1[45]\d\+? games/.test(html.replaceAll(`${GAMES.length} games`, '')), 'index.html carries another game count');
});

test('the docs say how many games can use test USDC, by what the trade behind the round covers', () => {
  const ticker = (s: string) => (/^k[A-Z]/.test(s) ? `1000${s.slice(1)}` : s);
  // the desk sets no odds for stocks and metals (chain/scripts/desk-setup.ts): their sessions close
  const vol = TRADE_MARKETS.map((m) => (['AAPL', 'NVDA', 'TSLA', 'XAU', 'XAG', 'SPY', 'GOOGL'].includes(m.sym) ? 0 : 1));
  const n = { bell: 0, ends: 0, open: 0, first: 0 };
  for (const g of GAMES) {
    const kind = isQuiz(g) ? null : walletKind(g); // the Quiz shelf is practice only
    if (kind && walletPool(poolOf(g.pool), vol, ticker, needsOdds(g)).length) n[kind]++;
  }
  const all = n.bell + n.ends + n.open + n.first;
  const doc = readFileSync(new URL('../../docs-site/src/content/docs/game/game-kit.mdx', import.meta.url), 'utf8');
  const table = [...doc.matchAll(/^\| .*?\| \**(\d+)\** \|$/gm)].map((m) => Number(m[1]));
  assert.deepEqual(table, [n.bell, n.ends, n.open, n.first, all, GAMES.length - all]);
  assert.ok(!/\b151\b/.test(doc), 'an old game count');
});
