// MIT · Copyright (c) 2026 Nivesh Gajengi
// Mainnet Lite, the app's half (src/chain/mainnet-lite.ts): the device test key keeps refusing mainnet, the screen asks
// for the right next step in order, and it states the no-pot rule plainly.
// Run: node --test --experimental-strip-types tests/mainnet-lite.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONNECT, DEVICE_REFUSED, MAINNET_TRADER_RENT_SOL, NO_POT, REGISTER, clashLine, deviceKeyAllowed, liteApi, liteStep, type LiteClash } from '../src/chain/mainnet-lite.ts';

test('the device test key refuses every mainnet build and works on the local stack and devnet', () => {
  for (const net of ['mainnet', 'Mainnet', 'mainnet-beta', ' mainnet ']) assert.equal(deviceKeyAllowed(net), false, net);
  for (const net of [undefined, '', 'local', 'devnet', 'Solana devnet', 'Local MagicBlock stack']) assert.equal(deviceKeyAllowed(net), true, String(net));
});

test('the screen asks for a server, then a wallet, then a Phoenix trader, then margin', () => {
  const server = 'https://lite.example';
  assert.equal(liteStep({ server: '', cluster: null, wallet: null, trader: null }).key, 'setup');
  const connect = liteStep({ server, cluster: 'mainnet', wallet: null, trader: null });
  assert.equal(connect.key, 'connect');
  assert.equal(connect.title, CONNECT);
  const reg = liteStep({ server, cluster: 'mainnet', wallet: { kind: 'privy' }, trader: { registered: false } });
  assert.equal(reg.key, 'register');
  // mainnet's Rent sysvar on Dec 12, 2026: 2,575 lamports per byte for a 1,520-byte trader account (+128 bytes of header)
  assert.equal(reg.title, 'Register your Phoenix trader (≈0.0042 SOL rent, paid by you)');
  assert.equal(reg.title, REGISTER);
  assert.equal(MAINNET_TRADER_RENT_SOL, (1520 + 128) * 2575 / 1e9);
  // the server's live figure for its own cluster wins over the fallback
  assert.equal(liteStep({ server, cluster: 'fork', wallet: { kind: 'privy' }, trader: { registered: false, rentSol: 0.01147008 } }).title,
    'Register your Phoenix trader (≈0.0115 SOL rent, paid by you)');
  assert.equal(liteStep({ server, cluster: 'mainnet', wallet: { kind: 'mwa' }, trader: { registered: true, collateralUsd: 0 } }).key, 'deposit');
  assert.equal(liteStep({ server, cluster: 'mainnet', wallet: { kind: 'mwa' }, trader: { registered: true, collateralUsd: 12.5 } }).key, 'ready');
});

test('a device test key is refused when the server trades mainnet, and allowed only against a local fork', () => {
  const step = liteStep({ server: 'http://127.0.0.1:18994', cluster: 'mainnet', wallet: { kind: 'device' }, trader: { registered: true, collateralUsd: 50 } });
  assert.equal(step.key, 'device');
  assert.equal(step.body, DEVICE_REFUSED);
  assert.equal(liteStep({ server: 'http://127.0.0.1:18994', cluster: null, wallet: { kind: 'device' }, trader: null }).key, 'device');
  assert.equal(liteStep({ server: 'http://127.0.0.1:18994', cluster: 'fork', wallet: { kind: 'device' }, trader: { registered: true, collateralUsd: 50 } }).key, 'ready');
});

test('the no-pot rule is stated plainly', () => {
  assert.equal(NO_POT, 'No pot on mainnet yet: you keep your own position; the win is Elo and trophies.');
});

test('the clash line follows the clash from waiting to the result', () => {
  const me = 'Me1111111111111111111111111111111111111111', rival = 'Rv1111111111111111111111111111111111111111';
  const c: LiteClash = { id: 'abc123', market: 'SOL', usd: 10, windowSecs: 120, graceSecs: 120, startsAt: null, endsAt: null, seats: [{ wallet: me, side: 'long' }], result: null, receipts: [] };
  assert.match(clashLine(c, me, 1000), /Waiting for a rival\. Share the code abc123/);
  Object.assign(c, { startsAt: 1000, endsAt: 1120, seats: [{ wallet: me, side: 'long' }, { wallet: rival, side: 'short' }] });
  assert.equal(clashLine(c, me, 1010), 'Open your long leg: 110 s left in the window');
  c.seats[0].open = { signature: 'x', baseLots: '7' };
  assert.equal(clashLine(c, me, 1100), 'Holding your long: 20 s to the bell');
  assert.equal(clashLine(c, me, 1130), 'The bell rang: close your leg within 110 s');
  c.result = { state: 'scored', winner: rival, tie: false, why: 'Better % return', returns: [] };
  assert.equal(clashLine(c, me, 1200), 'Your rival wins: Better % return');
});

test('without a server the client fails loudly instead of pretending', async () => {
  await assert.rejects(liteApi('GET', '/lite/health', undefined, ''), /Setup required: EXPO_PUBLIC_CLASHY_LITE/);
});
