// The fight's rules on real prices: tests/fixtures/market-tape.json is five exchanges' order
// books, blended as the app does it, and coinbase-tape.json is Coinbase alone (what is left when the others are blocked). Both
// recorded Dec 23 2026.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BLOW, blowLines, chargeMs, FIGHT_MS, hold, HP, laserHp, newFight, PERFECT_MS, powered, POWER_MS, QUIET_MS, sigmaFor, sigmaOf, sigmaOfMinutes, step, tick, usePower, type FightEvent, type FightState } from '../src/fight/engine.ts';

const SIG = 0.00003;
const fresh = (o: Partial<{ level: number; seed: number }> = {}) => newFight({ level: 1, sigma: SIG, price: 60_000, seed: 1, ...o });
/** The price after a move of n blows. */
const by = (s: FightState, n: number) => s.price * Math.exp(n * SIG * BLOW);
/** Runs the clock with a live but still price. */
const run = (s: FightState, ms: number, dt = 16) => { const ev: FightEvent[] = []; for (let t = 0; t < ms; t += dt) { ev.push(...tick(s, s.price), ...step(s, dt)); } return ev; };
const kinds = (ev: FightEvent[]) => ev.map((e) => e.k);

test('a move your way lands your blow, the other way lands his', () => {
  const s = fresh();
  hold(s, 1); step(s, 300);
  const [a] = tick(s, by(s, 1.01));
  assert.equal(a!.k === 'blow' && a.by, 'you'); assert.ok(s.laser < s.laserMax); assert.equal(s.you, HP);
  step(s, 300);
  const [b] = tick(s, by(s, -1.01));
  assert.equal(b!.k === 'blow' && b.by, 'laser'); assert.ok(s.you < HP); assert.equal(s.combo, 0);
  hold(s, -1); step(s, 300);
  const [c] = tick(s, by(s, -1.01));
  assert.equal(c!.k === 'blow' && c.by, 'you');
});
test('hands off, the price moves nobody', () => {
  const s = fresh(); step(s, 300);
  assert.deepEqual(tick(s, by(s, 5)), []); assert.equal(s.run, 0); assert.equal(blowLines(s), null);
});
test('a flick of the thumb does not erase a loss', () => {
  const s = fresh(); hold(s, 1); step(s, 300);
  tick(s, by(s, -0.8)); hold(s, 0); hold(s, 1);
  assert.ok(Math.abs(s.run + 0.8) < 1e-9);
  assert.equal(tick(s, by(s, -0.25))[0]?.k, 'blow');
});
test('the lines on the chart are exactly where the blows land', () => {
  for (const side of [1, -1] as const) for (const end of ['hit', 'hurt'] as const) {
    const s = fresh(); hold(s, side); step(s, 300); tick(s, by(s, 0.3 * side));
    const at = blowLines(s)![end], over = 1 + Math.sign(at - s.price) * 1e-9;
    const e = tick(s, at * over)[0];
    assert.equal(e?.k === 'blow' && e.by, end === 'hit' ? 'you' : 'laser');
  }
});
test('blows never rain faster than the eye can follow, and none is lost', () => {
  const s = fresh(); hold(s, 1); step(s, 300);
  assert.equal(tick(s, by(s, 1.1)).length, 1);
  assert.equal(tick(s, by(s, 1.1)).length, 0);
  assert.deepEqual(kinds(step(s, 260)), ['blow']);
});
test('the shot: burned while holding, ducked with hands off, perfect at the last moment', () => {
  const upTo = (s: FightState) => { while (s.fireAt === null) run(s, 16); };
  const a = fresh(); hold(a, 1); upTo(a); const x = run(a, chargeMs(1) + 40).find((e) => e.k === 'beam');
  assert.equal(x?.k === 'beam' && x.hit, 'burn'); assert.ok(a.you < HP);
  const b = fresh(); hold(b, 1); upTo(b); hold(b, 0); const y = run(b, chargeMs(1) + 40).find((e) => e.k === 'beam');
  assert.equal(y?.k === 'beam' && y.hit, 'duck'); assert.equal(b.you, HP);
  const c = fresh(); hold(c, 1); upTo(c); run(c, chargeMs(1) - PERFECT_MS + 60); hold(c, 0); const z = run(c, PERFECT_MS).find((e) => e.k === 'beam');
  assert.equal(z?.k === 'beam' && z.hit, 'perfect'); assert.equal(c.you, HP); assert.ok(c.power > b.power);
});
test('power: only when full, doubles blows both ways, runs out', () => {
  const s = fresh(); assert.deepEqual(usePower(s), []);
  s.power = 100; hold(s, 1); step(s, 300);
  assert.deepEqual(kinds(usePower(s)), ['power']); assert.ok(powered(s));
  const strong = tick(s, by(s, 1.01))[0], weak = (() => { const w = fresh(); hold(w, 1); step(w, 300); return tick(w, by(w, 1.01))[0]; })();
  assert.ok(strong?.k === 'blow' && weak?.k === 'blow' && strong.dmg >= weak.dmg * 1.8);
  assert.ok(run(s, POWER_MS).some((e) => e.k === 'power' && !e.on));
});
test('hiding never wins: untouched at the bell, LASER keeps his belt', () => {
  const s = fresh(); run(s, FIGHT_MS + 100);
  assert.equal(s.you, HP); assert.deepEqual(s.over, { win: false, ko: false });
});
test('a quiet feed stops the fight and its clock; the gap is nobody\'s blow', () => {
  const s = fresh(); hold(s, 1); run(s, 500);
  const ev: FightEvent[] = []; for (let i = 0; i < 400; i++) ev.push(...step(s, 16));
  assert.deepEqual(kinds(ev), ['quiet']); const t = s.t; assert.ok(t < 500 + QUIET_MS + 50);
  step(s, 5000); assert.equal(s.t, t);
  assert.deepEqual(kinds(tick(s, by(s, -9))), ['quiet']); assert.equal(s.you, HP); assert.equal(s.run, 0);
});
test('30, 60 and 144 frames a second fight the same fight', () => {
  const T = tape('BTC'); const ends = [33.3, 16.7, 6.9].map((dt) => play(T, 5000, 3, () => 1, dt));
  for (const e of ends) { assert.ok(Math.abs(e.you - ends[0]!.you) <= 8, `${ends.map((x) => x.you)}`); assert.equal(e.over!.win, ends[0]!.over!.win); }
});
test('same prices, same hands, same seed: the same fight', () => {
  const T = tape('ETH'); assert.deepEqual(play(T, 9000, 4, () => 1, 16), play(T, 9000, 4, () => 1, 16));
});
test('LASER gets tougher and quicker with each level', () => {
  for (let l = 2; l < 10; l++) { assert.ok(laserHp(l) > laserHp(l - 1)); assert.ok(chargeMs(l) < chargeMs(l - 1)); }
  assert.ok(chargeMs(99) >= 680 && laserHp(99) <= 150);
});
test('how fast a coin moves, from ticks and from minutes, and the limits between them', () => {
  const pts = Array.from({ length: 61 }, (_, i) => ({ t: i * 1000, p: 100 * Math.exp((i % 2) * 0.001) }));
  assert.ok(Math.abs(sigmaOf(pts)! - 0.001) < 1e-9); assert.equal(sigmaOf(pts.slice(0, 5)), null);
  assert.ok(Math.abs(sigmaOfMinutes([100, 101, 100, 101, 100, 101])! - Math.log(1.01) / Math.sqrt(60)) < 1e-9);
  assert.equal(sigmaFor(null, 2), 2); assert.equal(sigmaFor(3, null), 3); assert.equal(sigmaFor(100, 1), 2); assert.equal(sigmaFor(0.0001, 1), 0.5); assert.equal(sigmaFor(null, null), null);
  assert.throws(() => newFight({ level: 1, sigma: 0, price: 1, seed: 1 }));
});

