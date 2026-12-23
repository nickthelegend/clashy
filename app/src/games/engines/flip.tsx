// Flip (Nov 20): one rolled market. Open LONG or SHORT at `lev`; during the round one FLIP turns your side round at the
// live price, and then it's locked. Clashy Bot opens the other side and picks a moment at random when the round starts
// (even odds it never flips) to flip once too. P&L is leg by leg at the leverage: each leg's move since it opened, added
// up. Down 100% is liquidated and stays there. The better P&L at the bell wins 2×; level is a push.
// p: { lev?: number = 10 }
import { startOf } from '../kit/wallet-round';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import Animated, { ZoomIn, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { CallButtons } from '@/ui/clash';
import { LiveChart, Row } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { nameOf, tickerOf, type Tick } from '../feed';
import { Choice, MarketHead, Pill, Waiting, GT, Note, PxChart, captureAt, dirOf, fmtPx, otherSide, pathOf, readEntries, sideColor, sideGlyph, sideWord, useClock, useDock, usePlay, useRolled, useStage, perp, type GameApi, type Line, type Side, Turn } from '../kit';
import { signedPct } from '../odds';
import { LevWord } from '../lev-word';

/** The tick a side flipped on. */
type FlipAt = { t: number; p: number };
type Result = { pnl: number; liq: boolean };

/** A side's P&L (a fraction of its margin), walked tick by tick from the entry with its flip; −100% once liquidated. */
function walk(entry: number, side: Side, lev: number, flip: FlipAt | null, ticks: Tick[]): Result {
  const d = dirOf(side);
  let pnl = 0;
  for (const x of ticks) {
    pnl = !flip || x.t <= flip.t ? d * lev * (x.p / entry - 1) : d * lev * (flip.p / entry - 1) - d * lev * (x.p / flip.p - 1);
    if (pnl <= -1) return { pnl: -1, liq: true };
  }
  return { pnl, liq: false };
}
const sideNow = (side: Side, flip: FlipAt | null) => (flip ? otherSide(side) : side);
const FLAT: Result = { pnl: 0, liq: false };
const SIDE: Record<Side, string> = { long: 'Long', short: 'Short' };

export default function FlipGame({ g }: { g: GameApi }) {
  const { def } = g;
  const lev = Math.max(1, Number(def.p?.lev ?? 10));
  const { sym, shown, reroll } = useRolled(g);
  const play = usePlay();
  const [side, setSide] = useState<Side | null>(null);
  const [entry, setEntry] = useState<Tick | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [mine, setMine] = useState<FlipAt | null>(null);
  const [bots, setBots] = useState<FlipAt | null>(null);
  const [final, setFinal] = useState<{ me: Result; bot: Result; bell: Tick } | null>(null);
  const botAt = useRef<number | null>(null);
  const bell = useRef(new Map<string, Tick>());
  const settled = useRef(false);
  const left = useClock(endsAt);

  const go = async (s: Side) => {
    if (!sym) return;
    const e = readEntries(g.feed, [sym]);
    if (!e.ok) { g.fail(`Waiting for a live ${tickerOf(sym)} price.`); return; }
    const start = Date.now();
    const end = start + def.secs * 1000;
    const r = await g.begin(end, perp(tickerOf(sym), s, lev, `${s} ${tickerOf(sym)} ${Math.min(lev, 100)}x to the bell (a flip isn't on chain)`, { approx: true }));
    if (!r) return;
    const b = startOf(r, e.at[sym]!.p, start, def.secs);
    // Clashy Bot's flip moment, chosen now: even odds it never flips, else somewhere in the middle of the round
    botAt.current = Math.random() < 0.5 ? null : b.t0 + def.secs * 1000 * (0.12 + 0.76 * Math.random());
    setSide(s); setEntry(r === true ? e.at[sym]! : { t: b.t, p: b.p }); setStartedAt(b.t0); setEndsAt(b.endsAt);
  };

  const flipNow = () => {
    if (!sym || !side || !entry || !endsAt || mine || g.phase !== 'live' || Date.now() >= endsAt) return;
    const m = g.feed.mark(sym);
    if (!m || !g.feed.fresh(sym)) { g.fail(`Waiting for a live ${tickerOf(sym)} price to flip at.`); return; }
    g.fail();
    setMine({ t: m.t, p: m.p });
    play('go', { vol: 0.8 });
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
  };

  // Clashy Bot's flip (on the first live price at or after its moment) and the bell
  useEffect(() => {
    if (!sym || !side || !entry || !endsAt || settled.current || g.phase !== 'live') return;
    const now = Date.now();
    const m = g.feed.mark(sym);
    const at = botAt.current;
    if (at && !bots && now >= at && m && m.t >= at && m.t < endsAt) setBots({ t: m.t, p: m.p });
    if (now < endsAt) return;
    if (captureAt(bell.current, g.feed, [sym], endsAt)) {
      settled.current = true;
      const b = bell.current.get(sym)!;
      const ticks = pathOf(g.feed, sym, entry.t, b.t);
      const botFlip = bots && bots.t < endsAt ? bots : null;
      const me = walk(entry.p, side, lev, mine, ticks);
      const bot = walk(entry.p, otherSide(side), lev, botFlip, ticks);
      setFinal({ me, bot, bell: b });
      const diff = me.pnl - bot.pnl;
      const tk = tickerOf(sym);
      const pct = (r: Result) => (r.liq ? 'liquidated' : signedPct(r.pnl, 1));
      const lines: Line[] = [
        ['Market', `${nameOf(g.info, sym)} (${tk})`],
        [LevWord(lev), `${lev}×`],
        ['Entry', fmtPx(entry.p)],
        ['You', mine ? `${sideWord(side)}, flipped at ${fmtPx(mine.p)}` : `${sideWord(side)}, no flip`],
        ['Clashy Bot', botFlip ? `${sideWord(otherSide(side))}, flipped at ${fmtPx(botFlip.p)}` : `${sideWord(otherSide(side))}, no flip`],
        ['Price at the bell', fmtPx(b.p)],
        ['Your P&L', pct(me)],
        ["Clashy Bot's P&L", pct(bot)],
      ];
      if (Math.abs(diff) < 1e-9) g.end(1, me.liq ? 'Both liquidated. Push.' : 'Level P&L at the bell. Push.', lines);
      else if (diff > 0) g.end(2, `You finished ${pct(me)} to Clashy Bot's ${pct(bot)}.`, lines);
      else g.end(0, `Clashy Bot finished ${pct(bot)} to your ${pct(me)}.`, lines);
    } else if (now > endsAt + 15_000) {
      settled.current = true;
      g.abandon(`No live ${tickerOf(sym)} price came in at the bell, so your stake is back.`);
    }
  });

  const m = sym ? g.feed.mark(sym) : undefined;
  const ticks = sym && entry ? pathOf(g.feed, sym, entry.t, final?.bell.t) : [];
  const me = final?.me ?? (side && entry ? walk(entry.p, side, lev, mine, ticks) : FLAT);
  const bot = final?.bot ?? (side && entry ? walk(entry.p, otherSide(side), lev, bots, ticks) : FLAT);
  const mySide = side && sideNow(side, mine), botSide = side && sideNow(otherSide(side), bots);
  const open = g.phase === 'live' && !!left && left > 0;

  // the bot's flip is a surprise: you hear it as its mark lands on the chart
  useEffect(() => {
    if (!bots) return;
    play('full', { vol: 0.6 });
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  }, [bots]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (me.liq) play('hurt', { vol: 0.8 }); }, [me.liq]); // eslint-disable-line react-hooks/exhaustive-deps

  useStage(g, {
    strip: true, left, lead: ((me.pnl - bot.pnl) / lev) * 100, danger: me.pnl < -0.6 && !me.liq, ko: me.liq, beat: bot.liq,
    big: entry ? signedPct(me.pnl, 1) : undefined, bigColor: me.pnl > 0 ? C.up : me.pnl < 0 ? C.down : C.ink,
    note: left === null ? undefined : `${Math.ceil(left)} s · Bot ${signedPct(bot.pnl, 1)}`,
    you: mySide ? `${sideGlyph(mySide)} ${SIDE[mySide]}` : undefined, rival: botSide ? `${sideGlyph(botSide)} ${SIDE[botSide]}` : undefined,
  });
  const to = side ? otherSide(side) : 'short';
  useDock(g, g.phase === 'setup' ? (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <CallButtons h={88} upLabel="Long" downLabel="Short" onUp={() => void go('long')} onDown={() => void go('short')} disabled={!sym || g.busy} />
      </TourTarget>
    </>
  ) : g.phase === 'live' && entry ? (
    // the button itself turns over, and stays on its other face
    <Turn up key={mine ? 'flipped' : 'ready'} on={!!mine}>
      <Row>
        <Choice h={76} color={sideColor(to)} onPress={flipNow} disabled={!!mine || me.liq || !open}
          title={mine ? `Flipped ${to}` : me.liq ? 'Liquidated' : `Flip to ${to}`} sub={mine ? `At ${fmtPx(mine.p)}` : me.liq ? undefined : `Once, at ${fmtPx(m?.p)}`} />
      </Row>
    </Turn>
  ) : null);

  if (g.phase === 'setup') {
    return (
      <View style={{ gap: 14 }}>
        <TourTarget id="g-pick">
          {sym ? <MarketHead g={g} sym={shown(0) || sym} right={<Pill label="Roll again" onPress={reroll} disabled={g.busy} />} /> : <Waiting text="Finding a live price…" tint={def.tint} />}
        </TourTarget>
        {sym ? <PxChart g={g} sym={sym} h={232} color={def.tint} /> : null}
        <Note center>{lev}× · {def.secs} s · better P&L wins 2×</Note>
      </View>
    );
  }

  // until the position is open the arena says Go!
  if (!sym || !mySide || !entry || !startedAt) return null;
  return (
    <FlipChart g={g} sym={sym} entry={entry} upto={final?.bell.t} side={mySide} out={me.liq} even={mine ? (mine.p * mine.p) / entry.p : entry.p}
      flips={[mine ? { f: mine, who: 'you' } : null, bots ? { f: bots, who: 'bot' } : null]} />
  );
}

