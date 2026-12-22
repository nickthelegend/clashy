import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withOracle } from '../src/games/kit/oracle-view.ts';

const now = Date.now();
const live = { v: 1, mark: (s: string) => ({ p: s === 'SOL' ? 57 : 45_000, t: now }), price: () => 57, fresh: () => true, since: () => [{ t: now, p: 57 }], error: () => undefined, moving: () => true,
  snapshot: () => new Map([['SOL', { p: 57, t: now }], ['BTC', { p: 45_000, t: now }], ['WIF', { p: 0.1, t: now }]]) } as never;

test('a wallet round reads the desk markets from Solana and everything else from the live stream', () => {
  const f = withOracle(live, new Set(['SOL', 'WIF']), new Map([['SOL', { p: 56.9, t: now }]]), new Map([['SOL', [{ t: now, p: 56.9 }]]]), 3);
  assert.equal(f.price('SOL'), 56.9);
  assert.equal(f.price('BTC'), 45_000);
  assert.deepEqual(f.since('SOL'), [{ t: now, p: 56.9 }]);
  assert.equal(f.snapshot().get('SOL')!.p, 56.9);
});

test('a desk market with no price from Solana has none: the other price never stands in for it', () => {
  const f = withOracle(live, new Set(['SOL', 'WIF']), new Map([['SOL', { p: 56.9, t: now - 9000 }]]), new Map());
  assert.equal(f.price('WIF'), undefined);
  assert.equal(f.fresh('WIF'), false);
  assert.equal(f.fresh('SOL'), false, 'an old price is stale');
  assert.equal(f.snapshot().has('WIF'), false);
});
