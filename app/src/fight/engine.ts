// The fight you play: hold a side while the price goes that way, let go to duck. Pure rules, no drawing and no clock of
// its own, so every fight can be replayed and tested on recorded prices (tests/fight-engine.test.ts).
//
// - Real moves only. `tick` takes a real price; what it earns you is side x move, measured against how fast the coin has
//   been moving (sigma), so a quiet coin and a wild one hit alike. Each time that adds up to one BLOW, a blow lands: yours
//   if you were right, LASER's if you were wrong.
// - What you are up or down carries over when you let go or switch. Otherwise a flick of the thumb would erase every loss.
// - LASER charges, then fires. Holding: it burns. Let go: Bo ducks under it. Let go in the last moment: perfect.
// - Nothing here is money: free practice, no stake, nothing sent anywhere.

/** 1 = long, -1 = short, 0 = hands off (ducking). */
export type Side = 1 | -1 | 0;
export type FightEvent =
  | { k: 'blow'; by: 'you' | 'laser'; dmg: number; combo: number; power: boolean }
  | { k: 'charge'; ms: number }
  | { k: 'beam'; hit: 'burn' | 'duck' | 'perfect'; dmg: number }
  | { k: 'full' }                      // ⚡ is ready
  | { k: 'power'; on: boolean }
  | { k: 'last' }                      // the last ten seconds
  | { k: 'quiet'; on: boolean }        // the price feed stopped (or came back): the fight waits
  | { k: 'end'; win: boolean; ko: boolean };

export type FightState = {
  level: number; sigma: number; rng: number;
  /** Milliseconds fought (a quiet feed stops it), and since the last real price. */
  t: number; sinceTick: number; quiet: boolean;
  price: number;
  side: Side; /** When the hands last came off, in fight time. */ offAt: number;
  you: number; laser: number; laserMax: number;
  /** Up (+) or down (-) since the last blow, in blows. */ run: number; blowAt: number;
  combo: number; best: number; landed: number; taken: number; ducks: number; perfects: number;
  /** 0..100; `powerUntil` while it burns. */ power: number; powerUntil: number;
  /** When LASER starts his next charge, and when the one under way fires. */ chargeAt: number; fireAt: number | null;
  last: boolean;
  over: { win: boolean; ko: boolean } | null;
};

export const FIGHT_MS = 60_000, LAST_MS = 10_000, HP = 100;
/** One blow is a move of this many of the coin's own one-second moves. */
export const BLOW = 0.85;
/** Blows never land closer together than the eye can follow. */
const BLOW_GAP_MS = 240;
const YOU_DMG = 4.6;
/** LASER hits a little harder every level. */
const laserDmg = (level: number) => Math.min(6, 3.5 + 0.2 * (level - 1)), burnDmg = (level: number) => Math.min(16, 9 + 0.7 * (level - 1));
export const COMBO_STEP = 0.1, COMBO_CAP = 6, POWER_X = 2, POWER_MS = 6000, LAST_X = 1.4;
/** Let go this close to the shot and the duck is perfect. */
export const PERFECT_MS = 340;
/** No real price for this long: the fight waits. */
export const QUIET_MS = 4000;

const rand = (s: FightState) => {               // mulberry32
  s.rng = (s.rng + 0x6d2b79f5) | 0;
  let x = Math.imul(s.rng ^ (s.rng >>> 15), 1 | s.rng);
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
};
/** How long LASER glows before he fires. */
export const chargeMs = (level: number) => Math.max(680, 1350 - 75 * (level - 1));
const restMs = (s: FightState) => Math.max(3600, 7600 - 380 * (s.level - 1)) * (0.8 + 0.4 * rand(s));
export const laserHp = (level: number) => Math.min(150, 66 + 9 * (level - 1));

export function newFight(a: { level: number; sigma: number; price: number; seed: number }): FightState {
  if (!(a.sigma > 0) || !(a.price > 0)) throw new Error('A fight needs a live price and how fast it moves.');
  const s: FightState = {
    level: a.level, sigma: a.sigma, rng: a.seed | 0, t: 0, sinceTick: 0, quiet: false, price: a.price, side: 0, offAt: -1e9,
    you: HP, laser: laserHp(a.level), laserMax: laserHp(a.level), run: 0, blowAt: -1e9, combo: 0, best: 0, landed: 0, taken: 0, ducks: 0, perfects: 0,
    power: 0, powerUntil: 0, chargeAt: 0, fireAt: null, last: false, over: null,
  };
  s.chargeAt = 4500 + 1500 * rand(s);           // time to land the first blows before he answers
  return s;
}

export const powered = (s: FightState) => s.t < s.powerUntil;
const heat = (s: FightState) => (powered(s) ? POWER_X : 1) * (s.last ? LAST_X : 1);

function end(s: FightState, ev: FightEvent[], ko: boolean) {
  // on a tie LASER keeps his belt, so hiding from him never wins
  const win = s.laser <= 0 ? s.you > 0 : s.you > 0 && s.you / HP > s.laser / s.laserMax;
  s.over = { win, ko };
  ev.push({ k: 'end', win, ko });
}
function charge(s: FightState, ev: FightEvent[], add: number) {
  if (powered(s)) return;                       // it burns down first, then fills again
  const was = s.power;
  s.power = Math.min(100, s.power + add);
  if (was < 100 && s.power === 100) ev.push({ k: 'full' });
}
function land(s: FightState, ev: FightEvent[]) {
  if (s.over || Math.abs(s.run) < 1 || s.t - s.blowAt < BLOW_GAP_MS) return;
  const mine = s.run > 0, size = Math.min(2.2, Math.abs(s.run));
  s.run = 0; s.blowAt = s.t;
  if (mine) {
    s.combo++; s.best = Math.max(s.best, s.combo); s.landed++;
    const dmg = Math.round(YOU_DMG * size * heat(s) * (1 + COMBO_STEP * Math.min(COMBO_CAP, s.combo - 1)));
    s.laser = Math.max(0, s.laser - dmg);
    ev.push({ k: 'blow', by: 'you', dmg, combo: s.combo, power: powered(s) });
    charge(s, ev, 7);
  } else {
    s.combo = 0; s.taken++;
    const dmg = Math.round(laserDmg(s.level) * size * heat(s));
    s.you = Math.max(0, s.you - dmg);
    ev.push({ k: 'blow', by: 'laser', dmg, combo: 0, power: powered(s) });
    charge(s, ev, 3);
  }
  if (s.you <= 0 || s.laser <= 0) end(s, ev, true);
}

