// How the fight moves: lunges, knock-back, hit-stop, camera, the beam. Plain numbers in, plain numbers out, as worklets, so
// it runs on the UI thread at the screen's own rate and can be tested in node (tests/fight-motion.test.ts). Distances are in
// fighter sizes, so a phone and a desktop move alike. Rules live in engine.ts: nothing here decides who wins.

/** Which sheet, which of its frames, how fast. */
export type Clip = { sheet: number; frames: readonly number[]; fps: number; loop: boolean };
export const BO_SHEETS = ['bo-idle', 'bo-long', 'bo-short', 'bo-punch', 'bo-hit', 'bo-ko', 'bo-win', 'bo-lose', 'bo-streak'] as const;
export const LASER_SHEETS = ['laser-idle', 'laser-rage', 'laser-attack', 'laser-hit', 'laser-ko', 'laser-win', 'laser-taunt', 'laser-panic', 'laser-lose'] as const;
export type BoClip = 'idle' | 'ready' | 'duck' | 'punch' | 'punch2' | 'hit' | 'ko' | 'win' | 'lose' | 'fire';
export type LaserClip = 'idle' | 'charge' | 'beam' | 'bash' | 'hit' | 'ko' | 'win' | 'taunt' | 'panic' | 'lose';
export const BO: Record<BoClip, Clip> = {
  idle: { sheet: 0, frames: [0, 1, 2, 3, 4, 5, 4, 3, 2, 1], fps: 8, loop: true },
  ready: { sheet: 0, frames: [0, 1, 2, 1], fps: 11, loop: true },
  duck: { sheet: 2, frames: [4, 3], fps: 24, loop: false },
  punch: { sheet: 3, frames: [2, 3, 3, 4, 5], fps: 15, loop: false },
  punch2: { sheet: 3, frames: [3, 3, 2, 4, 5], fps: 15, loop: false },
  hit: { sheet: 4, frames: [1, 2, 2, 4, 5], fps: 13, loop: false },
  ko: { sheet: 5, frames: [0, 1, 2, 3, 4, 5, 3, 4, 5], fps: 8, loop: false },
  win: { sheet: 6, frames: [0, 1, 2, 3, 4, 5], fps: 10, loop: true },
  lose: { sheet: 7, frames: [0, 1, 2, 3, 4, 5], fps: 7, loop: false },
  fire: { sheet: 8, frames: [0, 1, 2, 3, 4, 5, 4, 3, 2, 1], fps: 12, loop: true },
};
export const LASER: Record<LaserClip, Clip> = {
  idle: { sheet: 0, frames: [0, 1, 2, 3, 4, 5, 4, 3, 2, 1], fps: 8, loop: true },
  charge: { sheet: 1, frames: [0, 1], fps: 9, loop: true },
  beam: { sheet: 2, frames: [2, 3, 2, 3, 4, 5], fps: 13, loop: false },
  bash: { sheet: 0, frames: [2, 3, 3, 1], fps: 13, loop: false },
  hit: { sheet: 3, frames: [1, 2, 2, 4, 5], fps: 13, loop: false },
  ko: { sheet: 4, frames: [0, 1, 2, 3, 4, 5, 3, 4, 5], fps: 8, loop: false },
  win: { sheet: 5, frames: [0, 1, 2, 3, 4, 5], fps: 10, loop: true },
  taunt: { sheet: 6, frames: [0, 1, 2, 3, 4, 5, 4, 3, 2, 1], fps: 9, loop: true },
  panic: { sheet: 7, frames: [0, 1, 2, 3, 4, 5, 4, 3, 2, 1], fps: 11, loop: true },
  lose: { sheet: 8, frames: [0, 1, 2, 3, 4, 5], fps: 7, loop: false },
};

