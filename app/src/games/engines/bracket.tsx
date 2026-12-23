// Bracket (Nov 20): eight rolled markets seeded into quarter-finals, semi-finals and a final, every match decided by
// the % move since the entry at the bell (higher wins; dead level goes to the top market of the match). Before the
// start you call every match: each quarter-final, then each semi-final from your own winners, then the final.
// Clashy Bot fills a random bracket. A call is right if the market you picked really won that match of the real
// bracket; more right calls than Clashy Bot wins 2×, level is a push.
// p: { n?: 8 | 4 = 8 }
import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { FadeInDown, ZoomIn } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { Row, Txt } from '@/ui/kit';
import { Segs } from '@/ui/stage';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { coinOf, poolOf, tickerOf, useLivePool, type PoolKey, type Tick } from '../feed';
import { GT, Go, Logo, MarketTile, Note, Pill, Waiting, captureAt, fmtPx, lengthLabel, readEntries, rollMarkets, useClock, useDock, usePlay, useRoll, useStage, noTrade, type GameApi, type Line, Turn } from '../kit';
import { signedPct } from '../odds';

type Slot = string | null;

/** The rounds' match numbers (0… n−2): the first round's matches, then each later round fed by pairs of the one before. */
function roundsOf(n: number) {
  const rounds: number[][] = [];
  let start = 0;
  for (let c = n / 2; c >= 1; c /= 2) { rounds.push(Array.from({ length: c }, (_, i) => start + i)); start += c; }
  return rounds;
}

