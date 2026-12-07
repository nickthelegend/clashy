import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DELIVERY_MS, QUIET_MS, bellPrice } from '../src/games/kit/round.ts';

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
