// Podium (Nov 20): n markets (3 to 5) are rolled; put them in finishing order (tap 1st, 2nd, 3rd…; tap again to
// clear). At the bell they finish by their move since the start, and the best line of the payout table you hit pays.
// The table is shown before you play; on a random order it pays back at most your stake on average (checked below).
// A dead heat that changes the payout has no fair finish, so it refunds.
// p: { n: 3 | 4 | 5 = 3 }
import { useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import Animated, { FadeIn, FadeInUp, LinearTransition, ZoomIn } from 'react-native-reanimated';
import { Row, Txt } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { tickerOf, useLivePool } from '../feed';
import { GT, Go, Logo, MarketChart, MarketTile, Note, Panel, Pill, bellPrices, clampInt, fmtPx, lengthLabel, poolList, rollable, useClock, useDock, useRoll, useStage, noTrade, type GameApi, type Line } from '../kit';
import { sample, signedPct } from '../odds';

/** A line of the payout table: the first `k` places in your exact order pay `x` × the stake. */
type Tier = { k: number; x: number; label: string };
const TABLES: Record<number, Tier[]> = {
  3: [{ k: 3, x: 5, label: 'All 3 in order' }, { k: 1, x: 1, label: 'Right winner' }],
  4: [{ k: 4, x: 20, label: 'All 4 in order' }, { k: 2, x: 3, label: 'Top two in order' }, { k: 1, x: 0.25, label: 'Right winner' }],
  5: [{ k: 5, x: 100, label: 'All 5 in order' }, { k: 3, x: 6, label: 'Top three in order' }, { k: 1, x: 0.5, label: 'Right winner' }],
};
/** The best line a call hits. `call` and `finish` are market indexes, first place first. */
function lineHit(n: number, call: number[], finish: number[]): Tier | null {
  for (const t of TABLES[n]!) if (call.slice(0, t.k).every((x, i) => x === finish[i])) return t;
  return null;
}
function perms(a: number[]): number[][] {
  if (a.length <= 1) return [a];
  return a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p]));
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
/** The average multiplier when the finish is random: every one of the n! orders is equally likely. */
function evOf(n: number) {
  const all = perms(range(n));
  return all.reduce((s, f) => s + (lineHit(n, range(n), f)?.x ?? 0), 0) / all.length;
}
// Enumerated over every order: n=3 (5 + 1) / 6 = 1.000 · n=4 (20 + 3 + 4 × 0.25) / 24 = 1.000 ·
// n=5 (100 + 6 + 22 × 0.5) / 120 = 0.975. Dev builds check it on load: no table may pay over 1 on a random order.
if (__DEV__) for (const n of [3, 4, 5]) if (evOf(n) > 1 + 1e-9) console.error(`Podium: the n=${n} table pays ${evOf(n).toFixed(4)}× on a random order (over 1).`);

const ORD = ['1st', '2nd', '3rd', '4th', '5th'];
/** 5×, 0.25×, 100× (the table's own numbers, no padding). */
const fx = (x: number) => `${x}×`;
const MEDAL = ['#FFD66B', '#D9DEE6', '#E0A472', C.muted, C.muted];
/** How tall each step of the podium is. */
const STEP = [44, 36, 29, 24, 24];

