// Guess (Nov 20): slide to guess the move at the bell; Clashy Bot guesses at random in the same range; the closer guess
// wins 2×. peak: guess the highest the price gets during the round, closest without going over (both over: the smaller
// overshoot wins; one over: the other wins). price: guess the price at the bell. The range is ±3 even-odds moves from
// the market's live volatility (peak: 0 to 3).
// p: { mode: 'bell' | 'peak' | 'price' }
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { Row, Txt } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { tickerOf, type Tick } from '../feed';
import { GT, Go, MarketHead, Pill, PxChart, Ruler, Slider, Waiting, absPct, bellPrice, fmtPx, lengthLabel, mktLine, mv, pStr, roundPath, useClock, useDock, usePlay, useRolled, useStage, useKnock, above, noTrade, type GameApi, type Line } from '../kit';
import { evenMove, sigmaOf } from '../odds';

type Mode = 'bell' | 'peak' | 'price';
type Lock = { range: number; you: number; bot: number };
type Final = { at: Tick; actual: number; winner: 'you' | 'bot' | null; youOver?: boolean; botOver?: boolean };
/** The slider never spans less than ±0.06%. */
const MIN_RANGE = 0.0006;
const STEPS = 30;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
/** Bell-shaped random number in −1..1 (three uniforms). */
const tri = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
/** A price with enough digits to tell guesses apart. */
const px = (p: number) => (p >= 1000 ? `$${p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `$${p.toPrecision(p >= 1 ? 6 : 5)}`);

const TITLE: Record<Mode, string> = { bell: 'Move at the bell', peak: 'Highest move in the round', price: 'Price at the bell' };
/** What wins, on the button. */
const WINS: Record<Mode, string> = { bell: 'Closer than the bot wins 2×', peak: 'Closest without going over wins 2×', price: 'Closer than the bot wins 2×' };

export default function Guess({ g }: { g: GameApi }) {
  const { def } = g;
  const mode = pStr(g, 'mode', ['bell', 'peak', 'price'] as const, 'bell');
  const min = mode === 'peak' ? 0 : -1;
  const play = usePlay();
  const { style: knocked, knock } = useKnock();
  const { sym, shown, reroll } = useRolled(g);
  const [frac, setFrac] = useState(mode === 'peak' ? 0.33 : 0);
  const [entry, setEntry] = useState<Tick | null>(null);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [lock, setLock] = useState<Lock | null>(null);
  const [final, setFinal] = useState<Final | null>(null);
  const left = useClock(endsAt);
  const settled = useRef(false);

  const rangeOf = (s: string) => Math.max(MIN_RANGE, 3 * evenMove(sigmaOf(g.feed, s), def.secs));
  const fmtGuess = (v: number, base: number) => (mode === 'price' ? px(base * (1 + v)) : mv(v));

  const go = async () => {
    if (!sym) return;
    const m = g.feed.mark(sym);
    if (!m || !g.feed.fresh(sym)) { g.fail(`Waiting for a live ${tickerOf(sym)} price.`); return; }
    const range = rangeOf(sym);
    const t0 = Date.now();
    const end = t0 + def.secs * 1000;
    // Clashy Bot's guess is drawn before the round, so the trade can match: closer than the bot at the bell means
    // ending on your side of the midpoint between the two guesses
    const bot = (mode === 'peak' ? Math.abs(tri()) : tri()) * range;
    const you = frac * range, tk = tickerOf(sym);
    const call = mode === 'peak' ? noTrade('Peak guesses settle on the highest price during the round, not one price at the bell')
      : Math.abs(you - bot) < 1e-12 ? noTrade('Your guess equals Clashy Bot\'s, so there is no side to take')
      : above(tk, you > bot ? 'yes' : 'no', ((you + bot) / 2) * 1e4, `${tk} ends on your side of the midpoint with Clashy Bot's guess`);
    setLock({ range, you, bot }); // before the round, so the arena opens on the real lead
    const r = await g.begin(end, call);
    if (!r) return;
    if (r === true) { setEntry({ t: t0, p: m.p }); setEndsAt(end); } else { setEntry({ t: Date.now(), p: r.entry }); setEndsAt(r.endsAt); }
  };

  /** The number being guessed: the move at the bell, or the highest move so far (0 at the start). */
  const actualOf = (path: Tick[], e: number) => (mode === 'peak' ? Math.max(...path.map((x) => x.p / e - 1)) : path[path.length - 1]!.p / e - 1);
  /** Who's closer: bell/price by distance; peak is closest without going over. */
  const judge = (a: number, you: number, bot: number): Final['winner'] => {
    if (mode === 'peak') {
      const yo = you > a, bo = bot > a;
      if (yo !== bo) return yo ? 'bot' : 'you';
      const dy = Math.abs(a - you), db = Math.abs(a - bot); // both under: the higher guess; both over: the smaller overshoot
      return Math.abs(dy - db) < 1e-12 ? null : dy < db ? 'you' : 'bot';
    }
    const dy = Math.abs(you - a), db = Math.abs(bot - a);
    return Math.abs(dy - db) < 1e-12 ? null : dy < db ? 'you' : 'bot';
  };

  useEffect(() => {
    if (!sym || !entry || !endsAt || !lock || settled.current || g.phase !== 'live') return;
    const b = bellPrice(g, sym, endsAt);
    if (b === 'wait') return;
    settled.current = true;
    if (b === 'quiet') { g.abandon(`No live ${tickerOf(sym)} price came in at the bell, so your stake is back.`); return; }
    const path = roundPath(g, sym, entry, b);
    const a = actualOf(path, entry.p);
    const winner = judge(a, lock.you, lock.bot);
    const fin: Final = { at: b, actual: a, winner, youOver: mode === 'peak' ? lock.you > a : undefined, botOver: mode === 'peak' ? lock.bot > a : undefined };
    setFinal(fin);
    const tk = tickerOf(sym);
    const off = (v: number) => (mode === 'price' ? fmtPx(Math.abs(v - a) * entry.p) : absPct(v - a)) + (mode === 'peak' && v > a ? ' over' : '');
    const lines: Line[] = [
      ['Market', mktLine(g, sym)],
      ['Entry', fmtPx(entry.p)],
      ['Your guess', fmtGuess(lock.you, entry.p)],
      ["Clashy Bot's guess", fmtGuess(lock.bot, entry.p)],
      ['Price at the bell', fmtPx(b.p)],
      [mode === 'peak' ? 'Highest move' : 'Move at the bell', mv(a)],
      ['You were off by', off(lock.you)],
      ['Clashy Bot was off by', off(lock.bot)],
    ];
    const what = mode === 'peak' ? `${tk} peaked ${mv(a)}.` : mode === 'price' ? `Closed at ${px(b.p)}.` : `${tk} moved ${mv(a)}.`;
    const why = winner === null ? ' Dead heat. Push.'
      : mode === 'peak' && fin.youOver !== fin.botOver ? winner === 'you' ? ' The bot went over.' : ' You went over.'
        : winner === 'you' ? ` Your ${fmtGuess(lock.you, entry.p)} was closer.` : ` The bot's ${fmtGuess(lock.bot, entry.p)} was closer.`;
    g.end(winner === null ? 1 : winner === 'you' ? 2 : 0, what + why, lines);
  });

  const m = sym ? g.feed.mark(sym) : undefined;
  const now = final ? final.actual : sym && entry ? actualOf(roundPath(g, sym, entry), entry.p) : 0;
  /** How far ahead you are, the way judge() decides it. Peak: a guess the price hasn't reached yet has gone over, so it trails
   *  by what is left to it; with both reached the higher one leads, with neither the lower. */
  const aheadOf = (a: number, you: number, bot: number) => {
    if (mode !== 'peak') return Math.abs(bot - a) - Math.abs(you - a);
    const yo = you > a, bo = bot > a;
    return yo !== bo ? (yo ? a - you : bot - a) : yo ? bot - you : you - bot;
  };
  const ahead = lock ? aheadOf(now, lock.you, lock.bot) : 0;
  // the lead changes hands
  const side = g.phase !== 'live' || !entry ? 0 : Math.sign(ahead), was = useRef(0);
  useEffect(() => {
    const first = !was.current;
    if (side) was.current = side;
    if (first || !side) return;
    play(side > 0 ? 'combo' : 'block', { vol: 0.6 });
    knock(side > 0 ? 4 : 9);
  }, [side]); // eslint-disable-line react-hooks/exhaustive-deps

  useStage(g, {
    strip: true, left, lead: lock ? ahead * 100 : undefined, you: lock ? mv(lock.you) : undefined, rival: lock ? mv(lock.bot) : undefined,
    note: entry ? `${mode === 'peak' ? 'Peak' : 'Now'} ${mv(now)}` : undefined, noteColor: ahead > 0 ? C.up : ahead < 0 ? C.down : undefined,
  });
  useDock(g, g.phase !== 'setup' || !sym ? null : (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <Go title="Lock in my guess" sub={WINS[mode]} color={def.tint} ink={GT.onTint} onPress={() => void go()} disabled={g.busy} />
      </TourTarget>
    </>
  ));

  if (!sym) return <Waiting text="Finding a live price…" tint={def.tint} />;

  if (g.phase === 'setup' || !entry || !lock) {
    const range = rangeOf(sym), v = frac * range, base = m?.p ?? 0, step = (1 - min) / STEPS;
    // a click for every step the guess passes, higher as it goes up
    const move = (f: number) => {
      const to = clamp(f, min, 1);
      if (Math.round(to / step) !== Math.round(frac / step)) {
        play('tap', { vol: 0.5, rate: 1.1 + 0.4 * to });
        void Haptics.selectionAsync().catch(() => {});
      }
      setFrac(to);
    };
    const nudge = (k: number) => move(Math.round((frac + k * step) / step) * step);
    return (
      <View style={{ gap: 14 }}>
        <MarketHead g={g} sym={shown(0) || sym} right={<Pill label="Roll again" onPress={reroll} disabled={g.busy} />} />
        {base ? (
          <PxChart g={g} sym={sym} h={172} color={C.ink} band={{ lo: base * (1 + min * range), hi: base * (1 + range), color: def.tint }}
            levels={[{ p: base * (1 + v), color: def.tint, label: 'Your guess', solid: true, fit: true }]} />
        ) : null}
        <TourTarget id="g-pick">
          <GuessNum text={base ? fmtGuess(v, base) : '–'} beat={Math.round(frac / step)} color={mode === 'price' ? C.ink : v > 0 ? C.up : v < 0 ? C.down : C.ink} />
          <Txt v="small" style={{ textAlign: 'center', fontVariant: ['tabular-nums'] }}>{mode === 'price' ? `${mv(v)} in ${lengthLabel(def.secs)}` : `${mode === 'peak' ? 'Highest move' : 'Move'} in ${lengthLabel(def.secs)}`}</Txt>
          <Row style={{ gap: 10, marginTop: 4 }}>
            <StepBtn label="−" onPress={() => nudge(-1)} disabled={g.busy} />
            <View style={{ flex: 1 }}>
              <Slider frac={frac} min={min} onChange={move} disabled={g.busy} label={TITLE[mode]} text={base ? fmtGuess(v, base) : ''} />
            </View>
            <StepBtn label="+" onPress={() => nudge(1)} disabled={g.busy} />
          </Row>
          <Row style={{ justifyContent: 'space-between', paddingHorizontal: 54 }}>
            <Txt v="small" style={{ fontSize: 13, fontVariant: ['tabular-nums'] }}>{mode === 'peak' ? '0%' : mv(-range)}</Txt>
            <Txt v="small" style={{ fontSize: 13, fontVariant: ['tabular-nums'] }}>{mv(range)}</Txt>
          </Row>
        </TourTarget>
      </View>
    );
  }

  const off = (v: number) => (mode === 'peak' && v > now ? (final ? 'over' : `${absPct(v - now)} to go`) : `${absPct(v - now)} off`);
  return (
    <Animated.View style={[{ gap: 10 }, knocked]}>
      <PxChart g={g} sym={sym} from={entry.t} until={final?.at.t} entry={entry.p} h={316} color={C.ink}
        levels={[
          { p: entry.p * (1 + lock.you), color: C.brand, label: `You ${fmtGuess(lock.you, entry.p)} · ${off(lock.you)}`, solid: true, fit: true },
          { p: entry.p * (1 + lock.bot), color: C.opp, label: `Bot ${fmtGuess(lock.bot, entry.p)} · ${off(lock.bot)}`, solid: true, fit: true },
        ]} />
      <Ruler min={min * lock.range} max={lock.range} marks={[
        { v: lock.you, color: C.brand, label: 'You' },
        { v: lock.bot, color: C.opp, label: 'Bot' },
        { v: now, color: C.ink, label: final ? (mode === 'peak' ? 'Peak' : 'Bell') : mode === 'peak' ? 'Peak' : 'Now', big: true },
      ]} />
    </Animated.View>
  );
}

/** Your guess, big. It jumps with every step. */
function GuessNum({ text, beat, color }: { text: string; beat: number; color: string }) {
  const s = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: s.get() }] }));
  useEffect(() => { s.set(withSequence(withTiming(1.07, { duration: 50 }), withSpring(1, { mass: 1, damping: 10, stiffness: 340 }))); }, [beat, s]);
  return <Animated.Text numberOfLines={1} adjustsFontSizeToFit style={[{ ...FONT.displayB, fontSize: 42, lineHeight: 50, letterSpacing: -1.5, color, textAlign: 'center', fontVariant: ['tabular-nums'] }, style]}>{text}</Animated.Text>;
}

/** − / + buttons for fine steps. */
function StepBtn({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label === '+' ? 'Guess higher' : 'Guess lower'}
      style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, backgroundColor: pressed ? GT.pillPressed : GT.pill, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.45 : 1 })}>
      <Text style={{ ...FONT.bold, fontSize: 22, color: C.ink, lineHeight: 26 }}>{label}</Text>
    </Pressable>
  );
}