/** The round's chart with each flip marked where it happened (LiveChart's own scale, worked out the same way). The green ground
 *  is where your P&L is above zero, from `even` up or down; a flip swings it over to the other side of the line. */
function FlipChart({ g, sym, entry, upto, side, even, out, flips }: { g: GameApi; sym: string; entry: Tick; upto?: number; side: Side; even: number; out: boolean; flips: ({ f: FlipAt; who: 'you' | 'bot' } | null)[] }) {
  const h = 300;
  const w = g.width;
  const ticks = [entry, ...pathOf(g.feed, sym, entry.t, upto)];
  const data = ticks.map((x) => x.p);
  if (data.length === 1) data.push(data[0]!);
  const times = ticks.map((x) => x.t);
  if (times.length === 1) times.push(times[0]!);
  const last = data[data.length - 1]!;
  let lo = Math.min(...data, entry.p), hi = Math.max(...data, entry.p);
  const need = last * 0.0008;
  if (hi - lo < need) { const mid = (hi + lo) / 2; lo = mid - need / 2; hi = mid + need / 2; }
  const pad = (hi - lo) * 0.14; lo -= pad; hi += pad;
  const X = (i: number) => 4 + (i / (data.length - 1)) * (w - 74);
  const Y = (v: number) => 8 + (1 - (v - lo) / (hi - lo)) * (h - 16);
  const line = Math.max(0, Math.min(h, Y(even)));
  const turn = useSharedValue<number>(dirOf(side));
  useEffect(() => { turn.set(withSpring(dirOf(side), { mass: 1, damping: 13, stiffness: 110 })); }, [side, turn]);
  const ground = useAnimatedStyle(() => {
    const s = turn.get();
    return s > 0 ? { top: line * (1 - s), height: line * s } : { top: line, height: (h - line) * -s };
  });
  // where each flip sits; the entry line's name steps aside when a flip's tag would land on it
  const spots = flips.map((x) => { let i = 0; if (x) for (let k = 0; k < ticks.length; k++) if (ticks[k]!.t <= x.f.t) i = k; return x ? { x: X(i), y: Y(x.f.p) } : null; });
  const named = !spots.some((s) => s && s.x < 90 && Math.abs(s.y - Y(entry.p)) < 48);
  return (
    <View style={{ width: w, height: h }}>
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, width: w - 70, height: h, borderRadius: 16, overflow: 'hidden', opacity: out ? 0 : 1 }}>
        <Animated.View style={[{ position: 'absolute', left: 0, right: 0, backgroundColor: C.upBg }, ground]} />
      </View>
      <LiveChart data={data} w={w} h={h} refLine={entry.p} refLabel={named ? 'Entry' : undefined} times={times} fmt={(v) => fmtPx(v)} />
      {flips.map((x, k) => {
        if (!x) return null;
        const { x: cx, y: cy } = spots[k]!;
        const c = x.who === 'you' ? C.brand : C.opp;
        const above = x.who === 'you' ? cy > 34 : cy > h - 34;
        return (
          <Animated.View key={x.who} entering={ZoomIn.springify().mass(1).damping(8).stiffness(220)} pointerEvents="none" style={{ position: 'absolute', left: cx - 29, top: cy - 8, width: 58, height: 16, alignItems: 'center' }}>
            <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: '#000', borderWidth: 3, borderColor: c }} />
            <View style={{ position: 'absolute', left: Math.max(0, Math.min(w - 58, cx - 29)) - (cx - 29), top: above ? -24 : 20, width: 58, alignItems: 'center' }}>
              <View style={{ backgroundColor: c, borderRadius: 7, paddingHorizontal: 6, paddingVertical: 2 }}>
                <Text style={{ ...FONT.bold, fontSize: 13, color: GT.onTint }}>{x.who === 'you' ? 'You ⇄' : 'Bot ⇄'}</Text>
              </View>
            </View>
          </Animated.View>
        );
      })}
    </View>
  );
}
