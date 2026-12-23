// Touch (Nov 20): solo. A rolled market and a few target rings above and below the price, each with a payout priced
// from how much this market has really been moving (odds.ts). Pick one; if the price touches it before the bell you're
// paid the multiplier, the moment it touches. The bell without a touch: the stake is gone.
// p: { rings = 3, dir = 'both' | 'up' | 'down' }
import { startOf } from '../kit/wallet-round';
import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { ZoomIn, useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { Row, Txt } from '@/ui/kit';
import { Scrub } from '@/ui/scrub';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { fallbackSigma, nameOf, tickerOf, useLivePool, type PoolKey } from '../feed';
import { GT, Go, MarketHead, Pill, PxChart, Waiting, fmtPx, lengthLabel, useClock, useDock, usePlay, useRoll, useStage, useKnock, above, poolList, type GameApi } from '../kit';
import { fmtX, payoutFor, pick, pTouch, sigmaOf, signedPct } from '../odds';

/** `k` is the ring's place, nearest first: its distance and payout move with the odds until you pick it. */
type Ring = { k: number; d: number; mult: number; up: boolean };
const K = [0.45, 0.9, 1.5, 2.2];
const same = (a: Ring | null, b: Ring) => !!a && a.k === b.k && a.up === b.up;

export default function Touch({ g }: { g: GameApi }) {
  const { def } = g;
  const dir = (def.p?.dir as 'both' | 'up' | 'down') ?? 'both';
  const nRings = Math.max(1, Math.min(4, Number(def.p?.rings ?? 3)));
  const play = usePlay();
  const { style: knocked, knock } = useKnock();
  const live = useLivePool(def.pool as PoolKey[]);
  const [sym, setSym] = useState<string | null>(null);
  const [ring, setRing] = useState<Ring | null>(null);
  const [entry, setEntry] = useState<number | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [locked, setLocked] = useState<Ring | null>(null);
  const left = useClock(endsAt);
  const settled = useRef(false);
  useEffect(() => { if (!sym && live.length) setSym(pick(live)); }, [sym, live.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useRoll(useMemo(() => poolList(def.pool), [def.pool]), sym ? [sym] : null, 800);

  // the rings, priced from the last ten minutes of this market's moves
  const sigma = sym ? sigmaOf(g.feed, sym, fallbackSigma(sym)) : 0;
  const rings = useMemo(() => {
    if (!sym || !sigma) return [];
    const step = sigma * Math.sqrt(Math.max(def.secs, 1));
    const ks = K.slice(0, nRings);
    const make = (up: boolean) => ks.map((x, k) => { const d = Math.max(0.0002, x * step); return { k, d, up, mult: payoutFor(pTouch(d, sigma, def.secs)) }; });
    return dir === 'up' ? make(true) : dir === 'down' ? make(false) : [...make(true), ...make(false)];
  }, [sym, Math.round(sigma * 1e7), def.secs, dir, nRings]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = async () => {
    if (!sym || !ring) return;
    const m = g.feed.mark(sym);
    if (!m || !g.feed.fresh(sym)) { g.fail(`Waiting for a live ${tickerOf(sym)} price.`); return; }
    const t0 = Date.now();
    const end = t0 + def.secs * 1000;
    const r = await g.begin(end, above(tickerOf(sym), ring.up ? 'yes' : 'no', (ring.up ? 1 : -1) * ring.d * 1e4, `${tickerOf(sym)} ends beyond your target (the game pays on a touch)`, { approx: true }));
    if (!r) return;
    const b = startOf(r, m.p, t0, def.secs);
    setEntry(b.p); setLocked(ring); setStartedAt(Date.now()); setEndsAt(b.endsAt);
  };

  const target = entry && locked ? entry * (locked.up ? 1 + locked.d : 1 - locked.d) : null;
  useEffect(() => {
    if (!sym || !entry || !locked || !endsAt || !target || settled.current || g.phase !== 'live') return;
    const m = g.feed.mark(sym);
    const touched = m && m.t >= (startedAt ?? 0) && (locked.up ? m.p >= target : m.p <= target);
    const lines = (p: number): [string, string][] => [
      ['Market', `${nameOf(g.info, sym)} (${tickerOf(sym)})`],
      ['Entry', fmtPx(entry)],
      ['Target', `${fmtPx(target)} (${signedPct(locked.up ? locked.d : -locked.d, 2)})`],
      ['Payout if touched', fmtX(locked.mult)],
      [touched ? 'Touched at' : 'Price at the bell', fmtPx(p)],
    ];
    if (touched) { settled.current = true; g.end(locked.mult, `Touched ${fmtPx(target)}. Paid ${fmtX(locked.mult)}.`, lines(m.p)); return; }
    if (Date.now() < endsAt) return;
    if (m && m.t >= endsAt) { settled.current = true; g.end(0, `The bell rang ${signedPct(m.p / entry - 1, 3)} from entry. No touch.`, lines(m.p)); }
    else if (Date.now() > endsAt + 15_000) { settled.current = true; g.abandon(`No live ${tickerOf(sym)} price came in at the bell, so your stake is back.`); }
  });

  const m = sym ? g.feed.mark(sym) : undefined;
  const gap = target && m ? (locked!.up ? target / m.p - 1 : 1 - target / m.p) : null;
  // the closest it has come so far, 0 at the entry and 1 on the target: each quarter on the way rings
  const near = sym && entry && target && startedAt
    ? Math.max(0, Math.min(1, Math.max(0, ...[...g.feed.since(sym, startedAt).map((x) => x.p), m?.p ?? entry].map((p) => (p - entry) / (target - entry))))) : 0;
  const quarters = Math.floor(near * 4);
  useEffect(() => {
    if (!quarters) return;
    play(quarters === 4 ? 'perfect' : 'combo', { vol: 0.6, rate: quarters === 4 ? 1 : 0.8 + 0.15 * quarters });
    knock(quarters === 4 ? 12 : 4);
  }, [quarters]); // eslint-disable-line react-hooks/exhaustive-deps

  // until it touches you are behind by what is left to go
  const chosen = locked ?? ring;
  useStage(g, {
    strip: true, left, lead: gap !== null ? -Math.max(0, gap) * 100 : chosen ? -chosen.d * 100 : undefined, danger: left !== null && left <= 5,
    you: chosen ? `${chosen.up ? '▲' : '▼'} ${fmtX(chosen.mult)}` : undefined, note: gap === null ? undefined : gap <= 0 ? 'Touched!' : `${(gap * 100).toFixed(3)}% to go`, noteColor: gap !== null && gap <= 0 ? C.up : undefined,
  });
  useDock(g, g.phase !== 'setup' || !sym ? null : (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <Go title={ring ? `Go for ${fmtX(ring.mult)}` : 'Tap a target'} sub={ring ? `Touch ${signedPct(ring.up ? ring.d : -ring.d, 2)} within ${lengthLabel(def.secs)}` : undefined} onPress={() => void go()} disabled={!ring || g.busy} color={def.tint} ink={GT.onTint} />
      </TourTarget>
    </>
  ));

  if (!sym) return <Waiting text="Finding a live price…" tint={def.tint} />;

  if (g.phase === 'setup' || !entry || !locked || !target) {
    return (
      <TourTarget id="g-pick" style={{ gap: 14 }}>
        <MarketHead g={g} sym={shown(0) || sym} right={<Pill label="Roll again" onPress={() => { setSym(pick(live.filter((s) => s !== sym)) ?? sym); setRing(null); }} disabled={g.busy} />} />
        <Ladder g={g} sym={sym} secs={def.secs} rings={rings.map((r) => (same(ring, r) ? ring! : r))} picked={ring} onPick={(r) => { play('combo', { vol: 0.5, rate: 0.85 + 0.15 * r.k }); setRing(r); }} />
      </TourTarget>
    );
  }

  const color = locked.up ? C.up : C.down, touched = g.phase === 'done' && gap !== null && gap <= 0;
  return (
    <Animated.View style={[{ gap: 14 }, knocked]}>
      <PxChart g={g} sym={sym} from={startedAt ?? undefined} until={g.phase === 'done' ? m?.t : undefined} entry={entry} h={350} color={def.tint}
        dots={touched && m ? [{ t: m.t, p: m.p, color, label: fmtX(locked.mult) }] : []}
        levels={[{ p: target, color, label: `Touch ${fmtPx(target)}`, solid: true, fit: true }]} />
      <Row style={{ gap: 6 }} accessibilityLabel={`Closest so far: ${Math.round(near * 100)}% of the way`}>
        {[0, 1, 2, 3].map((k) => (
          <View key={k} style={{ flex: 1, height: 16, borderRadius: 8, backgroundColor: GT.track, overflow: 'hidden' }}>
            {quarters > k ? <Animated.View entering={ZoomIn.springify().mass(1).damping(11).stiffness(260)} style={{ height: 16, borderRadius: 8, backgroundColor: color }} />
              : quarters === k ? <View style={{ width: `${(near * 4 - k) * 100}%`, height: 16, borderRadius: 8, backgroundColor: color, opacity: 0.5 }} /> : null}
          </View>
        ))}
        <Text style={{ ...FONT.bold, fontSize: 17, letterSpacing: -0.4, color: quarters === 4 ? color : C.ink, marginLeft: 6, fontVariant: ['tabular-nums'] }}>{fmtX(locked.mult)}</Text>
      </Row>
    </Animated.View>
  );
}

const CHIP = { w: 108, h: 46, gap: 4 };
/** The board before a round: how far the price went over the last round's length, every target drawn across it, and each
 *  target's payout at the end of its line, to tap. */
function Ladder({ g, sym, secs, rings, picked, onPick, h = 320 }: { g: GameApi; sym: string; secs: number; rings: Ring[]; picked: Ring | null; onPick: (r: Ring) => void; h?: number }) {
  const w = g.width, plot = w - CHIP.w - 26, m = g.feed.mark(sym);
  if (!m || !rings.length) return <View style={{ height: h }} />;
  const from = Date.now() - Math.max(60, secs) * 1000;
  const ticks = [...g.feed.since(sym, from).filter((x) => x.t < m.t), { t: m.t, p: m.p }];
  const at = (r: Ring) => m.p * (r.up ? 1 + r.d : 1 - r.d);
  const far = Math.max(...rings.map((r) => r.d)) * m.p;
  // a one-sided ladder still leaves room for the price on the other side
  const hi = Math.max(...ticks.map((x) => x.p), ...rings.map(at), m.p + 0.2 * far), lo = Math.min(...ticks.map((x) => x.p), ...rings.map(at), m.p - 0.2 * far);
  const Y = (p: number) => CHIP.h / 2 + (1 - (p - lo) / (hi - lo)) * (h - CHIP.h);
  const X = (t: number) => 4 + ((t - ticks[0]!.t) / Math.max(1, m.t - ticks[0]!.t)) * (plot - 14);
  // chips sit at their line's height, pushed apart so they never overlap; a short bend joins the two
  const rows = [...rings].sort((a, b) => at(b) - at(a)).map((r) => ({ r, y: Y(at(r)), c: Y(at(r)) }));
  const step = CHIP.h + CHIP.gap;
  rows.forEach((x, i) => { x.c = Math.max(CHIP.h / 2 + i * step, x.c, i ? rows[i - 1]!.c + step : 0); });
  for (let i = rows.length - 1; i >= 0; i--) rows[i]!.c = Math.min(h - CHIP.h / 2 - (rows.length - 1 - i) * step, rows[i]!.c, i < rows.length - 1 ? rows[i + 1]!.c - step : h);
  const d = ticks.map((x, i) => `${i ? 'L' : 'M'}${X(x.t).toFixed(1)},${Y(x.p).toFixed(1)}`).join(' ');
  const ex = X(m.t), ey = Y(m.p);
  return (
    <View style={{ width: w, height: h }}>
      <Svg width={w} height={h}>
        <Line x1={0} x2={plot} y1={ey} y2={ey} stroke={C.ink} strokeOpacity={0.35} strokeDasharray="2 4" />
        {rows.map(({ r, y, c }) => {
          const on = same(picked, r);
          return <Path key={`${r.up}-${r.k}`} d={`M0,${y} H${plot} L${plot + 22},${c}`} stroke={r.up ? C.up : C.down} strokeOpacity={!picked || on ? 1 : 0.35} strokeWidth={on ? 3 : 1.6} strokeDasharray={on ? undefined : '6 5'} fill="none" />;
        })}
        <Path d={d} stroke={C.ink} strokeWidth={2.4} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <Circle cx={ex} cy={ey} r={5} fill={C.ink} stroke="#000" strokeWidth={2} />
      </Svg>
      <Scrub w={plot} h={h} n={ticks.length} xAt={(i) => X(ticks[i]!.t)} yAt={(i) => Y(ticks[i]!.p)} label={(i) => ({ value: fmtPx(ticks[i]!.p), sub: `${signedPct(ticks[i]!.p / m.p - 1, 2)} from now` })} />
      {rows.map(({ r, c }) => <Chip key={`${r.up}-${r.k}`} r={r} top={c - CHIP.h / 2} on={picked ? same(picked, r) : undefined} disabled={g.busy} onPress={() => onPick(r)} />)}
    </View>
  );
}

/** One target's payout and distance. It jumps when you pick it. */
function Chip({ r, top, on, onPress, disabled }: { r: Ring; top: number; on?: boolean; onPress: () => void; disabled?: boolean }) {
  const s = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: s.get() }] }));
  useEffect(() => { if (on) s.set(withSequence(withTiming(1.14, { duration: 80 }), withSpring(1, { mass: 1, damping: 8, stiffness: 280 }))); }, [on, s]);
  const color = r.up ? C.up : C.down, solid = on !== false, far = `${r.up ? '▲' : '▼'} ${signedPct(r.up ? r.d : -r.d, 2)}`;
  return (
    <Animated.View style={[{ position: 'absolute', right: 0, top, width: CHIP.w, height: CHIP.h }, style]}>
      <Pressable onPress={() => { void Haptics.selectionAsync().catch(() => {}); onPress(); }} disabled={disabled} accessibilityRole="button" accessibilityLabel={`${fmtX(r.mult)}, ${far}`} accessibilityState={{ selected: !!on, disabled: !!disabled }}
        style={({ pressed }) => ({ flex: 1, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: solid ? color : GT.raised, opacity: disabled && !on ? 0.45 : 1, transform: [{ scale: pressed ? 0.94 : 1 }] })}>
        <Text numberOfLines={1} style={{ ...FONT.bold, fontSize: 18, lineHeight: 21, letterSpacing: -0.4, color: solid ? GT.onTint : C.ink, fontVariant: ['tabular-nums'] }}>{fmtX(r.mult)}</Text>
        <Txt v="small" lines={1} color={solid ? 'rgba(10,10,13,0.72)' : color} style={{ ...FONT.semi, fontSize: 13, lineHeight: 16, fontVariant: ['tabular-nums'] }}>{far}</Txt>
      </Pressable>
    </Animated.View>
  );
}
