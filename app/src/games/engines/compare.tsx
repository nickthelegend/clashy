// Which One (Nov 20): an instant game. Two markets side by side: which did better today (the 24 h change Pacifica
// sends), or, for pump.fun coins, which has the bigger market cap, more liquidity or more holders (Jupiter's numbers,
// through the practice catalog). Tap one and both numbers land: right grows the pot by `step` and a new pair comes
// up, wrong loses it, a dead heat replays. Cash out any time after the first right answer. The stake is taken at the
// first tap.
// p: { metric: 'ch24' | 'mcap' | 'liquidity' | 'holders' = 'ch24', step = 1.9 }
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { FadeInLeft, FadeInRight, ZoomIn, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import type { Market } from '@/chain/practice';
import { ART, ErrorLine, Row, Txt } from '@/ui/kit';
import { MarketLogo } from '@/ui/practice-kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { nameOf, tickerOf, useLivePool } from '../feed';
import { CountUp, GS, GT, Go, Logo, Note, Panel, Waiting, fmtMetric, fmtPctUnits, usd, useDock, useMemes, usePlay, useStage, noTrade, type GameApi, type Line, type MemeMetric } from '../kit';
import { fmtX, sample } from '../odds';

type Metric = 'ch24' | MemeMetric;
type Item = { id: string; ticker: string; name: string; value: number; meme?: Market };
/** `was` is the pot's multiplier before this answer. */
type Reveal = { pick: 0 | 1; a: number; b: number; outcome: 'right' | 'wrong' | 'tie'; was: number };
/** Both numbers count up for this long; then the bigger card rises and, if it's yours, Bo lands a blow. */
const LAND_MS = 480;

const ASK: Record<Metric, string> = {
  ch24: 'Which did better today?',
  mcap: 'Which has the bigger market cap?',
  liquidity: 'Which has more liquidity?',
  holders: 'Which has more holders?',
};
const SUB: Record<Metric, string> = { ch24: '24 h change on Pacifica', mcap: 'pump.fun coins · Jupiter', liquidity: 'pump.fun coins · Jupiter', holders: 'pump.fun coins · Jupiter' };

export default function Compare({ g }: { g: GameApi }) {
  const { def } = g;
  const metric: Metric = (['ch24', 'mcap', 'liquidity', 'holders'] as const).find((x) => x === def.p?.metric) ?? 'ch24';
  const meme = metric !== 'ch24';
  const step = Number(def.p?.step) > 1 ? Number(def.p?.step) : 1.9;
  const live = useLivePool(def.pool);
  const memes = useMemes(meme);
  const [pair, setPair] = useState<[string, string] | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [streak, setStreak] = useState(0);
  const [mult, setMult] = useState(1);
  const [log, setLog] = useState<Line[]>([]);
  const ended = useRef(false);
  const recent = useRef<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const play = usePlay();
  const [landed, setLanded] = useState(false);
  useEffect(() => {
    if (!reveal) { setLanded(false); return; }
    const h = setTimeout(() => {
      setLanded(true);
      if (reveal.outcome === 'wrong') return;
      play(reveal.outcome === 'right' ? 'perfect' : 'block', { vol: 0.7 });
      if (reveal.outcome === 'right') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    }, LAND_MS);
    return () => clearTimeout(h);
  }, [reveal]); // eslint-disable-line react-hooks/exhaustive-deps
  // a new pair walks in (the arena already sounds the first one)
  useEffect(() => { if (pair && g.phase === 'live') play('go', { vol: 0.5 }); }, [pair]); // eslint-disable-line react-hooks/exhaustive-deps

  const items: Item[] = meme
    ? (memes.memes ?? []).filter((m) => (m[metric as MemeMetric] ?? 0) > 0).map((m) => ({ id: m.id, ticker: m.symbol, name: m.name, value: m[metric as MemeMetric]!, meme: m }))
    : live.flatMap((s) => { const c = g.feed.mark(s)?.ch24; return c === undefined || !Number.isFinite(c) ? [] : [{ id: s, ticker: tickerOf(s), name: nameOf(g.info, s), value: c }]; });
  const byId = (id: string) => items.find((x) => x.id === id);

  const newPair = () => {
    const fresh = items.filter((x) => !recent.current.includes(x.id));
    const from = fresh.length >= 2 ? fresh : items;
    let p = sample(from, 2);
    for (let i = 0; i < 6 && p.length === 2 && p[0]!.value === p[1]!.value; i++) p = sample(from, 2);
    if (p.length < 2) return;
    recent.current = [...recent.current, p[0]!.id, p[1]!.id].slice(-6);
    setPair([p[0]!.id, p[1]!.id]);
  };
  useEffect(() => { if (!pair && !ended.current && items.length >= 2) newPair(); }); // eslint-disable-line react-hooks/exhaustive-deps

  const tap = async (i: 0 | 1) => {
    if (!pair || reveal || ended.current || g.busy) return;
    const A = byId(pair[0]), B = byId(pair[1]);
    if (!A || !B) { setPair(null); return; }
    if (!meme && (!g.feed.fresh(A.id) || !g.feed.fresh(B.id))) { g.fail('Waiting for live prices on both.'); return; }
    const a = A.value, b = B.value; // the numbers at the moment you tap
    if (g.phase === 'setup' && !(await g.begin(undefined, noTrade("It settles on today's known moves, so there is nothing ahead to trade")))) return;
    const outcome: Reveal['outcome'] = a === b ? 'tie' : (i === 0 ? a > b : b > a) ? 'right' : 'wrong';
    setReveal({ pick: i, a, b, outcome, was: mult });
    if (outcome === 'wrong') play('hurt', { vol: 0.8 });
    const [fa, fb] = shownPair(metric, a, b);
    const row: Line = [`${log.length + 1}. ${A.ticker} vs ${B.ticker}`, `${fa} · ${fb} · ${outcome === 'right' ? 'right' : outcome === 'tie' ? 'level' : 'wrong'}`];
    const nextLog = [...log, row];
    setLog(nextLog);
    if (outcome === 'wrong') {
      ended.current = true;
      const won = i === 0 ? B : A;
      g.end(0, `${won.ticker} had it.`, [...nextLog.slice(-10), ['Streak', `${streak} right`]], LAND_MS + 350);
      return;
    }
    if (outcome === 'right') { setStreak((s) => s + 1); setMult((m) => Math.min(50, m * step)); }
    timer.current = setTimeout(() => { if (ended.current) return; setReveal(null); setPair(null); }, outcome === 'tie' ? 1400 : 1500);
  };

  const cashOut = () => {
    if (ended.current || streak < 1 || g.phase !== 'live') return;
    ended.current = true;
    if (timer.current) clearTimeout(timer.current);
    g.end(mult, `Cashed out a ${streak}-streak at ${fmtX(mult)}.`, [...log.slice(-10), ['Streak', `${streak} right`], ['Multiplier', fmtX(mult)]]);
  };

  const A = pair ? byId(pair[0]) : undefined, B = pair ? byId(pair[1]) : undefined;
  // while the numbers are still counting, the arena and the button hold the pot from before the answer
  const counting = reveal?.outcome === 'right' && !landed && g.phase === 'live';
  const pot = reveal && !landed ? reveal.was : mult, wrong = landed && reveal?.outcome === 'wrong', can = streak > 0 && g.phase === 'live' && !counting;
  useStage(g, {
    strip: true, big: fmtX(wrong ? 0 : pot), bigColor: wrong ? C.down : pot > 1 ? C.up : undefined,
    note: wrong ? undefined : reveal?.outcome === 'tie' ? 'Level. New pair.' : `Next ${fmtX(Math.min(50, pot * step))}`,
    good: streak - (counting ? 1 : 0), bad: wrong ? 1 : 0, danger: streak >= 3, you: reveal ? (reveal.pick === 0 ? A : B)?.ticker : undefined,
  });
  useDock(g, g.phase === 'setup' ? (!pair ? null : (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <Txt v="label" style={{ textAlign: 'center' }}>First right pick: <Text style={{ color: def.tint }}>{fmtX(step)}</Text></Txt>
      </TourTarget>
    </>
  )) : (
    <TourTarget id="g-go">
      <Go title={streak > 0 && pot > 1 ? `Cash out ${usd(g.stake * pot)}` : 'Cash out'} onPress={cashOut} disabled={!can} color={def.tint} ink={GT.onTint} />
    </TourTarget>
  ));

  // loading and errors
  if (meme && memes.error) return <Panel><ErrorLine msg={memes.error} onRetry={memes.retry} /></Panel>;
  if (meme && !memes.memes) return <Waiting text="Loading pump.fun coins…" tint={def.tint} />;
  if (meme && items.length < 2) return <Panel><ErrorLine msg={`Jupiter didn't send two pump.fun coins with a ${metric === 'mcap' ? 'market cap' : metric} right now.`} onRetry={memes.retry} /></Panel>;
  if (!pair) return <Waiting text={!meme && live.length ? 'Loading 24 h changes…' : 'Loading live prices…'} tint={def.tint} />;

  const shown = reveal ? shownPair(metric, reveal.a, reveal.b) : null;
  const locked = !!reveal || ended.current || g.busy || g.phase === 'done';
  const card = (it: Item | undefined, i: 0 | 1) => {
    const v = reveal ? (i === 0 ? reveal.a : reveal.b) : undefined, other = reveal ? (i === 0 ? reveal.b : reveal.a) : 0;
    return (
      <Side key={it?.id ?? i} g={g} it={it} i={i} metric={metric} v={v} text={shown?.[i]} top={v !== undefined && v > other} level={v === other} landed={landed}
        share={meme && v !== undefined ? v / Math.max(v, other) : 0} picked={reveal?.pick === i ? reveal.outcome : undefined} disabled={locked || !it}
        onPress={() => { void Haptics.selectionAsync().catch(() => {}); play('tap'); void tap(i); }} />
    );
  };

  return (
    <View style={{ gap: 14 }}>
      <Txt v="h2" style={{ fontSize: 21, textAlign: 'center' }}>{ASK[metric]}</Txt>
      <TourTarget id="g-pick">
        <Row style={{ gap: 10, alignItems: 'stretch' }}>
          {card(A, 0)}
          {card(B, 1)}
        </Row>
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
          <Animated.View key={pair.join()} entering={ZoomIn.delay(160).springify().mass(1).damping(9).stiffness(220)}><Image source={ART.vs} style={{ width: 64, height: 64 }} contentFit="contain" /></Animated.View>
        </View>
      </TourTarget>
      {g.phase === 'done' ? <Note center>{SUB[metric]}</Note> : null}
    </View>
  );
}

/** One of the pair. Its number counts up when you answer (a coin's card fills up with it), then the bigger one rises and the
 *  other sinks. */
function Side({ g, it, i, metric, v, text, top, level, landed, share, picked, disabled, onPress }: {
  g: GameApi; it?: Item; i: 0 | 1; metric: Metric; v?: number; text?: string; top: boolean; level: boolean; landed: boolean; share: number;
  picked?: Reveal['outcome']; disabled: boolean; onPress: () => void;
}) {
  const { tint } = g.def;
  const lift = useSharedValue(0), fill = useSharedValue(0);
  const to = !landed || level ? 0 : top ? 1 : -1;
  useEffect(() => { lift.set(withSpring(to, { mass: 1, damping: 11, stiffness: 190 })); }, [to, lift]);
  useEffect(() => { fill.set(share > 0 ? withTiming(share, { duration: LAND_MS }) : 0); }, [share, fill]);
  const rise = useAnimatedStyle(() => { const x = lift.get(); return { opacity: 1 + Math.min(0, x) * 0.45, transform: [{ translateY: -8 * x }, { scale: 1 + 0.03 * x }] }; });
  const water = useAnimatedStyle(() => ({ height: `${fill.get() * 100}%` }));
  const edge = picked === 'right' ? (landed ? C.up : C.ink) : picked === 'wrong' ? C.down : picked ? C.ink : 'transparent';
  return (
    <Animated.View entering={(i === 0 ? FadeInLeft : FadeInRight).springify().mass(1).damping(15).stiffness(190)} style={{ flex: 1, minWidth: 0 }}>
      <Animated.View style={rise}>
        <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={it ? `${it.name}${text ? `, ${text}` : ''}` : 'Loading'}
          style={({ pressed }) => ({ height: 248, borderRadius: GS.radius.card, overflow: 'hidden', paddingHorizontal: 12, backgroundColor: GT.raised, borderWidth: 3, borderColor: edge, alignItems: 'center', justifyContent: 'center', gap: 6, transform: [{ scale: pressed ? 0.95 : 1 }] })}>
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: `${tint}2E` }, water]} />
          {!it ? <View style={{ width: 76, height: 76 }} />
            : it.meme ? <MarketLogo m={{ kind: 'meme', icon: it.meme.icon, symbol: it.meme.symbol }} size={76} />
              : <Logo sym={it.id} info={g.info} size={76} />}
          <Txt v="label" lines={1} style={{ fontSize: 20, marginTop: 6 }}>{it?.ticker ?? '–'}</Txt>
          <Txt v="small" lines={1}>{it?.name ?? ''}</Txt>
          <View style={{ height: 44, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' }}>
            {v !== undefined && text ? (
              <CountUp to={v} ms={LAND_MS} size={28} color={metric === 'ch24' ? (v >= 0 ? C.up : C.down) : top && landed ? tint : C.ink}
                fmt={(x) => (x === v ? text : metric === 'ch24' ? fmtPctUnits(x, 2) : fmtMetric(metric, x))} />
            ) : <Text style={{ ...FONT.displayB, fontSize: 30, color: C.dim }}>?</Text>}
          </View>
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}

/** Both numbers as shown, with enough digits that two different numbers never look the same. */
function shownPair(metric: Metric, a: number, b: number): [string, string] {
  if (metric === 'ch24') {
    for (let dp = 2; dp <= 6; dp++) { const x = fmtPctUnits(a, dp), y = fmtPctUnits(b, dp); if (x !== y || a === b) return [x, y]; }
    return [fmtPctUnits(a, 6), fmtPctUnits(b, 6)];
  }
  const x = fmtMetric(metric, a), y = fmtMetric(metric, b);
  return x !== y || a === b ? [x, y] : [fmtMetric(metric, a, true), fmtMetric(metric, b, true)];
}
