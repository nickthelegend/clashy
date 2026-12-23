// Add once (Nov 20): solo. One rolled market; open LONG or SHORT at `lev`. The whole stake is taken at the start, but
// only half of it goes in; one ADD puts the other half in at the live price, doubling the position. At the bell the
// position is worth each half's margin × (1 + lev × its move since it went in), plus the half you never added. If the
// position's equity hits zero it's liquidated on the spot and only the unadded half (if any) comes back.
// Payout = value ÷ stake.
// p: { lev?: number = 10 }
import { startOf } from '../kit/wallet-round';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';
import { CallButtons } from '@/ui/clash';
import { Row, Txt } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { nameOf, tickerOf, type Tick } from '../feed';
import { Choice, MarketHead, Pill, Waiting, GS, GT, Note, PxChart, absPct, captureAt, dirOf, fmtPx, pathOf, readEntries, sideGlyph, sideWord, usd, useClock, useDock, usePlay, useRolled, useStage, perp, type Dot, type GameApi, type Level, type Line, type Side } from '../kit';
import { fmtX, signedPct } from '../odds';

type State = { value: number; pos: number; reserve: number; liq: boolean; liqAt?: Tick };

/** Walks the ticks since the entry: the position's equity (the margin in plus its P&L) and the half not yet added. */
function walk(entry: number, add: Tick | null, side: Side, lev: number, half: number, ticks: Tick[]): State {
  const d = dirOf(side);
  let pos = half, reserve = half;
  for (const x of ticks) {
    const leg1 = half * (1 + d * lev * (x.p / entry - 1));
    const added = !!add && x.t > add.t;
    pos = added ? leg1 + half * (1 + d * lev * (x.p / add!.p - 1)) : leg1;
    reserve = added ? 0 : half;
    if (pos <= 0) return { value: reserve, pos: 0, reserve, liq: true, liqAt: x };
  }
  return { value: pos + reserve, pos, reserve, liq: false };
}
/** Where the position is liquidated: one half at `e1`, or both halves (e1 and e2) after the add. Null if it can't be. */
function liqPrice(side: Side, lev: number, e1: number, e2?: number) {
  const d = dirOf(side);
  const h = e2 ? 2 / (1 / e1 + 1 / e2) : e1;
  const p = h * (1 - 1 / (d * lev));
  return p > 0 ? p : null;
}

