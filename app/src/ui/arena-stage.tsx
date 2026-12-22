// The clay arena every 1v1 is fought in: a black sky with the live price line across it, the round platform, and the two
// fighters standing on it (you on the indigo side, your rival on the pink side). The art is empty on purpose
// (assets/art/arena-*.webp, docs/ART-3D.md): prices, poses and names are always drawn from real state.
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import Svg, { Defs, Ellipse, LinearGradient as SvgGradient, Path, RadialGradient, Stop } from 'react-native-svg';
import { headOf, Sprite, type SpriteName } from '@/ui/sprite';
import { smooth } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';

/** Fractions of each picture's height: where the platform's far edge is, and where fighters put their feet. */
const ART = {
  phone: { src: require('../../assets/art/arena-phone.webp'), ratio: 536 / 1024, far: 0.483, feet: 0.71 },
  wide: { src: require('../../assets/art/arena-wide.webp'), ratio: 534 / 1536, far: 0.466, feet: 0.7 },
} as const;
/** A sprite frame keeps this much empty space under the feet (PAD in scripts/make-sprites.py). */
const FEET_PAD = 0.06;

export type Plate = { text: string; chip?: string };
/** The name over a fighter's head, centred on it, kept inside the stage. */
function NamePlate({ p, x, bottom, w, color }: { p: Plate; x: number; bottom: number; w: number; color: string }) {
  const half = Math.min(x, w - x, 110) - 8;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: x - half, width: half * 2, bottom, alignItems: 'center' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 28, paddingHorizontal: 11, borderRadius: 14, backgroundColor: color }}>
        <Text numberOfLines={1} style={{ ...FONT.bold, fontSize: 14, letterSpacing: -0.1, color: '#fff', flexShrink: 1 }}>{p.text}</Text>
        {p.chip ? <Text style={{ ...FONT.semi, fontSize: 14, color: '#fff', opacity: 0.86 }}>{p.chip}</Text> : null}
      </View>
    </View>
  );
}

/** Soft contact shadow where a fighter touches the clay. */
function Shadow({ w, x, y }: { w: number; x: number; y: number }) {
  const h = w * 0.2;
  return (
    <Svg width={w} height={h} style={{ position: 'absolute', left: x - w / 2, top: y - h / 2 }} pointerEvents="none">
      <Defs><RadialGradient id="feet" cx="50%" cy="50%" rx="50%" ry="50%"><Stop offset="0" stopColor="#3A1F14" stopOpacity={0.55} /><Stop offset="0.6" stopColor="#3A1F14" stopOpacity={0.28} /><Stop offset="1" stopColor="#3A1F14" stopOpacity={0} /></RadialGradient></Defs>
      <Ellipse cx={w / 2} cy={h / 2} rx={w / 2} ry={h / 2} fill="url(#feet)" />
    </Svg>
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

export function ArenaStage({ w, h, line, entry, me = 'bo-idle', them = 'laser-idle', meKey, themKey, onMeDone, mePlate, themPlate, children, sky = 0 }: {
  w: number; h: number;
  /** Prices, oldest first. */
  line: number[]; entry?: number;
  me?: SpriteName; /** null: nobody there yet. */ them?: SpriteName | null;
  /** Change a key to replay the same animation. */
  meKey?: string; themKey?: string; onMeDone?: () => void;
  /** Who is fighting: a name (and a record, or "Free") over each head. */
  mePlate?: Plate; themPlate?: Plate;
  /** Drawn over the sky (the price, the clock). `sky` is the height it needs: the line starts under it. */
  children?: ReactNode; sky?: number;
}) {
  const art = w < 600 ? ART.phone : ART.wide;
  const imgW = w < 600 ? w * 1.1 : w;
  const imgH = imgW * art.ratio;
  const top = h - imgH;                       // the picture sits on the stage's bottom edge
  const feet = top + imgH * art.feet;
  const horizon = top + imgH * art.far;
  // the fighters are as big as the sky under the price allows, and never wider than their half
  const size = Math.min(w * (w < 600 ? 0.47 : 0.3), Math.max(120, feet - sky - (mePlate ? 26 : 6)));
  const plateAt = (head: number) => h - (feet + size * FEET_PAD) + size * head + 6;
  const meX = w * (w < 600 ? 0.26 : 0.31), themX = w * (w < 600 ? 0.755 : 0.7);
  return (
    <View style={{ width: w, height: h, overflow: 'hidden', backgroundColor: C.bg }}>
      <Image source={art.src} style={{ position: 'absolute', left: (w - imgW) / 2, top, width: imgW, height: imgH }} contentFit="fill" />
      <View style={{ position: 'absolute', left: 0, top: sky }}><SkyLine data={line} w={w} h={Math.max(60, horizon - sky)} entry={entry} /></View>
      <LinearGradient colors={['rgba(0,0,0,0)', '#000000']} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: imgH * 0.16 }} pointerEvents="none" />
      <Shadow w={size * 0.72} x={meX} y={feet - 2} />
      {them ? <Shadow w={size * 0.52} x={themX} y={feet - 2} /> : null}
      <Sprite key={`me-${meKey ?? ''}-${me}`} name={me} size={size} onDone={onMeDone} style={{ position: 'absolute', left: meX - size / 2, top: feet - size * (1 - FEET_PAD) }} />
      {them ? <Sprite key={`them-${themKey ?? ''}-${them}`} name={them} size={size} style={{ position: 'absolute', left: themX - size / 2, top: feet - size * (1 - FEET_PAD) }} /> : null}
      {mePlate ? <NamePlate p={mePlate} x={meX} w={w} bottom={plateAt(headOf(me))} color="#4A57E8" /> : null}
      {themPlate ? <NamePlate p={themPlate} x={themX} w={w} bottom={plateAt(them ? headOf(them) : 0.42)} color="#C2255F" /> : null}
      {children}
    </View>
  );
}
