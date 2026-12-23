// Who's That Chart (Nov 21): an instant game on real candles (the kit's Phoenix mark candles, Pacifica's for the
// markets only Pacifica lists). The last `candles` closed candles of one market, with no name, no prices and no times,
// and `choices` markets to pick from (all of them loaded and moving, so a flat chart never gives one away). Right turns
// the tile green, names the chart, grows the pot by `step` and deals a new set of markets; wrong loses it. Cash out any
// time after a right answer. The same market isn't the answer twice in a row (its chart would be the same one).
// The stake is taken at the first answer.
// p: { tf: '1m' | '5m' = '1m', choices = 4, candles = 60, step = 2.5 }
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import Animated, { FadeInDown, FadeInRight, FlipInYRight, ZoomIn, useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { ErrorLine, Row, Txt } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { CandleChart, GS, GT, Go, Logo, Panel, Pill, Waiting, clampInt, fmtX, mktLine, nameOf, pNum, pStr, pick, poolList, sample, tickerOf, usd, useDock, useGameCandles, usePlay, useStage, noTrade, type CandleTf, type GCandle, type GameApi, type Line } from '../kit';

type Q = { answer: string; lineup: string[]; cs: GCandle[] };
/** A right answer shows the name this long before the next chart. */
const NEXT_MS = 1600;
const TF_MIN: Record<CandleTf, number> = { '1m': 1, '5m': 5 };
/** "last hour", "last 4 hours", "last 45 minutes" */
const spanWord = (mins: number) => (mins === 60 ? 'last hour' : mins % 60 === 0 ? `last ${mins / 60} hours` : `last ${mins} minutes`);
/** No move at all, or barely a few distinct closes: a chart like that can't be told apart. */
const flat = (cs: GCandle[]) => cs.length < 20 || Math.max(...cs.map((k) => k.h)) <= Math.min(...cs.map((k) => k.l)) || new Set(cs.map((k) => k.c)).size < 4;

export default function WhoChart({ g }: { g: GameApi }) {
  const { def } = g;
  const tf = pStr(g, 'tf', ['1m', '5m'] as const, '1m');
  const choices = clampInt(def.p?.choices, 2, 6, 4);
  const n = clampInt(def.p?.candles, 20, 120, 60);
  const step = pNum(g, 'step', 2.5) > 1 ? pNum(g, 'step', 2.5) : 2.5;
  const pool = poolList(def.pool);
  const load = Math.min(pool.length, choices + 2); // a couple spare, in case some don't load or sit flat
  const recent = useRef<string[]>([]);
  /** A new set of markets: ones not in the last set first, then the rest, recent answers last. */
  const nextSet = (prev: readonly string[]) => {
    const order = [
      ...sample(pool.filter((s) => !prev.includes(s)), pool.length),
      ...sample(pool.filter((s) => prev.includes(s) && !recent.current.includes(s)), pool.length),
      ...sample(pool.filter((s) => prev.includes(s) && recent.current.includes(s)), pool.length),
    ];
    return order.slice(0, load).sort();
  };
  const [syms, setSyms] = useState<string[]>(() => sample(pool, load).sort());
  // need 1: a set where fewer than `choices` load is dealt again below (a couple of times) before it says so
  const cands = useGameCandles(syms, tf, n, 1);
  // the hook still holds the previous set's candles for one render after the set changes
  const data = cands.data && Object.keys(cands.data).every((s) => syms.includes(s)) ? cands.data : null;
  const [q, setQ] = useState<Q | null>(null);
  const [picked, setPicked] = useState<{ sym: string; right: boolean } | null>(null);
  const [few, setFew] = useState<string | null>(null);
  const [streak, setStreak] = useState(0);
  const [mult, setMult] = useState(1);
  const [log, setLog] = useState<Line[]>([]);
  const ended = useRef(false);
  const starting = useRef(false);
  const answered = useRef(false); // set on the tap itself, so a double tap can't answer twice
  const tries = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const play = usePlay();
  // the next chart comes in (the arena already sounds the first one)
  useEffect(() => { if (q && g.phase === 'live') play('go', { vol: 0.5 }); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  // deal a question once this set's candles are in (no deps on purpose; the guards make it run once per question)
  useEffect(() => {
    if (q || few || ended.current || !data) return;
    const ok = syms.filter((s) => data[s] && !flat(data[s]!.slice(-n)));
    if (ok.length < choices) {
      if (tries.current < 2) { tries.current += 1; setSyms(nextSet(syms)); return; }
      setFew(`Only ${ok.length} of these markets have a moving chart for the ${spanWord(n * TF_MIN[tf])} right now. A question needs ${choices}.`);
      return;
    }
    tries.current = 0;
    const fresh = ok.filter((s) => !recent.current.includes(s));
    const it = pick(fresh.length ? fresh : ok);
    const lineup = sample([it, ...sample(ok.filter((s) => s !== it), choices - 1)], choices);
    recent.current = [...recent.current, it].slice(-3);
    setQ({ answer: it, lineup, cs: data[it]!.slice(-n) });
  });

  const retry = () => { g.fail(undefined); setFew(null); tries.current = 0; setSyms(nextSet(syms)); cands.retry(); };

  const answer = async (sym: string) => {
    if (!q || picked || answered.current || ended.current || starting.current || g.busy || g.phase === 'done') return;
    if (g.phase === 'setup') {
      starting.current = true;
      const ok = await g.begin(undefined, noTrade('Naming a past chart has nothing ahead to trade'));
      starting.current = false;
      if (!ok) return;
    }
    if (answered.current) return;
    answered.current = true;
    const right = sym === q.answer;
    setPicked({ sym, right });
    const row: Line = [`${log.length + 1}. Chart`, `${tickerOf(q.answer)} · you said ${tickerOf(sym)} · ${right ? 'right' : 'wrong'}`];
    const nextLog = [...log, row];
    setLog(nextLog);
    play(right ? 'perfect' : 'hurt', { vol: 0.75 });
    if (!right) {
      ended.current = true;
      g.end(0, `It was ${mktLine(g, q.answer)}.`, [...nextLog.slice(-10), ['Streak', `${streak} right`]]);
      return;
    }
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setStreak((s) => s + 1);
    setMult((m) => m * step);
    timer.current = setTimeout(next, NEXT_MS);
  };

  const next = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (ended.current) return;
    answered.current = false;
    setPicked(null); setQ(null); setSyms(nextSet(syms));
  };

  const cashOut = () => {
    if (ended.current || streak < 1 || g.phase !== 'live') return;
    ended.current = true;
    if (timer.current) clearTimeout(timer.current);
    g.end(mult, `Cashed out a ${streak}-streak at ${fmtX(mult)}.`, [...log.slice(-10), ['Streak', `${streak} right`], ['Multiplier', fmtX(mult)]]);
  };

  const chartH = Math.max(180, Math.min(280, useWindowDimensions().height - 656)); // what the arena and the answers leave
  const locked = !!picked || g.busy || g.phase === 'done', wrong = !!picked && !picked.right;
  useStage(g, {
    strip: true, hold: 700, big: fmtX(wrong ? 0 : mult), bigColor: wrong ? C.down : streak > 0 ? C.up : undefined, note: wrong ? undefined : `Next ${fmtX(mult * step)}`,
    good: streak, bad: wrong ? 1 : 0, danger: streak >= 2, you: picked ? tickerOf(picked.sym) : undefined,
  });
  useDock(g, g.phase === 'done' || (g.phase === 'setup' && !q) ? null : (
    <>
      {g.phase === 'setup' ? g.stakeRow : streak > 0 ? (
        <Animated.View entering={ZoomIn.springify().damping(12).stiffness(220)}>
          <Go title={`Cash out ${usd(g.stake * mult)}`} onPress={cashOut} color={def.tint} ink={GT.onTint} />
        </Animated.View>
      ) : null}
      {q ? <TourTarget id="g-go"><Lineup g={g} q={q} picked={picked} locked={locked} onPick={(s) => void answer(s)} /></TourTarget> : null}
    </>
  ));

  /* ---------- loading and errors ---------- */
  if (!q) {
    const err = few ?? cands.error;
    return err ? (
      <Panel style={{ gap: 10, alignItems: 'center' }}>
        <ErrorLine msg={err} />
        <Pill label="Try again" onPress={retry} />
      </Panel>
    ) : <Waiting text={g.phase === 'setup' ? 'Loading real charts…' : 'Loading the next chart…'} tint={def.tint} />;
  }

  return (
    <View style={{ gap: 12 }}>
      {/* the chart's name: a question until you answer, then the card turns over */}
      <Row style={{ gap: 12, height: 44 }}>
        {picked ? (
          <Animated.View key={`n${q.answer}`} entering={FlipInYRight.springify().damping(13).stiffness(180)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 }}>
            <Logo sym={q.answer} info={g.info} size={44} />
            <Txt v="title" lines={1} color={picked.right ? C.up : C.down} style={{ flex: 1, fontSize: 24, lineHeight: 30 }}>{nameOf(g.info, q.answer)}</Txt>
          </Animated.View>
        ) : (
          <Txt v="h2" lines={1} style={{ flex: 1, fontSize: 21 }}>Which market is this?</Txt>
        )}
        {picked?.right && g.phase === 'live' ? <Pill label="Next chart" onPress={next} /> : <Txt v="small">{spanWord(q.cs.length * TF_MIN[tf])}</Txt>}
      </Row>
      <TourTarget id="g-pick">
        <Animated.View key={`c${q.answer}${q.cs[0]!.t}`} entering={FadeInRight.springify().damping(17).stiffness(170)}>
          <CandleChart seen={q.cs} w={g.width} h={chartH} labels={false} tint={def.tint} />
        </Animated.View>
      </TourTarget>
      {g.phase === 'done' ? <Lineup g={g} q={q} picked={picked} locked onPick={() => {}} /> : null}
    </View>
  );
}

/** The markets to pick from, two by two: under the thumb while you play, under the chart once it's over. */
function Lineup({ g, q, picked, locked, onPick }: { g: GameApi; q: Q; picked: { sym: string; right: boolean } | null; locked: boolean; onPick: (sym: string) => void }) {
  const play = usePlay(), gap = 8, w = Math.floor((g.width - gap) / 2);
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>
      {q.lineup.map((s, i) => {
        const state = !picked ? 'open' : s === q.answer ? 'right' : s === picked.sym ? 'wrong' : 'off';
        return (
          <Animated.View key={`${q.answer}${s}`} entering={FadeInDown.delay(i * 45).springify().damping(15).stiffness(200)} style={{ width: w }}>
            <Option g={g} sym={s} state={state} locked={locked} onPress={() => { void Haptics.selectionAsync().catch(() => {}); play('tap'); onPick(s); }} />
          </Animated.View>
        );
      })}
    </View>
  );
}

