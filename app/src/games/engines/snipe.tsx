import { directional } from '../kit/perp-plan';
// Snipe (Nov 20): a window of `secs`. Tap BUY once inside it to catch the dip (SELL: the top). Clashy Bot taps at a
// moment it picks at random when the window opens, hidden until the end. When the window closes, each tap is scored by
// its distance from the window's low (high); the closer one wins 2×. No tap loses.
// p: { side: 'buy' | 'sell' }
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { ZoomIn, useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { Row, Txt } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { tickerOf, type Tick } from '../feed';
import { GS, GT, Go, MarketHead, Note, Pill, PxChart, Waiting, absPct, bellPrice, fmtPx, lengthLabel, mktLine, pStr, roundPath, secsIn, useClock, useDock, usePlay, useRolled, useStage, useKnock, noTrade, type Dot, type GameApi, type Line } from '../kit';

/** A tap: when it happened (t), the time of the price it got (tt), and that price. */
type Tap = { t: number; tt: number; p: number };
type Final = { at: Tick; target: Tick; bot: Tap; mine: number | null; theirs: number; winner: 'you' | 'bot' | null };

export default function Snipe({ g }: { g: GameApi }) {
  const { def } = g;
  const buy = pStr(g, 'side', ['buy', 'sell'] as const, 'buy') === 'buy';
  const word = buy ? 'BUY' : 'SELL';
  const edge = buy ? 'low' : 'high';
  const play = usePlay();
  const { style: knocked, knock } = useKnock();
  const { sym, shown, reroll } = useRolled(g);
  const [entry, setEntry] = useState<Tick | null>(null);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [tap, setTap] = useState<Tap | null>(null);
  const [final, setFinal] = useState<Final | null>(null);
  const tapRef = useRef<Tap | null>(null);
  /** Clashy Bot's tap: a random moment in the window, picked when it opens and kept out of the render until the end. */
  const botAt = useRef<number | null>(null);
  const left = useClock(endsAt);
  const settled = useRef(false);

  const go = async () => {
    if (!sym) return;
    const m = g.feed.mark(sym);
    if (!m || !g.feed.fresh(sym)) { g.fail(`Waiting for a live ${tickerOf(sym)} price.`); return; }
    const t0 = Date.now();
    const end = t0 + def.secs * 1000;
    if (!(await g.begin(end, noTrade('Tap to open your position.')))) return;
    botAt.current = t0 + (0.03 + Math.random() * 0.94) * def.secs * 1000;
    setEntry({ t: t0, p: m.p }); setEndsAt(end);
  };

  const tapNow = () => {
    if (!sym || !entry || !endsAt || tapRef.current || settled.current || g.phase !== 'live' || Date.now() >= endsAt) return;
    const m = g.feed.mark(sym);
    if (!m || !g.feed.fresh(sym)) { g.fail(`Waiting for a live ${tickerOf(sym)} price.`); return; }
    g.fail(undefined);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
    play('perfect', { vol: 0.8 });
    const t: Tap = { t: Date.now(), tt: Math.max(m.t, entry.t), p: m.p };
    tapRef.current = t;
    g.openLegs?.(directional(sym, buy ? 'long' : 'short', 'approximate'), endsAt);
    setTap(t);
  };

  // the window closes at the bell: score both taps against its low (high)
  useEffect(() => {
    if (!sym || !entry || !endsAt || settled.current || g.phase !== 'live') return;
    const b = bellPrice(g, sym, endsAt);
    if (b === 'wait') return;
    settled.current = true;
    if (b === 'quiet') { g.abandon(`No live ${tickerOf(sym)} price came in when the window closed, so your stake is back.`); return; }
    const path = roundPath(g, sym, entry, b);
    const mineTap = tapRef.current;
    const pts = mineTap ? [...path, { t: mineTap.tt, p: mineTap.p }] : path;
    const target = pts.reduce((a, x) => (buy ? (x.p < a.p ? x : a) : x.p > a.p ? x : a), pts[0]!);
    const ba = botAt.current ?? entry.t;
    const bt = [...path].reverse().find((x) => x.t <= ba) ?? path[0]!;
    const bot: Tap = { t: ba, tt: bt.t, p: bt.p };
    const dist = (p: number) => Math.max(0, buy ? p / target.p - 1 : 1 - p / target.p);
    const mine = mineTap ? dist(mineTap.p) : null;
    const theirs = dist(bot.p);
    const winner = mine === null ? 'bot' : Math.abs(mine - theirs) < 1e-12 ? null : mine < theirs ? 'you' : 'bot';
    setFinal({ at: b, target, bot, mine, theirs, winner });
    const tapLine = (x: Tap, d: number) => `${fmtPx(x.p)}, ${secsIn(x.t, entry.t)} (${absPct(d)} off)`;
    const lines: Line[] = [
      ['Market', mktLine(g, sym)],
      ['Side', buy ? 'Buy the dip' : 'Sell the top'],
      ['Window', lengthLabel(def.secs)],
      [buy ? 'Window low' : 'Window high', `${fmtPx(target.p)}, ${secsIn(target.t, entry.t)}`],
      ['Your tap', mineTap && mine !== null ? tapLine(mineTap, mine) : 'No tap'],
      ["Clashy Bot's tap", tapLine(bot, theirs)],
    ];
    const verdict = mine === null ? 'No tap in time. Clashy Bot takes it.'
      : winner === null ? 'Same price as the bot. Push.'
        : winner === 'you' && mine === 0 ? `You ${buy ? 'bought the exact low' : 'sold the exact high'}!`
          : `You were ${absPct(mine)} off, the bot ${absPct(theirs)}.`;
    g.end(winner === null ? 1 : winner === 'you' ? 2 : 0, verdict, lines);
  });

  const m = sym ? g.feed.mark(sym) : undefined;
  // the low (high) so far, up to the close, and how far the price or your tap is from it
  const path = sym && entry ? roundPath(g, sym, entry, final?.at) : [];
  const sofar = final ? final.target.p : path.reduce((a, x) => (buy ? Math.min(a, x.p) : Math.max(a, x.p)), entry?.p ?? 0);
  const offOf = (p: number) => (sofar ? Math.max(0, buy ? p / sofar - 1 : 1 - p / sofar) : 0);
  const off = offOf(tap?.p ?? m?.p ?? sofar);
  const open = g.phase === 'live' && !!entry && !final && (left ?? 0) > 0;
  const warn = open && !tap && (left ?? 99) <= 5;
  // every new low (high): before your tap it is a chance, after it your price just got worse
  const [lows, setLows] = useState({ p: 0, missed: 0 });
  useEffect(() => {
    if (!open || sofar === lows.p) return;
    setLows({ p: sofar, missed: lows.missed + (lows.p && tap && off > 0 ? 1 : 0) });
    if (!lows.p) return;
    play(tap ? 'block' : 'combo', { vol: 0.5 });
    knock(tap ? 8 : 4);
  }, [open, sofar]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (final) play('full', { vol: 0.6 }); }, [final]); // eslint-disable-line react-hooks/exhaustive-deps

  // the bot's tap stays secret, so the blows are your own: the shot, and each better price you missed after it
  useStage(g, {
    strip: true, left, good: tap ? 1 : 0, bad: lows.missed, danger: warn, you: tap ? (buy ? 'Bought' : 'Sold') : undefined,
    note: !entry ? undefined : tap ? (off > 0 ? `${absPct(off)} off the ${edge}` : `The ${edge} so far`) : warn ? 'No tap loses' : off > 0 ? `${absPct(off)} off the ${edge}` : `At the ${edge}!`,
    noteColor: warn ? C.down : off > 0 ? undefined : C.up,
  });
  useDock(g, g.phase === 'setup' && sym ? (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <Go title="Open the window" sub={`${def.secs} s to ${buy ? 'buy the dip' : 'sell the top'}`} color={def.tint} ink={GT.onTint} onPress={() => void go()} disabled={!sym || g.busy} />
      </TourTarget>
    </>
  ) : open && !tap ? (
    <TapButton word={word} sub={`at ${fmtPx(m?.p)}`} color={off > 0 ? def.tint : C.up} beat={warn ? Math.ceil(left ?? 0) : off > 0 ? 0 : sofar} onPress={tapNow} />
  ) : null);

  if (!sym) return <Waiting text="Finding a live price…" tint={def.tint} />;

  if (g.phase === 'setup' || !entry) {
    return (
      <View style={{ gap: 14 }}>
        <TourTarget id="g-pick" style={{ gap: 14 }}>
          <MarketHead g={g} sym={shown(0) || sym} right={<Pill label="Roll again" onPress={reroll} disabled={g.busy} />} />
          <PxChart g={g} sym={sym} h={284} color={def.tint} />
        </TourTarget>
        <Note center>One tap. Closer to the {edge} wins 2×</Note>
      </View>
    );
  }

  const dots: Dot[] = [];
  if (tap) dots.push({ t: tap.tt, p: tap.p, color: C.brand, label: 'You' });
  if (final) dots.push({ t: final.bot.tt, p: final.bot.p, color: C.opp, label: 'Bot' });
  return (
    <Animated.View style={[{ gap: 10 }, knocked]}>
      <PxChart g={g} sym={sym} from={entry.t} until={final?.at.t} entry={entry.p} h={304} dots={dots}
        levels={[{ p: sofar, color: def.tint, label: `${buy ? 'Low' : 'High'}${final ? '' : ' so far'} ${fmtPx(sofar)}`, solid: true, fit: true }]} />
      {tap ? <Shot who="You" color={C.brand} price={tap.p} off={offOf(tap.p)} /> : null}
      {final ? <Shot who="Bot" color={C.opp} price={final.bot.p} off={final.theirs} /> : null}
    </Animated.View>
  );
}

