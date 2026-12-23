// Roulette (Nov 21): solo. Chips on where the move lands. The rolled market's live volatility sets six slots for the
// move at the bell, split at −1.5, −0.6, 0, +0.6 and +1.5 times the move's typical size over the round
// (σ′ = σ × √secs, σ from the last ten minutes of ticks): BIG DROP, DROP, DIP, RISE, JUMP, BIG JUMP. Each slot's
// chance comes from the normal curve (about 6.7%, 20.7% and 22.6% each side) and it pays 97% of fair (about 14.5×,
// 4.7×, 4.3×), shown before the spin. The edges are rounded to what's shown (and the odds worked out from the rounded
// edges), and they lock at the spin. Place `chips` chips, each 1/chips of the stake; unused chips come back.
// The first price at or after the bell picks the slot (lower edge inclusive):
// payout = (unused chips + chips on that slot × its payout) / chips. A dead-flat finish is a push.
// p: { chips = 5 }
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { Easing, FadeInUp, ZoomIn, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { Row, Txt } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { GS, GT, Go, Logo, Note, Panel, Pill, bellPrice, clampInt, fallbackSigma, fmtPx, fmtX, mktLine, pathOf, sigmaOf, tickerOf, usd, useClock, useDock, usePlay, useRolled, useStage, above, inside, noTrade, absPct, mv, type GameApi, type Line, type Tick } from '../kit';
import { rouletteTable } from '../odds';

/** The receipt's names for the slots, lowest first; `say` is how the board writes them. */
const NAMES = ['BIG DROP', 'DROP', 'DIP', 'RISE', 'JUMP', 'BIG JUMP'] as const;
const say = (s: number) => `${NAMES[s]![0]}${NAMES[s]!.slice(1).toLowerCase()}`;
/** The slots as the board stacks them: the biggest jump on top, the biggest drop at the bottom. */
const LANES = [5, 4, 3, 2, 1, 0];
type Table = ReturnType<typeof rouletteTable>;

const pctOf = (x: number, dp: number) => (x === 0 ? '0%' : `${x > 0 ? '+' : '−'}${(Math.abs(x) * 100).toFixed(dp)}%`);
const payText = (m: number) => `${m.toFixed(1)}×`;
function rangeText(t: Table, s: number) {
  const p = (x: number) => pctOf(x, t.dp);
  const [a, b, , c, d] = t.e as [number, number, number, number, number];
  return [`below ${p(a)}`, `${p(a)} to ${p(b)}`, `${p(b)} to 0%`, `0% to ${p(c)}`, `${p(c)} to ${p(d)}`, `above ${p(d)}`][s]!;
}
/** The slot a move lands in: the number of edges at or below it (lower edge inclusive). */
const slotOf = (move: number, e: number[]) => e.filter((x) => move >= x).length;
/** Where the ball sits: its slot and how far across it (tails run one JUMP-width past the outer edges, then clamp). */
function ballAt(move: number, e: number[]) {
  const s = slotOf(move, e);
  const tail = e[4]! - e[3]!;
  const lo = s === 0 ? e[0]! - tail : e[s - 1]!, hi = s === 5 ? e[4]! + tail : e[s]!;
  return { s, f: Math.max(0, Math.min(1, (move - lo) / (hi - lo))) };
}
const slotColor = (s: number) => (s >= 3 ? C.up : C.down);

export default function Roulette({ g }: { g: GameApi }) {
  const { def } = g;
  const chips = clampInt(def.p?.chips, 1, 10, 5);
  const { sym, shown, reroll } = useRolled(g);
  const [bets, setBets] = useState<number[]>([0, 0, 0, 0, 0, 0]);
  const [table, setTable] = useState<Table | null>(null);
  const [entry, setEntry] = useState<Tick | null>(null);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [final, setFinal] = useState<{ bell: Tick; move: number } | null>(null);
  const left = useClock(endsAt);
  const settled = useRef(false);
  const play = usePlay();
  const placed = bets.reduce((a, b) => a + b, 0);
  const spare = chips - placed;
  // the slots, from this market's live volatility (locked at the spin)
  const shownTable = table ?? (sym ? rouletteTable(sigmaOf(g.feed, sym, fallbackSigma(sym)), def.secs) : null);

  // the bell: the first price at or after it picks the slot
  useEffect(() => {
    if (!sym || !entry || !endsAt || !table || settled.current || g.phase !== 'live') return;
    const b = bellPrice(g, sym, endsAt);
    if (b === 'wait') return;
    settled.current = true;
    if (b === 'quiet') { g.abandon(`No live ${tickerOf(sym)} price came in at the bell, so your stake is back.`); return; }
    const move = b.p / entry.p - 1;
    setFinal({ bell: b, move });
    const lines: Line[] = [
      ['Market', mktLine(g, sym)],
      ['Entry', fmtPx(entry.p)],
      ['At the bell', fmtPx(b.p)],
      ['Move', pctOf(move, table.dp + 1)],
    ];
    const mine: Line[] = bets.flatMap((n, i): Line[] => (n ? [[`Chips on ${NAMES[i]}`, `${n} · ${payText(table.pays[i]!)}`]] : []));
    const back: Line[] = spare ? [['Chips unused', `${spare} of ${chips}, back`]] : [];
    if (move === 0) {
      g.end(1, 'Dead flat. Chips back.', [...lines, ['Landed on', 'Dead flat'], ...mine, ...back]);
      return;
    }
    const s = slotOf(move, table.e);
    const on = bets[s]!;
    const mult = (spare + on * table.pays[s]!) / chips;
    g.end(mult, on ? `Landed on ${NAMES[s]}. ${on} chip${on === 1 ? '' : 's'} paid ${payText(table.pays[s]!)}.` : `Landed on ${NAMES[s]}. No chips there.`, [
      ...lines,
      ['Landed on', `${NAMES[s]} · ${rangeText(table, s)}`],
      ['It pays', payText(table.pays[s]!)],
      ...mine,
      ...back,
    ]);
  });

  const add = (s: number) => {
    if (g.phase !== 'setup' || g.busy) return;
    if (spare <= 0) { play('block', { vol: 0.6 }); Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {}); return; }
    play('tap', { rate: 1 + placed * 0.08 }); // each chip clicks a little higher than the last
    Haptics.selectionAsync().catch(() => {});
    setBets((b) => (b.reduce((x, y) => x + y, 0) >= chips ? b : b.map((x, i) => (i === s ? x + 1 : x))));
  };

  const spin = async () => {
    if (!sym || !shownTable || !placed) return;
    const m = g.feed.mark(sym);
    // the entry is read before the stake is taken; a stale price can't spin
    if (!m || !g.feed.fresh(sym)) { g.fail(`Waiting for a live ${tickerOf(sym)} price.`); return; }
    const tb = shownTable; // the slots on screen are the slots played
    const end = Date.now() + def.secs * 1000;
    // the chips' region as one prediction on the move (the slots pay different amounts, so this matches direction only)
    const on = bets.flatMap((n, i) => (n ? [i] : [])), tk = tickerOf(sym), lo = on[0]!, hi = on[on.length - 1]!;
    const run = on.length === hi - lo + 1, is = (xs: number[]) => xs.length === on.length && xs.every((x, i) => on[i] === x);
    const call = run && hi === 5 && lo >= 1 ? above(tk, 'yes', tb.e[lo - 1]! * 1e4, `${tk} ends above ${mv(tb.e[lo - 1]!)}`, { approx: true })
      : run && lo === 0 && hi <= 4 ? above(tk, 'no', tb.e[hi]! * 1e4, `${tk} ends below ${mv(tb.e[hi]!)}`, { approx: true })
      : is([2, 3]) ? inside(tk, 'yes', tb.e[3]! * 1e4, `${tk} ends within ±${absPct(tb.e[3]!)}`, { approx: true })
      : is([0, 1, 4, 5]) ? inside(tk, 'no', tb.e[3]! * 1e4, `${tk} ends outside ±${absPct(tb.e[3]!)}`, { approx: true })
      : noTrade('Chips spread over separate slots have no single on-chain position');
    const r = await g.begin(end, call);
    if (!r) return;
    setTable(tb); setEntry(r === true ? { t: m.t, p: m.p } : { t: Date.now(), p: r.entry }); setEndsAt(r === true ? end : r.endsAt);
  };

  // the round: the slot the move is in right now (or at the bell), and what that pays
  const m = sym ? g.feed.mark(sym) : undefined;
  const move = final ? final.move : m && entry ? m.p / entry.p - 1 : 0;
  const ball = table ? ballAt(move, table.e) : null;
  const flat = move === 0;
  const multNow = flat || !ball || !table ? 1 : (spare + bets[ball.s]! * table.pays[ball.s]!) / chips;
  useStage(g, {
    strip: true, left: final ? 0 : left, good: multNow > 1 ? 1 : 0, bad: multNow < 1 ? 1 : 0, danger: multNow < 1 && left !== null && left <= 6,
    big: table ? fmtX(multNow) : undefined, bigColor: multNow > 1 ? C.up : multNow < 1 ? C.down : C.ink,
    note: table && sym ? `${tickerOf(sym)} ${pctOf(move, table.dp)}, ${Math.ceil(left ?? 0)} s` : undefined,
  });
  // the ball clicks into the next slot
  useEffect(() => {
    if (g.phase !== 'live' || !entry) return;
    play('tap', { vol: 0.8, rate: 1.5 });
    void Haptics.selectionAsync().catch(() => {});
  }, [ball?.s]); // eslint-disable-line react-hooks/exhaustive-deps
  useDock(g, g.phase !== 'setup' ? null : (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <Go title={placed ? `Spin for ${def.secs} s` : 'Place a chip first'} sub={placed && spare ? `${spare} unused ${spare === 1 ? 'chip comes' : 'chips come'} back` : `${chips} chips, ${usd(g.stake / chips)} each`}
          onPress={() => void spin()} disabled={!sym || !placed || g.busy} color={def.tint} ink={GT.onTint} />
      </TourTarget>
    </>
  ));

  if (!sym || !shownTable) return <Panel><Note center>Finding a market with a live price…</Note></Panel>;

  if (g.phase === 'setup' || !table || !entry || !endsAt || !ball) {
    const locked = g.busy || g.phase !== 'setup';
    return (
      <View style={{ gap: 10 }}>
        <Row style={{ gap: 10 }}>
          <Logo sym={shown(0) || sym} info={g.info} size={36} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt v="label" lines={1}>{tickerOf(shown(0) || sym)}</Txt>
            <Txt v="small" lines={1} style={{ fontVariant: ['tabular-nums'] }}>{fmtPx(m?.p)}</Txt>
          </View>
          <Pill label="Clear chips" onPress={() => setBets([0, 0, 0, 0, 0, 0])} disabled={!placed || locked} />
          <Pill label="Roll again" onPress={reroll} disabled={locked} />
        </Row>
        <TourTarget id="g-pick">
          <View style={{ gap: 5 }}>
            {LANES.map((s) => <Slot key={s} s={s} pay={shownTable.pays[s]!} range={rangeText(shownTable, s)} n={bets[s]!} tint={def.tint} onPress={() => add(s)} disabled={locked} />)}
          </View>
        </TourTarget>
      </View>
    );
  }

  const path = [entry, ...pathOf(g.feed, sym, entry.t, final?.bell.t)].map((x) => ({ t: x.t, ...ballAt(x.p / entry.p - 1, table.e) }));
  return <Wheel g={g} sym={sym} t={table} path={path} from={entry.t} until={endsAt} slot={flat ? null : ball.s} landed={!!final} bets={bets} tint={def.tint} />;
}

