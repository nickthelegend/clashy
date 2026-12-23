import { directional } from '../kit/perp-plan';
// More or Less (Nov 21, PrizePicks style): solo. `n` lines on the board, each a market and a number, and every line
// settles at one bell after def.secs. Two kinds of line, mixed about half and half (at least one of each from 3 up):
//  - price: "BTC price at the bell". The number is the live price (locked at the entry when the round starts).
//    More = above it at the bell, Less = below.
//  - move: "ETH moves, either way". The number is evenMove(σ, secs) from the market's live volatility (sigmaOf, with
//    fallbackSigma), rounded to what the card shows and locked at the start. More = the move at the bell, either way,
//    is bigger; Less = smaller.
// Both are coin flips by construction. Move lines only go on markets that really moved in the last three minutes: on a
// flat market Less would be a sure thing.
// Pick More or Less on at least `min` lines. Power: every pick right pays 0.97 × 2^k (2 → 3.88×, 3 → 7.76×,
// 4 → 15.52×, 5 → 31.04×). Flex (3 or more picks): all right or one miss pays (3: 4× / 1.25×, 4: 8× / 1.88×,
// 5: 16× / 3×), 96.9–97% of the stake back on average at 50/50 (checked below in dev).
// Settling: every picked market's first price at or after the bell (bellPrices). A pick that lands exactly on its number
// is void and dropped; the table for the picks left applies (Flex needs 3 left, otherwise Power); fewer than 2 left is
// a push. No price for every picked market within QUIET_MS of the bell: abandoned (stake back).
// p: { n: 2..5 = 5 (lines on the board), min: 2..n = 2 (fewest picks), flex?: false (Power only) }
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { FadeIn, FlipInXUp, ZoomIn, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { Row, Txt } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { GS, GT, Go, Logo, MarketChart, Pill, QUIET_MS, Waiting, bellPrices, clampInt, evenMove, fallbackSigma, fmtPx, lengthLabel, readEntries, rollMarkets, sample, sigmaOf, signedPct, tickerOf, usd, useClock, useDock, useLivePool, usePlay, useStage, type Feed, type GameApi, type Line } from '../kit';

type Kind = 'price' | 'move';
type Call = 'more' | 'less';
type Mode = 'power' | 'flex';
type Prop = { sym: string; kind: Kind };
/** A line as played: its number (a price, or a move as a fraction), the market's entry price, and the meter's scale
 *  (the even-odds move, so a price line's meter is as wide as a move line's). */
type Locked = Prop & { line: number; entry: number; scale: number };
type Outcome = Call | 'void';
type Final = Record<string, { p: number; out: Outcome }>;

/* ---------- the payout tables (97% of fair at 50/50) ---------- */
const POWER: Record<number, number> = { 2: 3.88, 3: 7.76, 4: 15.52, 5: 31.04 };
const FLEX: Record<number, { all: number; one: number }> = { 3: { all: 4, one: 1.25 }, 4: { all: 8, one: 1.88 }, 5: { all: 16, one: 3 } };
// Power k: 0.97 × 2^k / 2^k = 0.97 · Flex 3: (4 + 3 × 1.25) / 8 = 0.969 · Flex 4: (8 + 4 × 1.88) / 16 = 0.970 ·
// Flex 5: (16 + 5 × 3) / 32 = 0.969. Dev builds check no table pays over 1 on coin flips.
if (__DEV__) {
  for (const k of [2, 3, 4, 5]) if (POWER[k]! / 2 ** k > 1) console.error(`More or Less: Power ${k} pays over 1 on coin flips.`);
  for (const k of [3, 4, 5]) if ((FLEX[k]!.all + k * FLEX[k]!.one) / 2 ** k > 1) console.error(`More or Less: Flex ${k} pays over 1 on coin flips.`);
}
/** The mode a slip is really played in: Flex needs 3 counted picks. */
const playMode = (m: Mode, count: number): Mode => (m === 'flex' && count >= 3 ? 'flex' : 'power');
/** What `right` of `count` counted picks pay (void picks already dropped); fewer than 2 counted is a push. */
function payFor(mode: Mode, count: number, right: number) {
  if (count < 2) return 1;
  if (playMode(mode, count) === 'flex') { const f = FLEX[count]!; return right === count ? f.all : right === count - 1 ? f.one : 0; }
  return right === count ? POWER[count]! : 0;
}
/** 3.88×, 4×, 31.04× (the table's own numbers). */
const fx = (m: number) => `${Number(m.toFixed(2))}×`;

/* ---------- lines ---------- */
/** A move rounded to what the card shows (3 decimals of a percent under 1%), so the line played is the line shown. */
function roundMove(f: number) {
  const u = 10 ** ((f < 0.01 ? 3 : 2) + 2);
  return Math.max(1 / u, Math.round(f * u) / u);
}
const movePct = (f: number) => `${(f * 100).toFixed(f < 0.01 ? 3 : 2)}%`;
/** Has it really moved in the last three minutes? (Three ticks at least, so a cold feed doesn't count as moving.) */
function stirring(f: Feed, s: string) {
  const h = f.since(s, Date.now() - 180_000);
  if (h.length < 3) return false;
  let lo = Infinity, hi = -Infinity;
  for (const x of h) { lo = Math.min(lo, x.p); hi = Math.max(hi, x.p); }
  return hi / lo - 1 > 0.00005;
}
/** A fresh board: n markets (moving ones first), about half of them move lines, on markets that are really moving. */
function dealBoard(feed: Feed, markets: string[], n: number, directionalOnly: boolean): Prop[] | null {
  return directionalOnly ? sample(markets, n).map(sym => ({ sym, kind: 'price' })) : deal(feed, markets, n);
}

function deal(f: Feed, live: string[], n: number): Prop[] | null {
  const syms = rollMarkets(f, live, n);
  if (!syms) return null;
  const movers = syms.filter((s) => stirring(f, s));
  const half = Math.random() < 0.5 ? Math.floor(n / 2) : Math.ceil(n / 2);
  const want = Math.max(1, Math.min(n - 1, half));
  const moves = new Set(sample(movers, Math.min(want, movers.length)));
  return sample(syms, n).map((sym) => ({ sym, kind: moves.has(sym) ? 'move' : 'price' }));
}
/** Where a price lands against a line. */
function outcomeOf(l: Locked, p: number): Outcome {
  if (l.kind === 'price') return p > l.line ? 'more' : p < l.line ? 'less' : 'void';
  const a = Math.abs(p / l.entry - 1);
  return a > l.line ? 'more' : a < l.line ? 'less' : 'void';
}

/* ---------- numbers ---------- */
const pxDp = (p: number, dp: number) => `$${p.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })}`;
const baseDp = (p: number) => (p >= 100 ? 2 : p >= 1 ? 4 : Math.max(4, 3 - Math.floor(Math.log10(p))));
/** A price writer for a set of prices: fmtPx's decimals, and more when two different prices would read the same. */
function pxSet(ps: number[]) {
  const ok = ps.filter((p) => Number.isFinite(p) && p > 0);
  if (!ok.length) return (p?: number) => fmtPx(p);
  let dp = baseDp(Math.min(...ok));
  const distinct = new Set(ok).size;
  while (dp < 10 && new Set(ok.map((p) => pxDp(p, dp))).size < distinct) dp++;
  return (p?: number) => (p === undefined || !Number.isFinite(p) ? '–' : pxDp(p, dp));
}
/** A signed move with enough decimals to show it isn't zero. */
function mvFine(f: number) {
  let dp = Math.abs(f) >= 0.01 ? 2 : 3;
  while (dp < 6 && f !== 0 && Number((Math.abs(f) * 100).toFixed(dp)) === 0) dp++;
  return signedPct(f, dp);
}
const callWord = (c: Call) => (c === 'more' ? 'More' : 'Less');

export default function Picks({ g }: { g: GameApi }) {
  const { def } = g;
  const n = clampInt(def.p?.n, 2, 5, 5);
  const min = clampInt(def.p?.min, 2, n, 2);
  const flexOK = def.p?.flex !== false && n >= 3;
  const live = useLivePool(def.pool);
  // markets the feed has watched long enough to tell whether they're moving (about 9 s from a cold start)
  const watched = def.p?.directionalLines ? live : live.filter((s) => g.feed.since(s, Date.now() - 180_000).length >= 3);
  const [board, setBoard] = useState<Prop[] | null>(null);
  const [calls, setCalls] = useState<Record<string, Call>>({});
  const [mode, setMode] = useState<Mode>('power');
  /** The mode the slip was locked in (what the toggle showed at the lock). */
  const [slip, setSlip] = useState<Mode>('power');
  const [locked, setLocked] = useState<Locked[] | null>(null);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [final, setFinal] = useState<Final | null>(null);
  /** The line whose chart is up during the round: tap another to see that one. */
  const [look, setLook] = useState<string | null>(null);
  const left = useClock(endsAt);
  const settled = useRef(false);
  const bell = useRef<Record<string, number>>({});

  const directionalOnly = !!def.p?.directionalLines;
  useEffect(() => {
    if (!board && watched.length >= n) setBoard(dealBoard(g.feed, watched, n, directionalOnly));
  }, [board, g.feed, watched, n, directionalOnly]);

  const moveLine = (s: string) => roundMove(evenMove(sigmaOf(g.feed, s, fallbackSigma(s)), def.secs));
  const count = Object.keys(calls).length;
  const play = playMode(flexOK ? mode : 'power', count);
  const top = count >= 2 ? payFor(play, count, count) : 0;

  const toggle = (s: string, c: Call) => setCalls((x) => {
    const y = { ...x };
    if (y[s] === c) delete y[s]; else y[s] = c;
    return y;
  });
  const reroll = () => { setCalls({}); setBoard(dealBoard(g.feed, watched.length >= n ? watched : live, n, directionalOnly)); };

  const go = async () => {
    if (!board || count < min) return;
    const mine = board.filter((b) => calls[b.sym]);
    // every picked line's entry, fresh, before the stake is taken
    const r = readEntries(g.feed, mine.map((b) => b.sym));
    if (!r.ok) { g.fail(`Waiting for a live ${tickerOf(r.stale)} price.`); return; }
    const lk: Locked[] = board.map((b) => {
      const e = r.at[b.sym]?.p ?? g.feed.mark(b.sym)?.p ?? NaN;
      const sc = moveLine(b.sym);
      return { ...b, entry: e, line: b.kind === 'price' ? e : sc, scale: sc };
    });
    const at = Date.now() + def.secs * 1000;
    const legs = mine.map(b => ({
      ...directional(b.sym, calls[b.sym] === 'more' ? 'long' : 'short', b.kind === 'price' ? 'exact' : 'approximate').legs[0]!,
      weight: 1 / mine.length,
    }));
    if (!(await g.begin(at, { kind: 'legs', legs }))) return;
    setSlip(play); setLocked(lk); setEndsAt(at);
  };

  // the bell: every picked market's first price at or after it
  useEffect(() => {
    if (g.phase !== 'live' || !locked || !endsAt || settled.current || Date.now() < endsAt) return;
    const mine = locked.filter((l) => calls[l.sym]);
    const px = bellPrices(g, mine.map((l) => l.sym), endsAt, bell);
    if (!px) {
      if (Date.now() > endsAt + QUIET_MS) { settled.current = true; g.abandon('Not every line sent a live price at the bell, so your stake is back.'); }
      return;
    }
    settled.current = true;
    const res: Final = {};
    for (const l of mine) res[l.sym] = { p: px[l.sym]!, out: outcomeOf(l, px[l.sym]!) };
    setFinal(res);
    const chosen = slip;
    const counted = mine.filter((l) => res[l.sym]!.out !== 'void');
    const right = counted.filter((l) => res[l.sym]!.out === calls[l.sym]).length;
    const voids = mine.length - counted.length;
    const used = playMode(chosen, counted.length);
    const mult = payFor(chosen, counted.length, right);
    const lines: Line[] = mine.map((l): Line => {
      const { p, out } = res[l.sym]!;
      const c = calls[l.sym]!;
      const mark = out === 'void' ? 'void' : out === c ? '✓' : '✗';
      if (l.kind === 'price') {
        const f = pxSet([l.line, p]);
        return [`${tickerOf(l.sym)} · ${callWord(c)} than ${f(l.line)}`, `${f(p)} ${mark}`];
      }
      return [`${tickerOf(l.sym)} · ${callWord(c)} than a ${movePct(l.line)} move`, `${mvFine(p / l.entry - 1)} ${mark}`];
    });
    lines.push(['Mode', counted.length < 2 ? 'Push (fewer than 2 counted)' : used === chosen ? (used === 'flex' ? 'Flex' : 'Power') : 'Power (a void left fewer than 3)']);
    if (voids) lines.push(['Void', `${voids} (landed on the number)`]);
    lines.push(['Right', `${right} of ${counted.length}`], ['Multiplier', counted.length < 2 ? '1× (stake back)' : fx(mult)]);
    const verdict = counted.length < 2
      ? counted.length === 0 ? 'Every pick hit its number. Stake back.' : 'Only one pick counted. Stake back.'
      : right === counted.length ? `All ${counted.length} right. ${fx(mult)}.`
      : mult > 0 ? `${right} of ${counted.length} right. Flex pays ${fx(mult)}.`
      : `${right} of ${counted.length} right. ${used === 'power' ? 'Power needs every one.' : 'Flex allows one miss.'}`;
    g.end(mult, verdict, lines);
  });

  // each picked line as it stands: over or under its number right now, or at the bell once it's in
  const mine = locked?.filter((l) => calls[l.sym]) ?? [];
  const states = mine.map((l): { p?: number; out: Outcome | null } => {
    const f = final?.[l.sym];
    if (f) return f;
    const m = g.feed.mark(l.sym);
    return m ? { p: m.p, out: outcomeOf(l, m.p) } : { out: null };
  });
  const right = mine.filter((l, i) => states[i]!.out === calls[l.sym]).length;
  const counted = states.filter((x) => x.out && x.out !== 'void').length;
  const nowPays = payFor(slip, counted, right);
  const long = def.secs % 60 ? `${def.secs} s` : lengthLabel(def.secs);
  useStage(g, {
    strip: true, left: final ? 0 : left, good: right, bad: counted - right, danger: !!locked && nowPays === 0 && left !== null && left <= 8,
    big: locked ? `${right}/${mine.length}` : undefined, bigColor: nowPays > 1 ? C.up : nowPays > 0 ? C.ink : C.down,
    note: locked ? `Pays ${fx(nowPays)}, ${Math.ceil(left ?? 0)} s` : undefined,
  });
  useDock(g, g.phase !== 'setup' || !board ? null : (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <Go title={count >= min ? `Lock ${count} picks · ${fx(top)}` : `Pick ${min - count} more`} sub={count >= min ? `${usd(g.stake)} pays ${play === 'flex' ? 'up to ' : ''}${usd(g.stake * top)} · ${long}` : `${long} round`}
          onPress={() => void go()} disabled={count < min || g.busy} color={def.tint} ink={GT.onTint} />
      </TourTarget>
    </>
  ));

  if (!board) {
    const short = live.length < n;
    return (
      <Waiting tint={def.tint}
        text={short ? `Waiting for ${n} live prices…` : 'Reading the markets…'}
        sub={short ? `${live.length} of ${n} so far` : undefined}
        progress={short ? live.length / n : watched.length / n} />
    );
  }

  /* ---------- setup ---------- */
  if (g.phase === 'setup' || !locked) {
    return (
      <View style={{ gap: 10 }}>
        <Row style={{ justifyContent: 'space-between', gap: 10 }}>
          {flexOK ? <ModeToggle mode={play} canFlex={count >= 3} onChange={setMode} tint={def.tint} disabled={g.busy} /> : <Txt v="label" style={{ fontSize: 17 }}>{`Pick ${min} or more`}</Txt>}
          <Pill label="New board" onPress={reroll} disabled={g.busy} />
        </Row>
        <Rungs mode={play} count={count} n={n} min={min} tint={def.tint} />
        <TourTarget id="g-pick">
          <View style={{ gap: 6 }}>
            {board.map((b) => {
              const priced = !!g.feed.mark(b.sym), tk = tickerOf(b.sym), c = calls[b.sym];
              const num = b.kind === 'price' ? fmtPx(g.feed.mark(b.sym)?.p) : `±${movePct(moveLine(b.sym))}`;
              return (
                <LineRow key={b.sym} g={g} sym={b.sym} top={b.kind === 'price' ? tk : `${tk} moves`} num={num} bg={c ? GT.selected : GT.raised}
                  right={
                    <Row style={{ gap: 6 }}>
                      {(['more', 'less'] as const).map((x) => (
                        <Toggle key={x} call={x} label={`${callWord(x)} than ${num} on ${tk}`} on={c === x} tint={def.tint} wide={g.width > 500} disabled={g.busy || !priced} onPress={() => toggle(b.sym, x)} />
                      ))}
                    </Row>
                  } />
              );
            })}
          </View>
        </TourTarget>
      </View>
    );
  }

  /* ---------- live and done ---------- */
  const chart = mine.length > 4 ? undefined : mine.find((l) => l.sym === look) ?? mine[0];
  return (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 8 }}>
        {mine.map((l, i) => {
          const c = calls[l.sym]!, { p, out } = states[i]!;
          const delta = p === undefined ? undefined : p / (l.kind === 'price' ? l.line : l.entry) - 1;
          const color = out === null || out === 'void' ? C.muted : out === c ? C.up : C.down;
          return (
            <LineRow key={l.sym} g={g} sym={l.sym} top={tickerOf(l.sym)} bg={GT.raised} onPress={chart ? () => setLook(l.sym) : undefined}
              sub={`${callWord(c)} than ${l.kind === 'price' ? pxSet([l.line, p ?? l.line])(l.line) : `±${movePct(l.line)}`}`}
              right={
                <Row style={{ gap: 10 }}>
                  <Txt v="label" lines={1} color={color} style={{ fontVariant: ['tabular-nums'] }}>{delta === undefined ? '–' : out === 'void' ? (final ? 'Void' : 'On the line') : mvFine(delta)}</Txt>
                  {/* the verdict on this line: it flips each time the price crosses the number, and once more at the bell, one by one */}
                  <Animated.View key={`${out}${final ? '-bell' : ''}`} entering={FlipInXUp.delay(final ? i * 110 : 0).duration(320)} style={{ width: 40, height: 40, borderRadius: 14, backgroundColor: out === null || out === 'void' ? GT.pill : color, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ ...FONT.bold, fontSize: 20, color: out === null || out === 'void' ? C.muted : GT.onTint }}>{out === null ? '–' : out === 'void' ? '=' : out === c ? '✓' : '✗'}</Text>
                  </Animated.View>
                </Row>
              }
              meter={p === undefined ? undefined : <Meter l={l} p={p} call={c} color={color} />} />
          );
        })}
      </View>
      {chart && endsAt ? <MarketChart g={g} sym={chart.sym} from={endsAt - def.secs * 1000} entry={chart.entry} h={150} label={`${tickerOf(chart.sym)} entry`} /> : null}
    </View>
  );
}