/** One tap, stamped under the chart: whose, the price it got, and how far off it is. */
function Shot({ who, color, price, off }: { who: string; color: string; price: number; off: number }) {
  return (
    <Animated.View entering={ZoomIn.springify().mass(1).damping(11).stiffness(260)}>
      <Row style={{ gap: 10, height: 48, borderRadius: GS.radius.stat, backgroundColor: GT.raised, paddingHorizontal: 14 }}>
        <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: color }} />
        <Txt v="label" color={color}>{who}</Txt>
        <Txt v="label" lines={1} style={{ flex: 1, fontVariant: ['tabular-nums'] }}>{fmtPx(price)}</Txt>
        <Txt v="label" color={off > 0 ? C.ink : C.up} style={{ fontVariant: ['tabular-nums'] }}>{off > 0 ? `${absPct(off)} off` : 'Exact'}</Txt>
      </Row>
    </Animated.View>
  );
}

/** The one big tap. It jumps on every new `beat`: a fresh low, or one of the last seconds. */
function TapButton({ word, sub, color, beat, onPress }: { word: string; sub: string; color: string; beat: number; onPress: () => void }) {
  const s = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: s.get() }] }));
  useEffect(() => { if (beat) s.set(withSequence(withTiming(1.05, { duration: 70 }), withSpring(1, { mass: 1, damping: 8, stiffness: 300 }))); }, [beat, s]);
  return (
    <Animated.View style={style}>
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${word} now, ${sub}`}
        style={({ pressed }) => ({ height: 104, borderRadius: 30, backgroundColor: color, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.95 : 1 }] })}>
        <Text style={{ ...FONT.displayB, fontSize: 44, letterSpacing: -1.4, color: GT.onTint, lineHeight: 50 }}>{word}</Text>
        <Text style={{ ...FONT.semi, fontSize: 15, color: 'rgba(10,10,13,0.72)', fontVariant: ['tabular-nums'] }}>{sub}</Text>
      </Pressable>
    </Animated.View>
  );
}
