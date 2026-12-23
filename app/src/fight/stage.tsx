// The fight on screen: the clay arena, the live price across its sky with the two lines where the next blows land, Bo and
// LASER with every pose loaded, his beam, the sparks and the camera. Movement is worked out in motion.ts on the UI thread;
// this file only draws it. The money rounds' own arena is ui/arena-stage.tsx; both share the same art.
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { ARENA } from '@/ui/arena-stage';
import { SPRITES, spriteMeta, type SpriteName } from '@/ui/sprite';
import { C, FONT } from '@/ui/tokens';
import { ChartLine } from './chart-line';
import { BO_SHEETS, LASER_SHEETS, type Frame, type Spark } from './motion';
import { Beam, Bursts, Mover, useCamera } from './parts';

/** One sheet of a fighter: always mounted, so a new pose never flashes empty; only the sheet in use is visible. */
function Sheet({ name, i, size, frame, laser, onReady }: { name: SpriteName; i: number; size: number; frame: SharedValue<Frame>; laser: boolean; onReady?: () => void }) {
  const m = spriteMeta[name], d = (size * m.size) / spriteMeta[laser ? 'laser-idle' : 'bo-idle'].size;
  const show = useAnimatedStyle(() => ({ opacity: (laser ? frame.get().lSheet : frame.get().bSheet) === i ? 1 : 0 }));
  const roll = useAnimatedStyle(() => ({ transform: [{ translateX: (laser ? frame.get().lSheet : frame.get().bSheet) === i ? -(laser ? frame.get().lFrame : frame.get().bFrame) * d : 0 }] }));
  return (
    <Animated.View style={[{ position: 'absolute', width: d, height: d, left: (size - d) / 2, bottom: 0, overflow: 'hidden' }, show]}>
      <Animated.View style={[{ width: d * m.frames, height: d }, roll]}><Image source={SPRITES[name]} onLoad={onReady} onError={onReady} style={{ width: d * m.frames, height: d }} contentFit="fill" cachePolicy="memory" /></Animated.View>
    </Animated.View>
  );
}
/** What the chart shows right now. Times are milliseconds before now. */
export type ChartView = { pts: { ago: number; p: number }[]; hit: number | null; hurt: number | null; tone: 'none' | 'up' | 'down'; /** One blow, as a share of the price. */ unit: number };
export type ChartApi = { show(v: ChartView): void };
const SPAN = 9000, HEAD = 0.66;
/** The live price, wide and big, with the line where your next punch lands and the line where his does. */
const Chart = memo(function Chart({ w, h, ref }: { w: number; h: number; ref: Ref<ChartApi> }) {
  const [v, setV] = useState<ChartView | null>(null);
  const range = useRef<{ lo: number; hi: number } | null>(null);
  useImperativeHandle(ref, () => ({ show(n) {
    if (!n.pts.length) { range.current = null; setV(null); return; }
    let lo = Infinity, hi = -Infinity;
    for (const { ago, p } of n.pts) if (ago <= SPAN) { lo = Math.min(lo, p); hi = Math.max(hi, p); }
    for (const p of [n.hit, n.hurt]) if (p !== null) { lo = Math.min(lo, p); hi = Math.max(hi, p); }
    const mid = (lo + hi) / 2, half = Math.max((hi - lo) / 2, mid * n.unit * 2.2) * 1.08, r = range.current;
    // the scale eases to its new size instead of jumping
    range.current = r ? { lo: r.lo + (mid - half - r.lo) * 0.14, hi: r.hi + (mid + half - r.hi) * 0.14 } : { lo: mid - half, hi: mid + half };
    setV({ ...n, pts: n.pts, unit: n.unit });
  } }), []);
  if (!v || !range.current) return <View style={{ width: w, height: h }} />;
  const { lo, hi } = range.current, y = (p: number) => Math.max(6, Math.min(h - 6, 6 + (1 - (p - lo) / (hi - lo)) * (h - 12))), x = (ago: number) => w * HEAD * (1 - ago / SPAN);
  let d = '', lx = -99, x0 = 0;
  for (const { ago, p } of v.pts) {
    if (ago > SPAN * 1.08) continue;
    const px = x(ago), py = y(p); if (px - lx < 2.5 && ago > 0) continue;
    if (!d) x0 = px;
    d += `${d ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`; lx = px;
  }
  const end = v.pts[v.pts.length - 1]!, ex = x(0), ey = y(end.p); d += `L${ex.toFixed(1)},${ey.toFixed(1)}`;
  const edge = w < 600 ? 0 : w * 0.16;                     // a wide arena has a tower on each side: the labels stop before it
  const color = v.tone === 'up' ? C.up : v.tone === 'down' ? C.down : C.brand;
  // the lines stay at their prices; when they are close (or both off the scale while it eases) the two names keep 20 px apart
  const apart = v.hit !== null && v.hurt !== null ? Math.max(0, 20 - Math.abs(y(v.hit) - y(v.hurt))) : 0, low = v.hit !== null && v.hurt !== null ? Math.min(v.hit, v.hurt) : null;
  const mark = (p: number, c: string, text: string) => (
    <>
      <View style={{ position: 'absolute', left: ex + 12, right: edge + 76, top: y(p) - 1.5, height: 3, borderRadius: 2, backgroundColor: c }} />
      <Text style={{ ...FONT.bold, position: 'absolute', right: edge + 16, top: y(p) - 11 + (p === low ? apart : 0), fontSize: 16, lineHeight: 22, color: c }}>{text}</Text>
    </>
  );
  return (
    <View pointerEvents="none" style={{ width: w, height: h }}>
      <ChartLine w={w} h={h} d={d} from={x0} x={ex} y={ey} color={color} />
      {v.hit !== null ? mark(v.hit, C.up, 'Punch') : null}
      {v.hurt !== null ? mark(v.hurt, C.down, 'Ouch') : null}
    </View>
  );
});