export default function Podium({ g }: { g: GameApi }) {
  const { def } = g;
  const n = clampInt(def.p?.n, 3, 5, 3);
  const table = TABLES[n]!;
  const live = useLivePool(def.pool);
  const [syms, setSyms] = useState<string[] | null>(null);
  /** order[r] = the market you put in place r. */
  const [order, setOrder] = useState<(string | null)[]>(() => range(n).map(() => null));
  const [entries, setEntries] = useState<Record<string, number> | null>(null);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [final, setFinal] = useState<{ px: Record<string, number>; finish: number[] } | null>(null);
  const left = useClock(endsAt);
  const settled = useRef(false);
  const bell = useRef<Record<string, number>>({});

  useEffect(() => { if (!syms && live.length >= n) setSyms(sample(rollable(g, live, n), n)); }, [syms, live.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useRoll(useMemo(() => poolList(def.pool), [def.pool]), syms, 850);

  const reroll = () => { setOrder(range(n).map(() => null)); setSyms(sample(rollable(g, live, n), n)); };
  const tap = (s: string) => setOrder((o) => {
    const at = o.indexOf(s);
    if (at >= 0) return o.map((x, i) => (i === at ? null : x));
    const free = o.indexOf(null);
    return free < 0 ? o : o.map((x, i) => (i === free ? s : x));
  });
  const full = order.every(Boolean);

  const go = async () => {
    if (!syms || !full) return;
    const stale = syms.find((s) => !g.feed.fresh(s));
    if (stale) { g.fail(`Waiting for a live ${tickerOf(stale)} price.`); return; }
    const e: Record<string, number> = {};
    for (const s of syms) e[s] = g.feed.mark(s)!.p;
    const end = Date.now() + def.secs * 1000;
    if (!(await g.begin(end, noTrade('Ranking three markets has no single on-chain position')))) return;
    setEntries(e); setEndsAt(end);
  };

  // the bell: every market's first live price at or after it
  useEffect(() => {
    if (!syms || !entries || !endsAt || settled.current || g.phase !== 'live') return;
    if (Date.now() < endsAt) return;
    const px = bellPrices(g, syms, endsAt, bell);
    if (!px) {
      if (Date.now() > endsAt + 15_000) {
        settled.current = true;
        g.abandon('Not every market sent a live price at the bell, so your stake is back.');
      }
      return;
    }
    settled.current = true;
    const moves = syms.map((s) => px[s]! / entries[s]! - 1);
    const call = order.map((s) => syms.indexOf(s!));
    // every finish the moves allow (a dead heat could go either way); they must all pay the same
    const finishes = perms(range(n)).filter((f) => f.every((x, j) => j === 0 || moves[f[j - 1]!]! >= moves[x]!));
    const pays = finishes.map((f) => lineHit(n, call, f)?.x ?? 0);
    const finish = finishes[0]!;
    setFinal({ px, finish });
    if (pays.some((x) => x !== pays[0])) {
      g.abandon('Two markets finished dead level where it mattered, so there is no fair order. Your stake is back.');
      return;
    }
    const hit = lineHit(n, call, finish);
    const winner = tickerOf(syms[finish[0]!]!);
    const lines: Line[] = [
      ...finish.map((i, r): Line => [`${ORD[r]} ${tickerOf(syms[i]!)}`, `${signedPct(moves[i]!, 3)} · ${fmtPx(entries[syms[i]!])} → ${fmtPx(px[syms[i]!])}`]),
      ['Your order', order.map((s) => tickerOf(s!)).join(' · ')],
      ['Line hit', hit ? `${hit.label}, ${fx(hit.x)}` : 'None'],
    ];
    const verdict = !hit ? `${winner} won it. Not your pick for 1st.`
      : hit.k === n ? `Called the whole podium. ${fx(hit.x)}.`
      : hit.k > 1 ? `${hit.label}. ${fx(hit.x)}.`
      : hit.x >= 1 ? `${winner} won, as you said. Stake back.`
      : `${winner} won, as you said. ${fx(hit.x)} back.`;
    g.end(hit?.x ?? 0, verdict, lines);
  });

  // the standings, best move first, and the line of the table your order hits as they stand
  const priceOf = (s: string) => (final ? final.px[s] : g.feed.mark(s)?.p);
  const moveOf = (s: string) => { const p = priceOf(s), e = entries?.[s]; return p && e ? p / e - 1 : 0; };
  const standing = !syms ? [] : final ? final.finish.map((i) => syms[i]!) : [...syms].sort((a, b) => moveOf(b) - moveOf(a));
  const moved = standing.some((s) => moveOf(s) !== 0); // until the first price moves there is no order to judge
  const now = syms && moved ? lineHit(n, order.map((s) => syms.indexOf(s!)), standing.map((s) => syms.indexOf(s))) : null;
  // the arena counts it in steps: the whole order, a win, the stake back, a part of it, nothing
  const step = !moved ? 0 : !now ? -2 : now.x < 1 ? -1 : now.x === 1 ? 0 : now.k === n ? 2 : 1;
  useStage(g, {
    strip: true, left: final ? 0 : left, good: Math.max(0, step), bad: Math.max(0, -step), danger: step === -2 && left !== null && left <= 8,
    big: moved ? fx(now?.x ?? 0) : undefined, bigColor: step > 0 ? C.up : step < 0 ? C.down : C.ink, note: moved && left !== null ? `${Math.ceil(left)} s` : undefined,
  });
  useDock(g, g.phase !== 'setup' || !syms ? null : (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <Go title={full ? 'Lock the order' : `Place ${order.filter((s) => !s).length} more`} sub={`${lengthLabel(def.secs)} race`} onPress={() => void go()} disabled={!full || g.busy} color={def.tint} ink={GT.onTint} />
      </TourTarget>
    </>
  ));

  if (!syms) {
    return <Panel><Note center>{live.length ? `Finding ${n} markets with a live price…` : 'Loading live prices…'}</Note></Panel>;
  }

  if (g.phase === 'setup') {
    return (
      <View style={{ gap: 8 }}>
        <Row style={{ justifyContent: 'space-between', gap: 10 }}>
          <Txt v="label" style={{ fontSize: 17 }}>{full ? 'Order set.' : `Who comes ${ORD[order.indexOf(null)]}?`}</Txt>
          <Pill label="Roll again" onPress={reroll} />
        </Row>
        <TourTarget id="g-pick">
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {syms.map((s, i) => {
                const r = order.indexOf(s);
                return <MarketTile key={s} g={g} of={n} sym={shown(i) || s} selected={r >= 0} onPress={() => tap(s)} mark={r >= 0 ? <Medal r={r} /> : null} />;
              })}
            </View>
            <Row style={{ gap: 6, alignItems: 'flex-end' }}>
              {order.map((s, r) => <Step key={r} g={g} r={r} sym={s} next={r === order.indexOf(null)} />)}
            </Row>
          </View>
        </TourTarget>
        <Pays table={table} n={n} tint={def.tint} />
      </View>
    );
  }

  const first = order[0]!;
  return (
    <View style={{ gap: 10 }}>
      <Pays table={table} n={n} tint={def.tint} now={now} />
      <View style={{ gap: 8 }}>
        {standing.map((s, r) => {
          const mv = moveOf(s);
          const mine = order.indexOf(s);
          const hit = moved && mine === r;
          return (
            <Animated.View key={s} layout={LinearTransition.springify().mass(1).damping(22).stiffness(180)} entering={FadeIn.duration(200)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10, height: 58, backgroundColor: hit ? GT.selected : GT.raised, borderRadius: 20, paddingHorizontal: 10 }}>
              <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: MEDAL[r], alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ ...FONT.bold, fontSize: 13, color: GT.onTint }}>{ORD[r]}</Text>
              </View>
              <Logo sym={s} info={g.info} size={34} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Txt v="label" lines={1}>{tickerOf(s)}</Txt>
                <Txt v="small" lines={1} color={hit ? def.tint : C.muted}>You said {ORD[mine]}</Txt>
              </View>
              <Txt v="label" color={mv >= 0 ? C.up : C.down} style={{ fontVariant: ['tabular-nums'] }}>{signedPct(mv, 3)}</Txt>
              <View style={{ width: 26, alignItems: 'center' }}>
                {hit ? (
                  <Animated.View entering={ZoomIn.springify().mass(1).damping(10).stiffness(260)} style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: def.tint, alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ ...FONT.bold, fontSize: 15, color: GT.onTint }}>✓</Text>
                  </Animated.View>
                ) : null}
              </View>
            </Animated.View>
          );
        })}
      </View>
      {/* every line of the table needs the winner right, so its chart is the one to watch */}
      {entries && endsAt && n < 5 ? <MarketChart g={g} sym={first} from={endsAt - def.secs * 1000} entry={entries[first]} h={n === 3 ? 170 : 130} label={`${tickerOf(first)} entry`} /> : null}
    </View>
  );
}

