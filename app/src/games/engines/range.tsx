// Range (Nov 20): a band around the entry, sized from the market's own live volatility so either side is an even bet.
// stay: STAY inside the band to the bell, or BREAK out of it (a touch ends the round there). side: which edge breaks
// first, UP or DOWN (no break by the bell is a push). bell: CALM or WILD, is the move at the bell inside the band or
// past it. Clashy Bot takes the other side; the right side wins 2×.
// p: { mode: 'stay' | 'side' | 'bell' }
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';
import { Row } from '@/ui/kit';
import { C } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { tickerOf, type Tick } from '../feed';
import { Choice, MarketHead, Note, Pill, PxChart, Waiting, absPct, bellPrice, fmtPx, lengthLabel, mktLine, mv, pStr, roundPath, secsIn, useClock, useDock, usePlay, useRolled, useStage, useKnock, above, inside, type Dot, type GameApi, type Line } from '../kit';
import { evenBand, evenMove, sigmaOf } from '../odds';

type Mode = 'stay' | 'side' | 'bell';
type Side = 'a' | 'b';
type Final = { winner: Side | null; at: Tick; touched?: 'top' | 'bottom' };
/** Never a band narrower than ±0.02%. */
const MIN_HALF = 0.0002;
/** This much of the way to an edge is close: the board knocks. */
const CLOSE = 0.75;

const COPY: Record<Mode, { a: string; b: string; aSub: string; bSub: string }> = {
  stay: { a: 'STAY', b: 'BREAK', aSub: 'Never touches', bSub: 'Touches an edge' },
  side: { a: '▲ UP', b: '▼ DOWN', aSub: 'Top edge first', bSub: 'Bottom edge first' },
  bell: { a: 'CALM', b: 'WILD', aSub: 'Ends inside', bSub: 'Ends outside' },
};

