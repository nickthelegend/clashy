import { paired } from '../kit/perp-plan';
// Elimination (Nov 20): `n` rolled markets. You back one, Clashy Bot backs another at random. Every `every` seconds
// the market with the worst % move since the start (of those still in) is knocked out, on the first live prices at or
// after the cut. Whose market lasts longer wins 2×; when only your two are left, the next cut decides it. The round
// is at most every × (n − 1) seconds and ends the moment either backed market goes out.
// p: { n?: number = 8, every?: number (s, default: the game's length spread over the cuts) }
import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import Animated, { FadeOutDown, LinearTransition, ZoomIn, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { Row, Txt } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { nameOf, poolOf, tickerOf, useLivePool, type PoolKey, type Tick } from '../feed';
import { GS, GT, Go, Logo, MarketChart, MarketTile, Note, Pill, Tag, Waiting, captureAt, fmtSecs, readEntries, rollMarkets, useClock, useDock, usePlay, useRoll, useStage, type GameApi, type Line } from '../kit';
import { pick, signedPct } from '../odds';

type Cut = { sym: string; mv: number; k: number };

export default function Elim({ g }: { g: GameApi }) {
  const { def } = g;
  const n = Math.max(3, Math.min(12, Math.round(Number(def.p?.n ?? 8))));
  const every = Math.max(3, Number(def.p?.every ?? Math.max(5, Math.round(def.secs / (n - 1)))));
  const live = useLivePool(def.pool as PoolKey[]);
  const [syms, setSyms] = useState<string[] | null>(null);
  const [mine, setMine] = useState<string | null>(null);
  const [bot, setBot] = useState<string | null>(null);
  const [entries, setEntries] = useState<Record<string, Tick> | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [cuts, setCuts] = useState<Cut[]>([]);
  const [over, setOver] = useState(false);
  const caps = useRef(new Map<number, Map<string, Tick>>());
  const settled = useRef(false);
  const nextAt = startedAt && !over ? startedAt + (cuts.length + 1) * every * 1000 : null;
  const left = useClock(nextAt);
  const play = usePlay();

  useEffect(() => { if (!syms) { const r = rollMarkets(g.feed, live, n); if (r) setSyms(r); } }, [syms, live.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useRoll(useMemo(() => poolOf(def.pool as PoolKey[]), [def.pool]), syms, 900);
  const reroll = () => { setMine(null); setSyms(rollMarkets(g.feed, live, n)); };

  const go = async () => {
    if (!syms || !mine) return;
    const e = readEntries(g.feed, syms);
    if (!e.ok) { g.fail(`Waiting for a live ${tickerOf(e.stale)} price.`); return; }
    const start = Date.now();
    const rival = pick(syms.filter(s => s !== mine));
    if (!(await g.begin(start + every * (n - 1) * 1000, paired([mine], [rival], 'approximate')))) return;
    setBot(rival); setEntries(e.at); setStartedAt(start);
  };

  // the cuts: on the first live prices at or after each one, the worst since the start goes out
  useEffect(() => {
    if (!syms || !mine || !bot || !entries || !startedAt || settled.current || g.phase !== 'live') return;
    const k = cuts.length + 1;
    const at = startedAt + k * every * 1000;
    const now = Date.now();
    if (now < at) return;
    const still = syms.filter((s) => !cuts.some((c) => c.sym === s));
    let cap = caps.current.get(k);
    if (!cap) { cap = new Map(); caps.current.set(k, cap); }
    if (captureAt(cap, g.feed, still, at)) {
      const mvs = still.map((s) => ({ s, mv: cap!.get(s)!.p / entries[s]!.p - 1 }));
      const worst = Math.min(...mvs.map((x) => x.mv));
      const out = pick(mvs.filter((x) => x.mv === worst)); // a dead-level worst is a coin flip
      const next = [...cuts, { sym: out.s, mv: out.mv, k }];
      setCuts(next);
      Haptics.impactAsync(out.s === mine ? Haptics.ImpactFeedbackStyle.Heavy : Haptics.ImpactFeedbackStyle.Light);
      if (out.s !== mine && out.s !== bot) { play('hurt', { vol: 0.7 }); return; } // the last cut is the arena's bell
      settled.current = true;
      setOver(true);
      const won = out.s === bot;
      const rest = still.filter((s) => s !== out.s);
      const lines: Line[] = [
        ['You backed', `${nameOf(g.info, mine)} (${tickerOf(mine)})`],
        ['Clashy Bot backed', `${nameOf(g.info, bot)} (${tickerOf(bot)})`],
        ...next.map((c): Line => [`Out ${c.k}`, `${tickerOf(c.sym)} ${signedPct(c.mv, 3)}${c.sym === mine ? ' (yours)' : c.sym === bot ? " (Clashy Bot's)" : ''}`]),
        ['Still in', rest.map(tickerOf).join(', ')],
      ];
      if (won) g.end(2, `${tickerOf(bot)} out at cut ${k}. ${tickerOf(mine)} lasted longer.`, lines);
      else g.end(0, `${tickerOf(mine)} out at cut ${k}. ${tickerOf(bot)} lasted longer.`, lines);
    } else if (now > at + 15_000) {
      settled.current = true;
      setOver(true);
      const miss = still.find((s) => !cap!.has(s))!;
      g.abandon(`No live ${tickerOf(miss)} price came in at cut ${k}, so your stake is back.`);
    }
  });

  // the field: who is still in, best first, and who goes next
  const frozen = over ? caps.current.get(cuts.length) : undefined;
  const mvOf = (s: string) => {
    const c = cuts.find((x) => x.sym === s), e = entries?.[s];
    if (c) return c.mv;
    const p = frozen?.get(s)?.p ?? g.feed.price(s);
    return p && e ? p / e.p - 1 : 0;
  };
  const still = (syms ?? []).filter((s) => !cuts.some((c) => c.sym === s)).sort((a, b) => mvOf(b) - mvOf(a));
  const next = over || still.length < 2 ? null : still[still.length - 1]!;
  const last = cuts[cuts.length - 1];
  useStage(g, {
    strip: true, left: over ? 0 : left, lead: mine && bot && entries ? (mvOf(mine) - mvOf(bot)) * 100 : undefined, danger: !!entries && !!mine && next === mine, ko: over && last?.sym === mine,
    you: mine ? tickerOf(mine) : undefined, rival: bot ? tickerOf(bot) : undefined, note: last ? `${tickerOf(last.sym)} out, ${still.length} left` : `Cut 1 of ${n - 1}`,
  });
  useDock(g, g.phase !== 'setup' || !syms ? null : (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <Go title={mine ? `Back ${tickerOf(mine)}` : 'Pick one first'} sub={`Up to ${fmtSecs(every * (n - 1))} · outlast the bot for 2×`} color={def.tint} ink={GT.onTint} onPress={() => void go()} disabled={!mine || g.busy} />
      </TourTarget>
    </>
  ));

  if (!syms) return <Waiting text={`Finding ${n} markets with a live price…`} sub={`${live.length} of ${n} live so far`} progress={live.length / n} tint={def.tint} />;

  if (g.phase === 'setup') {
    return (
      <View style={{ gap: 10 }}>
        <Row style={{ justifyContent: 'space-between', gap: 10 }}>
          <Txt v="label" style={{ fontSize: 17 }}>Worst out every {every} s</Txt>
          <Pill label="Roll again" onPress={reroll} />
        </Row>
        <TourTarget id="g-pick">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {syms.map((s, i) => <MarketTile key={s} g={g} of={syms.length} sym={shown(i) || s} selected={s === mine} onPress={() => setMine(s)} />)}
          </View>
        </TourTarget>
      </View>
    );
  }

  if (!mine || !bot || !entries || !startedAt) return <Note center>Lining them up…</Note>;

  const who = (s: string) => (s === mine ? 'you' as const : s === bot ? 'bot' as const : undefined);
  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {still.map((s, i) => <ElimTile key={s} g={g} sym={s} mv={mvOf(s)} rank={i + 1} of={still.length} who={who(s)} next={s === next} close={s === next && left !== null && left <= 5} />)}
      </View>
      {cuts.length ? (
        <Animated.View layout={SLIDE} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          <Txt v="small" style={{ ...FONT.semi, marginRight: 2 }}>Out</Txt>
          {cuts.map((c) => (
            <Animated.View key={c.sym} accessible accessibilityLabel={`${tickerOf(c.sym)} out at cut ${c.k}, ${signedPct(c.mv, 3)}`} entering={ZoomIn.springify().mass(1).damping(12).stiffness(240)}
              style={{ width: 38, height: 38, borderRadius: 14, borderWidth: 2, borderColor: who(c.sym) === 'you' ? C.brand : who(c.sym) === 'bot' ? C.opp : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ opacity: who(c.sym) ? 1 : 0.4 }}><Logo sym={c.sym} info={g.info} size={28} /></View>
            </Animated.View>
          ))}
        </Animated.View>
      ) : null}
      <Animated.View layout={SLIDE}>
        <MarketChart g={g} sym={mine} from={startedAt} entry={entries[mine]!.p} h={still.length > 6 ? 116 : 160} label={`${tickerOf(mine)} entry`} />
      </Animated.View>
    </View>
  );
}

const SLIDE = LinearTransition.springify().mass(1).damping(22).stiffness(180);

/** A market still in: its move since the start. The last one is next to go, and shakes as the cut comes; a cut one falls off. */
function ElimTile({ g, sym, mv, rank, of, who, next, close }: { g: GameApi; sym: string; mv: number; rank: number; of: number; who?: 'you' | 'bot'; next: boolean; close: boolean }) {
  const w = useWindowDimensions().width, tilt = useSharedValue(0);
  useEffect(() => {
    tilt.set(close ? withRepeat(withSequence(withTiming(-1.6, { duration: 60 }), withTiming(1.6, { duration: 60 })), -1, true) : withTiming(0, { duration: 80 }));
  }, [close, tilt]);
  const shake = useAnimatedStyle(() => ({ transform: [{ rotate: `${tilt.get()}deg` }] }));
  return (
    <Animated.View layout={SLIDE} exiting={FadeOutDown.duration(320)} style={{ flexBasis: of === 4 ? (w > 500 ? '22%' : '46%') : w > 500 ? '31%' : '30%', flexGrow: 1 }}>
      <Animated.View accessible accessibilityLabel={`${tickerOf(sym)} ${signedPct(mv, 3)}${next ? ', next out' : ''}`}
        style={[{ minHeight: GS.h.tile, borderRadius: GS.radius.tile, padding: 10, paddingTop: 26, alignItems: 'center', justifyContent: 'center', gap: 3, backgroundColor: who === 'you' ? GT.selected : GT.raised, borderWidth: 2, borderColor: next ? C.down : who === 'you' ? C.brand : 'transparent' }, shake]}>
        {next ? <View style={{ position: 'absolute', left: 6, top: 6 }}><Tag text="Last" color={C.down} /></View>
          : <Text style={{ position: 'absolute', left: 9, top: 6, ...FONT.bold, fontSize: 13, color: rank === 1 ? GT.gold : C.muted }}>#{rank}</Text>}
        {who ? <View style={{ position: 'absolute', right: 6, top: 6 }}><Tag text={who === 'you' ? 'YOU' : 'BOT'} color={who === 'you' ? C.brand : C.opp} /></View> : null}
        <Logo sym={sym} info={g.info} size={32} />
        <Txt v="label" lines={1} style={{ fontSize: 14 }}>{tickerOf(sym)}</Txt>
        <Txt v="small" lines={1} color={mv >= 0 ? C.up : C.down} style={{ ...FONT.semi, fontVariant: ['tabular-nums'] }}>{signedPct(mv, 3)}</Txt>
      </Animated.View>
    </Animated.View>
  );
}
