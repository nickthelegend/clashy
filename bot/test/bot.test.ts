// MIT · Copyright (c) 2026 Nivesh Gajengi
// ClashyBot tests against the real Clashy program on Solana devnet (no mocked chain), plus the Telegram API itself when
// CLASHY_TELEGRAM_TOKEN is set (skipped otherwise, with the reason).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as chain from '../src/chain.ts';
import * as say from '../src/replies.ts';
import { Telegram } from '../src/telegram.ts';

test('leaderboard reads Player accounts from devnet and renders', async () => {
  const rows = await chain.leaderboard(10);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].rp >= rows[i].rp, 'sorted by RP');
  const names = await chain.names(rows.map((r) => r.owner));
  const r = say.top(rows, names);
  assert.match(r.text, rows.length ? /🥇/ : /No finished duels/);
  console.log(`  ${rows.length} ranked players; #1 ${rows[0] ? `${names[rows[0].owner]} ${rows[0].rp} RP` : '-'}`);
});

test('settled duels come back newest first with a winner, loser and receipt link', async () => {
  const list = await chain.settledDuels();
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].endTs >= list[i].endTs);
  assert.ok(list.length > 0, 'devnet has settled duels from the Nov 25-29 runs');
  const k = list[0];
  assert.notEqual(k.winner, k.loser);
  const r = say.knockout(k, await chain.names([k.winner, k.loser]));
  assert.match(r.text, /explorer\.solana\.com\/address\/[1-9A-HJ-NP-Za-km-z]{32,44}\?cluster=devnet/);
  // the share card the feed posts is served live by clashy.fun for this exact duel
  const card = await fetch(r.photo!);
  assert.equal(card.status, 200);
  assert.equal(card.headers.get('content-type'), 'image/png');
  console.log(`  ${list.length} settled duels; newest: ${r.text.split('\n')[0]}`);
});

test('prices come from the crank base feeds and are fresh', async () => {
  const p = await chain.prices();
  assert.equal(p.length, chain.COINS.length, 'one base feed per coin');
  const sol = p.find((x) => x.symbol === 'SOL')!;
  assert.ok(sol.price > 1, 'SOL has a real price');
  assert.ok(sol.ageSecs < 120, `SOL feed written ${sol.ageSecs}s ago (crank on the VPS pushes every 5 s)`);
  assert.match(say.priceReply(p, 'sol').text, /SOL <b>\$/);
  assert.match(say.priceReply(p, 'DOGE').text, /No Clashy feed for DOGE/);
});

test('live counts read duels, Royales, squads and players', async () => {
  const l = await chain.live();
  assert.ok(l.players > 0 && l.squads >= 0);
  assert.match(say.liveReply(l).text, /Open duels: <b>\d+<\/b>/);
});

test('replies: commands, clash call-out, escaping and the scam filter', () => {
  assert.ok(say.COMMANDS.every((c) => /^[a-z]{1,32}$/.test(c.command) && c.description.length <= 256), 'valid BotFather commands');
  assert.match(say.clash('@nick', '@rival').text, /@rival<\/b>, @nick is calling you out/);
  assert.match(say.clash('@nick').text, /Who are you calling out/);
  assert.match(say.clash('<b>x', '<i>y').text, /&lt;i&gt;y/);
  for (const s of ['Free AIRDROP claim now', 'DM me for presale', 'send your seed phrase to support', 'contact support to validate your wallet']) assert.ok(say.looksLikeScam(s), s);
  for (const s of ['gg that KO was insane', 'long SOL 10x', 'what token does clashy use? none right']) assert.ok(!say.looksLikeScam(s), s);
  assert.match(say.start().text, /no token/i);
});

test('Telegram API: the token works and the commands can be set', { skip: process.env.CLASHY_TELEGRAM_TOKEN ? false : 'Setup required: no CLASHY_TELEGRAM_TOKEN' }, async () => {
  const tg = new Telegram(process.env.CLASHY_TELEGRAM_TOKEN!);
  const me = await tg.getMe();
  assert.ok(me.username.toLowerCase().endsWith('bot'));
  await tg.setCommands(say.COMMANDS);
});