export type Body = { x: number; vx: number; y: number; vy: number; r: number; vr: number; s: number; vs: number; /** Milliseconds into a lunge, or -1. */ lunge: number; reach: number };
export type Spark = { t: number; who: 0 | 1; big: number; seed: number };
export type Sim = {
  t: number; freeze: number; slow: number; calm: boolean;
  bo: Body; laser: Body;
  boClip: BoClip; boT: number; laserClip: LaserClip; laserT: number;
  /** What each does when a one-shot ends. */ boRest: BoClip; laserRest: LaserClip;
  side: number; lean: number;
  zoom: number; vz: number; trauma: number;
  /** A blow on its way: lands when the lunge gets there. */ due: { by: 0 | 1; big: number } | null;
  charge: number; chargeMs: number; beam: number; beamLow: boolean;
  sparks: Spark[]; flash: number;
  /** Counts blows that landed, for tests and for whoever draws the marks. */ contacts: number;
};
const body = (): Body => { 'worklet'; return { x: 0, vx: 0, y: 0, vy: 0, r: 0, vr: 0, s: 0, vs: 0, lunge: -1, reach: 0 }; };
export const newSim = (calm = false): Sim => {
  'worklet';
  return { t: 0, freeze: 0, slow: 0, calm, bo: body(), laser: body(), boClip: 'idle', boT: 0, laserClip: 'idle', laserT: 0, boRest: 'idle', laserRest: 'idle', side: 0, lean: 0, zoom: 0, vz: 0, trauma: 0, due: null, charge: -1, chargeMs: 1, beam: -1, beamLow: false, sparks: [], flash: 0, contacts: 0 };
};

/** A lunge gets there in 48 ms: three frames, well inside the 100 ms an answer may take. */
export const CONTACT_MS = 48;
const BACK_MS = 250, BEAM_MS = 340, SPARK_MS = 420;

const setBo = (m: Sim, c: BoClip) => { 'worklet'; m.boClip = c; m.boT = 0; };
const setLaser = (m: Sim, c: LaserClip) => { 'worklet'; m.laserClip = c; m.laserT = 0; };
const DOWN = (m: Sim) => { 'worklet'; return m.boClip === 'ko' || m.laserClip === 'ko'; };

/** A blow: `big` is 0..1. The attacker lunges, and everything else happens at contact. */
export function strike(m: Sim, by: 0 | 1, big: number) {
  'worklet';
  if (DOWN(m)) return;
  const a = by === 0 ? m.bo : m.laser;
  a.lunge = 0; a.reach = m.calm ? 0.12 : 0.4 + 0.1 * big;
  if (by === 0) setBo(m, m.contacts % 2 ? 'punch2' : 'punch'); else setLaser(m, 'bash');
  m.due = { by, big };
}
function contact(m: Sim) {
  'worklet';
  const { by, big } = m.due!; m.due = null; m.contacts++;
  const v = by === 0 ? m.laser : m.bo, away = by === 0 ? 1 : -1;
  if (by === 0) setLaser(m, 'hit'); else setBo(m, 'hit');
  m.sparks = [...m.sparks.slice(-2), { t: 0, who: by === 0 ? 1 : 0, big, seed: m.contacts }];
  if (m.calm) return;
  m.freeze = 55 + 55 * big;                       // hit-stop: the harder the blow, the longer the world holds
  v.vx += away * (3.2 + 3.4 * big); v.vr += away * (150 + 200 * big); v.vs -= 3 + 3 * big; if (big > 0.55) v.vy -= 2.4 * big;
  m.trauma = Math.min(1, m.trauma + 0.3 + 0.4 * big); m.vz += 0.9 + 1.4 * big;
  if (by === 1) m.flash = 1;
}
export function startCharge(m: Sim, ms: number) { 'worklet'; if (DOWN(m)) return; m.charge = 0; m.chargeMs = ms; setLaser(m, 'charge'); }
/** The shot. `hit` 0 = he ducked, 1 = it burned. */
export function fire(m: Sim, hit: 0 | 1) {
  'worklet';
  if (DOWN(m)) return;
  m.charge = -1; m.beam = 0; m.beamLow = hit === 1; setLaser(m, 'beam');
  if (hit) { setBo(m, 'hit'); m.sparks = [...m.sparks.slice(-2), { t: 0, who: 0, big: 1, seed: m.t }]; m.flash = 1; }
  if (m.calm) return;
  m.laser.vx += 1.6; m.trauma = Math.min(1, m.trauma + (hit ? 0.75 : 0.35));
  if (hit) { m.freeze = 80; m.bo.vx -= 5.4; m.bo.vr -= 300; m.bo.vy -= 2; }
}
export function takeSide(m: Sim, side: number) {
  'worklet';
  m.side = side;
  if (side && !m.calm) { m.bo.vs += 2.2; m.bo.vr += side * 60; }
}
/** The end: slow motion on a knockout, then the winner celebrates. */
export function finish(m: Sim, win: boolean, ko: boolean) {
  'worklet';
  m.due = null; m.charge = -1; m.side = 0;
  if (ko) {
    if (win) { setLaser(m, 'ko'); setBo(m, 'punch'); m.boRest = 'win'; } else { setBo(m, 'ko'); setLaser(m, 'bash'); m.laserRest = 'win'; }
    m.sparks = [...m.sparks.slice(-2), { t: 0, who: win ? 1 : 0, big: 1, seed: m.t + 1 }];
    if (!m.calm) { const v = win ? m.laser : m.bo, away = win ? 1 : -1; m.freeze = 170; m.slow = 1100; m.trauma = 1; m.vz += 3.4; v.vx += away * 4.2; v.vy -= 5; v.vr += away * 160; }
  } else { setBo(m, win ? 'win' : 'lose'); setLaser(m, win ? 'lose' : 'win'); m.boRest = win ? 'win' : 'lose'; m.laserRest = win ? 'lose' : 'win'; }
}