/** Your chips on a slot, one over the next; each drops in from above. */
function Chips({ n, tint, size = 24 }: { n: number; tint: string; size?: number }) {
  return (
    <Row>
      {Array.from({ length: n }, (_, k) => (
        <Animated.View key={k} entering={FadeInUp.springify().mass(1).damping(9).stiffness(240)}
          style={{ width: size, height: size, borderRadius: size / 2, marginLeft: k ? -size * 0.6 : 0, backgroundColor: tint, borderWidth: 2, borderColor: GT.onTint, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: size / 3, height: size / 3, borderRadius: size / 6, backgroundColor: GT.onTint }} />
        </Animated.View>
      ))}
    </Row>
  );
}

/** One slot before the spin: its range and what it pays; a tap drops a chip on it. */
function Slot({ s, pay, range, n, tint, onPress, disabled }: { s: number; pay: number; range: string; n: number; tint: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled: !!disabled, selected: n > 0 }}
      accessibilityLabel={`${NAMES[s]}, pays ${payText(pay)}, ${range}, ${n} chip${n === 1 ? '' : 's'}`}
      style={({ pressed }) => ({ height: 52, borderRadius: GS.radius.stat, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: n ? `${tint}1F` : GT.raised, borderWidth: 2, borderColor: n ? tint : 'transparent', opacity: disabled ? 0.6 : 1, transform: [{ scale: pressed ? 0.97 : 1 }] })}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ ...FONT.bold, fontSize: 15, letterSpacing: -0.2, color: slotColor(s) }}>{say(s)}</Text>
        <Text numberOfLines={1} style={{ ...FONT.semi, fontSize: 13, color: C.muted, fontVariant: ['tabular-nums'] }}>{range}</Text>
      </View>
      <Chips n={n} tint={tint} />
      <Text style={{ ...FONT.bold, fontSize: 20, letterSpacing: -0.5, minWidth: 58, textAlign: 'right', color: C.ink, fontVariant: ['tabular-nums'] }}>{payText(pay)}</Text>
    </Pressable>
  );
}

