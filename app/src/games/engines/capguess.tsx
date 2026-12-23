// Higher or Lower (Nov 20): an instant game on pump.fun coins (Jupiter's numbers, through the practice catalog). One
// coin and a line: its real market cap (or holders) times a random factor in 0.4–0.8 or 1.25–2.5, rounded to two
// figures. HIGHER or LOWER? The real number lands: right grows the pot by `step` and the next coin comes up, wrong
// loses it. Cash out any time after the first right answer. The real number is never on screen before you answer.
// The stake is taken at the first answer.
// p: { metric: 'mcap' | 'holders' = 'mcap', step = 1.9 }
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import Animated, { FadeInRight, ZoomIn, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import type { Market } from '@/chain/practice';
import { ErrorLine, Row, Txt } from '@/ui/kit';
import { MarketLogo } from '@/ui/practice-kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { Choice, CountUp, GT, Go, Note, Panel, Waiting, fmtMetric, nice, usd, useDock, useMemes, usePlay, useStage, noTrade, type GameApi, type Line } from '../kit';
import { fmtX, pick } from '../odds';

type Metric = 'mcap' | 'holders';
type Q = { m: Market; real: number; line: number };
type Call = 'higher' | 'lower';
/** The real number climbs for this long; then it's right or wrong, and Bo or LASER lands the blow. */
const LAND_MS = 620;

/** A line on the chosen side of the real number: × 0.4–0.8 (it's higher) or × 1.25–2.5 (it's lower), two figures. */
function lineFor(real: number, metric: Metric) {
  for (let i = 0; i < 12; i++) {
    const low = Math.random() < 0.5;
    const f = low ? 0.4 + Math.random() * 0.4 : 1.25 + Math.random() * 1.25;
    const x = metric === 'holders' ? Math.max(1, Math.round(nice(real * f))) : nice(real * f);
    if (x > 0 && x !== real && (x < real) === low) return x;
  }
  return null;
}

export default function CapGuess({ g }: { g: GameApi }) {
  const { def } = g;
  const metric: Metric = def.p?.metric === 'holders' ? 'holders' : 'mcap';
  const step = Number(def.p?.step) > 1 ? Number(def.p?.step) : 1.9;
  const memes = useMemes(true);
  const [q, setQ] = useState<Q | null>(null);
  /** `was` is the pot's multiplier before this answer. */
  const [reveal, setReveal] = useState<{ call: Call; right: boolean; was: number } | null>(null);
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
      if (!reveal.right) return;
      play('perfect', { vol: 0.7 });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    }, LAND_MS);
    return () => clearTimeout(h);
  }, [reveal]); // eslint-disable-line react-hooks/exhaustive-deps
  // the next coin comes in (the arena already sounds the first one)
  useEffect(() => { if (q && g.phase === 'live') play('go', { vol: 0.5 }); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  // coins with a real number big enough to make a line from
  const pool = (memes.memes ?? []).filter((m) => (metric === 'holders' ? (m.holders ?? 0) >= 20 : (m.mcap ?? 0) >= 1000));
  const next = () => {
    const fresh = pool.filter((m) => !recent.current.includes(m.id));
    const from = fresh.length ? fresh : pool;
    for (let i = 0; i < 8 && from.length; i++) {
      const m = pick(from);
      const real = metric === 'holders' ? m.holders! : m.mcap!;
      const line = lineFor(real, metric);
      if (line === null) continue;
      recent.current = [...recent.current, m.id].slice(-12);
      setQ({ m, real, line });
      return;
    }
  };
  useEffect(() => { if (!q && !ended.current && pool.length) next(); }); // eslint-disable-line react-hooks/exhaustive-deps

  const answer = async (call: Call) => {
    if (!q || reveal || ended.current || g.busy) return;
    if (g.phase === 'setup' && !(await g.begin(undefined, noTrade('Market caps and holders are not a tradable price')))) return;
    const right = (call === 'higher') === (q.real > q.line);
    setReveal({ call, right, was: mult });
    if (!right) play('hurt', { vol: 0.8 });
    const row: Line = [`${log.length + 1}. ${q.m.symbol}`, `${fmtMetric(metric, q.real)} vs ${fmtMetric(metric, q.line)} · ${call} · ${right ? 'right' : 'wrong'}`];
    const nextLog = [...log, row];
    setLog(nextLog);
    if (!right) {
      ended.current = true;
      g.end(0, `${q.m.symbol} is at ${fmtMetric(metric, q.real)}, ${q.real > q.line ? 'higher' : 'lower'}.`, [...nextLog.slice(-10), ['Streak', `${streak} right`]], LAND_MS + 350);
      return;
    }
    setStreak((s) => s + 1); setMult((m) => Math.min(50, m * step));
    timer.current = setTimeout(() => { if (ended.current) return; setReveal(null); setQ(null); }, 1700);
  };

  const cashOut = () => {
    if (ended.current || streak < 1 || g.phase !== 'live') return;
    ended.current = true;
    if (timer.current) clearTimeout(timer.current);
    g.end(mult, `Cashed out a ${streak}-streak at ${fmtX(mult)}.`, [...log.slice(-10), ['Streak', `${streak} right`], ['Multiplier', fmtX(mult)]]);
  };

  // while the number is still climbing, the arena and the button hold the pot from before the answer
  const counting = !!reveal?.right && !landed && g.phase === 'live';
  const pot = reveal && !landed ? reveal.was : mult, wrong = landed && !!reveal && !reveal.right;
  const locked = !!reveal || ended.current || g.busy || g.phase === 'done';
  useStage(g, {
    strip: true, big: fmtX(wrong ? 0 : pot), bigColor: wrong ? C.down : pot > 1 ? C.up : undefined, note: wrong ? undefined : `Next ${fmtX(Math.min(50, pot * step))}`,
    good: streak - (counting ? 1 : 0), bad: wrong ? 1 : 0, danger: streak >= 3, you: reveal ? (reveal.call === 'higher' ? '▲ Higher' : '▼ Lower') : undefined,
  });
  useDock(g, !pool.length || g.phase === 'done' ? null : (
    <>
      {g.phase === 'setup' ? g.stakeRow : pot > 1 ? (
        <Animated.View entering={ZoomIn.springify().mass(1).damping(12).stiffness(220)}>
          <Go title={`Cash out ${usd(g.stake * pot)}`} onPress={cashOut} disabled={counting} color={def.tint} ink={GT.onTint} />
        </Animated.View>
      ) : null}
      <TourTarget id="g-go">
        <Row style={{ gap: 12 }}>
          <Choice title="▲ Higher" color={C.up} onPress={() => void answer('higher')} disabled={locked || !q} selected={reveal ? reveal.call === 'higher' : undefined} h={84} />
          <Choice title="▼ Lower" color={C.down} onPress={() => void answer('lower')} disabled={locked || !q} selected={reveal ? reveal.call === 'lower' : undefined} h={84} />
        </Row>
      </TourTarget>
    </>
  ));

  if (memes.error) return <Panel><ErrorLine msg={memes.error} onRetry={memes.retry} /></Panel>;
  if (!memes.memes) return <Waiting text="Loading pump.fun coins…" tint={def.tint} />;
  if (!pool.length) return <Panel><ErrorLine msg={`Jupiter didn't send any pump.fun coins with ${metric === 'holders' ? 'a holder count' : 'a market cap'} right now.`} onRetry={memes.retry} /></Panel>;
  if (!q) return <Waiting text="Picking a coin…" tint={def.tint} />;

  return (
    <View style={{ gap: 14 }}>
      <TourTarget id="g-pick">
        <Animated.View key={q.m.id} entering={FadeInRight.springify().mass(1).damping(15).stiffness(180)} style={{ gap: 18 }}>
          <Row style={{ gap: 14 }}>
            <MarketLogo m={{ kind: 'meme', icon: q.m.icon, symbol: q.m.symbol }} size={84} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Txt v="title" lines={1} style={{ fontSize: 26 }}>{q.m.name}</Txt>
              <Txt v="label" lines={1} color={C.muted}>${q.m.symbol}</Txt>
            </View>
          </Row>
          <Meter label={metric === 'holders' ? 'Holders' : 'Market cap'} metric={metric} q={q} reveal={reveal} landed={landed} tint={def.tint} />
        </Animated.View>
      </TourTarget>
      {g.phase === 'done' ? <Note center>pump.fun coins · Jupiter</Note> : null}
    </View>
  );
}

/** The line across the middle and, once you've answered, the real number climbing past it or stopping short. */
function Meter({ label, metric, q, reveal, landed, tint }: { label: string; metric: Metric; q: Q; reveal: { right: boolean } | null; landed: boolean; tint: string }) {
  // the line sits at 40% of the track, so the furthest number the game deals (2.5 times the line) just fits
  const fill = useSharedValue(0), hit = useSharedValue(1), to = reveal ? Math.min(1, (q.real / q.line) * 0.4) : 0;
  useEffect(() => { fill.set(to > 0 ? withTiming(to, { duration: LAND_MS }) : 0); }, [to, fill]);
  useEffect(() => { if (landed) { hit.set(1.16); hit.set(withSpring(1, { mass: 1, damping: 7, stiffness: 260 })); } }, [landed, hit]);
  const bar = useAnimatedStyle(() => ({ width: `${fill.get() * 100}%` }));
  const pop = useAnimatedStyle(() => ({ transform: [{ scale: hit.get() }] }));
  const line = fmtMetric(metric, q.line), wide = line.length > 6; // a holder count over 100,000 takes a smaller size
  const color = !reveal || !landed ? C.ink : reveal.right ? C.up : C.down;
  return (
    <View>
      <Row style={{ alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 }}>
        <View style={{ flexShrink: 1 }}>
          <Txt v="label" color={C.muted}>{label}</Txt>
          <Text numberOfLines={1} adjustsFontSizeToFit style={{ ...FONT.displayB, fontSize: wide ? 42 : 52, lineHeight: 60, letterSpacing: -2, color: tint, fontVariant: ['tabular-nums'] }}>{line}</Text>
        </View>
        <Animated.View style={[{ height: 60, justifyContent: 'center', alignItems: 'flex-end' }, pop]}>
          {reveal ? <CountUp to={q.real} ms={LAND_MS} size={wide ? 28 : 34} color={color} fmt={(x) => fmtMetric(metric, x)} />
            : <Text style={{ ...FONT.displayB, fontSize: 44, color: C.dim }}>?</Text>}
        </Animated.View>
      </Row>
      <View style={{ height: 34, borderRadius: 17, backgroundColor: GT.raised, overflow: 'hidden', marginTop: 12 }}>
        <Animated.View style={[{ height: 34, backgroundColor: color === C.ink ? C.brand : color }, bar]} />
        <View style={{ position: 'absolute', left: '40%', marginLeft: -2, top: 0, bottom: 0, width: 4, backgroundColor: tint }} />
      </View>
    </View>
  );
}
