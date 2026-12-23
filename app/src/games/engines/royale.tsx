import { directional } from '../kit/perp-plan';
// Royale (Nov 20): you and `bots` bots, `hearts` lives each, one rolled market. Every `callSecs` there's a call: every
// player still in calls UP or DOWN (the bots at random). Calls close halfway through the window and the call is judged
// on the rest of it: the first live price at or after the close against the first at or after the window's end, so
// nobody calls on a move they've already seen. Your first call closes round 1 at once and takes the stake. A wrong
// call costs a heart; a flat window costs nobody one (two in a row and the round moves to a market that is moving, six
// and the stake comes back, or a stock at night would keep it going for ever); missing your call costs you one. Out at zero hearts: if that's
// you, the round ends there. Last one standing wins (bots + 1) × 0.97 × the stake; if everyone left goes out in the
// same window, they share it.
// p: { hearts = 3, bots = 7, callSecs = 10 }
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import Animated, { FadeInDown, FadeOutUp, ZoomIn, useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { ART, Row, Txt } from '@/ui/kit';
import { BotPic } from '@/ui/practice-kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { nameOf, tickerOf } from '../feed';
import { afterDeadRounds } from '../kit/dead';
import { Choice, GT, Heart, Logo, MarketHead, Pill, PxChart, Waiting, clampInt, fmtPx, useClock, useDock, usePlay, useRolled, useStage, noTrade, type GameApi, type Line } from '../kit';
import { fmtX, signedPct } from '../odds';

type Call = 'up' | 'down';
type Seat = { id: string; name: string; tint: string; you?: boolean; hearts: number; out?: number; lostAt?: number };
type Win = { n: number; lockAt: number; endAt: number; bots: Record<string, Call>; readyAt: Record<string, number>; locked: boolean; start?: number };
type Last = { n: number; dir: Call | 'flat' | 'void'; /** The next window is on another market. */ moved?: boolean; from?: number; to?: number; lost: string[]; /** Your right calls so far, this window's included. */ right: number };

const NAMES = ['Bot Ape', 'Bot Degen', 'Bot Moon', 'Bot Wagmi', 'Bot Chad', 'Bot Jeet', 'Bot Whale', 'Bot Fomo', 'Bot Hodl', 'Bot Pump', 'Bot Rekt'];
const TINTS = ['#FFB547', '#5AC8FA', '#BF5AF2', '#FFD66B', '#64D2FF', '#FF9F0A', '#E5A3FF', '#AC8E68', '#7D7AFF', '#9BE1FF', '#F7C1A1'];
const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;

export default function Royale({ g }: { g: GameApi }) {
  const { def } = g;
  const hearts = clampInt(def.p?.hearts, 1, 9, 3);
  const nBots = clampInt(def.p?.bots, 1, 15, 7);
  const callSecs = clampInt(def.p?.callSecs, 6, 120, 10);
  const callWin = Math.max(3, Math.round(callSecs / 2));
  const measure = Math.max(3, callSecs - callWin);
  const pot = (nBots + 1) * 0.97;
  const { sym, setSym, live, shown, reroll } = useRolled(g);
  const play = usePlay();
  const [seats, setSeats] = useState<Seat[]>(() => [
    { id: 'you', name: 'You', tint: C.brand, you: true, hearts },
    ...Array.from({ length: nBots }, (_, i): Seat => ({ id: `b${i}`, name: NAMES[i] ?? `Bot ${i + 1}`, tint: TINTS[i % TINTS.length]!, hearts })),
  ]);
  const [win, setWin] = useState<Win | null>(null);
  const [myCall, setMyCall] = useState<Call | null>(null);
  const [last, setLast] = useState<Last | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const done = useRef(false);
  const resolved = useRef(0);
  const opened = useRef(0);
  const dead = useRef(0), tried = useRef<string[]>([]);
  const stats = useRef({ right: 0, wrong: 0, missed: 0, flat: 0 });
  const left = useClock(g.phase === 'live' && win ? (win.locked ? win.endAt : win.lockAt) : null);

  /** A new window: the bots still in draw their calls now (shown when calls close). */
  const open = (n: number, list: Seat[], at: number, closeNow = false): Win => {
    const lockAt = closeNow ? at : at + callWin * 1000;
    const bots: Record<string, Call> = {}, readyAt: Record<string, number> = {};
    for (const s of list) {
      if (s.you || s.hearts <= 0) continue;
      bots[s.id] = Math.random() < 0.5 ? 'up' : 'down';
      readyAt[s.id] = closeNow ? at : at + 400 + Math.random() * Math.max(0, callWin * 1000 - 1200);
    }
    return { n, lockAt, endAt: lockAt + measure * 1000, bots, readyAt, locked: false };
  };

  const call = async (c: Call) => {
    if (done.current || !sym) return;
    if (g.phase === 'setup') {
      if (!g.feed.fresh(sym)) { g.fail(`Waiting for a live ${tickerOf(sym)} price.`); return; }
      if (!(await g.begin(undefined, noTrade('Waiting for the call window.')))) return;
      const now = Date.now();
      setMyCall(c); setStartedAt(now); setWin(open(1, seats, now, true));
      return;
    }
    const me = seats.find((s) => s.you)!;
    if (!win || win.locked || Date.now() >= win.lockAt || me.hearts <= 0) return;
    setMyCall(c);
  };

  /** A window nobody could lose. Says whether the next one is on another market, or null when the round is over. */
  const deadWindow = (): boolean | null => {
    dead.current += 1; tried.current = [...new Set([...tried.current, sym!])];
    const others = live.filter((s) => !tried.current.includes(s) && g.feed.fresh(s)), moving = others.filter((s) => g.feed.moving(s)), from = moving.length ? moving : others;
    const next = afterDeadRounds(dead.current, from.length);
    if (next === 'stop') { done.current = true; g.abandon(`No price moved for ${dead.current} rounds.`); return null; }
    if (next === 'stay') return false;
    setSym(from[Math.floor(Math.random() * from.length)]!); setStartedAt(Date.now() - 30_000);
    return true;
  };

  const receipt = (n: number, from: number | undefined, to: number | undefined, finishLine: string): Line[] => {
    const st = stats.current;
    return [
      ['Market', [...new Set([...tried.current, sym!])].map((s) => `${nameOf(g.info, s)} (${tickerOf(s)})`).join(', then ')],
      ['Players', `You and ${nBots} bots, ${hearts} hearts each`],
      ['Rounds', String(n)],
      ['Your calls', `${st.right} right · ${st.wrong} wrong · ${st.missed} missed${st.flat ? ` · ${st.flat} flat` : ''}`],
      ['Last window', from !== undefined && to !== undefined ? `${fmtPx(from)} → ${fmtPx(to)} · ${signedPct(to / from - 1, 3)}` : '–'],
      ['Finish', finishLine],
    ];
  };

  /** Judges a window on its first price at or after the end. */
  const resolve = (w: Win, end: number) => {
    if (resolved.current >= w.n) return;
    resolved.current = w.n;
    const start = w.start!;
    const dir: Call | 'flat' = end > start ? 'up' : end < start ? 'down' : 'flat';
    const before = seats.filter((s) => s.hearts > 0);
    const lost: string[] = [];
    const next = seats.map((s) => {
      if (s.hearts <= 0) return s;
      const c = s.you ? myCall : w.bots[s.id];
      const hit = !c || (dir !== 'flat' && c !== dir);
      if (!hit) return s;
      lost.push(s.id);
      const h = s.hearts - 1;
      return { ...s, hearts: h, out: h <= 0 ? w.n : undefined, lostAt: w.n };
    });
    const st = stats.current;
    if (!myCall) st.missed += 1; else if (dir === 'flat') st.flat += 1; else if (myCall === dir) st.right += 1; else st.wrong += 1;
    setSeats(next);
    let moved: boolean | null = false;
    if (dir === 'flat' && !lost.length) { moved = deadWindow(); if (moved === null) return; } else dead.current = 0;
    setLast((p) => ({ n: w.n, dir, moved: !!moved, from: start, to: end, lost, right: (p?.right ?? 0) + (myCall === dir ? 1 : 0) }));
    const me = next.find((s) => s.you)!;
    const alive = next.filter((s) => s.hearts > 0);
    if (me.hearts > 0 && alive.length === 1) {
      done.current = true;
      g.end(pot, `Last one standing after ${w.n} rounds. ${fmtX(pot)}.`, receipt(w.n, start, end, 'Last one standing'));
    } else if (me.hearts <= 0 && alive.length === 0) {
      done.current = true;
      const k = before.length;
      g.end(pot / k, `All out in round ${w.n}. Split ${k} ways.`, receipt(w.n, start, end, `Shared ${k} ways`));
    } else if (me.hearts <= 0) {
      done.current = true;
      const place = alive.length + 1;
      g.end(0, `Knocked out in round ${w.n}. ${ordinal(place)} of ${seats.length}.`, receipt(w.n, start, end, `${ordinal(place)} of ${seats.length}, out in round ${w.n}`));
    } else {
      setMyCall(null);
      setWin(open(w.n + 1, next, Date.now()));
    }
  };

  // the round machine: close the calls, take the first price after the close, judge on the first price after the end
  useEffect(() => {
    if (!sym || !win || done.current || g.phase !== 'live') return;
    const now = Date.now();
    if (!win.locked) { if (now >= win.lockAt) setWin({ ...win, locked: true }); return; }
    const m = g.feed.mark(sym);
    if (win.start === undefined) {
      if (m && m.t >= win.lockAt) {
        if (m.t >= win.endAt) {
          // the feed was quiet for the whole window: nothing fair to judge, so nobody loses a heart
          resolved.current = win.n;
          const moved = deadWindow(); if (moved === null) return;
          setLast((p) => ({ n: win.n, dir: 'void', moved, lost: [], right: p?.right ?? 0 }));
          setMyCall(null);
          setWin(open(win.n + 1, seats, now));
        } else {
          if (myCall && opened.current < win.n) {
            opened.current = win.n;
            g.openLegs?.(directional(sym, myCall === 'up' ? 'long' : 'short', 'exact'), win.endAt, win.n);
          }
          setWin({ ...win, start: m.p });
        }
      } else if (now > win.lockAt + 15_000) {
        done.current = true;
        g.abandon(`No live ${tickerOf(sym)} price came in for round ${win.n}, so your stake is back.`);
      }
      return;
    }
    if (now < win.endAt) return;
    if (m && m.t >= win.endAt) resolve(win, m.p);
    else if (now > win.endAt + 15_000) {
      done.current = true;
      g.abandon(`No live ${tickerOf(sym)} price came in at the end of round ${win.n}, so your stake is back.`);
    }
  });

  // calls close: every bot shows its call at once
  useEffect(() => { if (win?.locked && !done.current) play('full', { vol: 0.5 }); }, [win?.n, win?.locked]); // eslint-disable-line react-hooks/exhaustive-deps
  // a window was judged: your heart, your right call, or somebody dropping out
  useEffect(() => {
    if (!last || last.dir === 'void') return;
    const hurt = last.lost.includes('you');
    if (hurt) play('hurt', { vol: 0.8 }); else if (last.dir !== 'flat') play('perfect', { vol: 0.6 });
    if (g.phase === 'live' && seats.some((s) => !s.you && s.out === last.n)) play('ko', { vol: 0.5 });
    void Haptics.impactAsync(hurt ? Haptics.ImpactFeedbackStyle.Heavy : Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, [last]); // eslint-disable-line react-hooks/exhaustive-deps

  const m = sym ? g.feed.mark(sym) : undefined;
  const me = seats.find((s) => s.you)!;
  const alive = seats.filter((s) => s.hearts > 0).length;
  const calling = g.phase === 'live' && !!win && !win.locked;
  // the clock runs while you call; while a window is judged the number is the move since calls closed, in the colour of your call
  const mv = win?.start && m ? m.p / win.start - 1 : 0;
  const good = mv !== 0 && !!myCall && (mv > 0) === (myCall === 'up');
  useStage(g, {
    strip: true, left: calling ? left : null, big: !win || calling ? undefined : signedPct(mv, 3), bigColor: good ? C.up : mv !== 0 && myCall ? C.down : C.ink,
    note: !win ? undefined : calling ? (myCall ? 'Change it?' : 'Call now') : !myCall ? 'No call: −1 heart' : `Judged in ${Math.ceil(left ?? 0)} s`,
    good: last?.right ?? 0, bad: hearts - me.hearts, danger: g.phase === 'live' && me.hearts === 1, ko: me.hearts <= 0,
    you: myCall ? (myCall === 'up' ? '▲ Up' : '▼ Down') : undefined, rival: `${alive - (me.hearts > 0 ? 1 : 0)} left`,
  });
  useDock(g, g.phase === 'setup' ? (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <Row style={{ gap: 12 }}>
          <Choice title="▲ Higher" sub={`Last one wins ${fmtX(pot)}`} color={C.up} onPress={() => void call('up')} disabled={!sym || g.busy} h={88} />
          <Choice title="▼ Lower" sub={`Last one wins ${fmtX(pot)}`} color={C.down} onPress={() => void call('down')} disabled={!sym || g.busy} h={88} />
        </Row>
      </TourTarget>
    </>
  ) : g.phase === 'live' && me.hearts > 0 ? (
    <Row style={{ gap: 12 }}>
      <Choice title="▲ Up" color={C.up} onPress={() => void call('up')} disabled={!calling} selected={myCall ? myCall === 'up' : undefined} h={76} />
      <Choice title="▼ Down" color={C.down} onPress={() => void call('down')} disabled={!calling} selected={myCall ? myCall === 'down' : undefined} h={76} />
    </Row>
  ) : null);

  if (!sym) return <Waiting text={live.length ? 'Finding a market with a live price…' : 'Loading live prices…'} />;
  const now = Date.now();
  const badge = (s: Seat): Call | 'ready' | null => {
    if (!win || s.hearts <= 0) return null;
    if (s.you) return myCall;
    if (win.locked) return win.bots[s.id] ?? null;
    return now >= (win.readyAt[s.id] ?? Infinity) ? 'ready' : null;
  };
  const won = g.phase === 'done' && alive === 1 && me.hearts > 0;
  const grid = (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {seats.map((s) => <SeatTile key={s.id} s={s} max={hearts} heart={def.tint} badge={badge(s)} lostNow={!!last && s.lostAt === last.n && g.phase === 'live'} crown={won && !!s.you} />)}
    </View>
  );

  if (g.phase === 'setup') {
    return (
      <View style={{ gap: 12 }}>
        <TourTarget id="g-pick">
          <View style={{ gap: 12 }}>
            <MarketHead g={g} sym={shown(0) || sym} right={<Pill label="Roll again" onPress={reroll} />} />
            {grid}
          </View>
        </TourTarget>
        <PxChart g={g} sym={sym} h={48} color={def.tint} />
      </View>
    );
  }

  return (
    <View style={{ gap: 12 }}>
      {grid}
      <Row style={{ gap: 8 }}>
        <Logo sym={sym} info={g.info} size={26} />
        <Txt v="label" lines={1} style={{ flex: 1, fontVariant: ['tabular-nums'] }}>{tickerOf(sym)} {fmtPx(m?.p)}</Txt>
        {last ? <LastWindow key={last.n} last={last} /> : null}
      </Row>
      {startedAt ? <PxChart g={g} sym={sym} from={startedAt} until={g.phase === 'done' ? Infinity : undefined} entry={win?.start} h={114} /> : null}
    </View>
  );
}

/** How the last window went: which way the price moved, and by how much. */
function LastWindow({ last }: { last: Last }) {
  const up = last.dir === 'up', word = last.moved ? 'flat, new market' : last.dir === 'void' ? 'void' : last.dir === 'flat' ? 'flat' : `${up ? '▲' : '▼'} ${signedPct(last.to! / last.from! - 1, 3)}`;
  return (
    <Animated.View entering={ZoomIn.springify().mass(1).damping(11).stiffness(220)}>
      <Txt v="label" color={up ? C.up : last.dir === 'down' ? C.down : C.muted} style={{ fontVariant: ['tabular-nums'] }}>Round {last.n} {word}</Txt>
    </Animated.View>
  );
}

/** One player: a hit rocks the seat and takes a heart, and the last one knocks it over. */
function SeatTile({ s, max, heart, badge, lostNow, crown }: { s: Seat; max: number; heart: string; badge: Call | 'ready' | null; lostNow: boolean; crown: boolean }) {
  const out = s.hearts <= 0;
  const x = useSharedValue(0), drop = useSharedValue(0);
  useEffect(() => { if (s.lostAt) x.set(withSequence(withTiming(-8, { duration: 45 }), withTiming(8, { duration: 70 }), withTiming(-5, { duration: 60 }), withSpring(0))); }, [s.lostAt, x]);
  useEffect(() => { if (out) drop.set(withSpring(1, { mass: 1, damping: 9, stiffness: 140 })); }, [out, drop]);
  const st = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }, { translateY: drop.get() * 5 }, { rotate: `${drop.get() * -4}deg` }, { scale: 1 - drop.get() * 0.07 }] }));
  return (
    <Animated.View accessibilityLabel={`${s.name}, ${s.hearts} of ${max} hearts${out ? ', out' : ''}`}
      style={[{ flexBasis: '22%', flexGrow: 1, minWidth: 70, height: 100, alignItems: 'center', justifyContent: 'center', gap: 4, borderRadius: 18, backgroundColor: s.you ? GT.selected : GT.raised }, st]}>
      <View>
        <View style={{ opacity: out ? 0.3 : 1 }}>
          {s.you ? (
            <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: C.brand, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ ...FONT.bold, fontSize: 14, color: C.onBrand }}>You</Text>
            </View>
          ) : (
            <View style={{ borderRadius: 21, borderWidth: 2, borderColor: s.tint, padding: 1 }}><BotPic size={36} /></View>
          )}
        </View>
        {out || crown ? (
          <Animated.View entering={ZoomIn.springify().mass(1).damping(8).stiffness(210)} style={{ position: 'absolute', left: crown ? 1 : -3, top: crown ? -24 : -3 }}>
            <Image source={crown ? ART.crown : ART.koSkull} style={{ width: crown ? 40 : 48, height: crown ? 40 : 48 }} contentFit="contain" />
          </Animated.View>
        ) : badge === 'up' || badge === 'down' ? (
          <Animated.View key={badge} entering={ZoomIn.springify().mass(1).damping(9).stiffness(240)} style={{ position: 'absolute', right: -9, bottom: -5, width: 26, height: 26, borderRadius: 13, backgroundColor: badge === 'up' ? C.up : C.down, borderWidth: 2, borderColor: '#000', alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ ...FONT.bold, fontSize: 13, lineHeight: 17, color: '#000' }}>{badge === 'up' ? '▲' : '▼'}</Text>
          </Animated.View>
        ) : badge === 'ready' ? (
          <View style={{ position: 'absolute', right: -3, bottom: -2, width: 13, height: 13, borderRadius: 7, backgroundColor: C.muted, borderWidth: 2, borderColor: '#000' }} />
        ) : null}
      </View>
      {s.you ? null : <Txt v="small" lines={1} color={out ? C.dim : C.ink} style={{ ...FONT.semi, fontSize: 13 }}>{s.name.replace(/^Bot (?=[A-Z])/, '')}</Txt>}
      {out ? <Txt v="small" style={{ fontSize: 13 }}>Out in {s.out}</Txt> : (
        <Row style={{ gap: 2, flexWrap: 'wrap', justifyContent: 'center' }}>
          {Array.from({ length: max }, (_, i) => (
            <Animated.View key={i < s.hearts ? `on${i}` : `off${i}`} entering={i < s.hearts ? undefined : ZoomIn.springify().mass(1).damping(8)}><Heart size={s.you ? 17 : 14} color={i < s.hearts ? heart : '#2C2C35'} /></Animated.View>
          ))}
        </Row>
      )}
      {lostNow ? (
        <Animated.View key={s.lostAt} entering={FadeInDown.springify()} exiting={FadeOutUp.duration(160)} style={{ position: 'absolute', right: 8, top: 4 }}>
          <Text style={{ ...FONT.bold, fontSize: 18, color: C.down }}>−1</Text>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}
