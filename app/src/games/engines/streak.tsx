// Streak (Nov 20): back-to-back quick calls of `roundSecs` each. The pot starts at your stake and every right call
// multiplies it by `step`; between calls you cash out (the pot pays) or go again. A miss loses it all; a flat call is
// replayed. mode: same (one market), reroll (a new random market each call), choose (pick the next market from six).
// rounds: a gauntlet of exactly that many calls with no cash-out, paying step^rounds only if every call is right.
// p: { roundSecs: number, step: number, mode: 'same' | 'reroll' | 'choose', rounds?: number }
import { startOf } from '../kit/wallet-round';
import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import Animated, { LinearTransition, ZoomIn, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { CallButtons } from '@/ui/clash';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { tickerOf, useLivePool, type Tick } from '../feed';
import { GT, Go, MarketHead, MarketTile, Note, Pill, PxChart, Waiting, bellPrice, mv, pNum, poolList, pStr, rollMarkets, rollable, usd, useClock, useDock, usePlay, useRoll, useStage, above, type GameApi, type Line } from '../kit';
import { fmtX, pick } from '../odds';

type Call = 'up' | 'down';
type Cur = { sym: string; call: Call; entry: Tick; endsAt: number };
type Done = { sym: string; call: Call; entry: Tick; exit: Tick; result: 'right' | 'wrong' | 'flat' };

export default function Streak({ g }: { g: GameApi }) {
  const { def } = g;
  const roundSecs = Math.max(3, pNum(g, 'roundSecs', 15));
  const step = Math.max(1.01, pNum(g, 'step', 1.9));
  const mode = pStr(g, 'mode', ['same', 'reroll', 'choose'] as const, 'same');
  const rounds = Math.max(0, Math.floor(pNum(g, 'rounds', 0)));
  const gauntlet = rounds > 0;
  const live = useLivePool(def.pool);
  const all = useMemo(() => poolList(def.pool), [def.pool]);
  const [sym, setSym] = useState<string | null>(null);
  const [tiles, setTiles] = useState<string[]>([]);
  const [cur, setCur] = useState<Cur | null>(null);
  const [last, setLast] = useState<Done | null>(null);
  const [calls, setCalls] = useState<Done[]>([]);
  const [wins, setWins] = useState(0);
  const [lost, setLost] = useState(false);
  const left = useClock(cur?.endsAt);
  const began = useRef(false);
  const starting = useRef(false);
  const handled = useRef<number | null>(null);
  const settled = useRef(false);
  const play = usePlay();

  /** Markets that are moving now: one to call, or six to choose from. */
  const one = (from: string[]) => pick(rollable(g, from, 1));
  const six = () => rollMarkets(g.feed, live, Math.min(6, live.length)) ?? [];
  // the first market (same / reroll) or the first six tiles (choose), as soon as the pool has live prices
  useEffect(() => {
    if (!live.length) return;
    if (mode === 'choose') { if (!sym && !cur && tiles.length < Math.min(6, live.length)) setTiles(six()); }
    else if (!sym) setSym(one(live));
  }, [live.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useRoll(all, mode !== 'choose' && sym ? [sym] : null, 700);

  const mult = Math.pow(step, wins);
  const pot = g.stake * mult;
  const linesOf = (h: Done[], w: number): Line[] => [
    ...h.map((x, i): Line => [`Call ${i + 1}`, `${tickerOf(x.sym)} ${x.call === 'up' ? 'Up' : 'Down'} · ${mv(x.exit.p / x.entry.p - 1)} ${x.result === 'right' ? '✓' : x.result === 'flat' ? '· flat, replayed' : '✗'}`]),
    ['Each right call', `×${step}`],
    ['Right calls', gauntlet ? `${w} of ${rounds}` : String(w)],
  ];

  const startCall = async (c: Call) => {
    if (!sym || cur || starting.current || settled.current) return;
    const m = g.feed.mark(sym);
    if (!m || !g.feed.fresh(sym)) { g.fail(`Waiting for a live ${tickerOf(sym)} price.`); return; }
    starting.current = true;
    try {
      const t0 = Date.now();
      // the first call is the streak's real trade (later calls stay in the game)
      let r: Awaited<ReturnType<typeof g.begin>> = true;
      if (!began.current) { r = await g.begin(undefined, above(tickerOf(sym), c === 'up' ? 'yes' : 'no', 0, `${tickerOf(sym)} ends ${c} after your first call`, { secs: roundSecs })); if (!r) return; began.current = true; } else {
        g.fail(undefined);
        play('go', { vol: 0.7 });
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      }
      const b = startOf(r, m.p, t0, roundSecs);
      setCur({ sym, call: c, entry: { t: b.t, p: b.p }, endsAt: b.endsAt });
    } finally { starting.current = false; }
  };

  // each call's bell: the first live price at or after it
  useEffect(() => {
    if (!cur || settled.current || g.phase !== 'live' || handled.current === cur.entry.t) return;
    const b = bellPrice(g, cur.sym, cur.endsAt);
    if (b === 'wait') return;
    handled.current = cur.entry.t;
    const tk = tickerOf(cur.sym);
    if (b === 'quiet') {
      settled.current = true;
      if (!gauntlet && wins > 0) g.end(mult, `No live ${tk} price. You keep the pot.`, linesOf(calls, wins));
      else g.abandon(`No live ${tk} price came in at the bell, so your stake is back.`);
      return;
    }
    const exit = b;
    const move = exit.p / cur.entry.p - 1;
    const result: Done['result'] = move === 0 ? 'flat' : (move > 0) === (cur.call === 'up') ? 'right' : 'wrong';
    const done: Done = { sym: cur.sym, call: cur.call, entry: cur.entry, exit, result };
    const h = [...calls, done];
    setCalls(h); setLast(done); setCur(null);
    if (result === 'flat') return;
    if (result === 'wrong') {
      settled.current = true; setLost(true);
      g.end(0, `${tk} went ${move > 0 ? 'up' : 'down'}. The streak ends at ${wins}.`, linesOf(h, wins));
      return;
    }
    const w = wins + 1;
    setWins(w);
    if (gauntlet && w >= rounds) {
      settled.current = true;
      g.end(Math.pow(step, rounds), `All ${rounds} calls right. ${fmtX(Math.pow(step, rounds))}.`, linesOf(h, w));
      return;
    }
    if (mode === 'reroll') { const o = live.filter((s) => s !== cur.sym); if (o.length) setSym(one(o)); }
    if (mode === 'choose') { setTiles(six()); setSym(null); }
  });

  const cashOut = () => {
    if (gauntlet || cur || starting.current || wins < 1 || settled.current || g.phase !== 'live') return;
    settled.current = true;
    g.end(mult, `Cashed out after ${wins} right call${wins === 1 ? '' : 's'}: ${fmtX(mult)}.`, linesOf(calls, wins));
  };

  // a call landed: the higher the climb, the higher the note
  useEffect(() => {
    if (!last) return;
    if (last.result === 'flat') { play('block', { vol: 0.5 }); return; }
    const right = last.result === 'right';
    play(right ? 'perfect' : 'hurt', right ? { vol: 0.7, rate: Math.min(1.6, 0.93 + 0.07 * wins) } : { vol: 0.8 });
    if (right) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  }, [last]); // eslint-disable-line react-hooks/exhaustive-deps

  const m = cur ? g.feed.mark(cur.sym) : undefined;
  /** This call so far: 1 right, −1 wrong, 0 not moved. */
  const now = cur && m ? Math.sign((m.p / cur.entry.p - 1) * (cur.call === 'up' ? 1 : -1)) : 0;
  useEffect(() => {
    if (!now) return;
    play(now > 0 ? 'combo' : 'block', { vol: 0.4 });
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, [now, cur?.entry.t]); // eslint-disable-line react-hooks/exhaustive-deps

  const between = g.phase === 'live' && !cur && calls.length > 0;
  const s = left === null ? 0 : Math.ceil(left);
  useStage(g, {
    strip: true, left, good: wins, bad: lost ? 1 : 0, danger: now < 0, ko: lost && wins > 0, big: usd(lost ? 0 : pot), bigColor: lost ? C.down : wins > 0 ? C.up : C.ink,
    note: cur ? `${tickerOf(cur.sym)} · ${s} s` : !last ? undefined : last.result === 'flat' ? 'Flat. Call again' : `${tickerOf(last.sym)} ${mv(last.exit.p / last.entry.p - 1)}`,
    noteColor: cur || !last || last.result === 'flat' ? undefined : last.result === 'right' ? C.up : C.down, you: cur ? (cur.call === 'up' ? '▲ Up' : '▼ Down') : undefined,
  });
  const callBtns = <CallButtons h={g.phase === 'setup' ? 88 : 76} onUp={() => void startCall('up')} onDown={() => void startCall('down')} disabled={!sym || g.busy} />;
  useDock(g, g.phase === 'setup' ? (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">{callBtns}</TourTarget>
    </>
  ) : between ? (
    <>
      {!gauntlet && wins > 0 ? <Go title={`Cash out ${usd(pot)}`} color={def.tint} ink={GT.onTint} onPress={cashOut} /> : null}
      {callBtns}
    </>
  ) : null);

  const rungs = <Rungs wins={wins} rounds={rounds} step={step} lost={lost} running={!!cur} ended={g.phase === 'done'} tint={def.tint} />;
  if (g.phase === 'setup' || between) {
    const reroll = () => { const o = live.filter((x) => x !== sym); if (o.length) setSym(one(o)); };
    return (
      <View style={{ gap: 14 }}>
        {rungs}
        <TourTarget id="g-pick">
          {sym ? (
            <View style={{ gap: 12 }}>
              <MarketHead g={g} sym={shown(0) || sym} right={mode === 'choose' ? <Pill label="Change" onPress={() => setSym(null)} /> : mode === 'same' && !between ? <Pill label="Roll again" onPress={reroll} /> : undefined} />
              <PxChart g={g} sym={sym} h={between ? 172 : 180} color={def.tint} />
            </View>
          ) : tiles.length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {tiles.map((x) => <MarketTile key={x} g={g} sym={x} onPress={() => setSym(x)} />)}
            </View>
          ) : <Waiting text="Finding markets with a live price…" />}
        </TourTarget>
        {mode === 'choose' && !sym ? <Note center>Pick a market, then call it</Note> : between ? null : <Note center>{gauntlet ? `All ${rounds} right pays ${fmtX(Math.pow(step, rounds))}` : 'One miss loses the pot'}</Note>}
      </View>
    );
  }

  // a call in play, or the last one once it's over
  const shot = cur ?? last;
  return (
    <View style={{ gap: 14 }}>
      {rungs}
      {shot ? <PxChart g={g} sym={shot.sym} from={shot.entry.t} until={cur ? undefined : last?.exit.t} entry={shot.entry.p} h={cur ? 300 : 220} color={cur ? (now > 0 ? C.up : now < 0 ? C.down : C.brand) : lost ? C.down : C.up} /> : null}
    </View>
  );
}

/** The climb: what each right call makes of your stake. It slides along as you go up, the rung you land on pops, and a miss
 *  shakes the lot. A gauntlet shows every call, and pays on the last one only. */
function Rungs({ wins, rounds, step, lost, running, ended, tint }: { wins: number; rounds: number; step: number; lost: boolean; running: boolean; ended: boolean; tint: string }) {
  const n = rounds || 4, from = rounds ? 0 : Math.max(0, wins - 1);
  const x = useSharedValue(0);
  useEffect(() => { if (lost) x.set(withSequence(withTiming(-9, { duration: 45 }), withRepeat(withTiming(9, { duration: 70 }), 5, true), withTiming(0, { duration: 45 }))); }, [lost, x]);
  const shake = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  return (
    <Animated.View accessibilityLabel={`${wins} right${rounds ? ` of ${rounds}` : ''}, the next one makes it ${fmtX(Math.pow(step, wins + 1))}`} style={[{ flexDirection: 'row', gap: 6 }, shake]}>
      {Array.from({ length: n }, (_, k) => from + k).map((i) => {
        const right = i < wins, miss = lost && i === wins, now = !ended && i === wins;
        const pays = !rounds || i === rounds - 1;
        return (
          <Animated.View key={i} layout={LinearTransition.springify().mass(1).damping(22).stiffness(180)} style={{ flex: 1, height: 44 }}>
            <Animated.View key={right ? 'right' : miss ? 'miss' : 'open'} entering={right || miss ? ZoomIn.springify().mass(1).damping(8).stiffness(230) : undefined}
              style={{ flex: 1, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: right ? C.up : miss ? C.down : GT.raised, borderWidth: 2, borderColor: now ? (running ? C.white : tint) : 'transparent' }}>
              <Text numberOfLines={1} style={{ ...FONT.bold, fontSize: 16, letterSpacing: -0.3, color: right || miss ? GT.onTint : now ? tint : C.muted, fontVariant: ['tabular-nums'] }}>{pays ? fmtX(Math.pow(step, i + 1)) : right ? '✓' : miss ? '✗' : i + 1}</Text>
            </Animated.View>
          </Animated.View>
        );
      })}
    </Animated.View>
  );
}