/* ---------- pieces ---------- */
/** One line on the board: logo, ticker, the number, and the controls (or how it stands) on the right. */
function LineRow({ g, sym, top, num, sub, right, meter, bg, onPress }: { g: GameApi; sym: string; top: string; num?: string; sub?: string; right: ReactNode; meter?: ReactNode; bg: string; onPress?: () => void }) {
  const play = usePlay();
  return (
    <Animated.View entering={FadeIn.duration(200)}>
      <Pressable onPress={onPress && (() => { Haptics.selectionAsync().catch(() => {}); play('tap'); onPress(); })} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined} accessibilityLabel={onPress ? `Chart of ${top}` : undefined}
        style={{ minHeight: 54, justifyContent: 'center', backgroundColor: bg, borderRadius: GS.radius.tile, paddingVertical: meter ? 9 : 4, paddingHorizontal: 10, gap: 7 }}>
        <Row style={{ gap: 10 }}>
          <Logo sym={sym} info={g.info} size={32} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt v={num ? 'small' : 'label'} lines={1}>{top}</Txt>
            {num ? <Text numberOfLines={1} style={{ ...FONT.bold, fontSize: 17, letterSpacing: -0.4, color: C.ink, fontVariant: ['tabular-nums'] }}>{num}</Text> : null}
            {sub ? <Txt v="small" lines={1} style={{ fontVariant: ['tabular-nums'] }}>{sub}</Txt> : null}
          </View>
          {right}
        </Row>
        {meter}
      </Pressable>
    </Animated.View>
  );
}

