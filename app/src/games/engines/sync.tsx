// In Sync (Nov 21): two markets at once. A pair is rolled from `pairs` (both with a fresh price, preferring pairs that
// are really moving). Call SAME (both finish up, or both finish down) or SPLIT (one up, one down); Clashy Bot takes
// the other call. At the bell each market settles on its first live price at or after it: either move exactly 0 is a
// push; same sign → SAME wins, opposite → SPLIT wins. The right call wins 2×. No price within 15 s: stake back.
// p: { pairs: string[][] } (def.pool is every symbol in the pairs)
import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import Animated, { FlipInXUp } from 'react-native-reanimated';
import Svg, { Circle, Line as SvgLine, Path } from 'react-native-svg';
import { Row, Txt } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { Choice, GS, GT, Logo, Note, Panel, Pill, TINTS, bellPrice, fmtPx, lengthLabel, mv, nameOf, pathOf, pick, poolList, readEntries, rollMarkets, tickerOf, useClock, useDock, useLivePool, usePlay, useRoll, useStage, noTrade, type GameApi, type Line, type Tick } from '../kit';

type Call = 'same' | 'split';
type Run = { entry: Record<string, Tick>; t0: number; endsAt: number };
type Final = { bell: Record<string, Tick>; result: Call | null };
type Pt = { t: number; v: number };
type Series = { sym: string; color: string; pts: Pt[] };

/** The receipt's words, and the ones on the screen. */
const WORD: Record<Call, string> = { same: 'SAME', split: 'SPLIT' };
const SAY: Record<Call, string> = { same: 'Same way', split: 'Split' };
const SUB: Record<Call, string> = { same: 'Both up or both down', split: 'One up, one down' };
const other = (c: Call): Call => (c === 'same' ? 'split' : 'same');
/** SAME, SPLIT, or null when either one is dead flat (a push). */
const stateOf = (a: number, b: number): Call | null => (a === 0 || b === 0 ? null : (a > 0) === (b > 0) ? 'same' : 'split');

/* the two markets' line colours: never green, red, lavender (you) or pink (the bot), and never the game's own tint */
function hue(hex: string) {
  const n = parseInt(hex.slice(1, 7), 16);
  const r = ((n >> 16) & 255) / 255, gr = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, gr, b), d = mx - Math.min(r, gr, b);
  if (!d) return -1;
  const h = mx === r ? ((gr - b) / d) % 6 : mx === gr ? (b - r) / d + 2 : (r - gr) / d + 4;
  return (h * 60 + 360) % 360;
}
const near = (a: number, b: number) => a >= 0 && b >= 0 && Math.min(Math.abs(a - b), 360 - Math.abs(a - b)) < 30;
function lineColors(tint: string): [string, string] {
  const out = [TINTS.sky as string, GT.gold as string].filter((c) => !near(hue(c), hue(tint)));
  while (out.length < 2) out.push(C.ink);
  return [out[0]!, out[1]!];
}

