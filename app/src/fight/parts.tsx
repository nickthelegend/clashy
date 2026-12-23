// The moving parts every arena shares: how a fighter lunges and is knocked back, LASER's beam, the burst where a blow lands,
// and the calls that set them off. The fight (stage.tsx) and the real clashes (ui/arena-stage.tsx) both use them, so a money
// round feels the same as practice. What moves and how far is worked out in motion.ts on the UI thread.
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import Animated, { useAnimatedStyle, useFrameCallback, useSharedValue, type SharedValue } from 'react-native-reanimated';
import Svg, { Circle, Defs, Ellipse, Polygon, RadialGradient, Stop } from 'react-native-svg';
import { scheduleOnUI } from 'react-native-worklets';
import { advance, draw, finish, fire, newSim, rest, sparksOf, startCharge, strike, takeSide, type BoClip, type Frame, type LaserClip, type Sim, type Spark } from './motion';

/** A sprite frame keeps this much empty space under the feet (PAD in scripts/make-sprites.py). */
export const FEET_PAD = 0.06;
/** Soft contact shadow where a fighter touches the clay. */
export function Shadow({ w, x, y }: { w: number; x: number; y: number }) {
  const h = w * 0.2;
  return (
    <Svg width={w} height={h} style={{ position: 'absolute', left: x - w / 2, top: y - h / 2 }} pointerEvents="none">
      <Defs><RadialGradient id="feet" cx="50%" cy="50%" rx="50%" ry="50%"><Stop offset="0" stopColor="#3A1F14" stopOpacity={0.55} /><Stop offset="0.6" stopColor="#3A1F14" stopOpacity={0.28} /><Stop offset="1" stopColor="#3A1F14" stopOpacity={0} /></RadialGradient></Defs>
      <Ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} fill="url(#feet)" />
    </Svg>
  );
}

export type StageApi = {
  strike(by: 0 | 1, big: number): void; charge(ms: number): void; fire(hit: 0 | 1): void; side(s: number): void;
  rest(bo: BoClip, laser: LaserClip): void; finish(win: boolean, ko: boolean): void; reset(): void;
};
const still: Frame = draw(newSim());
const NO_SPARKS: Spark[] = [];

/** The moving parts, and the calls that move them. `always` keeps the frames running (a fight); without it they run only
 *  while something moves, so an arena at rest costs the phone nothing. `seen` false holds an `always` one still. */
export function useFightStage(calm: boolean, always: boolean, seen = true) {
  const sim = useSharedValue<Sim | null>(null), frame = useSharedValue<Frame>(still), sparks = useSharedValue<Spark[]>(NO_SPARKS);
  const loop = useFrameCallback((i) => {
    'worklet';
    const m = sim.get() ?? newSim(calm);
    if (sim.get() === null) sim.set(m);
    advance(m, i.timeSincePreviousFrame ?? 16);
    frame.set(draw(m));
    if (m.sparks.length || sparks.get().length) sparks.set(sparksOf(m));
  }, always);
  const rest_ = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(rest_.current), []);
  useEffect(() => { if (always) loop.setActive(seen); }, [always, seen, loop]);
  const api = useMemo<StageApi>(() => {
    const wake = () => { if (always) return; loop.setActive(true); clearTimeout(rest_.current); rest_.current = setTimeout(() => loop.setActive(false), 2600); };
    const on = <A extends unknown[]>(f: (m: Sim, ...a: A) => void) => (...a: A) => { wake(); scheduleOnUI((...b: A) => { 'worklet'; const m = sim.get() ?? newSim(calm); if (sim.get() === null) sim.set(m); f(m, ...b); }, ...a); };
    return { strike: on(strike), charge: on(startCharge), fire: on(fire), side: on(takeSide), rest: on(rest), finish: on(finish), reset: () => scheduleOnUI(() => { 'worklet'; sim.set(newSim(calm)); }) };
  }, [sim, calm, always, loop]);
  return { frame, sparks, api };
}

/** Moves a fighter (whatever draws it) and its shadow: lunges, knock-back, hops, squash. */
export function Mover({ laser, size, x, feet, frame, children }: { laser: boolean; size: number; x: number; feet: number; frame: SharedValue<Frame>; children: ReactNode }) {
  const st = useAnimatedStyle(() => {
    const f = frame.get();
    return { transform: laser
      ? [{ translateX: f.lx * size }, { translateY: f.ly * size }, { rotate: `${f.lr}deg` }, { scaleX: f.lsx }, { scaleY: f.lsy }]
      : [{ translateX: f.bx * size }, { translateY: f.by * size }, { rotate: `${f.br}deg` }, { scaleX: f.bsx }, { scaleY: f.bsy }] };
  });
  const sh = useAnimatedStyle(() => { const f = frame.get(), up = Math.min(1, -(laser ? f.ly : f.by) * 1.4); return { opacity: 1 - 0.6 * up, transform: [{ translateX: (laser ? f.lx : f.bx) * size }, { scale: 1 - 0.3 * up }] }; });
  return (
    <>
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0 }, sh]}><Shadow w={size * (laser ? 0.52 : 0.72)} x={x} y={feet - 2} /></Animated.View>
      <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: x - size / 2, top: feet - size * (1 - FEET_PAD), width: size, height: size, transformOrigin: 'bottom' }, st]}>
        {children}
      </Animated.View>
    </>
  );
}