export default function Range({ g }: { g: GameApi }) {
  const { def } = g;
  const mode = pStr(g, 'mode', ['stay', 'side', 'bell'] as const, 'stay');
  const copy = COPY[mode];
  const play = usePlay();
  const { style: knocked, knock } = useKnock();
  const { sym, shown, reroll } = useRolled(g);
  const [side, setSide] = useState<Side | null>(null);
  const [entry, setEntry] = useState<Tick | null>(null);
  const [half, setHalf] = useState(0);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [final, setFinal] = useState<Final | null>(null);
  const left = useClock(endsAt);
  const settled = useRef(false);

  const widthOf = (s: string) => {
    const sigma = sigmaOf(g.feed, s);
    return Math.max(MIN_HALF, mode === 'bell' ? evenMove(sigma, def.secs) : evenBand(sigma, def.secs));
  };
  const colorOf = (s: Side) => (mode === 'side' ? (s === 'a' ? C.up : C.down) : s === 'a' ? def.tint : C.ink);
  const label = (s: Side) => (s === 'a' ? copy.a : copy.b);
  const other = (s: Side): Side => (s === 'a' ? 'b' : 'a');

  /** The side as the trade behind a wallet round. */
  const callOf = (tk: string, w: number, s: Side) => (
    mode === 'bell' ? inside(tk, s === 'a' ? 'yes' : 'no', w * 1e4, `${tk} ends ${s === 'a' ? 'inside' : 'outside'} ±${absPct(w)} at the bell`)
      : mode === 'stay' ? inside(tk, s === 'a' ? 'yes' : 'no', w * 1e4, `${tk} ${s === 'a' ? 'inside' : 'outside'} ±${absPct(w)} at the bell (the game also loses on a touch)`, { approx: true })
      : above(tk, s === 'a' ? 'yes' : 'no', 0, `${tk} ends ${s === 'a' ? 'up' : 'down'} (the game scores the first edge broken)`, { approx: true })
  );

  const go = async (s: Side) => {
    if (!sym) return;
    const m = g.feed.mark(sym);
    if (!m || !g.feed.fresh(sym)) { g.fail(`Waiting for a live ${tickerOf(sym)} price.`); return; }
    const w = widthOf(sym);
    const t0 = Date.now();
    const end = t0 + def.secs * 1000;
    const tk = tickerOf(sym);
    const call = callOf(tk, w, s);
    setSide(s); setHalf(w); // before the round, so the arena opens on the real lead
    const r = await g.begin(end, call);
    if (!r) return;
    if (r === true) { setEntry({ t: t0, p: m.p }); setEndsAt(end); } else { setEntry({ t: Date.now(), p: r.entry }); setEndsAt(r.endsAt); }
  };

  // a touch ends stay/side at once; otherwise the first live price at or after the bell decides it
  useEffect(() => {
    if (!sym || !entry || !side || !endsAt || settled.current || g.phase !== 'live') return;
    const lo = entry.p * (1 - half), hi = entry.p * (1 + half);
    const b = bellPrice(g, sym, endsAt);
    const bell = typeof b === 'object' ? b : undefined;
    const path = roundPath(g, sym, entry, bell);
    let fin: Final | null = null;
    if (mode !== 'bell') {
      const hit = path.find((x) => x.p >= hi || x.p <= lo);
      if (hit) { const top = hit.p >= hi; fin = { at: hit, touched: top ? 'top' : 'bottom', winner: mode === 'stay' ? 'b' : top ? 'a' : 'b' }; }
      else if (bell) fin = { at: bell, winner: mode === 'stay' ? 'a' : null };
    } else if (bell) {
      const x = Math.abs(bell.p / entry.p - 1);
      fin = { at: bell, winner: x === half ? null : x < half ? 'a' : 'b' };
    }
    if (!fin) {
      if (b === 'quiet') { settled.current = true; g.abandon(`No live ${tickerOf(sym)} price came in at the bell, so your stake is back.`); }
      return;
    }
    settled.current = true;
    setFinal(fin);
    const tk = tickerOf(sym);
    const move = fin.at.p / entry.p - 1;
    const lines: Line[] = [
      ['Market', mktLine(g, sym)],
      ['Your side', label(side).replace(/^[▲▼] /, '')],
      ['Clashy Bot', label(other(side)).replace(/^[▲▼] /, '')],
      ['Entry', fmtPx(entry.p)],
      ['Band', `±${absPct(half)}`],
      ['Top / bottom', `${fmtPx(hi)} / ${fmtPx(lo)}`],
      fin.touched ? [fin.touched === 'top' ? 'Broke the top' : 'Broke the bottom', `${fmtPx(fin.at.p)}, ${secsIn(fin.at.t, entry.t)}`] : ['Price at the bell', fmtPx(fin.at.p)],
      ['Move', mv(move)],
    ];
    const what = fin.touched
      ? `${tk} broke the ${fin.touched}.`
      : mode === 'stay' ? `${tk} stayed inside.` : mode === 'side' ? `${tk} broke neither edge.` : `${tk} ended ${mv(move)}, ${fin.winner === 'a' ? 'inside' : fin.winner === 'b' ? 'outside' : 'on the line'}.`;
    const who = fin.winner === null ? ' Push.' : fin.winner === side ? ' You called it.' : ' Clashy Bot takes it.';
    g.end(fin.winner === null ? 1 : fin.winner === side ? 2 : 0, what + who, lines);
  });

  const m = sym ? g.feed.mark(sym) : undefined;
  const cur = final ? final.at.p : m?.p ?? entry?.p ?? 0;
  const now = entry ? cur / entry.p - 1 : 0;
  // inside, STAY and CALM are ahead by what is left to the nearest edge; up or down leads by the way it leans
  const room = half - Math.abs(now);
  const ahead = side ? (mode === 'side' ? now : room) * (side === 'a' ? 1 : -1) : 0;
  // where the price is on the band, and whether that is good for you
  const spot = g.phase !== 'live' || !entry ? '' : mode === 'bell' ? (room >= 0 ? 'in' : 'out') : Math.abs(now) >= CLOSE * half ? (now > 0 ? 'top' : 'bottom') : 'mid';
  const good = mode === 'stay' ? side === 'b' : ahead > 0;
  const tone = !spot || spot === 'mid' ? undefined : good ? C.up : C.down;
  const was = useRef('');
  useEffect(() => {
    const first = !was.current;
    was.current = spot;
    if (first || !spot || spot === 'mid') return;
    play(good ? 'combo' : 'block', { vol: 0.5 });
    knock(good ? 4 : 8);
  }, [spot]); // eslint-disable-line react-hooks/exhaustive-deps
  // an edge breaks
  useEffect(() => {
    if (!final?.touched) return;
    play(final.winner === side ? 'perfect' : 'hurt', { vol: 0.7 });
    knock(14);
  }, [final]); // eslint-disable-line react-hooks/exhaustive-deps

  useStage(g, {
    strip: true, left, lead: side ? ahead * 100 : undefined, danger: mode !== 'bell' && !!tone && !good,
    you: side ? label(side) : undefined, rival: side ? label(other(side)) : undefined, noteColor: tone,
    note: !entry ? undefined : final?.touched ? `Broke the ${final.touched}` : mode === 'bell' ? `${absPct(room)} ${room >= 0 ? 'inside' : 'outside'}` : `${absPct(room)} to the ${now >= 0 ? 'top' : 'bottom'}`,
  });

  const w = sym ? widthOf(sym) : 0;
  const pays = (['a', 'b'] as const).map((x) => (sym ? g.pays?.(callOf(tickerOf(sym), w, x)) : null));
  useDock(g, g.phase !== 'setup' ? null : (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <Row style={{ gap: 12 }}>
          {(['a', 'b'] as const).map((x, i) => (
            <Choice key={x} title={label(x)} sub={`${x === 'a' ? copy.aSub : copy.bSub}${pays[i] ? ` · pays ${pays[i]}` : ''}`} color={colorOf(x)} h={88}
              selected={g.busy && side ? side === x : undefined} onPress={() => void go(x)} disabled={!sym || g.busy} />
          ))}
        </Row>
      </TourTarget>
    </>
  ));

  if (!sym) return <Waiting text="Finding a live price…" tint={def.tint} />;
  const topColor = mode === 'side' ? C.up : def.tint, bottomColor = mode === 'side' ? C.down : def.tint;

  if (g.phase === 'setup' || !side || !entry) {
    return (
      <View style={{ gap: 14 }}>
        <TourTarget id="g-pick" style={{ gap: 14 }}>
          <MarketHead g={g} sym={shown(0) || sym} right={<Pill label="Roll again" onPress={reroll} disabled={g.busy} />} />
          {m ? (
            <PxChart g={g} sym={sym} h={260} band={{ lo: m.p * (1 - w), hi: m.p * (1 + w), color: def.tint }}
              levels={[{ p: m.p * (1 + w), color: topColor, label: `+${absPct(w)}`, fit: true }, { p: m.p * (1 - w), color: bottomColor, label: `−${absPct(w)}`, fit: true }]} />
          ) : null}
        </TourTarget>
        <Note center>{lengthLabel(def.secs)} {pays[0] ? 'round' : '· right call wins 2×'}</Note>
      </View>
    );
  }

  const lo = entry.p * (1 - half), hi = entry.p * (1 + half);
  const edge = (p: number, name: string) => (mode === 'bell' ? `${name === 'Top' ? '+' : '−'}${absPct(half)} · ${fmtPx(p)}` : `${name} ${fmtPx(p)}${final ? '' : ` · ${absPct(p / cur - 1)} away`}`);
  const dots: Dot[] = final?.touched ? [{ t: final.at.t, p: final.at.p, color: final.winner === side ? C.up : C.down, label: 'Break' }] : [];
  // the round is over: the whole band takes the colour of the result
  const bandColor = !final || final.winner === null ? def.tint : final.winner === side ? C.up : C.down;
  return (
    <Animated.View style={knocked}>
      <PxChart g={g} sym={sym} from={entry.t} until={final?.at.t} entry={entry.p} h={368} dots={dots}
        color={mode === 'side' ? undefined : tone ?? C.ink} band={{ lo, hi, color: bandColor }}
        levels={[
          { p: hi, color: topColor, label: edge(hi, 'Top'), solid: final?.touched !== 'top', fit: true },
          { p: lo, color: bottomColor, label: edge(lo, 'Bottom'), solid: final?.touched !== 'bottom', fit: true },
        ]} />
    </Animated.View>
  );
}