export default function Bracket({ g }: { g: GameApi }) {
  const { def } = g;
  const n = Number(def.p?.n) === 4 ? 4 : 8;
  const rounds = useMemo(() => roundsOf(n), [n]);
  const matches = n - 1;
  const live = useLivePool(def.pool as PoolKey[]);
  const [syms, setSyms] = useState<string[] | null>(null);
  const [picks, setPicks] = useState<Slot[]>(() => Array(matches).fill(null));
  const [bot, setBot] = useState<string[] | null>(null);
  const [entries, setEntries] = useState<Record<string, Tick> | null>(null);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [final, setFinal] = useState<Record<string, number> | null>(null);
  const bell = useRef(new Map<string, Tick>());
  const settled = useRef(false);
  const left = useClock(endsAt);
  const play = usePlay();
  /** Whose bracket is up during the round. */
  const [view, setView] = useState<'you' | 'bot'>('you');

  /** Who plays match `s`: two seeded markets in the first round, else the winners of its two feeder matches. */
  const sidesOf = (s: number, syms: string[], winners: Slot[]): [Slot, Slot] => {
    if (s < n / 2) return [syms[2 * s]!, syms[2 * s + 1]!];
    const r = rounds.findIndex((x) => x.includes(s));
    const j = rounds[r]!.indexOf(s);
    const prev = rounds[r - 1]!;
    return [winners[prev[2 * j]!] ?? null, winners[prev[2 * j + 1]!] ?? null];
  };
  /** Every match's winner from the moves (higher wins; level goes to the top market). */
  const resolve = (syms: string[], mv: Record<string, number>) => {
    const w: Slot[] = [];
    for (let s = 0; s < matches; s++) { const [a, b] = sidesOf(s, syms, w); w[s] = a && b ? (mv[b]! > mv[a]! ? b : a) : null; }
    return w;
  };

  useEffect(() => { if (!syms) { const r = rollMarkets(g.feed, live, n); if (r) setSyms(r); } }, [syms, live.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useRoll(useMemo(() => poolOf(def.pool as PoolKey[]), [def.pool]), syms, 900);
  const reroll = () => { setPicks(Array(matches).fill(null)); setSyms(rollMarkets(g.feed, live, n)); };

  const choose = (s: number, sym: string) => {
    if (!syms || g.phase !== 'setup') return;
    if (s === matches - 1) play('full', { vol: 0.6 }); // a champion
    const next = [...picks];
    next[s] = sym;
    // a changed call clears later calls that no longer have that market in the match
    for (let k = n / 2; k < matches; k++) { const [a, b] = sidesOf(k, syms, next); if (next[k] && next[k] !== a && next[k] !== b) next[k] = null; }
    setPicks(next);
  };

  const go = async () => {
    if (!syms || picks.some((p) => !p)) return;
    const e = readEntries(g.feed, syms);
    if (!e.ok) { g.fail(`Waiting for a live ${tickerOf(e.stale)} price.`); return; }
    const end = Date.now() + def.secs * 1000;
    if (!(await g.begin(end, noTrade('An eight-market bracket is a ranking, not one position')))) return;
    // Clashy Bot's bracket: a coin flip for every match, from its own winners
    const b: Slot[] = [];
    for (let s = 0; s < matches; s++) { const [x, y] = sidesOf(s, syms, b); b[s] = Math.random() < 0.5 ? x : y; }
    setBot(b as string[]); setEntries(e.at); setEndsAt(end);
  };

  // the bell: every market's first price at or after it
  useEffect(() => {
    if (!syms || !entries || !bot || !endsAt || settled.current || g.phase !== 'live') return;
    const now = Date.now();
    if (now < endsAt) return;
    if (captureAt(bell.current, g.feed, syms, endsAt)) {
      settled.current = true;
      const mv = Object.fromEntries(syms.map((s) => [s, bell.current.get(s)!.p / entries[s]!.p - 1]));
      setFinal(mv);
      const real = resolve(syms, mv);
      const mine = picks.filter((p, i) => p === real[i]).length;
      const theirs = bot.filter((p, i) => p === real[i]).length;
      const champ = real[matches - 1]!;
      const [fa, fb] = sidesOf(matches - 1, syms, real);
      const lines: Line[] = [
        ['Champion', `${tickerOf(champ)} ${signedPct(mv[champ]!, 3)}`],
        ['Final', `${tickerOf(champ)} beat ${tickerOf(champ === fa ? fb! : fa!)}`],
        ['Your right calls', `${mine} of ${matches}`],
        ["Clashy Bot's right calls", `${theirs} of ${matches}`],
        ...[...syms].sort((a, b) => mv[b]! - mv[a]!).map((s): Line => [tickerOf(s), `${fmtPx(entries[s]!.p)} → ${fmtPx(bell.current.get(s)!.p)} · ${signedPct(mv[s]!, 3)}`]),
      ];
      if (mine === theirs) g.end(1, `${mine} right calls each. Push.`, lines);
      else if (mine > theirs) g.end(2, `${mine} right calls to Clashy Bot's ${theirs}.`, lines);
      else g.end(0, `Clashy Bot called ${theirs} to your ${mine}.`, lines);
    } else if (now > endsAt + 15_000) {
      settled.current = true;
      const miss = syms.find((s) => !bell.current.has(s))!;
      g.abandon(`No live ${tickerOf(miss)} price came in at the bell, so your stake is back.`);
    }
  });

  // the real bracket so far: from the live moves (or the bell's, once settled), and how many calls each side has right
  const mv = !syms || !entries ? null : final ?? Object.fromEntries(syms.map((s) => { const p = g.feed.price(s); return [s, p ? p / entries[s]!.p - 1 : 0]; }));
  const real = syms && mv && Object.values(mv).some((x) => x !== 0) ? resolve(syms, mv) : null; // no price has moved yet: nobody leads
  const right = (calls: Slot[] | null) => (real && calls ? calls.filter((p, i) => p === real[i]).length : 0);
  const mine = right(picks), theirs = right(bot);
  const called = picks.filter(Boolean).length;
  useStage(g, {
    strip: true, left: final ? 0 : left, good: mine, bad: theirs, big: entries ? `${mine}–${theirs}` : undefined, bigColor: mine > theirs ? C.up : mine < theirs ? C.down : C.ink,
    note: left === null ? undefined : `${Math.ceil(left)} s`,
  });
  useDock(g, g.phase !== 'setup' || !syms ? null : (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <Go title={called === matches ? 'Lock in my bracket' : `Call ${matches - called} more`} sub={`${lengthLabel(def.secs)} · beat the bot's bracket for 2×`} color={def.tint} ink={GT.onTint} onPress={() => void go()} disabled={called < matches || g.busy} />
      </TourTarget>
    </>
  ));

  if (!syms) return <Waiting text={`Finding ${n} markets with a live price…`} sub={`${live.length} of ${n} live so far`} progress={live.length / n} tint={def.tint} />;

  if (g.phase === 'setup') {
    // the match to call now: the first one without a winner; the final stays up once the bracket is full
    const at = called === matches ? matches - 1 : picks.indexOf(null);
    return (
      <View style={{ gap: 10 }}>
        <Row style={{ justifyContent: 'space-between', gap: 10 }}>
          <Txt v="label" lines={1} style={{ flex: 1, fontSize: 17 }}>{called === matches ? `${tickerOf(picks[matches - 1]!)} takes it all.` : 'Who climbs more?'}</Txt>
          <Pill label="Roll again" onPress={reroll} />
        </Row>
        <TourTarget id="g-pick">
          <View style={{ gap: 10 }}>
            <Tree g={g} h={220} size={30} rounds={rounds} art={(i, s) => shown(i) || s} sides={(s) => sidesOf(s, syms, picks)} winners={picks} at={at} tint={def.tint} onCall={choose} />
            <Animated.View key={at} entering={FadeInDown.springify().mass(1).damping(15).stiffness(220)} style={{ flexDirection: 'row', gap: 8 }}>
              {sidesOf(at, syms, picks).map((s, k) => (s ? <MarketTile key={s} g={g} of={2} sym={(at < n / 2 && shown(2 * at + k)) || s} selected={picks[at] === s} onPress={() => choose(at, s)} /> : null))}
            </Animated.View>
          </View>
        </TourTarget>
      </View>
    );
  }

  if (!entries || !bot || !mv) return <Note center>Locking in your bracket…</Note>;

  const calls = view === 'you' ? picks : bot;
  return (
    <View style={{ gap: 14 }}>
      <Segs name="Bracket" items={['you', 'bot'] as const} value={view} onChange={(v) => { play('tap'); setView(v); }} label={(v) => (v === 'you' ? 'Your bracket' : "Bot's bracket")} />
      <Tree key={view} g={g} h={390} size={38} rounds={rounds} sides={(s) => sidesOf(s, syms, calls)} winners={calls} real={real} mv={mv} tint={def.tint} />
    </View>
  );
}

/** The bracket as a tree: the markets down both sides, each call one step nearer the middle, the champion on top. Before the
 *  round a tap on a market calls it for its match. During it, a call is green while the real bracket agrees with it. */
function Tree({ g, h, size, rounds, sides, winners, at, art, real, mv, tint, onCall }: {
  g: GameApi; h: number; size: number; rounds: number[][]; sides: (s: number) => [Slot, Slot]; winners: Slot[]; /** the match being called */ at?: number;
  art?: (i: number, s: string) => string; real?: Slot[] | null; mv?: Record<string, number>; tint: string; onCall?: (s: number, sym: string) => void;
}) {
  const w = Math.min(g.width, 560), cols = rounds.length * 2, cw = w / cols, last = rounds.length - 1, mid = h / 2 - 8;
  const top = { x: w / 2, y: mid - Math.max(62, h * 0.2) };
  /** Where a round's i-th market stands: its logo's centre. */
  const spot = (r: number, i: number) => {
    const half = rounds[r]!.length, l = i < half;
    return { x: ((l ? r : cols - 1 - r) + 0.5) * cw, y: (((i % half) + 0.5) / half) * h - 8, l };
  };
  const lines: { d: string; on: boolean; ok: boolean }[] = [], nodes: ReactNode[] = [];
  rounds.forEach((ms, r) => ms.forEach((s, j) => sides(s).forEach((sym, k) => {
    const i = 2 * j + k, p = spot(r, i), won = !!sym && winners[s] === sym, ok = !!real && real[s] === sym;
    const out = p.l ? 1 : -1;
    if (r === last) lines.push({ d: `M${p.x},${p.y - size / 2 - 6} V${top.y} H${top.x - out * (size / 2 + 9)}`, on: won, ok });
    else { const to = spot(r + 1, j); lines.push({ d: `M${p.x + out * (size / 2 + 6)},${p.y} H${p.x + (out * cw) / 2} V${to.y} H${to.x - out * (size / 2 + 6)}`, on: won, ok }); }
    // a market on the outside is judged by its own match; one further in is a call, judged by the match that sent it there
    const from = r ? rounds[r - 1]![i]! : null, good = from === null ? ok : !!real && real[from] === sym;
    const beaten = !mv && !!winners[s] && !won;
    nodes.push(
      <Entrant key={`${r}-${i}`} g={g} x={p.x} y={p.y} size={size} sym={sym} art={sym && r === 0 && art ? art(i, sym) : sym} ring={s === at ? C.ink : from !== null && good ? C.up : undefined}
        faded={beaten || (!!real && !good)} flip={from !== null && !!real} good={good} mv={r === 0 && sym && mv ? mv[sym] : undefined}
        onPress={sym && onCall ? () => onCall(s, sym) : undefined} />,
    );
  })));
  const champ = winners[rounds[last]![0]!] ?? null, crowned = !!real && real[rounds[last]![0]!] === champ;
  return (
    <View style={{ width: w, height: h, alignSelf: 'center' }}>
      <Svg width={w} height={h} style={{ position: 'absolute' }} pointerEvents="none">
        {[...lines].sort((a, b) => Number(a.on) - Number(b.on)).map((x) => <Path key={x.d} d={x.d} fill="none" strokeWidth={x.on ? 3 : 2} strokeLinejoin="round" stroke={!x.on ? GT.pressed : !real ? tint : x.ok ? C.up : `${C.down}66`} />)}
      </Svg>
      {nodes}
      <Entrant g={g} x={top.x} y={top.y} size={size + 8} sym={champ} art={champ} ring={champ ? GT.gold : undefined} faded={!!real && !crowned} flip={!!real} good={crowned} above />
    </View>
  );
}

/** One market in the tree. A call drops in when it's made, and flips when it turns right or wrong. */
function Entrant({ g, x, y, size, sym, art, ring, faded, flip, good, mv, above, onPress }: {
  g: GameApi; x: number; y: number; size: number; sym: Slot; art: Slot; ring?: string; faded?: boolean; flip?: boolean; good?: boolean; mv?: number; above?: boolean; onPress?: () => void;
}) {
  const play = usePlay(), box = size + 11, name = sym ? coinOf(art ?? sym) : '';
  const text = <Text numberOfLines={1} style={{ ...FONT.semi, fontSize: 13, lineHeight: 16, color: C.ink }}>{name}</Text>;
  return (
    <Pressable onPress={onPress && (() => { Haptics.selectionAsync().catch(() => {}); play('tap'); onPress(); })} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={!sym ? 'Not called yet' : onPress ? `Call ${tickerOf(sym)}` : mv !== undefined ? `${tickerOf(sym)} ${signedPct(mv, 3)}` : flip ? `${tickerOf(sym)}, ${good ? 'right' : 'wrong'} so far` : tickerOf(sym)}
      style={({ pressed }) => ({ position: 'absolute', left: x - 34, top: y - box / 2 - (above ? 16 : 0), width: 68, alignItems: 'center', transform: [{ scale: pressed ? 0.92 : 1 }] })}>
      <Turn key={`${sym}-${flip ? good : ''}`} on={!!sym && !!flip}><Animated.View entering={!sym || flip ? undefined : ZoomIn.springify().mass(1).damping(12).stiffness(240)} style={{ alignItems: 'center' }}>
        <View style={{ alignItems: 'center', opacity: faded ? 0.4 : 1 }}>
          {above ? text : null}
          <View style={{ width: box, height: box, borderRadius: box / 2, borderWidth: 2.5, borderStyle: sym ? 'solid' : 'dashed', borderColor: sym ? ring ?? 'transparent' : GT.pillPressed, backgroundColor: sym ? undefined : C.bg, alignItems: 'center', justifyContent: 'center' }}>
            {art ? <Logo sym={art} info={g.info} size={size} /> : null}
          </View>
          {above ? null : text}
        </View>
        {mv === undefined ? null : <Text numberOfLines={1} style={{ ...FONT.semi, fontSize: 13, lineHeight: 16, color: mv >= 0 ? C.up : C.down, fontVariant: ['tabular-nums'] }}>{signedPct(mv, 3)}</Text>}
      </Animated.View></Turn>
    </Pressable>
  );
}