/** LASER's aim while he charges, then his shot: over Bo's head when he ducked, into his face when he didn't. */
export function Beam({ x, y, toX, headY, overY, size, frame }: { x: number; y: number; toX: number; headY: number; overY: number; size: number; frame: SharedValue<Frame> }) {
  const st = useAnimatedStyle(() => {
    const f = frame.get(), on = f.beam > 0, hit = f.low > 0 || !on;
    const ex = hit ? toX : -size * 0.3, ey = hit ? headY : overY, len = Math.hypot(x - ex, y - ey), a = Math.atan2(y - ey, x - ex);
    return { width: len, left: x - len, opacity: on ? 1 : f.aim > 0 ? 0.35 + 0.65 * Math.abs(Math.sin(f.aim * f.aim * 26)) : 0, transform: [{ rotate: `${a}rad` }, { scaleY: on ? f.beam : 0.14 + 0.1 * f.aim }] };
  });
  const core = useAnimatedStyle(() => ({ opacity: frame.get().beam > 0 ? 1 : 0 }));
  const h = Math.max(16, size * 0.13);
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: y - h / 2, height: h, borderRadius: h / 2, backgroundColor: '#FF3B30', justifyContent: 'center', transformOrigin: 'right' }, st]}>
      <Animated.View style={[{ height: h * 0.42, borderRadius: h / 2, backgroundColor: '#FFF3EC' }, core]} />
    </Animated.View>
  );
}

const STAR = Array.from({ length: 20 }, (_, i) => { const r = i % 2 ? 24 : i % 4 ? 38 : 50, a = (i / 20) * Math.PI * 2; return `${50 + r * Math.cos(a)},${50 + r * Math.sin(a)}`; }).join(' ');
const CHIPS = [[-0.9, -0.75], [0.2, -1.1], [1, -0.6], [0.85, 0.35], [-0.7, 0.45]] as const;
/** The burst where a blow lands: a flat clay star and five chips. Three slots, reused. */
export function Burst({ slot, xs, y, size, sparks }: { slot: number; xs: [number, number]; y: number; size: number; sparks: SharedValue<Spark[]> }) {
  const d = size * 0.62, [bx, lx] = xs;
  const st = useAnimatedStyle(() => {
    const s = sparks.get()[slot]; if (!s) return { opacity: 0, transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 0.1 }, { rotate: '0deg' }] };
    const p = Math.min(1, s.t / 190);
    return { opacity: s.t < 110 ? 1 : Math.max(0, 1 - (s.t - 110) / 120), transform: [{ translateX: (s.who === 0 ? bx : lx) - d / 2 }, { translateY: y - d / 2 + ((s.seed * 37) % 11 - 5) * size * 0.012 }, { scale: (0.45 + 0.75 * (1 - (1 - p) ** 3)) * (0.7 + 0.6 * s.big) }, { rotate: `${(s.seed * 47) % 90}deg` }] };
  });
  return (
    <>
      <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: d, height: d }, st]}>
        <Svg width={d} height={d} viewBox="0 0 100 100"><Polygon points={STAR} fill="#FFC94A" /><Circle cx={50} cy={50} r={17} fill="#FFF6DC" /></Svg>
      </Animated.View>
      {CHIPS.map((c, i) => <Chip key={i} c={c} i={i} slot={slot} xs={xs} y={y} size={size} sparks={sparks} />)}
    </>
  );
}
function Chip({ c, i, slot, xs, y, size, sparks }: { c: readonly [number, number]; i: number; slot: number; xs: [number, number]; y: number; size: number; sparks: SharedValue<Spark[]> }) {
  const d = Math.max(7, size * 0.055), [bx, lx] = xs, [vx, vy] = c;
  const st = useAnimatedStyle(() => {
    const s = sparks.get()[slot]; if (!s) return { opacity: 0, transform: [{ translateX: 0 }, { translateY: 0 }, { rotate: '0deg' }, { scale: 1 }] };
    const p = s.t / 420, reach = size * (0.5 + 0.5 * s.big) * (1 - (1 - p) ** 2);
    return { opacity: p < 0.6 ? 1 : Math.max(0, 1 - (p - 0.6) / 0.4), transform: [{ translateX: (s.who === 0 ? bx : lx) + vx * reach }, { translateY: y + vy * reach + size * 0.55 * p * p }, { rotate: `${p * 400 + i * 70}deg` }, { scale: 1 - 0.5 * p }] };
  });
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: -d / 2, top: -d / 2, width: d, height: d, borderRadius: d * 0.3, backgroundColor: i % 2 ? '#FFF6DC' : '#FF7DB3' }, st]} />;
}

/** The camera: shake, push-in and tilt for everything inside it. */
export function useCamera(frame: SharedValue<Frame>, size: number) {
  return useAnimatedStyle(() => { const f = frame.get(); return { transform: [{ translateX: f.cx * size }, { translateY: f.cy * size }, { rotate: `${f.cr}deg` }, { scale: f.cz }] }; });
}
/** The three bursts an arena keeps ready. */
export const Bursts = ({ xs, y, size, sparks }: { xs: [number, number]; y: number; size: number; sparks: SharedValue<Spark[]> }) => <>{[0, 1, 2].map((i) => <Burst key={i} slot={i} xs={xs} y={y} size={size} sparks={sparks} />)}</>;