/** A damped spring that arrives: too small to see is zero. Left to shrink for ever, an angle becomes 1e-310deg, which Android
 *  can't read, and the app closes. */
const spring = (x: number, v: number, to: number, k: number, d: number, dt: number): [number, number] => {
  'worklet';
  const nv = (v + (to - x) * k * dt) / (1 + d * dt), nx = x + nv * dt;
  return Math.abs(nx - to) < 1e-6 && Math.abs(nv) < 1e-5 ? [to, 0] : [nx, nv];
};
function moveBody(b: Body, lean: number, dt: number) {
  'worklet';
  [b.x, b.vx] = spring(b.x, b.vx, 0, 170, 17, dt);
  [b.r, b.vr] = spring(b.r, b.vr, lean, 260, 17, dt);
  [b.s, b.vs] = spring(b.s, b.vs, 0, 420, 15, dt);
  b.vy += 26 * dt; b.y += b.vy * dt; if (b.y > 0) { b.y = 0; if (b.vy > 1.2) b.vs -= b.vy * 0.7; b.vy = 0; }
}
export const frameOf = (c: Clip, ms: number) => { 'worklet'; const i = Math.floor((ms / 1000) * c.fps); return c.frames[c.loop ? i % c.frames.length : Math.min(i, c.frames.length - 1)]!; };
const clipMs = (c: Clip) => { 'worklet'; return (c.frames.length / c.fps) * 1000; };

function one(m: Sim, real: number) {
  'worklet';
  m.t += real;
  m.trauma = Math.max(0, m.trauma - real / 420);
  m.flash = Math.max(0, m.flash - real / 260);
  if (m.freeze > 0) { m.freeze -= real; return; }                          // the world holds, the shake doesn't
  let k = 1;
  if (m.slow > 0) { m.slow -= real; k = 0.28; }
  const ms = real * k, dt = ms / 1000;
  for (const b of [m.bo, m.laser]) {
    if (b.lunge < 0) continue;
    b.lunge += ms;
    if (m.due && b === (m.due.by === 0 ? m.bo : m.laser) && b.lunge >= CONTACT_MS) contact(m);
    if (b.lunge >= CONTACT_MS + BACK_MS) b.lunge = -1;
  }
  const lean = m.side === 0 ? 0 : m.side > 0 ? 7 : 3;
  moveBody(m.bo, lean, dt); moveBody(m.laser, 0, dt);
  [m.zoom, m.vz] = spring(m.zoom, m.vz, 0, 130, 17, dt);
  m.boT += ms; m.laserT += ms;
  if (m.charge >= 0) m.charge = Math.min(1, m.charge + ms / m.chargeMs);
  if (m.beam >= 0) { m.beam += ms; if (m.beam > BEAM_MS) m.beam = -1; }
  for (const s of m.sparks) s.t += ms;
  if (m.sparks.length && m.sparks[0]!.t > SPARK_MS) m.sparks = m.sparks.filter((s) => s.t <= SPARK_MS);
  if (!BO[m.boClip].loop && m.boClip !== 'duck' && m.boClip !== m.boRest && m.boClip !== 'ko' && m.boT >= clipMs(BO[m.boClip])) setBo(m, m.boRest);
  if (!LASER[m.laserClip].loop && m.laserClip !== m.laserRest && m.laserClip !== 'ko' && m.laserT >= clipMs(LASER[m.laserClip])) setLaser(m, m.laserRest);
}
/** Moves everything on by `ms` of real time, in steps of at most 8 ms. */
export function advance(m: Sim, ms: number) {
  'worklet';
  for (let left = Math.min(ms, 100); left > 0; left -= 8) one(m, Math.min(8, left));
}
/** The stance to hold between blows. Never cuts a punch or a hit short. */
export function rest(m: Sim, bo: BoClip, laser: LaserClip) {
  'worklet';
  if (m.boRest !== bo) { const was = m.boRest; m.boRest = bo; if (m.boClip === was || m.boClip === 'duck' || (bo === 'duck' && m.boClip !== 'hit' && m.boClip !== 'ko')) setBo(m, bo); }
  if (m.laserRest !== laser) { const was = m.laserRest; m.laserRest = laser; if (m.laserClip === was) setLaser(m, laser); }
}