/** More / Less: tap to pick, tap again to clear. More taps high, Less taps low. */
function Toggle({ call, label, on, tint, wide, disabled, onPress }: { call: Call; label: string; on: boolean; tint: string; wide: boolean; disabled?: boolean; onPress: () => void }) {
  const play = usePlay();
  return (
    <Pressable onPress={() => { Haptics.selectionAsync().catch(() => {}); play('tap', { rate: call === 'more' ? 1.2 : 0.85 }); onPress(); }} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: on, disabled: !!disabled }}
      style={({ pressed }) => ({ width: wide ? 92 : 66, height: 44, borderRadius: 15, backgroundColor: on ? tint : pressed ? GT.pillPressed : GT.pill, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.45 : 1, transform: [{ scale: pressed ? 0.92 : 1 }] })}>
      <Animated.View key={on ? 'on' : 'off'} entering={on ? ZoomIn.springify().damping(11).stiffness(260) : undefined}>
        <Text style={{ ...FONT.bold, fontSize: 14, color: on ? GT.onTint : C.ink }}>{call === 'more' ? '▲ More' : '▼ Less'}</Text>
      </Animated.View>
    </Pressable>
  );
}

/** Power / Flex (Flex from 3 picks). */
function ModeToggle({ mode, canFlex, onChange, tint, disabled }: { mode: Mode; canFlex: boolean; onChange: (m: Mode) => void; tint: string; disabled?: boolean }) {
  const play = usePlay();
  const seg = (m: Mode, label: string, sub: string) => {
    const on = mode === m;
    const off = disabled || (m === 'flex' && !canFlex);
    return (
      <Pressable key={m} onPress={() => { Haptics.selectionAsync().catch(() => {}); play('tap'); onChange(m); }} disabled={off} accessibilityRole="button" accessibilityLabel={`${label}: ${sub}`} accessibilityState={{ selected: on, disabled: off }}
        style={({ pressed }) => ({ width: 82, height: 44, borderRadius: 22, backgroundColor: on ? tint : pressed ? GT.pillPressed : 'transparent', alignItems: 'center', justifyContent: 'center', opacity: off && !on ? 0.4 : 1 })}>
        <Text style={{ ...FONT.bold, fontSize: 15, color: on ? GT.onTint : C.ink }}>{label}</Text>
      </Pressable>
    );
  };
  return (
    <View style={{ flexDirection: 'row', gap: 4, padding: 4, backgroundColor: GT.raised, borderRadius: 26 }}>
      {seg('power', 'Power', 'Every pick hits')}
      {seg('flex', 'Flex', canFlex ? 'One miss still pays' : 'From 3 picks')}
    </View>
  );
}

