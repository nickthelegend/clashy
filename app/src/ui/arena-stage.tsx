// The clay arena every 1v1 is fought in: a black sky with the live price line across it, the round platform, and the two
// fighters standing on it (you on the indigo side, your rival on the pink side). The art is empty on purpose
// (assets/art/arena-*.webp, docs/ART-3D.md): prices, poses and names are always drawn from real state.
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import Animated, { useReducedMotion } from 'react-native-reanimated';
import Svg, { Defs, Ellipse, LinearGradient as SvgGradient, Path, Stop } from 'react-native-svg';
import { Beam, Bursts, FEET_PAD, Mover, useCamera, useFightStage } from '@/fight/parts';
import { Fighter, headOf, type SpriteName } from '@/ui/sprite';
import { smooth } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';

/** Fractions of each picture's height: where the platform's far edge is, and where fighters put their feet. */
export const ARENA = {
  phone: { src: require('../../assets/art/arena-phone.webp'), ratio: 536 / 1024, far: 0.483, feet: 0.71 },
  wide: { src: require('../../assets/art/arena-wide.webp'), ratio: 534 / 1536, far: 0.466, feet: 0.7 },
} as const;

export type Plate = { text: string; chip?: string };
/** The name over a fighter's head, centred on it, kept inside the stage. With `edge` it stands against its own side instead, so a
 *  long name can't reach the number between the fighters. */
function NamePlate({ p, x, bottom, w, color, edge }: { p: Plate; x: number; bottom: number; w: number; color: string; edge?: boolean }) {
  const half = Math.min(x, w - x, 110) - 8;
  return (
    <View pointerEvents="none" style={[{ position: 'absolute', bottom }, !edge ? { left: x - half, width: half * 2, alignItems: 'center' } : x < w / 2 ? { left: 8, width: w * 0.36, alignItems: 'flex-start' } : { right: 8, width: w * 0.36, alignItems: 'flex-end' }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 28, paddingHorizontal: 11, borderRadius: 14, backgroundColor: color }}>
        <Text numberOfLines={1} style={{ ...FONT.bold, fontSize: 14, letterSpacing: -0.1, color: '#fff', flexShrink: 1 }}>{p.text}</Text>
        {p.chip ? <Text style={{ ...FONT.semi, fontSize: 14, color: '#fff', opacity: 0.86 }}>{p.chip}</Text> : null}
      </View>
    </View>
  );
}

/** The price line behind the fighters. No axis and no labels: the number above it is the price. */
function SkyLine({ data, w, h, entry }: { data: number[]; w: number; h: number; entry?: number }) {
  if (data.length < 2) return null;
  let lo = Math.min(...data, entry ?? Infinity), hi = Math.max(...data, entry ?? -Infinity);
  const need = data[data.length - 1]! * 0.0008;
  if (hi - lo < need) { const mid = (hi + lo) / 2; lo = mid - need / 2; hi = mid + need / 2; }
  const x = (i: number) => (i / (data.length - 1)) * w * 0.94;
  const y = (v: number) => 10 + (1 - (v - lo) / (hi - lo)) * (h - 20);
  const pts = data.map((v, i) => [x(i), y(v)] as [number, number]);
  const d = smooth(pts);
  const [ex, ey] = pts[pts.length - 1]!;
  const last = data[data.length - 1]!;
  const color = entry === undefined ? C.brand : last >= entry ? C.up : C.down;
  return (
    <Svg width={w} height={h} pointerEvents="none">
      <Defs><SvgGradient id="sky" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor={color} stopOpacity={0.22} /><Stop offset="1" stopColor={color} stopOpacity={0} /></SvgGradient></Defs>
      <Path d={`${d} L${ex},${h} L0,${h}Z`} fill="url(#sky)" />
      {entry !== undefined ? <Path d={`M0,${y(entry)} L${w},${y(entry)}`} stroke={C.ink} strokeOpacity={0.45} strokeWidth={1.5} strokeDasharray="4 6" /> : null}
      <Path d={d} stroke={color} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <Ellipse cx={ex} cy={ey} rx={6} ry={6} fill={color} stroke="#000" strokeWidth={2.5} />
    </Svg>
  );
}

