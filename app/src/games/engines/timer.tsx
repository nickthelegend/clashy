// Exit Plan (Nov 21): set your exit second before the round. One rolled market: pick LONG or SHORT at `lev` and the
// whole second you get out (5 … secs−2). When the round starts Clashy Bot opens the same side at the same entry and
// picks a random exit second in the same range, kept secret until it happens. Each exit price is the first live price
// at or after that moment. A side is liquidated (−100%) the moment, before its exit, the price has moved against it by
// 1/lev from the entry. P&L = dir · (exit / entry − 1) · lev, as a share of the margin. Once both are out, the better
// P&L wins 2×; level (both liquidated included) is a push. No price within 15 s of an exit: stake back.
// p: { lev: number = 100 }
import { startOf } from '../kit/wallet-round';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { ZoomIn, useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { Row, Txt } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { Choice, GT, MarketHead, Pill, PxChart, Slider, Waiting, bellPrice, dirOf, fmtPx, mktLine, pNum, pathOf, pick, rollable, sideColor, sideGlyph, sideWord, signedPct, tickerOf, useClock, useDock, usePlay, useRolled, useStage, useKnock, perp, type Dot, type GameApi, type Line, type Side, type Tick } from '../kit';

type Run = { entry: Tick; t0: number; endsAt: number; side: Side; me: number; bot: number };
/** How a side got out: its exit (or liquidation) tick, the second it happened, and the P&L (−1 when liquidated). */
type Exit = { t: number; p: number; sec: number; pnl: number; liq: boolean };
type Who = 'me' | 'bot';

const FIRST = 5;
const pctOf = (e: Exit) => (e.liq ? 'liquidated' : signedPct(e.pnl, 1));
const shortPct = (pnl: number, liq: boolean) => (liq ? '−100%' : signedPct(pnl, Math.abs(pnl) < 0.1 ? 1 : 0));
const pnlColor = (v: number) => (v > 0 ? C.up : v < 0 ? C.down : C.ink);

export default function Timer({ g }: { g: GameApi }) {
  const { def } = g;
  const lev = Math.max(1, pNum(g, 'lev', 100));
  const last = Math.max(FIRST, Math.floor(def.secs) - 2);
  const play = usePlay();
  const { style: knocked, knock } = useKnock();
  const roll = useRolled(g);
  const sym = roll.sym;
  const [side, setSide] = useState<Side | null>(null);
  const [sec, setSec] = useState(() => Math.round((FIRST + last) / 2));
  const [run, setRun] = useState<Run | null>(null);
  const [out, setOut] = useState<{ me?: Exit; bot?: Exit }>({});
  const outRef = useRef<{ me?: Exit; bot?: Exit }>({});
  const settled = useRef(false);
  const fixed = useRef(false);
  const live = g.phase === 'live' && !!run;
  const leftMe = useClock(live && !out.me ? run!.t0 + run!.me * 1000 : null);
  const leftRound = useClock(live ? run!.endsAt : null);

  // prefer a market that's really moving (US stocks sit still after hours)
  useEffect(() => {
    if (fixed.current || !sym) return;
    fixed.current = true;
    if (!g.feed.moving(sym)) { const o = roll.live.filter((s) => s !== sym && g.feed.moving(s)); if (o.length) roll.setSym(pick(o)); }
  }, [sym]); // eslint-disable-line react-hooks/exhaustive-deps
  const reroll = () => { const o = rollable(g, roll.live, 2).filter((s) => s !== sym); if (o.length) roll.setSym(pick(o)); };

  const liqOf = (s: Side, entry: number) => entry * (1 - dirOf(s) / lev);

  const go = async (side: Side) => {
    if (!sym) return;
    const m = g.feed.mark(sym);
    // read the entry before taking the stake, and refuse a stale price
    if (!m || !g.feed.fresh(sym)) { g.fail(`Waiting for a live ${tickerOf(sym)} price.`); return; }
    const t0 = Date.now();
    const end = t0 + def.secs * 1000;
    setSide(side);
    const r = await g.begin(end, perp(tickerOf(sym), side, lev, `${side} ${tickerOf(sym)} ${Math.min(lev, 100)}x to the bell (your exit second isn't on chain)`, { approx: true }));
    if (!r) return;
    const s = startOf(r, m.p, t0, def.secs);
    // Clashy Bot's secret exit second, picked now in the same range as yours
    const bot = FIRST + Math.floor(Math.random() * (last - FIRST + 1));
    setRun({ entry: { t: s.t, p: s.p }, t0: s.t0, endsAt: s.endsAt, side, me: sec, bot });
  };

  // each side's exit: liquidated on the first price past the line before its exit, else the first price at or after it
  useEffect(() => {
    if (!run || !sym || settled.current || g.phase !== 'live') return;
    const d = dirOf(run.side);
    const pnlAt = (p: number) => d * (p / run.entry.p - 1) * lev;
    const path = pathOf(g.feed, sym, run.entry.t);
    const r = { ...outRef.current };
    for (const who of ['me', 'bot'] as Who[]) {
      if (r[who]) continue;
      const at = run.t0 + (who === 'me' ? run.me : run.bot) * 1000;
      const hit = path.find((x) => x.t < at && pnlAt(x.p) <= -1);
      if (hit) { r[who] = { t: hit.t, p: hit.p, sec: Math.max(0, Math.round((hit.t - run.t0) / 1000)), pnl: -1, liq: true }; continue; }
      const b = bellPrice(g, sym, at);
      if (b === 'wait') continue;
      if (b === 'quiet') { settled.current = true; g.abandon(`No live ${tickerOf(sym)} price came in at ${who === 'me' ? 'your' : "Clashy Bot's"} exit, so your stake is back.`); return; }
      const pnl = pnlAt(b.p);
      r[who] = { t: b.t, p: b.p, sec: who === 'me' ? run.me : run.bot, pnl: pnl <= -1 ? -1 : pnl, liq: pnl <= -1 };
    }
    if (r.me !== outRef.current.me || r.bot !== outRef.current.bot) {
      if (r.me && !outRef.current.me) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      outRef.current = r; setOut(r);
    }
    if (!r.me || !r.bot) return;
    settled.current = true;
    const me = r.me, bot = r.bot;
    const lines: Line[] = [
      ['Market', mktLine(g, sym)],
      ['Side', `${sideWord(run.side)} ${lev}× (you and Clashy Bot)`],
      ['Entry', fmtPx(run.entry.p)],
      ['Liquidation', fmtPx(liqOf(run.side, run.entry.p))],
      ['Your exit', `${run.me} s`],
      ['Your exit price', me.liq ? `liquidated ${fmtPx(me.p)} at ${me.sec} s` : fmtPx(me.p)],
      ["Clashy Bot's exit", `${run.bot} s`],
      ["Clashy Bot's exit price", bot.liq ? `liquidated ${fmtPx(bot.p)} at ${bot.sec} s` : fmtPx(bot.p)],
      ['Your P&L', pctOf(me)],
      ["Clashy Bot's P&L", pctOf(bot)],
    ];
    const diff = me.pnl - bot.pnl;
    if (Math.abs(diff) < 1e-12) g.end(1, me.liq && bot.liq ? 'Both liquidated. Push.' : `Level P&L: ${pctOf(me)} each. Push.`, lines);
    else g.end(diff > 0 ? 2 : 0, `You ${pctOf(me)}, Clashy Bot ${pctOf(bot)}.`, lines);
  });

  const m = sym ? g.feed.mark(sym) : undefined;

  // the round: live P&L until each side is out, then fixed
  const pnlNow = (who: Who) => {
    const e = out[who];
    if (e) return e.pnl;
    return run && m ? Math.max(-1, dirOf(run.side) * (m.p / run.entry.p - 1) * lev) : 0;
  };
  const me = pnlNow('me'), bot = pnlNow('bot');
  // you get out, and the bot's secret second comes up
  useEffect(() => {
    if (!out.me) return;
    play(out.me.pnl > 0 ? 'perfect' : out.me.liq ? 'hurt' : 'block', { vol: 0.7 });
    knock(out.me.liq ? 14 : 5);
  }, [out.me]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (out.bot) { play('full', { vol: 0.6 }); knock(5); } }, [out.bot]); // eslint-disable-line react-hooks/exhaustive-deps

  const call = side ? `${sideGlyph(side)} ${lev}×` : undefined;
  useStage(g, {
    strip: true, left: out.me ? null : leftMe, big: out.me ? shortPct(out.me.pnl, out.me.liq) : undefined, bigColor: pnlColor(me),
    note: !run ? undefined : !out.me ? signedPct(me, 1) : !out.bot ? `Bot still in, ${Math.ceil(leftRound ?? 0)} s` : undefined, noteColor: out.me ? undefined : pnlColor(me),
    lead: ((me - bot) / lev) * 100, danger: !!run && !out.me && me < -0.6, ko: out.me?.liq,
    you: out.me ? (out.me.liq ? 'Liquidated' : 'Out') : call, rival: out.bot ? shortPct(out.bot.pnl, out.bot.liq) : call,
  });
  useDock(g, g.phase !== 'setup' || !sym ? null : (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <Row style={{ gap: 12 }}>
          {(['long', 'short'] as Side[]).map((s) => (
            <Choice key={s} title={`${sideGlyph(s)} ${sideWord(s)}`} sub={`${lev}×, out at ${sec} s`} color={sideColor(s)} h={84}
              selected={g.busy && side ? side === s : undefined} onPress={() => void go(s)} disabled={g.busy} />
          ))}
        </Row>
      </TourTarget>
    </>
  ));

  if (!sym) return <Waiting text="Finding a live price…" tint={def.tint} />;

  if (g.phase === 'setup' || !run) {
    const move = (to: number) => {
      const n = Math.max(FIRST, Math.min(last, to));
      if (n === sec) return;
      setSec(n);
      play('tap', { vol: 0.5, rate: 0.8 + 0.6 * ((n - FIRST) / Math.max(1, last - FIRST)) });
      void Haptics.selectionAsync().catch(() => {});
    };
    return (
      <View style={{ gap: 14 }}>
        <MarketHead g={g} sym={roll.shown(0) || sym} right={<Pill label="Roll again" onPress={reroll} disabled={g.busy} />} />
        {m ? (
          <PxChart g={g} sym={sym} h={168} color={def.tint}
            levels={(['long', 'short'] as Side[]).map((s) => ({ p: liqOf(s, m.p), color: sideColor(s), label: `${s === 'long' ? 'Long' : 'Short'} liquidated` }))} />
        ) : null}
        <TourTarget id="g-pick">
          <ExitSec sec={sec} />
          <Row style={{ gap: 10 }}>
            <StepBtn label="−" onPress={() => move(sec - 1)} disabled={g.busy || sec <= FIRST} />
            <View style={{ flex: 1 }}>
              <Slider frac={last > FIRST ? (sec - FIRST) / (last - FIRST) : 0} min={0} steps={Math.max(1, last - FIRST)} disabled={g.busy} label="Exit second" text={`Exit at ${sec} s`}
                onChange={(f) => move(Math.round(FIRST + f * (last - FIRST)))} />
            </View>
            <StepBtn label="+" onPress={() => move(sec + 1)} disabled={g.busy || sec >= last} />
          </Row>
          <Row style={{ justifyContent: 'space-between', paddingHorizontal: 54 }}>
            <Txt v="small" style={{ fontSize: 13 }}>{FIRST} s</Txt>
            <Txt v="small" style={{ fontSize: 13 }}>{last} s</Txt>
          </Row>
        </TourTarget>
      </View>
    );
  }

  const liq = liqOf(run.side, run.entry.p);
  const dots: Dot[] = [];
  if (out.me && out.bot && out.me.t === out.bot.t) dots.push({ t: out.me.t, p: out.me.p, color: C.ink, label: 'Both' });
  else {
    if (out.me) dots.push({ t: out.me.t, p: out.me.p, color: C.brand, label: 'You' });
    if (out.bot) dots.push({ t: out.bot.t, p: out.bot.p, color: C.opp, label: 'Bot' });
  }
  const until = g.phase === 'done' && out.me && out.bot ? Math.max(out.me.t, out.bot.t) : undefined;
  const gone = out.me && out.bot ? Math.max(out.me.sec, out.bot.sec) : def.secs - (leftRound ?? 0);
  return (
    <Animated.View style={[{ gap: 12 }, knocked]}>
      <PxChart g={g} sym={sym} from={run.entry.t} until={until} entry={run.entry.p} h={300} dots={dots}
        levels={[{ p: liq, color: C.down, label: 'Liquidation' }]} />
      <Fuse w={g.width} secs={def.secs} gone={gone} tint={def.tint}
        flags={[{ who: 'You', sec: out.me?.sec ?? run.me, color: C.brand, out: out.me, top: true }, ...(out.bot ? [{ who: 'Bot', sec: out.bot.sec, color: C.opp, out: out.bot, top: false }] : [])]} />
    </Animated.View>
  );
}

