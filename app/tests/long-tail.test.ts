import assert from 'node:assert/strict';
import { test } from 'node:test';
import { POOLS } from '../src/games/pools.ts';
import { MINUTE, PUMP_GRACE, PUMP_PAYS, nextMinute, scorePoolMinute, scorePump } from '../src/games/pool-minute.ts';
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

test('Pick the Pump pays the biggest gain, pushes a tie at the top, counts an untraded pool as 0% and refunds when none traded', () => {
  const c = (o: number, cl: number, t = target, v = 1) => ({ t, o, h: Math.max(o, cl), l: Math.min(o, cl), c: cl, v });
  const tapes = [[c(1, 1.05)], [c(2, 2.2)], [c(4, 3.9)]]; // +5%, +10%, −2.5%
  assert.equal(scorePump(target, 1, close - 1, tapes).kind, 'wait');
  const won = scorePump(target, 1, close, tapes);
  assert.equal(won.kind, 'settled');
  assert.equal(won.kind === 'settled' && won.multiplier, PUMP_PAYS);
  assert.equal(PUMP_PAYS, 3);
  const lost = scorePump(target, 0, close, tapes);
  assert.equal(lost.kind === 'settled' && lost.multiplier, 0);
  const tie = scorePump(target, 0, close, [[c(1, 1.1)], [c(2, 2.2)], [c(4, 3.9)]]);
  assert.equal(tie.kind === 'settled' && tie.multiplier, 1, 'two pools at +10% with your pick among them is a push');
  // one pool hasn't printed its candle yet: wait through the grace, then count it as 0%
  const late = [[c(1, 0.9)], [], [c(4, 3.9)]];
  assert.equal(scorePump(target, 1, close + 1_000, late).kind, 'wait');
  const zero = scorePump(target, 1, close + PUMP_GRACE + 1, late);
  assert.equal(zero.kind === 'settled' && zero.multiplier, PUMP_PAYS, 'no trades (0%) beats two falling pools');
  assert.equal(zero.kind === 'settled' && zero.legs[1]!.candle, null);
  // a zero-volume candle or another minute's candle doesn't count
  assert.equal(scorePump(target, 0, close + PUMP_GRACE + 1, [[c(1, 2, target, 0)], [c(1, 2, close)], []]).kind, 'refund');
});

test('a Pick the Pump receipt carries all three pools and fits the relay limit', async () => {
  const { encodeReceipt, MAX_RECEIPT_BYTES } = await import('../src/chain/round-receipt.ts');
  const pool = (n: number) => String(n).repeat(44).slice(0, 44);
  const text = encodeReceipt({ mode: 'pick-pump', source: 'coingecko', minute: target, pick: 2, mult: 3,
    pools: [{ pool: pool(1), o: 0.0000123456789, c: 0.0000129876543 }, { pool: pool(2), o: 0.000456789123, c: 0.000444444444 }, { pool: pool(3), o: 1234.56789, c: 1300.1234567 }] });
  const body = JSON.parse(text);
  assert.equal(body.m, 'pp');
  assert.equal(body.pick, 2);
  assert.deepEqual(body.pools[0], [pool(1), 0.0000123457, 0.0000129877]);
  assert.equal(body.res, 'won');
  assert.ok(new TextEncoder().encode(text).length <= MAX_RECEIPT_BYTES, `${text.length} bytes`);
});

test('the CoinGecko streak counts consecutive UTC days with a finished round, and keeps today open until a day is missed', async () => {
  const { geckoStreak } = await import('../src/games/streak.ts');
  const day = 86_400_000;
  const now = Date.UTC(2026, 11, 7, 15);
  const run = (gameId: string, t: number, result: 'won' | 'lost' | 'push' | 'abandoned' = 'won', pnl = 10) => ({ id: String(t), gameId, name: gameId, stake: 10, startedAt: t, endedAt: t, result, pnl });
  const games = [run('pick-the-pump', now - 1000), run('fresh-pool', now - 2000, 'lost', -10), run('trending-war', now - day), run('fresh-pool', now - 2 * day),
    run('fresh-pool', now - 4 * day), run('meme-timer', now - 3 * day), run('trending-war', now - 3 * day, 'abandoned')];
  const s = geckoStreak(games, now);
  assert.equal(s.streak, 3, 'today, yesterday, the day before; day 3 had only another game and an abandoned round');
  assert.deepEqual(s.today, { rounds: 2, won: 1, pnl: 0 });
  const tomorrow = geckoStreak(games, now + day);
  assert.equal(tomorrow.streak, 3, 'not played yet today: the streak stands until the day ends');
  assert.equal(tomorrow.playedToday, false);
  assert.equal(geckoStreak(games, now + 2 * day).streak, 0);
});