export default function Sync({ g }: { g: GameApi }) {
  const { def } = g;
  const pairs = useMemo(() => (Array.isArray(def.p?.pairs) ? (def.p!.pairs as unknown[]) : [])
    .filter((x): x is string[] => Array.isArray(x) && x.length === 2 && x.every((s) => typeof s === 'string') && x[0] !== x[1]), [def.p]);
  const live = useLivePool(def.pool);
  const all = useMemo(() => (pairs.length ? [...new Set(pairs.flat())] : poolList(def.pool)), [pairs, def.pool]);
  const [pair, setPair] = useState<string[] | null>(null);
  const [call, setCall] = useState<Call | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [final, setFinal] = useState<Final | null>(null);
  const bell = useRef(new Map<string, Tick>());
  const settled = useRef(false);
  const left = useClock(g.phase === 'live' ? run?.endsAt : null);
  const colors = lineColors(def.tint);
  const play = usePlay();

  const roll = () => {
    if (pairs.length) {
      const ok = pairs.filter((pr) => pr.every((s) => g.feed.fresh(s)));
      const fresh = ok.filter((pr) => pr.join() !== pair?.join());
      const pool = fresh.length ? fresh : ok;
      const moving = pool.filter((pr) => pr.every((s) => g.feed.moving(s)));
      const pr = (moving.length ? moving : pool);
      if (pr.length) setPair([...pick(pr)]);
    } else {
      const two = rollMarkets(g.feed, live, 2);
      if (two) setPair(two);
    }
  };
  const ready = pairs.length ? pairs.some((pr) => pr.every((s) => g.feed.fresh(s))) : live.length >= 2;
  useEffect(() => { if (!pair && ready) roll(); }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useRoll(all, pair, 850);

  const go = async (c: Call) => {
    if (!pair) return;
    // read both entries before taking the stake, and refuse a stale price
    const e = readEntries(g.feed, pair);
    if (!e.ok) { g.fail(`Waiting for a live ${tickerOf(e.stale)} price.`); return; }
    const t0 = Date.now();
    const end = t0 + def.secs * 1000;
    if (!(await g.begin(end, noTrade('Two markets moving together or apart has no single on-chain position')))) return;
    setCall(c); setRun({ entry: e.at, t0, endsAt: end });
  };

  // the bell: each market's first live price at or after it
  useEffect(() => {
    if (!run || !pair || !call || settled.current || g.phase !== 'live') return;
    for (const s of pair) {
      if (bell.current.has(s)) continue;
      const b = bellPrice(g, s, run.endsAt);
      if (b === 'quiet') { settled.current = true; g.abandon(`No live ${tickerOf(s)} price came in at the bell, so your stake is back.`); return; }
      if (b !== 'wait') bell.current.set(s, b);
    }
    if (!pair.every((s) => bell.current.has(s))) return;
    settled.current = true;
    const [A, B] = pair as [string, string];
    const bA = bell.current.get(A)!, bB = bell.current.get(B)!;
    const eA = run.entry[A]!, eB = run.entry[B]!;
    const a = bA.p / eA.p - 1, b = bB.p / eB.p - 1;
    const result = stateOf(a, b);
    setFinal({ bell: { [A]: bA, [B]: bB }, result });
    const tA = tickerOf(A), tB = tickerOf(B);
    const lines: Line[] = [
      ['Markets', `${nameOf(g.info, A)} & ${nameOf(g.info, B)}`],
      [`${tA} entry → bell`, `${fmtPx(eA.p)} → ${fmtPx(bA.p)}`],
      [`${tA} move`, mv(a)],
      [`${tB} entry → bell`, `${fmtPx(eB.p)} → ${fmtPx(bB.p)}`],
      [`${tB} move`, mv(b)],
      ['Your call', WORD[call]],
      ['Clashy Bot', WORD[other(call)]],
      ['Result', result ? WORD[result] : 'Flat: push'],
    ];
    if (result === null) {
      const flat = a === 0 && b === 0 ? `Neither ${tA} nor ${tB} moved` : `${a === 0 ? tA : tB} didn't move`;
      g.end(1, `${flat}. Stake back.`, lines);
      return;
    }
    g.end(result === call ? 2 : 0, `${tA} ${mv(a)}, ${tB} ${mv(b)}. ${result === call ? 'You called it.' : 'Clashy Bot takes it.'}`, lines);
  });

  // both markets' move since the entry (at the bell's price once it's in), and which way that goes right now
  const moveNow = (s: string) => {
    const e = run?.entry[s];
    return e ? (final?.bell[s]?.p ?? g.feed.mark(s)?.p ?? e.p) / e.p - 1 : 0;
  };
  const a = pair ? moveNow(pair[0]!) : 0, b = pair ? moveNow(pair[1]!) : 0;
  const now = final ? final.result : stateOf(a, b);
  const winning = !!call && now === call;
  // it turns when the smaller of the two moves crosses zero, so that one is the lead
  useStage(g, {
    strip: true, left: final ? 0 : left, lead: run && call ? (now === null ? 0 : winning ? 1 : -1) * Math.min(Math.abs(a), Math.abs(b)) * 100 : undefined,
    you: call ? SAY[call] : undefined, rival: call ? SAY[other(call)] : undefined,
    note: run ? (now ? `${SAY[now]} now` : 'Flat') : undefined, noteColor: now === null ? undefined : winning ? C.up : C.down,
  });
  // the moment they go from the same way to split, or back
  useEffect(() => {
    if (g.phase !== 'live' || !run || !now) return;
    play(winning ? 'combo' : 'block', { vol: 0.55 });
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps
  useDock(g, g.phase !== 'setup' || !pair ? null : (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <Row style={{ gap: 12 }}>
          <Choice title={SAY.same} sub={SUB.same} color={def.tint} onPress={() => void go('same')} disabled={g.busy} h={88} />
          <Choice title={SAY.split} sub={SUB.split} color={C.ink} onPress={() => void go('split')} disabled={g.busy} h={88} />
        </Row>
      </TourTarget>
    </>
  ));

  if (!pair) return <Panel><Note center>Finding two markets with live prices…</Note></Panel>;

  if (g.phase === 'setup' || !run || !call) {
    const from = Date.now() - 3 * 60_000;
    const series = pair.map((s, i): Series => {
      const ticks = g.feed.since(s, from);
      const m = g.feed.mark(s);
      if (m && (!ticks.length || ticks[ticks.length - 1]!.t < m.t)) ticks.push({ t: m.t, p: m.p });
      const base = ticks[0]?.p;
      return { sym: s, color: colors[i]!, pts: base ? ticks.map((x) => ({ t: x.t, v: x.p / base - 1 })) : [] };
    });
    return (
      <TourTarget id="g-pick">
        <View style={{ gap: 10 }}>
          <Row style={{ gap: 8 }}>
            {pair.map((s, i) => (
              <Row key={i} style={{ flex: 1, minWidth: 0, height: 52, gap: 8, borderRadius: GS.radius.stat, paddingHorizontal: 8, backgroundColor: GT.raised }}>
                <Logo sym={shown(i) || s} info={g.info} size={28} />
                <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
                  <Txt v="label" lines={1} style={{ fontSize: 14 }}>{tickerOf(shown(i) || s)}</Txt>
                  <View style={{ width: 22, height: 4, borderRadius: 2, backgroundColor: colors[i] }} />
                </View>
              </Row>
            ))}
            <Pill label="Roll again" onPress={roll} disabled={g.busy} />
          </Row>
          <DualChart w={g.width} series={series} h={264} />
          <Row style={{ justifyContent: 'space-between' }}>
            <Txt v="small">Last 3 min</Txt>
            <Txt v="small">{lengthLabel(def.secs)} · right wins 2×</Txt>
          </Row>
        </View>
      </TourTarget>
    );
  }

  const series = pair.map((s, i): Series => {
    const e = run.entry[s]!;
    const at = final?.bell[s];
    const ticks = pathOf(g.feed, s, e.t, at?.t);
    if (at && (!ticks.length || ticks[ticks.length - 1]!.t < at.t)) ticks.push(at);
    return { sym: s, color: colors[i]!, pts: [{ t: run.t0, v: 0 }, ...ticks.map((x) => ({ t: Math.max(run.t0, x.t), v: x.p / e.p - 1 }))] };
  });
  return (
    <View style={{ gap: 14 }}>
      <Row style={{ gap: 8 }}>
        {pair.map((s, i) => <Way key={s} g={g} sym={s} move={i ? b : a} line={colors[i]!} />)}
      </Row>
      <DualChart w={g.width} series={series} h={340} />
    </View>
  );
}

/** Which way one market is going: its arrow turns over each time it crosses its entry. */
function Way({ g, sym, move, line }: { g: GameApi; sym: string; move: number; line: string }) {
  const way = Math.sign(move), color = way > 0 ? C.up : way < 0 ? C.down : C.muted;
  return (
    <View accessible accessibilityLabel={`${nameOf(g.info, sym)} ${way > 0 ? 'up' : way < 0 ? 'down' : 'flat'}, ${mv(move)}`}
      style={{ flex: 1, minWidth: 0, height: 96, borderRadius: GS.radius.card, backgroundColor: GT.raised, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12 }}>
      <Animated.View key={way} entering={FlipInXUp.duration(320)} style={{ width: 52, height: 60, borderRadius: 18, backgroundColor: way ? color : GT.pill, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ ...FONT.bold, fontSize: 26, color: way ? GT.onTint : C.muted }}>{way > 0 ? '▲' : way < 0 ? '▼' : '='}</Text>
      </Animated.View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Row style={{ gap: 6 }}>
          <Logo sym={sym} info={g.info} size={22} />
          <Txt v="label" lines={1} style={{ flex: 1, fontSize: 14 }}>{tickerOf(sym)}</Txt>
        </Row>
        <Txt v="label" lines={1} color={color} style={{ fontVariant: ['tabular-nums'] }}>{mv(move)}</Txt>
        <View style={{ width: 28, height: 4, borderRadius: 2, backgroundColor: line }} />
      </View>
    </View>
  );
}

/** Both markets' % move on one chart: two lines, the 0% line, and a tag with each one's ticker and move. */
function DualChart({ w, series, h = 200 }: { w: number; series: Series[]; h?: number }) {
  const pts = series.flatMap((s) => s.pts);
  if (series.some((s) => !s.pts.length)) {
    return <View style={{ width: w, height: h, alignItems: 'center', justifyContent: 'center' }}><Txt v="small">Loading prices…</Txt></View>;
  }
  let lo = Math.min(0, ...pts.map((p) => p.v)), hi = Math.max(0, ...pts.map((p) => p.v));
  const need = 0.0008;
  if (hi - lo < need) { const mid = (hi + lo) / 2; lo = mid - need / 2; hi = mid + need / 2; }
  const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
  const RG = 86;
  const t0 = Math.min(...pts.map((p) => p.t)), t1 = Math.max(t0 + 1, ...pts.map((p) => p.t));
  const X = (t: number) => 4 + ((t - t0) / (t1 - t0)) * (w - RG - 8);
  const Y = (v: number) => 8 + (1 - (v - lo) / (hi - lo)) * (h - 16);
  const d = (s: Series) => {
    const p = s.pts.length === 1 ? [s.pts[0]!, { t: t1, v: s.pts[0]!.v }] : s.pts;
    return p.map((x, i) => `${i ? 'L' : 'M'}${X(x.t).toFixed(1)},${Y(x.v).toFixed(1)}`).join(' ');
  };
  // tags at each line's end, pushed apart so they never sit on each other
  const tags = series.map((s) => { const e = s.pts[s.pts.length - 1]!; return { s, y: Y(e.v), v: e.v }; }).sort((a, b) => a.y - b.y);
  const TAG = 38;
  const ys = tags.map((t) => Math.max(0, Math.min(h - TAG, t.y - TAG / 2)));
  for (let i = 1; i < ys.length; i++) if (ys[i]! - ys[i - 1]! < TAG + 2) ys[i] = ys[i - 1]! + TAG + 2;
  for (let i = ys.length - 1; i >= 0; i--) { if (ys[i]! > h - TAG) ys[i] = h - TAG; if (i > 0 && ys[i]! - ys[i - 1]! < TAG + 2) ys[i - 1] = ys[i]! - TAG - 2; }
  return (
    <View style={{ width: w, height: h }}>
      <Svg width={w} height={h}>
        {[0.25, 0.5, 0.75].map((f) => <SvgLine key={f} x1={0} x2={w - RG} y1={h * f} y2={h * f} stroke={GT.grid} />)}
        <SvgLine x1={0} x2={w - RG} y1={Y(0)} y2={Y(0)} stroke={C.brandSoft} strokeOpacity={0.55} strokeWidth={1} strokeDasharray="3 4" />
        {series.map((s) => <Path key={`g${s.sym}`} d={d(s)} stroke={s.color} strokeOpacity={0.22} strokeWidth={7} fill="none" strokeLinecap="round" strokeLinejoin="round" />)}
        {series.map((s) => <Path key={s.sym} d={d(s)} stroke={s.color} strokeWidth={2.4} fill="none" strokeLinecap="round" strokeLinejoin="round" />)}
        {series.map((s) => { const e = s.pts[s.pts.length - 1]!; return <Circle key={`e${s.sym}`} cx={X(s.pts.length === 1 ? t1 : e.t)} cy={Y(e.v)} r={4.5} fill={s.color} stroke="#000" strokeWidth={2} />; })}
      </Svg>
      <Text pointerEvents="none" style={{ position: 'absolute', left: 6, top: Math.max(2, Math.min(h - 16, Y(0) - 16)), ...FONT.semi, fontSize: 13, color: C.brandSoft }}>0%</Text>
      {tags.map((t, i) => (
        <View key={t.s.sym} pointerEvents="none" style={{ position: 'absolute', right: 2, top: ys[i], width: RG - 8, height: TAG, borderRadius: 8, backgroundColor: GT.raised, borderWidth: 1, borderColor: `${t.s.color}88`, paddingHorizontal: 6, justifyContent: 'center' }}>
          <Text numberOfLines={1} style={{ ...FONT.bold, fontSize: 13, lineHeight: 16, color: t.s.color }}>{tickerOf(t.s.sym)}</Text>
          <Text numberOfLines={1} style={{ ...FONT.semi, fontSize: 13, lineHeight: 16, color: t.v > 0 ? C.up : t.v < 0 ? C.down : C.ink, fontVariant: ['tabular-nums'] }}>{mv(t.v)}</Text>
        </View>
      ))}
    </View>
  );
}