type Tape = [number, number][];
const read = (f: string) => JSON.parse(readFileSync(new URL(`./fixtures/${f}.json`, import.meta.url), 'utf8'));
const tape = (k: string): Tape => read('market-tape')[k];
/** A whole fight on recorded prices, from `at` ms into the tape. */
function play(T: Tape, at: number, seed: number, pilot: (s: FightState, t: number) => 1 | -1 | 0, dt: number): FightState {
  const pre = T.filter((x) => x[0] <= at + 30_000).map(([t, p]) => ({ t, p })); const t0 = at + 30_000;
  const s = newFight({ level: 1, sigma: sigmaOf(pre)!, price: pre.at(-1)!.p, seed }); let i = pre.length;
  for (let t = t0; !s.over && t < t0 + 120_000; t += dt) { while (i < T.length && T[i]![0] <= t) tick(s, T[i++]![1]); hold(s, pilot(s, t)); step(s, dt); }
  return s;
}
test('on real prices every coin gives a fight: blows land and it ends, with one exchange or five', () => {
  const one = read('coinbase-tape'), five = read('market-tape');
  for (const [k, T] of [['BTC', five.BTC], ['ETH', five.ETH], ['SOL', five.SOL], ['BTC alone', one['BTC-USD']], ['ETH alone', one['ETH-USD']], ['SOL alone', one['SOL-USD']]] as [string, Tape][]) { const s = play(T, 5000, 2, (st) => (st.fireAt !== null ? 0 : 1), 16); assert.ok(s.over, k); assert.ok(s.landed + s.taken >= 6, `${k}: ${s.landed + s.taken} blows`); }
});
