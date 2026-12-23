// Knockout (Nov 20): a leveraged 1v1 on one rolled market. Pick a leverage, then LONG or SHORT; Clashy Bot takes the
// other side at the same leverage. Both liquidation prices sit on the chart (entry × (1 ∓ 1/lev)): the first live
// price across one knocks that side out on the spot and the other side wins 2×. No knockout by the bell: the side in
// profit on the first price at or after it wins; dead flat is a push.
// p: { levs: number[] = [5, 10, 25, 50] }
import { startOf } from '../kit/wallet-round';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { ZoomIn, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { CallButtons } from '@/ui/clash';
import { ART, Row, Txt } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { nameOf, tickerOf } from '../feed';
import { GT, Logo, MarketHead, Note, Pill, PxChart, Waiting, absPct, fmtPx, useClock, useDock, usePlay, useRolled, useStage, above, perp, type Dot, type GameApi, type Line } from '../kit';
import { signedPct } from '../odds';
import { LevWord, levWord } from '../lev-word';

type Side = 'long' | 'short';
type Ko = { side: Side; p: number; t: number };

export default function Knockout({ g }: { g: GameApi }) {
  const { def } = g;
  const levs = useMemo(() => {
    const l = Array.isArray(def.p?.levs) ? (def.p!.levs as unknown[]).map(Number).filter((x) => Number.isFinite(x) && x > 1) : [];
    return l.length ? l : [5, 10, 25, 50];
  }, [def.p]);
  const { sym, live, shown, reroll } = useRolled(g);
  const play = usePlay();
  const [lev, setLev] = useState(() => levs[Math.min(1, levs.length - 1)]!);
  const [side, setSide] = useState<Side | null>(null);
  const [entry, setEntry] = useState<number | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [ko, setKo] = useState<Ko | null>(null);
  const [bellPx, setBellPx] = useState<number | null>(null);
  const left = useClock(endsAt);
  const settled = useRef(false);

  const longKo = entry ? entry * (1 - 1 / lev) : null;
  const shortKo = entry ? entry * (1 + 1 / lev) : null;
  const bot: Side | null = side ? (side === 'long' ? 'short' : 'long') : null;

  const go = async (s: Side) => {
    if (!sym) return;
    const m = g.feed.mark(sym);
    if (!m || !g.feed.fresh(sym)) { g.fail(`Waiting for a live ${tickerOf(sym)} price.`); return; }
    const t0 = Date.now();
    const end = t0 + def.secs * 1000;
    const tk = tickerOf(sym);
    const call = lev <= 100 ? perp(tk, s, lev, `${s} ${tk} ${lev}x to the bell (the game also ends at a knockout)`, { approx: true, gameLev: lev })
      : above(tk, s === 'long' ? 'yes' : 'no', 0, `${tk} ends ${s === 'long' ? 'up' : 'down'}: ${lev}x is over the 100x on-chain cap`, { approx: true, gameLev: lev });
    const r = await g.begin(end, call);
    if (!r) return;
    const b = startOf(r, m.p, t0, def.secs);
    setSide(s); setEntry(b.p); setStartedAt(Date.now()); setEndsAt(b.endsAt);
  };

  const receipt = (exit: number, how: string): Line[] => {
    const mv = exit / entry! - 1;
    return [
      ['Market', `${nameOf(g.info, sym!)} (${tickerOf(sym!)})`],
      ['You', `${side === 'long' ? 'Long' : 'Short'} ${lev}×`],
      ['Clashy Bot', `${bot === 'long' ? 'Long' : 'Short'} ${lev}×`],
      ['Entry', fmtPx(entry!)],
      ['Long KO at', fmtPx(longKo!)],
      ['Short KO at', fmtPx(shortKo!)],
      [how, fmtPx(exit)],
      ['Move', signedPct(mv, 3)],
    ];
  };

  // every live price: a knockout ends it on the spot; otherwise the first price at or after the bell decides
  useEffect(() => {
    if (!sym || !entry || !side || !startedAt || !endsAt || !longKo || !shortKo || settled.current || g.phase !== 'live') return;
    const m = g.feed.mark(sym);
    const ticks = g.feed.since(sym, startedAt);
    if (m && m.t >= startedAt && (!ticks.length || ticks[ticks.length - 1]!.t < m.t)) ticks.push({ t: m.t, p: m.p });
    for (const x of ticks) {
      const out: Side | null = x.p <= longKo ? 'long' : x.p >= shortKo ? 'short' : null;
      if (out) {
        settled.current = true;
        setKo({ side: out, p: x.p, t: x.t });
        const youOut = out === side;
        g.end(youOut ? 0 : 2,
          youOut ? `Knocked out at ${fmtPx(x.p)}.` : `Clashy Bot's ${bot} knocked out at ${fmtPx(x.p)}.`,
          receipt(x.p, 'Knockout price'));
        return;
      }
      if (x.t >= endsAt) break;
    }
    if (Date.now() < endsAt) return;
    if (m && m.t >= endsAt) {
      settled.current = true;
      setBellPx(m.p);
      const mv = m.p / entry - 1;
      const won = mv === 0 ? null : (mv > 0) === (side === 'long');
      g.end(won === null ? 1 : won ? 2 : 0,
        won === null ? 'Dead flat at the bell. Push.' : won ? `No knockout. Your ${side} ends ahead.` : `No knockout. Clashy Bot's ${bot} ends ahead.`,
        receipt(m.p, 'Price at the bell'));
    } else if (Date.now() > endsAt + 15_000) {
      settled.current = true;
      g.abandon(`No live ${tickerOf(sym)} price came in at the bell, so your stake is back.`);
    }
  });

  const m = sym ? g.feed.mark(sym) : undefined;
  const px = ko?.p ?? bellPx ?? m?.p;
  const mv = entry && px ? px / entry - 1 : 0;
  const mine = side === 'short' ? -mv : mv;
  /** Where the round stands: −1 is your knockout, 1 is the bot's. It is also your P&L at the multiplier. */
  const at = Math.max(-1, Math.min(1, mine * lev));
  const word = (s: Side) => `${s === 'long' ? '▲' : '▼'} ${lev}×`;
  useStage(g, {
    strip: true, left, lead: mine * 100, danger: at < -0.6, ko: !!ko && ko.side === side, beat: !!ko && ko.side !== side, you: side ? word(side) : undefined, rival: bot ? word(bot) : undefined,
    note: entry ? signedPct(at, 1) : undefined, noteColor: at > 0 ? C.up : at < 0 ? C.down : undefined,
  });
  useDock(g, g.phase !== 'setup' || !sym ? null : (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <CallButtons h={88} upLabel="Long" downLabel="Short" onUp={() => void go('long')} onDown={() => void go('short')} disabled={g.busy} />
      </TourTarget>
    </>
  ));

  if (!sym) return <Waiting text={live.length ? 'Finding a market with a live price…' : 'Loading live prices…'} />;

  if (g.phase === 'setup') {
    const pays = lev > 100 ? g.pays?.(above(tickerOf(sym), 'yes', 0, '')) : null;
    return (
      <View style={{ gap: 14 }}>
        <TourTarget id="g-pick">
          <View style={{ gap: 14 }}>
            <MarketHead g={g} sym={shown(0) || sym} right={<Pill label="Roll again" onPress={reroll} />} />
            <Row style={{ justifyContent: 'space-between' }}>
              <Txt v="label">{LevWord(Math.max(...levs))}</Txt>
              <Txt v="small" color={C.ink} style={{ ...FONT.semi, fontVariant: ['tabular-nums'] }}>KO at ±{absPct(1 / lev)}</Txt>
            </Row>
            <Row style={{ gap: 8 }}>
              {levs.map((l) => {
                const on = l === lev;
                return (
                  <Pressable key={l} onPress={() => { void Haptics.selectionAsync().catch(() => {}); play('tap'); setLev(l); }} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${l} times ${levWord(l)}`}
                    style={({ pressed }) => ({ flex: 1, height: 52, borderRadius: 26, backgroundColor: on ? def.tint : GT.stake, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.94 : 1 }] })}>
                    <Text style={{ ...FONT.bold, fontSize: 18, color: on ? GT.onTint : C.ink }}>{l}×</Text>
                  </Pressable>
                );
              })}
            </Row>
          </View>
        </TourTarget>
        {/* the two lines close in on the price as the multiplier goes up */}
        <PxChart g={g} sym={sym} h={168} color={def.tint} levels={m ? [{ p: m.p * (1 + 1 / lev), color: C.down, label: 'Short KO' }, { p: m.p * (1 - 1 / lev), color: C.down, label: 'Long KO' }] : []} />
        <Note center>KO the bot or end ahead: {pays || '2×'}</Note>
      </View>
    );
  }

  // side and entry land right after begin(); until then the arena says Go!
  if (!side || !entry || !startedAt || !longKo || !shortKo) return null;
  const out = !ko ? undefined : ko.side === side ? 'you' : 'bot';
  const dots: Dot[] = ko ? [{ t: ko.t, p: ko.p, color: out === 'you' ? C.brand : C.opp, label: 'KO' }] : [];
  return (
    <View style={{ gap: 14 }}>
      <Ring g={g} sym={sym} at={at} lev={lev} out={out} />
      <View>
        <PxChart g={g} sym={sym} from={startedAt} until={ko?.t ?? (g.phase === 'done' ? Infinity : undefined)} entry={entry} h={250} dots={dots} levels={[
          { p: side === 'long' ? longKo : shortKo, color: C.brand, label: 'Your KO' },
          { p: side === 'long' ? shortKo : longKo, color: C.opp, label: 'Bot KO' },
        ]} />
        {ko ? (
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
            <Animated.View entering={ZoomIn.springify().mass(1).damping(8).stiffness(210)}><Image source={ART.ko} style={{ width: 170, height: 170 }} contentFit="contain" accessibilityLabel={out === 'you' ? 'You got knocked out' : 'Clashy Bot is out'} /></Animated.View>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const COIN = 40, POST = 10, STEPS = [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75];
/** The rope between the two knockouts. The price shoves the market's coin toward your post (left) or the bot's (right); every
 *  quarter of the way is a step you hear and feel, and the post it reaches falls over. */
function Ring({ g, sym, at, lev, out }: { g: GameApi; sym: string; at: number; lev: number; out?: 'you' | 'bot' }) {
  const play = usePlay();
  const half = (g.width - 2 * POST - COIN) / 2, mid = g.width / 2;
  const x = useSharedValue(0), fall = useSharedValue(0);
  const step = Math.trunc(at * 4), was = useRef(0);
  useEffect(() => { x.set(withSpring(at, { mass: 1, damping: 13, stiffness: 170 })); }, [at, x]);
  useEffect(() => {
    const up = step > was.current;
    if (step === was.current || out) return;
    was.current = step;
    play(up ? 'combo' : 'block', { vol: 0.5, rate: 1 + 0.08 * Math.abs(step) });
    void Haptics.impactAsync(Math.abs(step) >= 3 ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!out) return;
    fall.set(withSpring(1, { mass: 1, damping: 7, stiffness: 130 }));
    if (out === 'bot') play('ko', { vol: 0.8 }); // the arena plays your own
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
  }, [out]); // eslint-disable-line react-hooks/exhaustive-deps
  const coin = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() * half }] }));
  const rope = useAnimatedStyle(() => ({ left: mid + Math.min(0, x.get()) * half, width: Math.abs(x.get()) * half }));
  const left = useAnimatedStyle(() => ({ transform: [{ rotate: `${-84 * fall.get()}deg` }] }));
  const right = useAnimatedStyle(() => ({ transform: [{ rotate: `${84 * fall.get()}deg` }] }));
  const post = (who: 'you' | 'bot') => (
    <Animated.View style={[{ position: 'absolute', top: 0, [who === 'you' ? 'left' : 'right']: 0, width: POST, height: 56, borderRadius: POST / 2, backgroundColor: who === 'you' ? C.brand : C.opp, transformOrigin: 'bottom' }, out === who ? (who === 'you' ? left : right) : null]} />
  );
  const gap = (to: number) => absPct(to / lev);
  return (
    <View accessibilityLabel={`Your knockout ${gap(1 + at)} away, Clashy Bot's ${gap(1 - at)} away`} style={{ gap: 6 }}>
      <View style={{ height: 56 }}>
        <View style={{ position: 'absolute', left: POST, right: POST, top: 24, height: 8, backgroundColor: GT.track }} />
        <Animated.View style={[{ position: 'absolute', top: 24, height: 8, backgroundColor: at < 0 ? C.down : C.up }, rope]} />
        {STEPS.map((k) => <View key={k} style={{ position: 'absolute', left: mid + k * half - 2, top: 18, width: 4, height: 20, borderRadius: 2, backgroundColor: k < 0 ? (at <= k ? C.down : GT.pressed) : at >= k ? C.up : GT.pressed }} />)}
        {post('you')}{post('bot')}
        <Animated.View style={[{ position: 'absolute', left: mid - COIN / 2, top: 8, width: COIN, height: COIN }, coin]}><Logo sym={sym} info={g.info} size={COIN} /></Animated.View>
      </View>
      <Row style={{ justifyContent: 'space-between' }}>
        <Text style={{ ...FONT.bold, fontSize: 15, color: C.brand, fontVariant: ['tabular-nums'] }}>{out === 'you' ? 'You: KO' : `Your KO ${gap(1 + at)}`}</Text>
        <Text style={{ ...FONT.bold, fontSize: 15, color: C.opp, fontVariant: ['tabular-nums'] }}>{out === 'bot' ? 'Bot: KO' : `Bot KO ${gap(1 - at)}`}</Text>
      </Row>
    </View>
  );
}
