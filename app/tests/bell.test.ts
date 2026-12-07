import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DELIVERY_MS, QUIET_MS, bellPrice, bellPrices, captureAt, inBell, refundDue, roundPath } from '../src/games/kit/round.ts';

// The app's own feed, held in memory: the ticks a round has received so far, each with its source time.
function game(ticks: { t: number; p: number }[]) {
  const feed = {
    since: (_sym: string, from = 0) => ticks.filter((x) => x.t >= from),
    mark: (_sym: string) => ticks.at(-1),
  };
  return { feed } as unknown as Parameters<typeof bellPrice>[0];
}

test('a bell price stamped in time settles the round, even when it arrives late', () => {
  const endsAt = Date.now() - QUIET_MS - 30_000; // the app is past QUIET_MS but inside the delivery wait
  assert.equal(bellPrice(game([{ t: endsAt - 5_000, p: 1 }]), 'X', endsAt), 'wait');
  assert.deepEqual(bellPrice(game([{ t: endsAt - 5_000, p: 1 }, { t: endsAt + 70_000, p: 2 }]), 'X', endsAt), { t: endsAt + 70_000, p: 2 });
});

test('a bell price stamped after QUIET_MS never settles the round', () => {
  const endsAt = Date.now() - QUIET_MS - 30_000;
  assert.equal(bellPrice(game([{ t: endsAt + QUIET_MS + 1_000, p: 2 }]), 'X', endsAt), 'quiet');
});

test('no bell price: the round is refunded once the delivery wait is over', () => {
  const late = Date.now() - QUIET_MS - DELIVERY_MS - 1_000;
  assert.equal(bellPrice(game([{ t: late - 5_000, p: 1 }]), 'X', late), 'quiet');
  const early = Date.now() + 10_000;
  assert.equal(bellPrice(game([]), 'X', early), 'wait');
});

test('captureAt and bellPrices keep only prices stamped inside the bell window', () => {
  const at = 1_000_000;
  assert.equal(inBell(at, at), true);
  assert.equal(inBell(at + QUIET_MS, at), true);
  assert.equal(inBell(at + QUIET_MS + 1, at), false);
  assert.equal(inBell(at - 1, at), false);
  assert.equal(refundDue(at, at + QUIET_MS + DELIVERY_MS), false);
  assert.equal(refundDue(at, at + QUIET_MS + DELIVERY_MS + 1), true);
  const marks: Record<string, { t: number; p: number }> = { A: { t: at + 40_000, p: 2 }, B: { t: at + QUIET_MS + 5_000, p: 3 } };
  const feed = { mark: (s: string) => marks[s] } as unknown as Parameters<typeof captureAt>[1];
  const store = new Map();
  assert.equal(captureAt(store, feed, ['A', 'B'], at), false);
  assert.deepEqual([...store.keys()], ['A']);
  const ref = { current: {} as Record<string, number> };
  assert.equal(bellPrices({ feed } as unknown as Parameters<typeof bellPrices>[0], ['A', 'B'], at, ref), null);
  assert.deepEqual(ref.current, { A: 2 });
});

test('roundPath keeps out prices stamped after the bell until a bell price has come', () => {
  const entry = { t: 1_000, p: 1 };
  const endsAt = 61_000;
  const ticks = [{ t: 30_000, p: 1.1 }, { t: endsAt + QUIET_MS + 5_000, p: 9 }];
  const g = game(ticks);
  assert.deepEqual(roundPath(g, 'X', entry, undefined, endsAt).map((x) => x.p), [1, 1.1]);
  assert.deepEqual(roundPath(g, 'X', entry).map((x) => x.p), [1, 1.1, 9]);
  assert.deepEqual(roundPath(g, 'X', entry, { t: 62_000, p: 1.2 }, endsAt).map((x) => x.p), [1, 1.1, 1.2]);
});
