// Path Pick (Nov 21): commit to the whole path before it starts. One rolled market, `legs` legs of def.secs / legs
// each. In setup you pick one of the 2^legs paths (up or down on every leg). Leg k ends on the first live price at or
// after entry + k·legSecs and starts where leg k−1 ended (leg 1 at the entry): up if it ends higher, down if lower,
// flat if equal. A wrong leg ends the round at once (lost). Every leg right pays 0.97 × 2^legs (3.88× for two, 7.76×
// for three); a flat leg and no wrong one is a push. No price within 15 s of a leg's end: stake back.
// p: { legs: 2 | 3 = 2 }
import { startOf } from '../kit/wallet-round';
import * as Haptics from 'expo-haptics';
import { Fragment, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';
import Svg, { Circle, Line as SvgLine, Path, Polyline, Rect } from 'react-native-svg';
import { Scrub } from '@/ui/scrub';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { ANSWER, GT, Go, MarketHead, Pill, Waiting, bellPrice, fallbackSigma, fmtPx, fmtX, mktLine, mv, pNum, pick, rollable, sigmaOf, tickerOf, useClock, useDock, usePlay, useRolled, useStage, useKnock, above, noTrade, type GameApi, type Line, type Tick } from '../kit';

type Dir = 'up' | 'down';
type Real = Dir | 'flat';
type Run = { entry: Tick; t0: number; endsAt: number };
/** A leg already decided: where it started and ended, and which way it went. */
type Leg = { start: Tick; end: Tick; real: Real };

const WORD: Record<Real, string> = { up: 'UP', down: 'DOWN', flat: 'FLAT' };
const GLYPH: Record<Real, string> = { up: '▲', down: '▼', flat: '▬' };
const COLOR: Record<Real, string> = { up: C.up, down: C.down, flat: GT.sub };
const realOf = (from: number, to: number): Real => (to > from ? 'up' : to < from ? 'down' : 'flat');
const words = (p: Real[]) => p.map((d) => WORD[d]).join(' · ');

export default function PathPick({ g }: { g: GameApi }) {
  const { def } = g;
  const legs = Math.round(Math.max(2, Math.min(3, pNum(g, 'legs', 2))));
  const legMs = (def.secs * 1000) / legs;
  const legSecs = Math.round(def.secs / legs);
  const pays = 0.97 * 2 ** legs;
  const play = usePlay();
  const { style: knocked, knock } = useKnock();
  const roll = useRolled(g);
  const sym = roll.sym;
  /** Your call for each leg; the path is whole once every leg has one. */
  const [calls, setCalls] = useState<(Dir | null)[]>(() => Array.from({ length: legs }, () => null));
  const choice = calls.every((x) => x !== null) ? calls as Dir[] : null;
  const [run, setRun] = useState<Run | null>(null);
  const [caps, setCaps] = useState<Tick[]>([]);
  const capsRef = useRef<Tick[]>([]);
  const settled = useRef(false);
  const fixed = useRef(false);
  const nextAt = run && caps.length < legs ? run.t0 + Math.round((caps.length + 1) * legMs) : null;
  const legLeft = useClock(g.phase === 'live' ? nextAt : null);

  // prefer a market that's really moving (US stocks sit still after hours)
  useEffect(() => {
    if (fixed.current || !sym) return;
    fixed.current = true;
    if (!g.feed.moving(sym)) { const o = roll.live.filter((s) => s !== sym && g.feed.moving(s)); if (o.length) roll.setSym(pick(o)); }
  }, [sym]); // eslint-disable-line react-hooks/exhaustive-deps
  const reroll = () => { const o = rollable(g, roll.live, 2).filter((s) => s !== sym); if (o.length) roll.setSym(pick(o)); };

  /** Leg i's start and end prices, and which way it went, for every leg decided so far. */
  const decided = (run: Run, got: Tick[]): Leg[] => got.map((end, i) => {
    const start = i === 0 ? run.entry : got[i - 1]!;
    return { start, end, real: realOf(start.p, end.p) };
  });

  const go = async () => {
    if (!sym || !choice) return;
    const m = g.feed.mark(sym);
    // read the entry before taking the stake, and refuse a stale price
    if (!m || !g.feed.fresh(sym)) { g.fail(`Waiting for a live ${tickerOf(sym)} price.`); return; }
    const t0 = Date.now();
    const end = t0 + def.secs * 1000;
    const tk = tickerOf(sym);
    const same = choice.every((x) => x === choice[0]);
    const call = same ? above(tk, choice[0] === 'up' ? 'yes' : 'no', 0, `${tk} ends ${choice[0]} (your path also needs every leg right)`, { approx: true })
      : noTrade('A path that turns has no single direction at the bell');
    const r = await g.begin(end, call);
    if (!r) return;
    const b = startOf(r, m.p, t0, def.secs);
    setRun({ entry: { t: b.t, p: b.p }, t0: b.t0, endsAt: b.endsAt });
  };

  // each leg's end: the first live price at or after its boundary; a wrong leg ends it there
  useEffect(() => {
    if (!run || !choice || !sym || settled.current || g.phase !== 'live') return;
    const got = [...capsRef.current];
    let quiet = false;
    while (got.length < legs) {
      const b = bellPrice(g, sym, got.length + 1 === legs ? run.endsAt : run.t0 + Math.round((got.length + 1) * legMs));
      if (b === 'wait') break;
      if (b === 'quiet') { quiet = true; break; }
      got.push(b);
    }
    if (got.length !== capsRef.current.length) { capsRef.current = got; setCaps(got); }
    const d = decided(run, got);
    const receipt = (): Line[] => [
      ['Market', mktLine(g, sym)],
      ...d.flatMap((x, i): Line[] => [
        [`Leg ${i + 1}`, `${fmtPx(x.start.p)} → ${fmtPx(x.end.p)}`],
        [`Leg ${i + 1} move`, `${mv(x.end.p / x.start.p - 1)} ${WORD[x.real]} ${x.real === 'flat' ? '·' : x.real === choice[i] ? '✓' : '✗'}`],
      ]),
      ['Your path', words(choice)],
      ['Real path', d.length < legs ? `${words(d.map((x) => x.real))} (ended)` : words(d.map((x) => x.real))],
      ['Every leg right', fmtX(pays)],
    ];
    const wrong = d.findIndex((x, i) => x.real !== 'flat' && x.real !== choice[i]);
    const tk = tickerOf(sym);
    if (wrong >= 0) {
      settled.current = true;
      const x = d[wrong]!;
      g.end(0, `Leg ${wrong + 1} went ${x.real}. You called ${choice[wrong]}.`, receipt());
      return;
    }
    if (d.length === legs) {
      settled.current = true;
      const flat = d.findIndex((x) => x.real === 'flat');
      if (flat >= 0) g.end(1, `Leg ${flat + 1} was dead flat. Stake back.`, receipt());
      else g.end(pays, `Every leg right. ${fmtX(pays)}.`, receipt());
      return;
    }
    if (quiet) { settled.current = true; g.abandon(`No live ${tk} price came at the end of leg ${got.length + 1}, so your stake is back.`); }
  });

  const m = sym ? g.feed.mark(sym) : undefined;
  const d = run ? decided(run, caps) : [];
  const right = choice ? d.filter((x, i) => x.real === choice[i]).length : 0;
  const last = d[d.length - 1];
  const on = g.phase === 'live' && !!run && caps.length < legs;
  const now = on ? caps.length : Math.max(0, d.length - 1);
  const from = on ? last?.end ?? run!.entry : last?.start, to = on ? m : last?.end;
  // this leg decides everything, so it alone says who is ahead; a leg in the bag only makes each blow heavier
  const legMove = choice && from && to ? (to.p / from.p - 1) * (choice[now] === 'up' ? 100 : -100) : 0;
  useEffect(() => {
    if (!last || !choice) return;
    const ok = last.real === choice[d.length - 1];
    play(ok ? 'perfect' : last.real === 'flat' ? 'block' : 'hurt', { vol: 0.7, rate: ok ? 0.9 + 0.12 * d.length : 1 });
    knock(ok ? 4 : 12);
  }, [d.length]); // eslint-disable-line react-hooks/exhaustive-deps

  useStage(g, {
    strip: true, left: legLeft, lead: run ? (legMove >= 0 ? Math.min(legMove, ANSWER - 0.01) : legMove - ANSWER * right) : 0, good: right, danger: legMove < 0,
    you: choice ? `${GLYPH[choice[now]!]} ${choice[now] === 'up' ? 'Up' : 'Down'}` : undefined, note: run ? `Leg ${now + 1} of ${legs}, ${fmtX(pays)}` : undefined,
  });
  useDock(g, g.phase !== 'setup' || !sym ? null : (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <Go title={choice ? 'Lock my path' : 'Call every leg'} sub={choice ? `All right pays ${fmtX(pays)}` : undefined} color={def.tint} ink={GT.onTint} onPress={() => void go()} disabled={!choice || g.busy} />
      </TourTarget>
    </>
  ));

  if (!sym) return <Waiting text="Finding a live price…" tint={def.tint} />;

  const setup = g.phase === 'setup' || !run;
  const call = (k: number, x: Dir) => {
    setCalls((c) => c.map((y, i) => (i === k ? x : y)));
    play('combo', { vol: 0.5, rate: (x === 'up' ? 1 : 0.8) + 0.1 * k });
    void Haptics.selectionAsync().catch(() => {});
  };
  const board = (
    <Board g={g} sym={sym} legSecs={legSecs} calls={calls} run={run ?? undefined} endsAt={run ? Array.from({ length: legs }, (_, k) => run.t0 + Math.round((k + 1) * legMs)) : []}
      done={d} live={on} onCall={setup && !g.busy ? call : undefined} h={setup ? 320 : 368} />
  );
  if (!setup) return <Animated.View style={knocked}>{board}</Animated.View>;
  return (
    <TourTarget id="g-pick" style={{ gap: 14 }}>
      <MarketHead g={g} sym={roll.shown(0) || sym} right={<Pill label="Roll again" onPress={reroll} disabled={g.busy} />} />
      {board}
    </TourTarget>
  );
}

/** How much of the board's width is the past. */
const PAST = 0.24;
/** The past price on the left and a column for each leg on the right. Before the round you tap the top or the bottom half of
 *  a column to send your path through it; in the round the real price is drawn over that path, and each leg's line shows
 *  the height it has to end above or below. */
function Board({ g, sym, legSecs, calls, run, endsAt, done, live, onCall, h }: {
  g: GameApi; sym: string; legSecs: number; calls: (Dir | null)[]; run?: Run; endsAt: number[]; done: Leg[]; live: boolean; onCall?: (k: number, d: Dir) => void; h: number;
}) {
  const w = g.width, n = calls.length, m = g.feed.mark(sym);
  if (!m) return <View style={{ height: h }} />;
  const fx = Math.round(w * PAST), col = (w - fx) / n;
  const T0 = run ? run.entry.t : m.t, p0 = run ? run.entry.p : m.p;
  const past = [...g.feed.since(sym, T0 - legSecs * 1000).filter((x) => x.t < T0), { t: T0, p: p0 }];
  const stop = done.length === n || !live ? done[done.length - 1]?.end.t : undefined;
  const real = run ? [{ t: T0, p: p0 }, ...g.feed.since(sym, T0 + 1).filter((x) => stop === undefined || x.t <= stop)] : [];
  // one leg of your path is as tall as this market usually moves in one leg
  const step = p0 * Math.max(0.0002, sigmaOf(g.feed, sym, fallbackSigma(sym)) * Math.sqrt(legSecs));
  const all = [...past, ...real].map((x) => x.p);
  const half = Math.max(step * n, ...all.map((p) => Math.abs(p - p0))) * 1.12;
  const Y = (p: number) => 12 + (1 - (p - p0 + half) / (2 * half)) * (h - 24);
  // a leg ends on its own price, so its column is stretched to that moment
  const ends = Array.from({ length: n }, (_, k) => done[k]?.end.t ?? endsAt[k] ?? T0 + (k + 1) * legSecs * 1000);
  const X = (t: number) => {
    if (t <= T0) return Math.max(0, fx - ((T0 - t) / (legSecs * 1000)) * fx);
    const k = ends.findIndex((e) => t <= e), a = k > 0 ? ends[k - 1]! : T0;
    return k < 0 ? w : fx + col * (k + (t - a) / Math.max(1, ends[k]! - a));
  };
  const line = (pts: Tick[]) => (pts.length > 1 ? `M${pts.map((x) => `${X(x.t).toFixed(1)},${Y(x.p).toFixed(1)}`).join(' L')}` : '');
  const mine: [number, number][] = [[fx, Y(p0)]];
  for (let k = 0, y = p0; k < n && calls[k]; k++) { y += calls[k] === 'up' ? step : -step; mine.push([fx + col * (k + 1), Y(y)]); }
  const tip = real[real.length - 1], now = done.length, start = done[now - 1]?.end ?? { t: T0, p: p0 };
  const win = live && calls[now] ? calls[now] : null, yStart = Y(start.p);
  const ticks = run ? [...past, ...real.slice(1)] : [];
  const mark = (x: Leg, k: number) => (x.real === 'flat' ? 'Flat' : x.real === calls[k] ? '✓' : '✗');
  return (
    <View style={{ width: w, height: h, borderRadius: 22, backgroundColor: GT.panel, overflow: 'hidden' }}>
      <Svg width={w} height={h}>
        {/* a decided leg keeps its result's colour; the one in play shows the side it has to end on */}
        {done.map((x, k) => (x.real === 'flat' ? null : <Rect key={k} x={fx + col * k} y={0} width={col} height={h} fill={x.real === calls[k] ? C.up : C.down} fillOpacity={0.14} />))}
        {win ? <Rect x={fx + col * now} y={win === 'up' ? 0 : yStart} width={col} height={Math.max(0, win === 'up' ? yStart : h - yStart)} fill={COLOR[win]} fillOpacity={0.16} /> : null}
        {win ? <SvgLine x1={fx + col * now} x2={fx + col * (now + 1)} y1={yStart} y2={yStart} stroke={C.ink} strokeWidth={1.6} strokeDasharray="6 5" /> : null}
        {!run ? calls.map((x, k) => (x ? <Rect key={`c${k}`} x={fx + col * k} y={x === 'up' ? 0 : h / 2} width={col} height={h / 2} fill={COLOR[x]} fillOpacity={0.16} /> : null)) : null}
        {calls.map((_, k) => <SvgLine key={`l${k}`} x1={fx + col * k} x2={fx + col * k} y1={0} y2={h} stroke={k ? GT.hair : C.ink} strokeOpacity={k ? 1 : 0.45} strokeWidth={1.4} strokeDasharray={k ? undefined : '3 4'} />)}
        {!run ? <SvgLine x1={fx} x2={w} y1={h / 2} y2={h / 2} stroke={GT.hair} strokeWidth={1.4} /> : null}
        <Path d={line(past)} stroke={C.ink} strokeOpacity={0.6} strokeWidth={2} fill="none" strokeLinejoin="round" />
        {mine.length > 1 ? <Polyline points={mine.map(([a, b]) => `${a},${b}`).join(' ')} fill="none" stroke={C.brand} strokeWidth={run ? 3 : 5} strokeOpacity={run ? 0.7 : 1} strokeDasharray={run ? '7 7' : undefined} strokeLinecap="round" strokeLinejoin="round" /> : null}
        {!run ? mine.map(([a, b], k) => <Circle key={`p${k}`} cx={a} cy={b} r={k ? 7 : 5} fill={k ? C.brand : C.ink} stroke="#000" strokeWidth={2} />) : null}
        <Path d={line(real)} stroke={C.ink} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        {done.map((x, k) => <Circle key={`d${k}`} cx={X(x.end.t)} cy={Y(x.end.p)} r={6} fill={COLOR[x.real]} stroke="#000" strokeWidth={2} />)}
        {tip && live ? <Circle cx={X(tip.t)} cy={Y(tip.p)} r={6} fill={C.ink} stroke="#000" strokeWidth={2} /> : null}
      </Svg>
      {run ? <Scrub w={w} h={h} n={ticks.length} xAt={(i) => X(ticks[i]!.t)} yAt={(i) => Y(ticks[i]!.p)} label={(i) => ({ value: fmtPx(ticks[i]!.p), sub: `${mv(ticks[i]!.p / p0 - 1)} from entry` })} /> : null}
      {calls.map((x, k) => {
        const leg = done[k], move = leg ? leg.end.p / leg.start.p - 1 : live && k === now ? m.p / start.p - 1 : undefined;
        if (!run) return (
          <Fragment key={k}>
            {(['up', 'down'] as const).map((z) => (
              <Pressable key={z} onPress={() => onCall?.(k, z)} disabled={!onCall} accessibilityRole="button" accessibilityLabel={`Leg ${k + 1} ${z}`} accessibilityState={{ selected: x === z, disabled: !onCall }}
                style={({ pressed }) => ({ position: 'absolute', left: fx + col * k, width: col, top: z === 'up' ? 0 : h / 2, height: h / 2, alignItems: 'center', justifyContent: z === 'up' ? 'flex-start' : 'flex-end', paddingVertical: 14, transform: [{ scale: pressed ? 0.92 : 1 }] })}>
                <Animated.View key={x === z ? 'on' : 'off'} entering={x === z ? ZoomIn.springify().mass(1).damping(9).stiffness(280) : undefined}>
                  <Text style={{ ...FONT.bold, fontSize: 30, lineHeight: 36, color: COLOR[z], opacity: x && x !== z ? 0.3 : 1 }}>{GLYPH[z]}</Text>
                </Animated.View>
              </Pressable>
            ))}
            {x ? null : <Text pointerEvents="none" style={{ position: 'absolute', left: fx + col * k, width: col, top: h / 2 - 26, textAlign: 'center', ...FONT.semi, fontSize: 13, color: C.muted }}>Leg {k + 1}, {legSecs} s</Text>}
          </Fragment>
        );
        return (
          <View key={k} pointerEvents="none" style={{ position: 'absolute', left: fx + col * k, width: col, top: 10, bottom: 10, alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ ...FONT.bold, fontSize: 20, lineHeight: 24, color: x ? COLOR[x] : C.ink, opacity: k > now ? 0.5 : 1 }}>{x ? GLYPH[x] : ''}</Text>
            <View style={{ alignItems: 'center' }}>
              {leg ? <Animated.Text entering={ZoomIn.springify().mass(1).damping(9).stiffness(240)} style={{ ...FONT.bold, fontSize: leg.real === 'flat' ? 20 : 34, lineHeight: 40, color: leg.real === 'flat' ? GT.sub : leg.real === x ? C.up : C.down }}>{mark(leg, k)}</Animated.Text> : null}
              {move === undefined ? null : <Text numberOfLines={1} style={{ ...FONT.bold, fontSize: 15, color: move > 0 ? C.up : move < 0 ? C.down : C.ink, fontVariant: ['tabular-nums'] }}>{mv(move)}</Text>}
            </View>
          </View>
        );
      })}
    </View>
  );
}