test('call memos are what the server leaderboard parses, and leave time to land before their minute', async () => {
  const { encodeCall, COMMIT_LEAD } = await import('../src/chain/round-receipt.ts');
  const { parseCall } = await import('../../server/src/leaderboard.ts');
  const A = 'So11111111111111111111111111111111111111112', B = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', C = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
  assert.deepEqual(parseCall(encodeCall({ mode: 'fresh-pool', source: 'coingecko', pool: A, side: 'down', minute: target })), { k: 'call', m: 'fp', pool: A, call: 'down', min: target / 1000 });
  assert.deepEqual(parseCall(encodeCall({ mode: 'pick-pump', source: 'geckoterminal', pools: [A, B, C], pick: 2, minute: target })), { k: 'call', m: 'pp', pools: [A, B, C], pick: 2, min: target / 1000 });
  // locking 3 s before a minute starts can't be committed in time, so the call covers the minute after
  assert.equal(nextMinute(target - 3_000 + COMMIT_LEAD), close);
  assert.equal(nextMinute(target - 20_000 + COMMIT_LEAD), target);
});

// ── Dec 12: Category War, Survive Ten, Whale Call ───────────────────────────────────────────────────────────────────
test('Category War scores market-cap-weighted baskets from entry to the first quote after the bell', async () => {
  const { basketMove, settleNarrative, BELL_GRACE_MS } = await import('../src/games/long-tail-rules.ts');
  const end = target + 300_000;
  const leg = (id: string, weight: number, p0: number, p1?: number) => ({ id, weight, p0, t0: target, ...(p1 !== undefined && { p1, t1: end + 5_000 }) });
  // 75% weight +4%, 25% weight −4% → +2%
  assert.ok(Math.abs(basketMove([leg('a', 0.75, 100, 104), leg('b', 0.25, 10, 9.6)]).move - 0.02) < 1e-12);
  const you = [leg('a', 0.75, 100, 104), leg('b', 0.25, 10, 9.6)];
  const bot = [leg('c', 0.5, 1, 1.01), leg('d', 0.5, 2, 2)];
  assert.equal(settleNarrative(you, bot, end, end - 1).kind, 'wait');
  const won = settleNarrative(you, bot, end, end + 6_000);
  assert.equal(won.kind === 'settled' && won.multiplier, 2, '+2% beats +0.5%');
  assert.equal(settleNarrative(bot, you, end, end + 6_000).kind === 'settled' && settleNarrative(bot, you, end, end + 6_000).multiplier, 0);
  assert.equal((() => { const r = settleNarrative(you, you, end, end + 6_000); return r.kind === 'settled' && r.multiplier; })(), 1, 'equal moves push');
  // a coin with no post-bell quote holds the round until the grace, then drops out; under half the weight left refunds
  const missing = [leg('a', 0.75, 100), leg('b', 0.25, 10, 11)];
  assert.equal(settleNarrative(missing, bot, end, end + 6_000).kind, 'wait');
  assert.equal(settleNarrative(missing, bot, end, end + BELL_GRACE_MS + 1).kind, 'refund');
  const mostly = [leg('a', 0.75, 100, 101), leg('b', 0.25, 10)];
  const r = settleNarrative(mostly, bot, end, end + BELL_GRACE_MS + 1);
  assert.equal(r.kind === 'settled' && r.you.coins, 1, 'the unquoted coin is left out and the rest re-weighted');
  assert.ok(r.kind === 'settled' && Math.abs(r.you.move - 0.01) < 1e-12);
});

