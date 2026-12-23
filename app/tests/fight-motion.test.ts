// How the fight moves, checked as numbers: answers inside 100 ms, everyone comes back to their mark, nothing explodes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advance, BO, BO_SHEETS, CONTACT_MS, draw, finish, fire, LASER, LASER_SHEETS, newSim, rest, startCharge, strike, takeSide } from '../src/fight/motion.ts';
import META from '../assets/sprites/sprites.json' with { type: 'json' };

test('every clip points at frames its sheet has', () => {
  const m = META as Record<string, { frames: number }>;
  for (const c of Object.values(BO)) for (const f of c.frames) assert.ok(f < m[BO_SHEETS[c.sheet]!]!.frames);
  for (const c of Object.values(LASER)) for (const f of c.frames) assert.ok(f < m[LASER_SHEETS[c.sheet]!]!.frames);
});
test('a punch moves on the next frame and lands within 100 ms', () => {
  const m = newSim(); strike(m, 0, 0.5); advance(m, 17);
  assert.ok(draw(m).bx > 0.1); assert.equal(m.contacts, 0);
  advance(m, CONTACT_MS); assert.equal(m.contacts, 1); assert.equal(m.laserClip, 'hit'); assert.ok(m.freeze > 0); assert.ok(m.sparks.length === 1);
});
test('hit-stop holds the fighters while the camera shakes', () => {
  const m = newSim(); strike(m, 0, 1); advance(m, CONTACT_MS + 8); const a = draw(m); advance(m, 24); const b = draw(m);
  assert.equal(a.lx, b.lx); assert.equal(a.bx, b.bx); assert.notEqual(a.cx, b.cx);
});
test('after any storm of blows everyone is back on their mark, still', () => {
  const m = newSim();
  for (let i = 0; i < 40; i++) { strike(m, (i % 2) as 0 | 1, (i % 5) / 4); if (i % 7 === 0) { startCharge(m, 700); fire(m, (i % 2) as 0 | 1); } takeSide(m, (i % 3) - 1); advance(m, 90); const f = draw(m); for (const v of Object.values(f)) assert.ok(Number.isFinite(v)); assert.ok(Math.abs(f.bx) < 1.2 && Math.abs(f.lx) < 1.2, `${f.bx} ${f.lx}`); assert.ok(f.cz < 1.17 && Math.abs(f.cx) < 0.1); }
  takeSide(m, 0); for (let i = 0; i < 30; i++) advance(m, 100);
  const f = draw(m); for (const k of ['bx', 'by', 'br', 'lx', 'ly', 'lr', 'cx', 'cy'] as const) assert.ok(Math.abs(f[k]) < 0.02, `${k} ${f[k]}`);
  assert.equal(m.boClip, 'idle'); assert.equal(m.laserClip, 'idle'); assert.ok(m.sparks.length <= 3);
});
test('minutes after a blow everyone stands at exactly zero: Android closes the app on an angle like 1e-310deg', () => {
  const m = newSim(); strike(m, 0, 1); advance(m, 100); advance(m, 100); strike(m, 1, 1);
  for (let t = 0; t < 180_000; t += 16) { advance(m, 16); const f = draw(m); for (const k of ['br', 'lr', 'cr'] as const) assert.ok(f[k] === 0 || Math.abs(f[k]) > 1e-40, `${k} ${f[k]} after ${t} ms`); }
  const f = draw(m); assert.deepEqual([f.br, f.lr, f.bx, f.lx, f.cz], [0, 0, 0, 0, 1]);
});
test('the same fight at 60 and 120 frames a second looks the same', () => {
  const run = (dt: number) => { const m = newSim(); strike(m, 0, 0.8); for (let t = 0; t < 400; t += dt) advance(m, dt); return draw(m); };
  const a = run(16), b = run(8); assert.ok(Math.abs(a.lx - b.lx) < 0.02 && Math.abs(a.cz - b.cz) < 0.01);
});
test('a duck holds for as long as the hands are off, and a knockout is never interrupted', () => {
  const m = newSim(); rest(m, 'duck', 'charge'); advance(m, 900); assert.equal(m.boClip, 'duck'); assert.equal(draw(m).bFrame, 3);
  rest(m, 'ready', 'idle'); assert.equal(m.boClip, 'ready');
  finish(m, true, true); strike(m, 1, 1); fire(m, 1); for (let i = 0; i < 40; i++) advance(m, 100); assert.equal(m.laserClip, 'ko'); assert.equal(m.boClip, 'win');
});
test('reduced motion: no shake, no zoom, no hit-stop, but the blow still shows', () => {
  const m = newSim(true); strike(m, 0, 1); advance(m, 70); const f = draw(m);
  assert.equal(m.freeze, 0); assert.equal(f.cx, 0); assert.equal(f.cz, 1); assert.equal(m.laserClip, 'hit'); assert.equal(m.sparks.length, 1);
});