/** The exit second, big. It jumps with every step. */
function ExitSec({ sec }: { sec: number }) {
  const s = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: s.get() }] }));
  useEffect(() => { s.set(withSequence(withTiming(1.07, { duration: 50 }), withSpring(1, { mass: 1, damping: 10, stiffness: 340 }))); }, [sec, s]);
  return <Animated.Text style={[{ ...FONT.displayB, fontSize: 44, lineHeight: 52, letterSpacing: -1.6, color: C.ink, textAlign: 'center', fontVariant: ['tabular-nums'] }, style]}>Exit at {sec} s</Animated.Text>;
}

type Flag = { who: string; sec: number; color: string; out?: Exit; top: boolean };
/** The round burning down like a fuse, with your exit on it. The bot's flag goes up the moment it gets out. */
function Fuse({ w, secs, gone, tint, flags }: { w: number; secs: number; gone: number; tint: string; flags: Flag[] }) {
  const x = (sec: number) => Math.max(0, Math.min(1, sec / secs)) * w;
  return (
    <View style={{ height: 76 }}>
      <View style={{ position: 'absolute', top: 30, left: 0, right: 0, height: 16, borderRadius: 8, backgroundColor: GT.track, overflow: 'hidden' }}>
        <View style={{ width: x(gone), height: 16, backgroundColor: tint }} />
      </View>
      {flags.map((f) => (
        <Animated.View key={`${f.who}-${!!f.out}`} entering={ZoomIn.springify().mass(1).damping(10).stiffness(260)} pointerEvents="none"
          style={{ position: 'absolute', left: Math.max(0, Math.min(w - 124, x(f.sec) - 62)), width: 124, top: f.top ? 0 : 50, alignItems: 'center' }}>
          <Text numberOfLines={1} style={{ ...FONT.bold, fontSize: 15, lineHeight: 24, letterSpacing: -0.2, color: f.color, fontVariant: ['tabular-nums'] }}>{f.who} {f.sec} s{f.out ? <Text style={{ color: pnlColor(f.out.pnl) }}> {shortPct(f.out.pnl, f.out.liq)}</Text> : null}</Text>
        </Animated.View>
      ))}
      {flags.map((f) => <View key={f.who} pointerEvents="none" style={{ position: 'absolute', left: Math.max(0, Math.min(w - 4, x(f.sec) - 2)), top: 24, width: 4, height: 28, borderRadius: 2, backgroundColor: f.color }} />)}
    </View>
  );
}

/** − / + buttons for one-second steps. */
function StepBtn({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label === '+' ? 'One second later' : 'One second earlier'}
      style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, backgroundColor: pressed ? GT.pillPressed : GT.pill, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.45 : 1 })}>
      <Text style={{ ...FONT.bold, fontSize: 22, color: C.ink, lineHeight: 26 }}>{label}</Text>
    </Pressable>
  );
}