test('Survive Ten breaks on a closed minute at the floor, holds after ten minutes, and refunds when nothing traded', async () => {
  const { scoreFloor, floorPays, FLOORS, SURVIVE_MS } = await import('../src/games/long-tail-rules.ts');
  const m = (i: number, o: number, c: number, v = 1) => ({ t: target + i * MINUTE, o, h: Math.max(o, c), l: Math.min(o, c), c, v });
  const end = target + SURVIVE_MS;
  // entry 100, floor −10% = 90; minute 3 closes at 90 → broke
  const broke = scoreFloor(target, 10, 'breaks', target + 4 * MINUTE, [m(0, 100, 98), m(1, 98, 95), m(3, 95, 90)]);
  assert.equal(broke.kind, 'settled');
  assert.ok(broke.kind === 'settled' && broke.broke && broke.won && broke.at === target + 3 * MINUTE && broke.entry === 100);
  const holdsLost = scoreFloor(target, 10, 'holds', target + 4 * MINUTE, [m(0, 100, 98), m(3, 95, 90)]);
  assert.ok(holdsLost.kind === 'settled' && !holdsLost.won, 'a break ends a HOLDS call at once');
  // never under 90.01: waits during the window, holds a minute after it
  const tape = [m(0, 100, 99), m(4, 99, 91), m(9, 91, 95)];
  assert.equal(scoreFloor(target, 10, 'holds', end + 30_000, tape).kind, 'wait');
  const held = scoreFloor(target, 10, 'holds', end + MINUTE, tape);
  assert.ok(held.kind === 'settled' && !held.broke && held.won && held.low === 91);
  // the entry is the first TRADED minute's open; candles before the window or with no volume don't count
  const late = scoreFloor(target, 5, 'breaks', end + MINUTE, [m(-1, 50, 10), m(0, 100, 1, 0), m(2, 100, 96)]);
  assert.ok(late.kind === 'settled' && late.entry === 100 && !late.broke);
  assert.equal(scoreFloor(target, 5, 'holds', end + MINUTE, []).kind, 'refund');
  // the payouts are the measured odds, rounded down, and BREAKS always pays more than HOLDS
  for (const f of FLOORS) {
    const p = floorPays(f.hit);
    assert.ok(p.breaks <= 1 / f.hit && p.breaks > 1 / f.hit - 0.1 && p.holds <= 1 / (1 - f.hit) && p.holds > 1, `floor −${f.pct}%`);
    assert.ok(p.breaks > p.holds);
  }
});

test('Whale Call maps follow and fade onto the next candle, and its receipt cites the whale transaction', async () => {
  const { whaleSide } = await import('../src/games/long-tail-rules.ts');
  assert.equal(whaleSide('buy', 'follow'), 'up');
  assert.equal(whaleSide('buy', 'fade'), 'down');
  assert.equal(whaleSide('sell', 'follow'), 'down');
  assert.equal(whaleSide('sell', 'fade'), 'up');
  const { encodeReceipt, MAX_RECEIPT_BYTES } = await import('../src/chain/round-receipt.ts');
  const tx = '4x4QborVdi3imPxww6Qt7QoyDA9Dnpyb1LNLk7FDfmCR8EEsJBWbYDqFA5wPrVe4CYtqiPiHtFvoHNdp4gL2k6Bo';
  const wc = encodeReceipt({ mode: 'whale-call', source: 'coingecko', pool: 'HBrSbaiVC3aMwbMLgz3HgjfmA2oftSoPShweqY1Bfq6M', whale: tx, kind: 'buy', usd: 1250.4, call: 'fade', minute: target, o: 0.0001404940393, c: 0.00014, mult: 0 });
  assert.ok(new TextEncoder().encode(wc).length <= MAX_RECEIPT_BYTES);
  assert.deepEqual(JSON.parse(wc), { app: 'clashy', v: 1, m: 'wc', src: 'coingecko', pool: 'HBrSbaiVC3aMwbMLgz3HgjfmA2oftSoPShweqY1Bfq6M', whale: tx, kind: 'buy', usd: 1250, call: 'fade', min: target / 1000, o: 0.00014049404, c: 0.00014, res: 'lost', x: 0 });
  const cw = JSON.parse(encodeReceipt({ mode: 'category-war', you: { cat: 'ai-agents', move: 0.0123456789, coins: 8 }, bot: { cat: 'depin', move: -0.004, coins: 7 }, start: target, end: target + 300_000, mult: 2 }));
  assert.deepEqual(cw.you, ['ai-agents', 0.012345679, 8]);
  assert.equal(cw.t1 - cw.t0, 300);
  const st = JSON.parse(encodeReceipt({ mode: 'survive-ten', source: 'geckoterminal', pool: 'HBrSbaiVC3aMwbMLgz3HgjfmA2oftSoPShweqY1Bfq6M', call: 'holds', floor: 10, minute: target, entry: 100, low: 91, broke: null, mult: 1.18 }));
  assert.equal(st.res, 'won');
  assert.equal(st.broke, null);
});