/** A new real price. */
export function tick(s: FightState, price: number): FightEvent[] {
  const ev: FightEvent[] = [];
  if (s.over || !(price > 0)) return ev;
  if (s.quiet) { s.quiet = false; s.price = price; ev.push({ k: 'quiet', on: false }); }   // the gap itself is nobody's blow
  s.sinceTick = 0;
  s.run += (s.side * Math.log(price / s.price)) / (s.sigma * BLOW);
  s.price = price;
  land(s, ev);
  return ev;
}

/** Take a side, or let go. */
export function hold(s: FightState, side: Side) {
  if (s.over || side === s.side) return;
  if (side === 0) s.offAt = s.t;
  s.side = side;
}

/** The prices where the next blow lands: yours and LASER's. Null with hands off. The chart draws them, so you can see a
 *  punch coming before it lands. */
export function blowLines(s: FightState): { hit: number; hurt: number } | null {
  if (!s.side || s.over) return null;
  const at = (to: number) => s.price * Math.exp(s.side * (to - Math.max(-1, Math.min(1, s.run))) * s.sigma * BLOW);
  return { hit: at(1), hurt: at(-1) };
}

/** Spend a full ⚡: blows count double both ways for six seconds. */
export function usePower(s: FightState): FightEvent[] {
  if (s.over || s.power < 100) return [];
  s.power = 0; s.powerUntil = s.t + POWER_MS;
  return [{ k: 'power', on: true }];
}

/** Time passes. Call it every frame; long gaps are walked in small steps, so 30 and 120 Hz fight the same fight. */
export function step(s: FightState, dt: number): FightEvent[] {
  const ev: FightEvent[] = [];
  for (let left = Math.min(dt, 1000); left > 0 && !s.over; left -= 16) advance(s, Math.min(16, left), ev);
  return ev;
}
function advance(s: FightState, dt: number, ev: FightEvent[]) {
  s.sinceTick += dt;
  if (!s.quiet && s.sinceTick > QUIET_MS) { s.quiet = true; ev.push({ k: 'quiet', on: true }); }
  if (s.quiet) return;
  const burning = powered(s);
  s.t += dt;
  if (burning && !powered(s)) ev.push({ k: 'power', on: false });
  if (!s.last && s.t >= FIGHT_MS - LAST_MS) { s.last = true; ev.push({ k: 'last' }); }
  land(s, ev);
  if (s.over) return;
  if (s.fireAt === null && s.t >= s.chargeAt) { const ms = chargeMs(s.level); s.fireAt = s.t + ms; ev.push({ k: 'charge', ms }); }
  if (s.fireAt !== null && s.t >= s.fireAt) {
    s.fireAt = null; s.chargeAt = s.t + restMs(s);
    if (s.side === 0) {
      const perfect = s.t - s.offAt <= PERFECT_MS;
      s.ducks++; if (perfect) s.perfects++;
      ev.push({ k: 'beam', hit: perfect ? 'perfect' : 'duck', dmg: 0 });
      charge(s, ev, perfect ? 30 : 10);
    } else {
      const dmg = Math.round(burnDmg(s.level) * (s.last ? LAST_X : 1));
      s.combo = 0; s.taken++;
      s.you = Math.max(0, s.you - dmg);
      ev.push({ k: 'beam', hit: 'burn', dmg });
    }
    if (s.you <= 0) return end(s, ev, true);
  }
  if (s.t >= FIGHT_MS) end(s, ev, false);
}

/** How far a coin moves in one second (standard deviation of the log move), from prices with their times in ms. */
export function sigmaOf(points: readonly { t: number; p: number }[]): number | null {
  if (points.length < 2) return null;
  const secs: number[] = [];
  let i = 0;
  for (let t = points[0]!.t; t <= points[points.length - 1]!.t; t += 1000) { while (i + 1 < points.length && points[i + 1]!.t <= t) i++; secs.push(points[i]!.p); }
  if (secs.length < 8) return null;
  let v = 0;
  for (let k = 1; k < secs.length; k++) v += Math.log(secs[k]! / secs[k - 1]!) ** 2;
  return Math.sqrt(v / (secs.length - 1)) || null;
}
/** The same from one-minute closes: a minute's move is sixty seconds' worth. */
export function sigmaOfMinutes(closes: readonly number[]): number | null {
  if (closes.length < 5) return null;
  let v = 0;
  for (let k = 1; k < closes.length; k++) v += Math.log(closes[k]! / closes[k - 1]!) ** 2;
  return Math.sqrt(v / (closes.length - 1) / 60) || null;
}
/** What a fight uses: the last seconds count most, held between half and twice the hour's own speed, so one still or wild
 *  minute can't make blows rain or stop. */
export function sigmaFor(recent: number | null, hour: number | null): number | null {
  if (recent === null) return hour;
  if (hour === null) return recent;
  return Math.min(hour * 2, Math.max(hour / 2, recent * 0.7 + hour * 0.3));
}