/** What the slip pays: Power's ladder with your count lit, or Flex's two lines for your count. "3/3" is three right of three. */
function Rungs({ mode, count, n, min, tint }: { mode: Mode; count: number; n: number; min: number; tint: string }) {
  const cells = mode === 'flex'
    ? [{ got: count, of: count, x: FLEX[count]!.all, on: true }, { got: count - 1, of: count, x: FLEX[count]!.one, on: true }]
    : Array.from({ length: n - Math.max(2, min) + 1 }, (_, i) => Math.max(2, min) + i).map((k) => ({ got: k, of: k, x: POWER[k]!, on: k === count }));
  return (
    <Row style={{ gap: 6 }}>
      {cells.map((x) => (
        <View key={`${x.got}/${x.of}`} accessible accessibilityLabel={`${x.got} of ${x.of} right pays ${fx(x.x)}`} style={{ flex: 1, height: 40, borderRadius: 14, backgroundColor: '#1A1A21', overflow: 'hidden' }}>
          <Animated.View key={x.on ? 'on' : 'off'} entering={x.on ? ZoomIn.springify().damping(13).stiffness(240) : undefined} style={{ flex: 1, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: x.on ? tint : 'transparent' }}>
            <Text style={{ ...FONT.semi, fontSize: 13, lineHeight: 16, color: x.on ? GT.onTint : C.muted, fontVariant: ['tabular-nums'] }}>{x.got}/{x.of}</Text>
            <Text style={{ ...FONT.bold, fontSize: 15, lineHeight: 18, color: x.on ? GT.onTint : C.ink, fontVariant: ['tabular-nums'] }}>{fx(x.x)}</Text>
          </Animated.View>
        </View>
      ))}
    </Row>
  );
}