/** A copy of the sparks to hand to the drawing. It lives here because the React Compiler lifts small inner functions out of a
 *  hook, and Android closes the app when UI-thread code calls one (tests/ui-thread.test.ts). */
export function sparksOf(m: Sim): Spark[] {
  'worklet';
  const out: Spark[] = [];
  for (const s of m.sparks) out.push({ t: s.t, who: s.who, big: s.big, seed: s.seed });
  return out;
}

/** What to draw this frame. */
export type Frame = {
  bx: number; by: number; br: number; bsx: number; bsy: number; bSheet: number; bFrame: number;
  lx: number; ly: number; lr: number; lsx: number; lsy: number; lSheet: number; lFrame: number;
  cx: number; cy: number; cz: number; cr: number;
  aim: number; beam: number; low: number; flash: number;
};
const lungeAt = (b: Body) => { 'worklet'; if (b.lunge < 0) return 0; if (b.lunge < CONTACT_MS) { const p = b.lunge / CONTACT_MS; return b.reach * (1 - (1 - p) * (1 - p)); } const q = (b.lunge - CONTACT_MS) / BACK_MS; return b.reach * (1 - q) * (1 - q); };
export function draw(m: Sim): Frame {
  'worklet';
  const q = m.trauma * m.trauma, a = m.t;
  const sq = (b: Body): [number, number] => { 'worklet'; const s = Math.max(-0.3, Math.min(0.3, b.s)); return [1 - s * 0.7, 1 + s]; };
  const [bsx, bsy] = sq(m.bo), [lsx, lsy] = sq(m.laser);
  const bc = BO[m.boClip], lc = LASER[m.laserClip];
  return {
    bx: m.bo.x + lungeAt(m.bo), by: m.bo.y, br: m.bo.r + lungeAt(m.bo) * 22, bsx, bsy, bSheet: bc.sheet, bFrame: frameOf(bc, m.boT),
    lx: m.laser.x - lungeAt(m.laser), ly: m.laser.y, lr: m.laser.r - lungeAt(m.laser) * 22, lsx, lsy, lSheet: lc.sheet, lFrame: frameOf(lc, m.laserT),
    cx: q * 0.075 * Math.sin(a * 0.083 + 1), cy: q * 0.06 * Math.sin(a * 0.101 + 4), cr: q * 1.5 * Math.sin(a * 0.071), cz: 1 + Math.max(-0.02, Math.min(0.16, m.zoom)),
    aim: m.charge < 0 ? 0 : 0.25 + 0.75 * m.charge, beam: m.beam < 0 ? 0 : m.beam < 40 ? m.beam / 40 : Math.max(0, Math.min(1, (BEAM_MS - m.beam) / 160)), low: m.beamLow ? 1 : 0, flash: m.flash,
  };
}