/** One market. The right one jumps, a wrong pick shakes its head. */
function Option({ g, sym, state, locked, onPress }: { g: GameApi; sym: string; state: 'open' | 'right' | 'wrong' | 'off'; locked: boolean; onPress: () => void }) {
  const x = useSharedValue(0), y = useSharedValue(0);
  useEffect(() => {
    if (state === 'right') y.set(withSequence(withTiming(-10, { duration: 110 }), withTiming(0, { duration: 190 })));
    if (state === 'wrong') x.set(withSequence(withTiming(-8, { duration: 45 }), withTiming(8, { duration: 70 }), withTiming(-6, { duration: 70 }), withTiming(6, { duration: 70 }), withTiming(0, { duration: 45 })));
  }, [state, x, y]);
  const move = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }, { translateY: y.get() }] }));
  return (
    <Animated.View style={move}>
      <Pressable onPress={onPress} disabled={locked} accessibilityRole="button" accessibilityLabel={`${nameOf(g.info, sym)} (${tickerOf(sym)})`} accessibilityState={{ selected: state === 'wrong' || state === 'right', disabled: locked }}
        style={({ pressed }) => ({
          height: 64, borderRadius: GS.radius.tile, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 2,
          backgroundColor: state === 'right' ? C.upBg : state === 'wrong' ? C.downBg : GT.raised, borderColor: state === 'right' ? C.up : state === 'wrong' ? C.down : 'transparent',
          opacity: state === 'off' ? 0.45 : g.busy ? 0.6 : 1, transform: [{ scale: pressed && !locked ? 0.95 : 1 }],
        })}>
        <Logo sym={sym} info={g.info} size={40} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ ...FONT.semi, fontSize: 16, letterSpacing: -0.25, color: C.ink }}>{tickerOf(sym)}</Text>
          <Txt v="small" lines={1} style={{ fontSize: 13 }}>{nameOf(g.info, sym)}</Txt>
        </View>
      </Pressable>
    </Animated.View>
  );
}