/** The scene comes in as one picture: once the arena and both fighters are loaded, or after three seconds whatever is there. */
function useCurtain(pieces: number) {
  const o = useSharedValue(0), left = useRef(pieces);
  const open = useCallback(() => { o.set(withTiming(1, { duration: 220 })); }, [o]);
  useEffect(() => { const h = setTimeout(open, 3000); return () => clearTimeout(h); }, [open]);
  return { style: useAnimatedStyle(() => ({ opacity: o.get() })), one: useCallback(() => { if (--left.current === 0) open(); }, [open]) };
}
/** Where everything stands, from the size of the stage alone. */
function geom(w: number, h: number) {
  const phone = w < 600, art = phone ? ARENA.phone : ARENA.wide;
  const imgW = w * 1.12, imgH = imgW * art.ratio, at = h - imgH * (phone ? 0.97 : 0.86);
  return { art, imgW, imgH, at, feet: at + imgH * art.feet, size: phone ? Math.min(w * 0.47, h * 0.36) : Math.min(w * 0.27, h * 0.42), meX: w * (phone ? 0.27 : 0.33), themX: w * (phone ? 0.75 : 0.68) };
}

/** The whole picture. `top` is what the bars above need: the chart starts under it. */
export const FightStage = memo(function FightStage({ w, h, top, quiet, frame, sparks, chart }: { w: number; h: number; top: number; /** Behind a title: the line steps back. */ quiet: boolean; frame: SharedValue<Frame>; sparks: SharedValue<Spark[]>; chart: Ref<ChartApi> }) {
  const { art, imgW, imgH, at, feet, size, meX, themX } = geom(w, h);
  const eye = { x: themX - size * 0.1, y: feet - size * 0.6 }, chartH = Math.max(120, feet - size * 0.72 - top);
  const cam = useCamera(frame, size), curtain = useCurtain(3);
  const hurt = useAnimatedStyle(() => ({ opacity: frame.get().flash * 0.26 }));
  return (
    <View style={{ width: w, height: h, overflow: 'hidden', backgroundColor: '#000' }}>
      <Animated.View style={[{ width: w, height: h, transformOrigin: ['50%', feet - size * 0.3, 0] }, cam, curtain.style]}>
        <Image source={art.src} onLoad={curtain.one} onError={curtain.one} style={{ position: 'absolute', left: (w - imgW) / 2, top: at, width: imgW, height: imgH }} contentFit="fill" />
        <View style={{ position: 'absolute', left: 0, top, opacity: quiet ? 0.22 : 1 }}><Chart ref={chart} w={w} h={chartH} /></View>
        <LinearGradient colors={['rgba(0,0,0,0)', '#000000', '#000000']} locations={[0, (imgH * 0.14 - 3) / (imgH * 0.14 + 24), 1]} style={{ position: 'absolute', left: -24, right: -24, bottom: -24, height: imgH * 0.14 + 24 }} pointerEvents="none" />
        {[true, false].map((laser) => <Mover key={`${laser}`} laser={laser} size={size} x={laser ? themX : meX} feet={feet} frame={frame}>{(laser ? LASER_SHEETS : BO_SHEETS).map((n, i) => <Sheet key={n} name={n} i={i} size={size} frame={frame} laser={laser} onReady={i === 0 ? curtain.one : undefined} />)}</Mover>)}
        <Beam x={eye.x} y={eye.y} toX={meX + size * 0.16} headY={feet - size * 0.5} overY={feet - size * 0.78} size={size} frame={frame} />
        <Bursts xs={[meX + size * 0.1, themX - size * 0.04]} y={feet - size * 0.42} size={size} sparks={sparks} />
      </Animated.View>
      <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: C.down }, hurt]} />
    </View>
  );
});
/** Where a blow's number pops up, in the stage. */
export const numberSpot = (w: number, h: number, who: 0 | 1) => { const g = geom(w, h); return { x: who === 0 ? g.meX : g.themX, y: g.feet - g.size * 0.95 }; };
