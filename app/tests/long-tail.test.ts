import assert from 'node:assert/strict';
import { test } from 'node:test';
import { POOLS } from '../src/games/pools.ts';
import { MINUTE, nextMinute, scorePoolMinute } from '../src/games/pool-minute.ts';
import { coinIds } from '../../server/src/gecko-markets.ts';

test('each catalog coin, stock and index has one distinct CoinGecko ID', () => {
  const symbols = new Set([...POOLS.majors, ...POOLS.alts, ...POOLS.memes, ...POOLS.stocks, ...POOLS.indexes]);
  assert.deepEqual(Object.keys(coinIds).sort(), [...symbols].sort());
  assert.equal(new Set(Object.values(coinIds)).size, symbols.size);
});

const target = Date.UTC(2026, 11, 3, 12);
const close = target + MINUTE;
// Local game-rule inputs exercise time and payouts independently of any API.
const bar = { t: target, o: 2, h: 3, l: 1, c: 3, v: 1 };

test('locking on a UTC minute boundary still selects a future full minute', () => {
  assert.equal(nextMinute(target - 1), target);
  assert.equal(nextMinute(target), close);
});

test('a pool call only accepts trades in its own completed minute', () => {
  assert.equal(scorePoolMinute(target, 'up', close - 1, [bar]).kind, 'wait');
  assert.equal(scorePoolMinute(target, 'up', close, [{ ...bar, t: target - MINUTE }, { ...bar, t: close }, { ...bar, v: 0 }]).kind, 'wait');
  assert.equal(scorePoolMinute(target, 'up', close + 90_001, [bar]).kind, 'refund');
});

test('up, down and flat pool rounds pay the stated practice multiples', () => {
  for (const [side, c, expected] of [['up', 3, 2], ['down', 1, 2], ['up', 1, 0], ['down', 3, 0], ['up', 2, 1]] as const) {
    const result = scorePoolMinute(target, side, close, [{ ...bar, c }]);
    assert.equal(result.kind, 'settled');
    assert.equal(result.multiplier, expected);
  }
});

test('round receipts encode the CoinGecko observations compactly and sign as the player', async () => {
  const { encodeReceipt, receiptInstruction, devnetTxUrl, MEMO_PROGRAM, MAX_RECEIPT_BYTES } = await import('../src/chain/round-receipt.ts');
  const { Keypair } = await import('@solana/web3.js');
  const tw = encodeReceipt({ mode: 'trending-war', mult: 2,
    you: { id: 'bonk', p0: 0.0000123456789, t0: 1796637798000, p1: 0.0000124, t1: 1796637861000 },
    bot: { id: 'pepe', p0: 0.0000071, t0: 1796637806000, p1: 0.000007, t1: 1796637861999 } });
  assert.deepEqual(JSON.parse(tw), { app: 'clashy', v: 1, m: 'tw', src: 'coingecko', you: ['bonk', 0.000012345679, 1796637798, 0.0000124, 1796637861], bot: ['pepe', 0.0000071, 1796637806, 0.000007, 1796637861], res: 'won', x: 2 });
  const fp = JSON.parse(encodeReceipt({ mode: 'fresh-pool', pool: '4jMyuPXzdcK9y2h3RZVNYLvyqvE1RighzCsbwQYVt6NR', source: 'geckoterminal', side: 'up', minute: target, o: 2, c: 2, v: 917.13575123, mult: 1 }));
  assert.equal(fp.src, 'geckoterminal');
  assert.equal(fp.min, target / 1000);
  assert.equal(fp.res, 'push');
  assert.throws(() => encodeReceipt({ mode: 'fresh-pool', pool: 'x'.repeat(MAX_RECEIPT_BYTES), source: 'coingecko', side: 'up', minute: target, o: 1, c: 1, v: 1, mult: 1 }), /over 400 bytes/);
  const player = Keypair.generate().publicKey;
  const ix = receiptInstruction(player, tw);
  assert.ok(ix.programId.equals(MEMO_PROGRAM));
  assert.deepEqual(ix.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]), [[player.toBase58(), true, false]]);
  assert.equal(ix.data.toString('utf8'), tw);
  assert.equal(devnetTxUrl('abc'), 'https://explorer.solana.com/tx/abc?cluster=devnet');
});