function Medal({ r }: { r: number }) {
  return (
    <Animated.View entering={ZoomIn.springify().mass(1).damping(10).stiffness(260)} style={{ minWidth: 30, height: 22, paddingHorizontal: 6, borderRadius: 11, backgroundColor: MEDAL[r], alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ ...FONT.bold, fontSize: 13, color: GT.onTint }}>{ORD[r]}</Text>
    </Animated.View>
  );
}

/** One step of the podium: the market you put there drops onto it. */
function Step({ g, r, sym, next }: { g: GameApi; r: number; sym: string | null; next: boolean }) {
  return (
    <View accessible accessibilityLabel={`${ORD[r]}: ${sym ? tickerOf(sym) : 'empty'}`} style={{ flex: 1, height: 82, justifyContent: 'flex-end', alignItems: 'center', gap: 4 }}>
      {sym ? <Animated.View key={sym} entering={FadeInUp.springify().mass(1).damping(10).stiffness(220)}><Logo sym={sym} info={g.info} size={34} /></Animated.View>
        : <View style={{ width: 34, height: 34, borderRadius: 17, borderWidth: 2, borderStyle: 'dashed', borderColor: next ? MEDAL[r] : GT.pill }} />}
      <View style={{ alignSelf: 'stretch', height: STEP[r], borderTopLeftRadius: 10, borderTopRightRadius: 10, backgroundColor: sym || next ? MEDAL[r] : GT.pill, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ ...FONT.bold, fontSize: 13, color: sym || next ? GT.onTint : C.muted }}>{ORD[r]}</Text>
      </View>
    </View>
  );
}

/** What each line pays. During the round the one your order hits as it stands is lit. */
function Pays({ table, n, tint, now }: { table: Tier[]; n: number; tint: string; now?: Tier | null }) {
  return (
    <Row style={{ gap: 6 }}>
      {table.map((t) => {
        const on = t === now;
        return (
          <View key={t.k} accessible accessibilityLabel={`${t.label} pays ${fx(t.x)}${t.x === 1 ? ', stake back' : ''}`} style={{ flex: 1, height: 42, borderRadius: 14, backgroundColor: '#1A1A21', overflow: 'hidden' }}>
            <Animated.View key={on ? 'on' : 'off'} entering={on ? ZoomIn.springify().mass(1).damping(13).stiffness(240) : undefined} style={{ flex: 1, borderRadius: 14, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? tint : 'transparent' }}>
              <Text style={{ ...FONT.semi, fontSize: 14, color: on ? GT.onTint : C.muted }}>{t.k === n ? `All ${n}` : t.k > 1 ? `Top ${t.k}` : 'Winner'}</Text>
              <Text style={{ ...FONT.bold, fontSize: 16, color: on ? GT.onTint : C.ink, fontVariant: ['tabular-nums'] }}>{fx(t.x)}</Text>
            </Animated.View>
          </View>
        );
      })}
    </Row>
  );
}