const LANE_H = 72, LANE_GAP = 4, SIDE = 134, BALL = 32;
/** The table while the ball rolls: the six slots stacked, and the live move drawn across them from the spin (left) to the
 *  bell (right), so the slot it runs into is the slot that pays. Your chips sit at the end of their lanes. */
function Wheel({ g, sym, t, path, from, until, slot, landed, bets, tint }: {
  g: GameApi; sym: string; t: Table; path: { t: number; s: number; f: number }[]; from: number; until: number; /** null: dead flat */ slot: number | null; landed: boolean; bets: number[]; tint: string;
}) {
  const w = g.width, run = w - SIDE - BALL - 8;
  const pts = path.map((q) => ({
    x: BALL / 2 + Math.max(0, Math.min(1, (q.t - from) / Math.max(1, until - from))) * run,
    y: (5 - q.s) * LANE_H + 3 + (1 - q.f) * (LANE_H - LANE_GAP - 6),
  }));
  const end = pts[pts.length - 1]!;
  const x = useSharedValue(end.x), y = useSharedValue(end.y);
  useEffect(() => {
    x.set(withTiming(end.x, { duration: 380, easing: Easing.out(Easing.cubic) }));
    y.set(withTiming(end.y, { duration: 380, easing: Easing.out(Easing.cubic) }));
  }, [end.x, end.y, x, y]);
  const roll = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() - BALL / 2 }, { translateY: y.get() - BALL / 2 }] }));
  return (
    <View style={{ width: w, height: 6 * LANE_H }}>
      {LANES.map((s, i) => {
        const here = s === slot, on = here && landed, col = slotColor(s), n = bets[s]!;
        return (
          <View key={s} accessible accessibilityLabel={`${say(s)}, ${rangeText(t, s)}, pays ${payText(t.pays[s]!)}, ${n} chip${n === 1 ? '' : 's'}${here ? (landed ? ', it landed here' : ', the ball is here') : ''}`}
            style={{ position: 'absolute', left: 0, right: 0, top: i * LANE_H, height: LANE_H - LANE_GAP, borderRadius: GS.radius.stat, overflow: 'hidden', backgroundColor: here ? `${col}40` : n ? `${tint}1F` : GT.raised }}>
            {on ? <Animated.View entering={ZoomIn.springify().mass(1).damping(14).stiffness(200)} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, borderRadius: GS.radius.stat, backgroundColor: col }} /> : null}
            <Row style={{ position: 'absolute', right: 12, top: 0, bottom: 0, width: SIDE - 12, justifyContent: 'flex-end', gap: 8 }}>
              <Chips n={n} tint={tint} size={22} />
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ ...FONT.semi, fontSize: 13, color: on ? GT.onTint : col }}>{say(s)}</Text>
                <Text style={{ ...FONT.bold, fontSize: 18, letterSpacing: -0.4, color: on ? GT.onTint : C.ink, fontVariant: ['tabular-nums'] }}>{payText(t.pays[s]!)}</Text>
              </View>
            </Row>
          </View>
        );
      })}
      {/* the moves that split the slots */}
      {[4, 3, 1, 0].map((k) => (
        <Text key={k} pointerEvents="none" style={{ position: 'absolute', left: 8, top: (5 - k) * LANE_H - LANE_GAP / 2 - 8, ...FONT.semi, fontSize: 13, lineHeight: 16, color: C.muted, fontVariant: ['tabular-nums'] }}>{pctOf(t.e[k]!, t.dp)}</Text>
      ))}
      <Svg width={w} height={6 * LANE_H} style={{ position: 'absolute' }} pointerEvents="none">
        <Path d={pts.map((q, i) => `${i ? 'L' : 'M'}${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' ')} stroke={C.ink} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
      <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: BALL, height: BALL, borderRadius: BALL / 2, borderWidth: 2, borderColor: C.ink, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center' }, roll]}>
        <Logo sym={sym} info={g.info} size={BALL - 6} />
      </Animated.View>
    </View>
  );
}