export default function AddOnce({ g }: { g: GameApi }) {
  const { def } = g;
  const lev = Math.max(1, Number(def.p?.lev ?? 10));
  const { sym, shown, reroll } = useRolled(g);
  const play = usePlay();
  const [side, setSide] = useState<Side | null>(null);
  const [entry, setEntry] = useState<Tick | null>(null);
  const [stake, setStake] = useState(0);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [add, setAdd] = useState<Tick | null>(null);
  const [final, setFinal] = useState<{ s: State; upto: number } | null>(null);
  const bell = useRef(new Map<string, Tick>());
  const settled = useRef(false);
  const left = useClock(endsAt);
  const half = g.stake / 2;

  const go = async (s: Side) => {
    if (!sym) return;
    const e = readEntries(g.feed, [sym]);
    if (!e.ok) { g.fail(`Waiting for a live ${tickerOf(sym)} price.`); return; }
    const t0 = Date.now();
    const end = t0 + def.secs * 1000;
    const st = g.stake;
    const r = await g.begin(end, perp(tickerOf(sym), s, lev, `${s} ${tickerOf(sym)} ${Math.min(lev, 100)}x to the bell (the add isn't on chain)`, { approx: true }));
    if (!r) return;
    const b = startOf(r, e.at[sym]!.p, t0, def.secs);
    setSide(s); setEntry(r === true ? e.at[sym]! : { t: b.t, p: b.p }); setStake(st); setStartedAt(Date.now()); setEndsAt(b.endsAt);
  };

  const addNow = () => {
    if (!sym || !entry || !endsAt || add || g.phase !== 'live' || Date.now() >= endsAt) return;
    const m = g.feed.mark(sym);
    if (!m || !g.feed.fresh(sym)) { g.fail(`Waiting for a live ${tickerOf(sym)} price to add at.`); return; }
    g.fail();
    setAdd({ t: m.t, p: m.p });
    play('combo', { vol: 0.8 });
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
  };

  const settle = (s: State, upto: number, lines: Line[], verdict: string) => {
    settled.current = true;
    setFinal({ s, upto });
    g.end(stake > 0 ? s.value / stake : 0, verdict, lines);
  };

  // liquidation (any tick) and the bell
  useEffect(() => {
    if (!sym || !side || !entry || !endsAt || !stake || settled.current || g.phase !== 'live') return;
    const now = Date.now();
    const b = now >= endsAt && captureAt(bell.current, g.feed, [sym], endsAt) ? bell.current.get(sym)! : null;
    const upto = b ? b.t : Infinity;
    const s = walk(entry.p, add, side, lev, stake / 2, pathOf(g.feed, sym, entry.t, upto));
    const tk = tickerOf(sym);
    const base: Line[] = [
      ['Market', `${nameOf(g.info, sym)} (${tk})`],
      ['Position', `${sideWord(side)} at ${lev}×`],
      ['Entry (half)', fmtPx(entry.p)],
      ['Add (other half)', add ? fmtPx(add.p) : 'Not added'],
    ];
    if (s.liq && s.liqAt && s.liqAt.t < endsAt) {
      settle(s, s.liqAt.t, [...base, ['Liquidated at', fmtPx(s.liqAt.p)], ['Value', usd(s.value)]],
        add ? `Liquidated at ${fmtPx(s.liqAt.p)}.` : `Liquidated at ${fmtPx(s.liqAt.p)}. Your other half is back.`);
      return;
    }
    if (now < endsAt) return;
    if (b) {
      const lines: Line[] = s.liq && s.liqAt
        ? [...base, ['Liquidated at', fmtPx(s.liqAt.p)], ['Value', usd(s.value)]]
        : [...base, ['Price at the bell', fmtPx(b.p)], ['Move', signedPct(b.p / entry.p - 1, 3)], ['Value', usd(s.value)], ['Payout', fmtX(s.value / stake)]];
      const pnl = s.value - stake;
      settle(s, b.t, lines, s.liq ? 'Liquidated at the bell.' : Math.abs(pnl) < 0.005 ? 'Worth what you put in. Stake back.' : pnl > 0 ? `Worth ${usd(s.value)} at the bell. Nice ride.` : `Worth ${usd(s.value)} at the bell.`);
    } else if (now > endsAt + 15_000) {
      settled.current = true;
      g.abandon(`No live ${tk} price came in at the bell, so your stake is back.`);
    }
  });

  const m = sym ? g.feed.mark(sym) : undefined;
  const s = final?.s ?? (sym && side && entry && stake ? walk(entry.p, add, side, lev, stake / 2, pathOf(g.feed, sym, entry.t)) : null);
  const pnl = s ? s.value - stake : 0;
  const liqNow = side && entry ? liqPrice(side, lev, entry.p, add?.p) : null;
  const liqIfAdd = side && entry && !add && m ? liqPrice(side, lev, entry.p, m.p) : null;
  const dist = liqNow && m ? Math.abs(m.p / liqNow - 1) : null;
  const open = g.phase === 'live' && !!left && left > 0 && !s?.liq;
  useStage(g, {
    // measured on the first half, so once both are in the same move hits twice as hard
    strip: true, left, lead: s ? (pnl / (stake / 2) / lev) * 100 : 0, danger: !s?.liq && dist !== null && dist < 0.25 / lev, ko: s?.liq,
    big: s ? usd(s.value) : undefined, bigColor: s?.liq || pnl < -0.004 ? C.down : pnl > 0.004 ? C.up : C.ink,
    note: s && left !== null ? `${Math.ceil(left)} s · ${fmtX(s.value / stake)}` : undefined, you: side ? `${sideGlyph(side)} ${lev}×` : undefined,
  });
  useDock(g, g.phase === 'setup' ? (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <CallButtons h={88} upLabel="Long" downLabel="Short" onUp={() => void go('long')} onDown={() => void go('short')} disabled={!sym || g.busy} />
      </TourTarget>
    </>
  ) : g.phase === 'live' && s ? (
    <Row>
      <Choice h={76} color={def.tint} onPress={addNow} disabled={!!add || !open}
        title={add ? 'Doubled' : s.liq ? 'Liquidated' : `Add ${usd(stake / 2)}`} sub={add ? `At ${fmtPx(add.p)}` : s.liq ? undefined : `Once, at ${fmtPx(m?.p)}`} />
    </Row>
  ) : null);

  if (g.phase === 'setup') {
    return (
      <View style={{ gap: 14 }}>
        <TourTarget id="g-pick">
          {sym ? <MarketHead g={g} sym={shown(0) || sym} right={<Pill label="Roll again" onPress={reroll} disabled={g.busy} />} /> : <Waiting text="Finding a live price…" tint={def.tint} />}
        </TourTarget>
        {sym ? <PxChart g={g} sym={sym} h={232} color={def.tint} /> : null}
        <Note center>{lev}× · {def.secs} s · {usd(half)} now, {usd(half)} when you add</Note>
      </View>
    );
  }

  // until the position is open the arena says Go!
  if (!sym || !side || !entry || !startedAt || !s) return null;
  const levels: Level[] = [];
  if (liqNow) levels.push({ p: liqNow, color: C.down, label: dist !== null && !s.liq ? `Liquidation, ${absPct(dist)} away` : 'Liquidation' });
  if (open && liqIfAdd) levels.push({ p: liqIfAdd, color: C.muted, label: 'If you add now' });
  const dots: Dot[] = add ? [{ t: add.t, p: add.p, color: def.tint, label: 'Added' }] : [];
  if (s.liq && s.liqAt) dots.push({ t: s.liqAt.t, p: s.liqAt.p, color: C.down, label: 'KO' });
  return (
    <View style={{ gap: 14 }}>
      <Row style={{ gap: 8 }}>
        <Half money={stake / 2} state={s.liq ? 'gone' : 'in'} note={s.liq ? 'Gone' : `In at ${fmtPx(entry.p)}`} tint={def.tint} />
        <Half money={stake / 2} state={!add ? 'ready' : s.liq ? 'gone' : 'in'} note={!add ? (g.phase === 'done' ? 'Back to you' : 'Back if unused') : s.liq ? 'Gone' : `In at ${fmtPx(add.p)}`} tint={def.tint} />
      </Row>
      <PxChart g={g} sym={sym} from={startedAt} until={final?.upto ?? (g.phase === 'done' ? Infinity : undefined)} entry={entry.p} h={246} levels={levels} dots={dots} />
    </View>
  );
}

/** Half the stake: waiting on the side, slammed into the position, or lost with it. */
function Half({ money, state, note, tint }: { money: number; state: 'ready' | 'in' | 'gone'; note: string; tint: string }) {
  const ink = state === 'in' ? GT.onTint : state === 'gone' ? C.down : C.ink;
  return (
    <Animated.View key={state} entering={state === 'in' ? ZoomIn.springify().mass(1).damping(8).stiffness(240) : FadeIn.duration(180)}
      style={{ flex: 1, height: 64, borderRadius: GS.radius.tile, alignItems: 'center', justifyContent: 'center', backgroundColor: state === 'in' ? tint : GT.raised, transform: state === 'gone' ? [{ rotate: '-2deg' }] : undefined }}>
      <Text style={{ ...FONT.bold, fontSize: 22, letterSpacing: -0.6, color: ink, fontVariant: ['tabular-nums'], textDecorationLine: state === 'gone' ? 'line-through' : 'none' }}>{usd(money)}</Text>
      <Txt v="small" lines={1} color={state === 'in' ? GT.onTint : C.muted} style={{ ...FONT.semi, fontVariant: ['tabular-nums'] }}>{note}</Txt>
    </Animated.View>
  );
}
