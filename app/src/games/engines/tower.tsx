// Tower (Nov 21): Stake's Dragon Tower on prices. One rolled market for the whole climb. Each floor is a `floorSecs`
// call with three lanes on the floor's move: DOWN (below −b), FLAT (within ±b), UP (above +b), where
// b = 0.4307 · σ · √floorSecs from the market's live volatility at the start of that floor (Φ(0.4307) = 2/3, so each
// lane is an even third). easy: pick two lanes (a 2/3 chance), a right floor grows the pot ×1.455 (0.97 × 1.5); hard:
// pick one (1/3), ×2.91 (0.97 × 3). A floor settles on the first live price at or after its end. Between floors there
// is no clock: cash out, or pick the next floor's lanes and climb. A miss loses the pot; the top floor pays the climb.
// No price within 15 s of a floor's end: that floor doesn't count (stake back on floor 1, otherwise the pot is paid).
// p: { floors: number = 8, floorSecs: number = 10, mode: 'easy' | 'hard' = 'easy' }
import { startOf } from '../kit/wallet-round';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { Easing, ZoomIn, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { Row } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { GS, GT, Go, Logo, MarketHead, Pill, PxChart, Waiting, absPct, bellPrice, fallbackSigma, fmtPx, mktLine, mv, pNum, pStr, sigmaOf, tickerOf, usd, useClock, useDock, usePlay, useRolled, useStage, above, inside, type GameApi, type Level, type Line, type Tick } from '../kit';

type Lane = 'down' | 'flat' | 'up';
type Floor = { entry: Tick; endsAt: number; b: number; lanes: Lane[] };
type Cleared = Floor & { exit: Tick; real: Lane; right: boolean };

const LANES: readonly Lane[] = ['down', 'flat', 'up'];
const WORD: Record<Lane, string> = { down: 'DOWN', flat: 'FLAT', up: 'UP' };
/** The same words as the player reads them (receipts keep the capitals). */
const NAME: Record<Lane, string> = { down: 'Down', flat: 'Flat', up: 'Up' };
const GLYPH: Record<Lane, string> = { down: '▼', flat: '▬', up: '▲' };
const COLOR: Record<Lane, string> = { down: C.down, flat: GT.sub, up: C.up };
/** Φ⁻¹(2/3): a move this many σ√t either way leaves each of the three lanes an even third. */
const Z = 0.4307;
const STEP_EASY = 0.97 * 1.5;
const STEP_HARD = 0.97 * 3;

/** A multiplier short enough for a floor of the tower: 1.46, 13.8, 209, 5.14K. */
function fx(m: number) {
  const r = (d: number) => Math.round(m * 10 ** d + 1e-7) / 10 ** d;
  if (m < 10) return r(2).toFixed(2);
  if (m < 100) return r(1).toFixed(1);
  if (m < 1000) return String(Math.round(m));
  return `${(m / 1000).toFixed(m < 10_000 ? 2 : 1)}K`;
}
const laneOf = (move: number, b: number): Lane => (move < -b ? 'down' : move > b ? 'up' : 'flat');
const edge = (l: Lane, b: number) => (l === 'down' ? `−${absPct(b)}` : l === 'up' ? `+${absPct(b)}` : `±${absPct(b)}`);
const lanesWord = (ls: Lane[], sep = ' + ') => [...ls].sort((a, b) => LANES.indexOf(a) - LANES.indexOf(b)).map((l) => WORD[l]).join(sep);

export default function Tower({ g }: { g: GameApi }) {
  const { def } = g;
  const floors = Math.round(Math.max(2, Math.min(12, pNum(g, 'floors', 8))));
  const floorSecs = Math.max(3, pNum(g, 'floorSecs', 10));
  const hard = pStr(g, 'mode', ['easy', 'hard'] as const, 'easy') === 'hard';
  const need = hard ? 1 : 2;
  const step = hard ? STEP_HARD : STEP_EASY;
  const { sym, shown, reroll } = useRolled(g);
  const play = usePlay();
  const [picks, setPicks] = useState<Lane[]>([]);
  const [cur, setCur] = useState<Floor | null>(null);
  const [hist, setHist] = useState<Cleared[]>([]);
  const [out, setOut] = useState<'fell' | 'cashed' | 'top' | null>(null);
  const left = useClock(cur?.endsAt);
  const began = useRef(false);
  const starting = useRef(false);
  const handled = useRef<number | null>(null);
  const settled = useRef(false);

  const wins = hist.filter((f) => f.right).length;
  const mult = step ** wins;
  const pot = g.stake * mult;
  const multAt = (i: number) => step ** (i + 1);
  const bandOf = (s: string) => Z * sigmaOf(g.feed, s, fallbackSigma(s)) * Math.sqrt(floorSecs);

  const receipt = (h: Cleared[]): Line[] => [
    ['Market', mktLine(g, sym!)],
    ['Mode', hard ? 'Hard · one lane a floor' : 'Easy · two lanes a floor'],
    ...h.flatMap((f, i): Line[] => [
      [`Floor ${i + 1}`, `${fmtPx(f.entry.p)} → ${fmtPx(f.exit.p)}`],
      [`Floor ${i + 1} lane`, `${mv(f.exit.p / f.entry.p - 1)} ${WORD[f.real]} · you ${lanesWord(f.lanes, '+')} ${f.right ? '✓' : '✗'}`],
    ]),
    ['Each floor', `×${step}`],
    ['Floors cleared', `${h.filter((f) => f.right).length} of ${floors}`],
  ];

  const tap = (l: Lane) => {
    if (cur || settled.current || g.phase === 'done') return;
    setPicks((p) => (hard ? [l] : p.includes(l) ? p.filter((x) => x !== l) : [...p, l].slice(-2)));
  };

  const climb = async () => {
    if (!sym || cur || starting.current || settled.current || picks.length !== need) return;
    const m = g.feed.mark(sym);
    // read the floor's entry before taking the stake, and refuse a stale price
    if (!m || !g.feed.fresh(sym)) { g.fail(`Waiting for a live ${tickerOf(sym)} price.`); return; }
    const b = bandOf(sym);
    const t0 = Date.now();
    starting.current = true;
    try {
      // floor 1 is the climb's real trade; each lane pair is one prediction on the floor's move (exact)
      const tk = tickerOf(sym), bp = b * 1e4, has = (l: Lane) => picks.includes(l);
      const call = picks.length === 1
        ? (has('up') ? above(tk, 'yes', bp, `${tk} ends above +${absPct(b)}`, { secs: floorSecs }) : has('down') ? above(tk, 'no', -bp, `${tk} ends below −${absPct(b)}`, { secs: floorSecs }) : inside(tk, 'yes', bp, `${tk} ends within ±${absPct(b)}`, { secs: floorSecs }))
        : !has('down') ? above(tk, 'yes', -bp, `${tk} ends above −${absPct(b)}`, { secs: floorSecs })
        : !has('up') ? above(tk, 'no', bp, `${tk} ends below +${absPct(b)}`, { secs: floorSecs })
        : inside(tk, 'no', bp, `${tk} ends outside ±${absPct(b)}`, { secs: floorSecs });
      let r: Awaited<ReturnType<typeof g.begin>> = true;
      if (!began.current) { r = await g.begin(undefined, call); if (!r) return; began.current = true; } else {
        g.fail(undefined);
        play('go', { vol: 0.7 });
      }
      const s = startOf(r, m.p, t0, floorSecs);
      setCur({ entry: { t: s.t, p: s.p }, endsAt: s.endsAt, b, lanes: [...picks] });
    } finally { starting.current = false; }
  };

  // each floor's bell: the first live price at or after it
  useEffect(() => {
    if (!cur || !sym || settled.current || g.phase !== 'live' || handled.current === cur.endsAt) return;
    const bell = bellPrice(g, sym, cur.endsAt);
    if (bell === 'wait') return;
    handled.current = cur.endsAt;
    const tk = tickerOf(sym);
    if (bell === 'quiet') {
      settled.current = true;
      setCur(null);
      if (wins > 0) { setOut('cashed'); g.end(mult, `No live ${tk} price. You keep the pot.`, receipt(hist)); }
      else g.abandon(`No live ${tk} price came at the floor's end, so your stake is back.`);
      return;
    }
    const move = bell.p / cur.entry.p - 1;
    const real = laneOf(move, cur.b);
    const right = cur.lanes.includes(real);
    const h = [...hist, { ...cur, exit: bell, real, right }];
    setHist(h); setCur(null);
    if (!right) {
      settled.current = true; setOut('fell');
      g.end(0, `${tk} landed ${NAME[real].toLowerCase()}. You fell from floor ${h.length}.`, receipt(h));
      return;
    }
    if (wins + 1 >= floors) {
      settled.current = true; setOut('top');
      g.end(step ** floors, `Top of the tower. All ${floors} floors: ×${fx(step ** floors)}.`, receipt(h));
      return;
    }
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  });

  const cashOut = () => {
    if (cur || starting.current || settled.current || wins < 1 || g.phase !== 'live') return;
    settled.current = true; setOut('cashed');
    g.end(mult, `Cashed out on floor ${wins}: ×${fx(mult)}.`, receipt(hist));
  };

  const m = sym ? g.feed.mark(sym) : undefined;
  const last = hist[hist.length - 1];
  const between = !cur && g.phase === 'live' && !out && hist.length > 0;
  const previewB = sym ? bandOf(sym) : 0;
  const nowLane = cur && m ? laneOf(m.p / cur.entry.p - 1, cur.b) : null;
  /** This floor so far: 1 in one of your lanes, −1 out of them. */
  const on = !cur || !nowLane ? 0 : cur.lanes.includes(nowLane) ? 1 : -1;

  // the price crosses into your lane, or out of it
  const was = useRef(0);
  useEffect(() => {
    if (was.current && on && on !== was.current) {
      play(on > 0 ? 'combo' : 'block', { vol: 0.5 });
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    was.current = on;
  }, [on]); // eslint-disable-line react-hooks/exhaustive-deps
  // a floor cleared sounds higher than the one below it
  useEffect(() => {
    if (last) play(last.right ? 'perfect' : 'hurt', last.right ? { vol: 0.7, rate: Math.min(1.6, 0.93 + 0.07 * hist.length) } : { vol: 0.8 });
  }, [hist.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const floor = `Floor ${Math.min(hist.length + 1, floors)} of ${floors}`;
  useStage(g, {
    strip: true, left, good: wins, bad: out === 'fell' ? 1 : 0, danger: on < 0, ko: out === 'fell', big: usd(out === 'fell' ? 0 : pot), bigColor: out === 'fell' ? C.down : wins > 0 ? C.up : C.ink,
    note: cur ? `${floor} · ${Math.ceil(left ?? 0)} s` : between && last ? `${NAME[last.real]} ${mv(last.exit.p / last.entry.p - 1)}` : undefined, noteColor: between ? C.up : undefined,
    you: cur ? cur.lanes.map((l) => GLYPH[l]).join(' ') : undefined,
  });

  const lanes = (
    <TourTarget id="g-pick">
      <Row style={{ gap: 8 }}>
        {LANES.map((l) => (
          <LaneBtn key={l} lane={l} sub={sym ? edge(l, cur?.b ?? previewB) : undefined} on={(cur?.lanes ?? picks).includes(l)} now={nowLane === l} onPress={() => tap(l)} disabled={!!cur || !sym || g.busy} />
        ))}
      </Row>
    </TourTarget>
  );
  const ready = picks.length === need;
  const go = (
    <Go title={ready ? (between ? `Climb to ×${fx(multAt(hist.length))}` : 'Climb') : hard ? 'Pick one lane' : 'Pick two lanes'} color={between ? C.brand : def.tint} ink={GT.onTint}
      onPress={() => void climb()} disabled={!sym || g.busy || !ready} />
  );
  // the lanes stay under the thumb the whole climb; while a floor runs they show where the price is
  useDock(g, g.phase === 'setup' ? <>{g.stakeRow}{lanes}<TourTarget id="g-go">{go}</TourTarget></>
    : between ? <>{lanes}<Row style={{ gap: 8 }}><View style={{ flex: 1.25 }}><Go title={`Cash out ${usd(pot)}`} color={def.tint} ink={GT.onTint} onPress={cashOut} disabled={g.busy || wins < 1} /></View><View style={{ flex: 1 }}>{go}</View></Row></>
      : cur ? lanes : null);

  if (!sym) return <Waiting text="Finding a market with a live price…" />;
  // the floor on the chart: the one in play, the last one once the climb is over, else the next one from here
  const shot = cur ?? (g.phase === 'done' ? last : undefined);
  const base = shot?.entry.p ?? m?.p, b = shot?.b ?? previewB;
  const levels: Level[] = base ? [
    { p: base * (1 + b), color: C.up, label: `Up past ${fmtPx(base * (1 + b))}`, fit: true },
    { p: base * (1 - b), color: C.down, label: `Down past ${fmtPx(base * (1 - b))}`, fit: true },
  ] : [];
  const h = g.phase === 'setup' ? 216 : 292;
  return (
    <View style={{ gap: 14 }}>
      {g.phase === 'setup' ? <MarketHead g={g} sym={shown(0) || sym} right={<Pill label="Roll again" onPress={reroll} />} /> : null}
      <Row style={{ gap: 12 }}>
        <Floors g={g} sym={sym} h={h} floors={floors} hist={hist} at={out === 'fell' ? 0 : Math.min(floors - 1, out === 'cashed' ? wins - 1 : hist.length)} fell={out === 'fell'} over={!!out} text={(i) => `×${fx(multAt(i))}`} tint={def.tint} />
        <PxChart g={{ ...g, width: g.width - TOWER - 12 }} sym={sym} h={h} from={shot?.entry.t} until={cur ? undefined : g.phase === 'done' ? last?.exit.t : undefined} entry={shot?.entry.p}
          color={on > 0 ? C.up : on < 0 ? C.down : shot ? undefined : def.tint} band={base ? { lo: base * (1 - b), hi: base * (1 + b), color: GT.sub } : undefined} levels={levels} />
      </Row>
    </View>
  );
}

const TOWER = 108;
/** The tower itself, every floor of it: what each one pays, the lane each past one landed in, and the market's coin on the floor you're
 *  on. A right call hops it up a floor; a miss breaks the floor and it drops to the ground. */
function Floors({ g, sym, h, floors, hist, at, fell, over, text, tint }: { g: GameApi; sym: string; h: number; floors: number; hist: Cleared[]; at: number; fell: boolean; over: boolean; text: (i: number) => string; tint: string }) {
  const gap = 3, fh = (h - gap * (floors - 1)) / floors, coin = Math.min(26, fh - 2);
  /** Each floor is a little narrower than the one under it. */
  const inset = 11 / (floors - 1);
  const y = useSharedValue(at), tilt = useSharedValue(0);
  useEffect(() => { y.set(fell ? withTiming(0, { duration: 900, easing: Easing.bounce }) : withSpring(at, { mass: 1, damping: 11, stiffness: 170 })); }, [at, fell, y]);
  useEffect(() => { if (fell) tilt.set(withSpring(1, { mass: 1, damping: 6, stiffness: 150 })); }, [fell, tilt]);
  const hop = useAnimatedStyle(() => ({ transform: [{ translateX: y.get() * inset }, { translateY: (floors - 1 - y.get()) * (fh + gap) }] }));
  const broken = useAnimatedStyle(() => ({ transform: [{ rotate: `${tilt.get() * 9}deg` }, { translateY: tilt.get() * 4 }] }));
  return (
    <View accessibilityLabel={`${hist.filter((f) => f.right).length} of ${floors} floors cleared`} style={{ width: TOWER, height: h }}>
      {Array.from({ length: floors }, (_, i) => {
        const past = hist[i], now = !over && i === hist.length, top = i === floors - 1;
        return (
          <Animated.View key={i} style={[{ position: 'absolute', left: i * inset, right: i * inset, top: (floors - 1 - i) * (fh + gap), height: fh }, past && !past.right ? broken : null]}>
            <Animated.View key={past ? 'past' : 'open'} entering={past ? ZoomIn.springify().mass(1).damping(8).stiffness(230) : undefined}
              style={{ flex: 1, borderRadius: 8, borderWidth: 2, borderColor: now ? C.white : 'transparent', backgroundColor: past ? (past.right ? C.up : C.down) : GT.raised, justifyContent: 'center', alignItems: 'flex-end', paddingRight: 7 }}>
              {past ? <Text style={{ position: 'absolute', left: 8, ...FONT.bold, fontSize: 13, lineHeight: 15, color: GT.onTint }}>{GLYPH[past.real]}</Text> : null}
              <Text numberOfLines={1} style={{ ...FONT.bold, fontSize: fh > 30 ? 15 : 13, lineHeight: fh > 30 ? 18 : 15, letterSpacing: -0.3, color: past ? GT.onTint : top ? GT.gold : now ? tint : C.muted, fontVariant: ['tabular-nums'], textDecorationLine: past && !past.right ? 'line-through' : 'none' }}>{text(i)}</Text>
            </Animated.View>
          </Animated.View>
        );
      })}
      <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 6, top: (fh - coin) / 2, width: coin, height: coin }, hop]}><Logo sym={sym} info={g.info} size={coin} /></Animated.View>
    </View>
  );
}

/** A lane: tap to pick it (two in easy mode). While the floor runs, the lane the price is in stands up with a white edge. */
function LaneBtn({ lane, sub, on, now, onPress, disabled }: { lane: Lane; sub?: string; on: boolean; now: boolean; onPress: () => void; disabled?: boolean }) {
  const play = usePlay(), col = COLOR[lane];
  const up = useSharedValue(0);
  useEffect(() => { up.set(withSpring(now ? 1 : 0, { mass: 1, damping: 11, stiffness: 220 })); }, [now, up]);
  const st = useAnimatedStyle(() => ({ transform: [{ translateY: -5 * up.get() }, { scale: 1 + 0.04 * up.get() }] }));
  return (
    <Animated.View style={[{ flex: 1 }, st]}>
      <Pressable onPress={() => { void Haptics.selectionAsync().catch(() => {}); play('tap'); onPress(); }} disabled={disabled} accessibilityRole="button"
        accessibilityLabel={`${WORD[lane]}${sub ? `, ${sub}` : ''}${now ? ', the price is here' : ''}`} accessibilityState={{ selected: on, disabled: !!disabled }}
        style={({ pressed }) => ({
          height: 64, borderRadius: GS.radius.tile, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? col : GT.raised, borderWidth: 2, borderColor: now ? C.white : 'transparent',
          opacity: disabled && !on && !now ? 0.55 : 1, transform: [{ scale: pressed ? 0.95 : 1 }],
        })}>
        <Text numberOfLines={1} style={{ ...FONT.bold, fontSize: 19, letterSpacing: -0.4, color: on ? GT.onTint : col }}>{GLYPH[lane]} {NAME[lane]}</Text>
        {sub ? <Text numberOfLines={1} style={{ ...FONT.semi, fontSize: 13, color: on ? GT.onTint : C.muted, opacity: on ? 0.72 : 1, fontVariant: ['tabular-nums'] }}>{sub}</Text> : null}
      </Pressable>
    </Animated.View>
  );
}