export function ArenaStage({ w, h, line, entry, me = 'bo-idle', them = 'laser-idle', big = 0.5, meKey, themKey, onMeDone, mePlate, themPlate, edge, children, sky = 0, live = entry !== undefined }: {
  w: number; h: number;
  /** Prices, oldest first. */
  line: number[]; entry?: number;
  /** A round is on: every pose is loaded ahead, so a blow shows the moment it lands. */ live?: boolean;
  me?: SpriteName; /** null: nobody there yet. */ them?: SpriteName | null;
  /** How hard the blow being acted out is, 0 to 1. */ big?: number;
  /** Change a key to replay the same animation. */
  meKey?: string; themKey?: string; onMeDone?: () => void;
  /** Who is fighting: a name (and a record, or "Free") over each head. */
  mePlate?: Plate; themPlate?: Plate;
  /** A number stands between the fighters: keep the names to the outer sides. */ edge?: boolean;
  /** Drawn over the sky (the price, the clock). `sky` is the height it needs: the line starts under it. */
  children?: ReactNode; sky?: number;
}) {
  const art = w < 600 ? ARENA.phone : ARENA.wide;
  const imgW = w < 600 ? w * 1.1 : w;
  const imgH = imgW * art.ratio;
  const top = h - imgH;                       // the picture sits on the stage's bottom edge
  const feet = top + imgH * art.feet;
  const horizon = top + imgH * art.far;
  // the fighters are as big as the sky under the price allows, and never wider than their half
  const size = Math.min(w * (w < 600 ? 0.47 : 0.3), Math.max(120, feet - sky - (mePlate ? 26 : 6)));
  const plateAt = (head: number) => h - (feet + size * FEET_PAD) + size * head + 6;
  const meX = w * (w < 600 ? 0.26 : 0.31), themX = w * (w < 600 ? 0.755 : 0.7);
  const { frame, sparks, api } = useFightStage(useReducedMotion(), false);
  const cam = useCamera(frame, size);
  // a blow is the same whoever keeps the score: the puncher lunges, LASER's eyes fire, a knockout goes to slow motion
  const blow = me === 'bo-punch' ? 'you' : me === 'bo-hit' && them === 'laser-attack' ? 'laser' : them === 'laser-melt' ? 'ko' : me === 'bo-ko' ? 'down' : null;
  useEffect(() => {
    if (blow === 'you') api.strike(0, big); else if (blow === 'laser') api.fire(1); else if (blow) api.finish(blow === 'ko', true);
  }, [blow, meKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <View style={{ width: w, height: h, overflow: 'hidden', backgroundColor: C.bg }}>
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width: w, height: h, transformOrigin: ['50%', feet - size * 0.3, 0] }, cam]}>
      <Image source={art.src} style={{ position: 'absolute', left: (w - imgW) / 2, top, width: imgW, height: imgH }} contentFit="fill" />
      <View style={{ position: 'absolute', left: 0, top: sky }}><SkyLine data={line} w={w} h={Math.max(60, horizon - sky)} entry={entry} /></View>
      {/* black well before the edge and 24 px past it: the camera drifts, and would lift a fade that stops there off the picture */}
      <LinearGradient colors={['rgba(0,0,0,0)', '#000000', '#000000']} locations={[0, (imgH * 0.16 - 3) / (imgH * 0.16 + 24), 1]} style={{ position: 'absolute', left: -24, right: -24, bottom: -24, height: imgH * 0.16 + 24 }} pointerEvents="none" />
      {them ? <Mover laser size={size} x={themX} feet={feet} frame={frame}><Fighter name={them} run={themKey} from={them === 'laser-attack' ? 2 : 0} size={size} live={live} /></Mover> : null}
      <Mover laser={false} size={size} x={meX} feet={feet} frame={frame}><Fighter name={me} run={meKey} from={me === 'bo-punch' ? 2 : 0} size={size} live={live} onDone={onMeDone} /></Mover>
      {them ? <Beam x={themX - size * 0.1} y={feet - size * 0.6} toX={meX + size * 0.16} headY={feet - size * 0.5} overY={feet - size * 0.78} size={size} frame={frame} /> : null}
      <Bursts xs={[meX + size * 0.1, themX - size * 0.04]} y={feet - size * 0.42} size={size} sparks={sparks} />
      </Animated.View>
      {mePlate ? <NamePlate p={mePlate} x={meX} w={w} bottom={plateAt(headOf(me))} color="#4A57E8" edge={edge} /> : null}
      {themPlate ? <NamePlate p={themPlate} x={themX} w={w} bottom={plateAt(them ? headOf(them) : 0.42)} color="#C2255F" edge={edge} /> : null}
      {children}
    </View>
  );
}
