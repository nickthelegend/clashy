// Two thumbs on a phone: the last side touched counts, and letting go of it falls back to the one still held.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { grips, inside, type Finger, type Grip } from '../src/fight/pad.ts';

const PAD = { x: 16, y: 700, w: 368, h: 116 }, L = (id: number): Finger => ({ id, x: 100, y: 760 }), R = (id: number): Finger => ({ id, x: 300, y: 760 });
const play = (...steps: Finger[][]) => { let g: Grip[] = []; return steps.map((s) => { g = grips(g, s, PAD); return g.at(-1)?.d ?? 0; }); };

test('one thumb after the other', () => assert.deepEqual(play([L(0)], [], [R(0)], []), [1, 0, -1, 0]));
test('the second thumb takes over at once, and letting it go falls back to the first', () => assert.deepEqual(play([L(0)], [L(0), R(1)], [L(0)], []), [1, -1, 1, 0]));
test('rolling from thumb to thumb never lets go in between', () => assert.deepEqual(play([L(0)], [L(0), R(1)], [R(1)], [R(1), L(0)], [L(0)]), [1, -1, -1, 1, 1]));
test('sliding across changes sides', () => assert.deepEqual(play([L(0)], [R(0)], [L(0)]), [1, -1, 1]));
test('a thumb that slips off the edge still holds; one that lands elsewhere never did', () => {
  assert.deepEqual(play([L(0)], [{ id: 0, x: 100, y: 640 }], []), [1, 1, 0]);
  assert.deepEqual(play([{ id: 0, x: 100, y: 640 }], [{ id: 0, x: 100, y: 640 }, R(1)]), [0, -1]);
  assert.equal(inside({ id: 0, x: 100, y: 640 }, { x: 16, y: 620, w: 368, h: 50 }), true);
});