/** Less ← the number → More: your half is lit, and the dot glides to where the live price (or move) sits. */
function Meter({ l, p, call, color }: { l: Locked; p: number; call: Call; color: string }) {
  const x = l.kind === 'price'
    ? 0.5 + 0.5 * Math.max(-1, Math.min(1, (p / l.line - 1) / (2 * l.scale)))
    : Math.max(0, Math.min(1, Math.abs(p / l.entry - 1) / (2 * l.line)));
  const at = useSharedValue(x);
  useEffect(() => { at.set(withTiming(x, { duration: 420 })); }, [x, at]);
  const dot = useAnimatedStyle(() => ({ left: `${at.get() * 100}%` as `${number}%` }));
  const end = (c: Call) => <Text style={{ ...FONT.semi, fontSize: 13, color: c === call ? C.ink : C.dim }}>{callWord(c)}</Text>;
  return (
    <Row style={{ gap: 8 }}>
      {end('less')}
      <View style={{ flex: 1, height: 16, justifyContent: 'center' }}>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: GT.track }} />
        <View style={{ position: 'absolute', left: call === 'more' ? '50%' : 0, right: call === 'more' ? 0 : '50%', height: 6, borderRadius: 3, backgroundColor: `${color}55` }} />
        <View style={{ position: 'absolute', left: '50%', marginLeft: -1, top: 1, width: 2, height: 14, borderRadius: 1, backgroundColor: C.muted }} />
        <Animated.View style={[{ position: 'absolute', marginLeft: -7, top: 1, width: 14, height: 14, borderRadius: 7, backgroundColor: color, borderWidth: 2, borderColor: C.bg }, dot]} />
      </View>
      {end('more')}
    </Row>
  );
}
