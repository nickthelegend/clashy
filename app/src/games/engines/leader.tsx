import { paired } from '../kit/perp-plan';
// Leader (Nov 20): `n` rolled markets and their moves over the last five minutes of the feed, which name the LEADER
// (best) and the LAGGARD (worst). Call CHASE (the leader beats the laggard again over the round) or FADE (the laggard
// beats the leader over the round); Clashy Bot takes the other side. At the bell the two moves since the entry decide
// it: 2× for the right call, level is a push. The look back starts from the venue's real 1-minute candles, so a round can
// start at once; if they don't load it waits until the feed itself has two minutes.
// p: { n?: number = 5 }
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import Animated, { LinearTransition, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { Row, Txt } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { nameOf, tickerOf, useLivePool, type Feed, type PoolKey, type Tick } from '../feed';
import { Choice, GS, GT, Logo, MarketChart, Note, Pill, Tag, Waiting, candleSyms, captureAt, fmtSecs, lengthLabel, readEntries, rollMarkets, useClock, useDock, useGameCandles, useStage, type GCandle, type GameApi, type Line } from '../kit';
import { signedPct } from '../odds';

type Call = 'chase' | 'fade';
const WINDOW = 5 * 60_000;
const NEED = 2 * 60_000;

/** A market's move over the last five minutes (or as much of them as the feed has). */
function lookback(feed: Feed, sym: string, now: number, past?: GCandle[]) {
  const m = feed.mark(sym);
  if (!m) return null;
  const h = feed.since(sym, now - WINDOW)[0];
  // the feed only knows what it has seen since the page opened: the venue's own 1-minute candles fill in the rest
  const k = past?.find((x) => x.t >= now - WINDOW);
  const from = k && (!h || k.t < h.t) ? { t: k.t, p: k.o } : h;
  return from ? { span: Math.min(WINDOW, now - from.t), mv: m.p / from.p - 1 } : null;
}
const minutes = (ms: number) => `${Math.max(1, Math.floor(ms / 60_000))} min`;

export default function Leader({ g }: { g: GameApi }) {
  const { def } = g;
  const n = Math.max(2, Math.min(8, Math.round(Number(def.p?.n ?? 5))));
  const live = useLivePool(def.pool as PoolKey[]);
  const [syms, setSyms] = useState<string[] | null>(null);
  const [call, setCall] = useState<Call | null>(null);
  const [pair, setPair] = useState<{ lead: string; lag: string; leadPre: number; lagPre: number; span: number } | null>(null);
  const [entries, setEntries] = useState<Record<string, Tick> | null>(null);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [final, setFinal] = useState<{ a: number; b: number } | null>(null);
  const shownPair = useRef<string>('');
  const bell = useRef(new Map<string, Tick>());
  const settled = useRef(false);
  const left = useClock(endsAt);

  const [cand, setCand] = useState<string[] | null>(null);
  const [bank, setBank] = useState<Record<string, GCandle[]>>({});
  const past = useGameCandles(cand, '1m', 30);
  useEffect(() => { if (!cand && live.length >= n) setCand(candleSyms(live, n + 2)); }, [cand, live.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (past.data) setBank((b) => ({ ...b, ...past.data })); }, [past.data]);

  const now = Date.now();
  const spans = live.map((s) => ({ s, span: lookback(g.feed, s, now, bank[s])?.span ?? 0 }));
  const ready = spans.filter((x) => x.span >= NEED).map((x) => x.s);
  useEffect(() => { if (!syms && ready.length >= n) setSyms(rollMarkets(g.feed, ready, n)); }, [syms, ready.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const reroll = () => { setSyms(rollMarkets(g.feed, ready, n)); setCand(candleSyms(live, n + 2)); };

  /** The ranking over the window right now: leader first, laggard last. */
  const rank = (at: number) => {
    if (!syms) return null;
    const rows = syms.map((s) => ({ s, lb: lookback(g.feed, s, at, bank[s]) })).filter((x) => x.lb) as { s: string; lb: { span: number; mv: number } }[];
    if (rows.length < 2) return null;
    rows.sort((a, b) => b.lb.mv - a.lb.mv);
    return rows;
  };

  const go = async (c: Call) => {
    const rows = rank(Date.now());
    if (!rows) return;
    const lead = rows[0]!, lag = rows[rows.length - 1]!;
    if (lead.lb.mv === lag.lb.mv) { g.fail('Leader and laggard are dead level right now. Roll again.'); return; }
    if (`${lead.s}/${lag.s}` !== shownPair.current) { g.fail('The leader or laggard just changed. Take another look.'); return; }
    const e = readEntries(g.feed, [lead.s, lag.s]);
    if (!e.ok) { g.fail(`Waiting for a live ${tickerOf(e.stale)} price.`); return; }
    // the rest are context only: their entries are read now too, where they have a live price
    const all: Record<string, Tick> = { ...e.at };
    for (const s of syms!) { const m = g.feed.mark(s); if (!all[s] && m && g.feed.fresh(s)) all[s] = { t: m.t, p: m.p }; }
    const end = Date.now() + def.secs * 1000;
    if (!(await g.begin(end, paired([c === 'chase' ? lead.s : lag.s], [c === 'chase' ? lag.s : lead.s], 'exact')))) return;
    setCall(c); setEntries(all); setEndsAt(end);
    setPair({ lead: lead.s, lag: lag.s, leadPre: lead.lb.mv, lagPre: lag.lb.mv, span: Math.min(lead.lb.span, lag.lb.span) });
  };

  // the bell: both moves since the entry, on the first live prices at or after it
  useEffect(() => {
    if (!pair || !call || !entries || !endsAt || settled.current || g.phase !== 'live') return;
    const t = Date.now();
    if (t < endsAt) return;
    const two = [pair.lead, pair.lag];
    if (captureAt(bell.current, g.feed, two, endsAt)) {
      settled.current = true;
      const a = bell.current.get(pair.lead)!.p / entries[pair.lead]!.p - 1;
      const b = bell.current.get(pair.lag)!.p / entries[pair.lag]!.p - 1;
      setFinal({ a, b });
      const L = tickerOf(pair.lead), G = tickerOf(pair.lag);
      const lines: Line[] = [
        [`Leader (last ${minutes(pair.span)})`, `${L} ${signedPct(pair.leadPre, 2)}`],
        [`Laggard (last ${minutes(pair.span)})`, `${G} ${signedPct(pair.lagPre, 2)}`],
        ['Your call', call === 'chase' ? 'Chase' : 'Fade'],
        ['Clashy Bot', call === 'chase' ? 'Fade' : 'Chase'],
        [`${L} since entry`, signedPct(a, 3)],
        [`${G} since entry`, signedPct(b, 3)],
      ];
      if (a === b) { g.end(1, `${L} and ${G} moved the same. Push.`, lines); return; }
      const chaseWon = a > b;
      const verdict = chaseWon ? `${L} kept leading ${G}.` : `${G} beat ${L}.`;
      g.end(chaseWon === (call === 'chase') ? 2 : 0, `${verdict} ${chaseWon === (call === 'chase') ? 'You called it.' : 'Clashy Bot takes it.'}`, lines);
    } else if (t > endsAt + 15_000) {
      settled.current = true;
      const miss = two.find((s) => !bell.current.has(s))!;
      g.abandon(`No live ${tickerOf(miss)} price came in at the bell, so your stake is back.`);
    }
  });

  // the board before the round: the ranking right now, and the pair the call is about
  const rows = g.phase === 'setup' ? rank(now) : null;
  const top = rows?.[0], bottom = rows?.[rows.length - 1];
  const flat = !!top && !!bottom && top.lb.mv === bottom.lb.mv;
  if (top && bottom) shownPair.current = `${top.s}/${bottom.s}`;
  // the round: both moves since the entry (at the bell's prices once they are in)
  const mvOf = (s: string) => { const p = g.feed.price(s), e = entries?.[s]; return p && e ? p / e.p - 1 : 0; };
  const a = final?.a ?? (pair ? mvOf(pair.lead) : 0), b = final?.b ?? (pair ? mvOf(pair.lag) : 0);
  const chase = call === 'chase';
  useStage(g, {
    strip: true, left: final ? 0 : left, lead: call && pair ? (chase ? a - b : b - a) * 100 : undefined,
    you: call ? (chase ? 'Chase' : 'Fade') : undefined, rival: call ? (chase ? 'Fade' : 'Chase') : undefined,
  });
  useDock(g, !top || !bottom ? null : (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <Row style={{ gap: 12 }}>
          <Choice title="Chase" sub={`${tickerOf(top.s)} beats ${tickerOf(bottom.s)}`} color={def.tint} onPress={() => void go('chase')} disabled={flat || g.busy} h={88} />
          <Choice title="Fade" sub={`${tickerOf(bottom.s)} beats ${tickerOf(top.s)}`} color={C.ink} onPress={() => void go('fade')} disabled={flat || g.busy} h={88} />
        </Row>
      </TourTarget>
    </>
  ));

  if (g.phase === 'setup') {
    if (!syms) {
      const best = spans.map((x) => x.span).sort((x, y) => y - x)[n - 1] ?? 0;
      return (
        <Waiting text={live.length < n ? 'Finding markets with a live price…' : 'Gathering the last few minutes…'}
          sub={live.length < n ? `${live.length} of ${n} live so far` : past.error ? `${fmtSecs(best / 1000)} of ${fmtSecs(NEED / 1000)}` : ''} progress={past.error ? best / NEED : undefined} tint={def.tint} />
      );
    }
    if (!rows) return <Waiting text="Reading the last few minutes…" tint={def.tint} />;
    const span = Math.min(...rows.map((x) => x.lb.span)), most = Math.max(...rows.map((x) => Math.abs(x.lb.mv)));
    return (
      <View style={{ gap: 10 }}>
        <Row style={{ justifyContent: 'space-between', gap: 10 }}>
          <Txt v="label" style={{ fontSize: 17 }}>Last {minutes(span)}</Txt>
          <Pill label="Roll again" onPress={reroll} />
        </Row>
        <TourTarget id="g-pick">
          <View style={{ gap: 6 }}>
            {rows.map((x, i) => (
              <RankRow key={x.s} g={g} sym={x.s} mv={x.lb.mv} share={most ? Math.abs(x.lb.mv) / most : 0} rank={i + 1}
                role={i === 0 ? <Tag text="Leader" color={def.tint} /> : i === rows.length - 1 ? <Tag text="Laggard" color={C.ink} /> : undefined} />
            ))}
          </View>
        </TourTarget>
        <Note center>{flat ? 'All level. Roll again or wait.' : `${lengthLabel(def.secs)} · right wins 2×`}</Note>
      </View>
    );
  }

  if (!pair || !call || !entries) return <Note center>Locking in your call…</Note>;

  const mine = chase ? pair.lead : pair.lag;
  const duel = a >= b ? [pair.lead, pair.lag] : [pair.lag, pair.lead];
  const others = (syms ?? []).filter((s) => s !== pair.lead && s !== pair.lag && entries[s]);
  return (
    <View style={{ gap: 12 }}>
      {/* the two that count: whoever is ahead stands on the left, and they swap when the lead does */}
      <Row style={{ gap: 8 }}>
        {duel.map((s, i) => <DuelCard key={s} g={g} sym={s} mv={s === pair.lead ? a : b} role={s === pair.lead ? 'Leader' : 'Laggard'} rank={a === b ? 0 : i + 1} you={s === mine} />)}
      </Row>
      <MarketChart g={g} sym={mine} from={endsAt ? endsAt - def.secs * 1000 : undefined} entry={entries[mine]!.p} h={156} label={`${tickerOf(mine)} entry`} />
      {others.length ? (
        <Row style={{ gap: 8 }}>
          {others.map((s) => { const p = g.feed.price(s), m = p ? p / entries[s]!.p - 1 : 0; return <Bystander key={s} g={g} sym={s} mv={m} />; })}
        </Row>
      ) : null}
    </View>
  );
}

const SLIDE = LinearTransition.springify().mass(1).damping(22).stiffness(180);

/** A market in the ranking: the longer the bar behind it, the bigger its move; it slides when it's overtaken. */
function RankRow({ g, sym, mv, share, rank, role }: { g: GameApi; sym: string; mv: number; share: number; rank: number; role?: ReactNode }) {
  const color = mv >= 0 ? C.up : C.down, len = useSharedValue(0);
  useEffect(() => { len.set(withTiming(share, { duration: 420 })); }, [share, len]);
  const bar = useAnimatedStyle(() => ({ width: `${len.get() * 100}%` as `${number}%` }));
  return (
    <Animated.View layout={SLIDE} accessible accessibilityLabel={`${rank}, ${nameOf(g.info, sym)}, ${signedPct(mv, 2)}`}
      style={{ height: 45, borderRadius: GS.radius.stat, backgroundColor: GT.raised, overflow: 'hidden', flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12 }}>
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: `${color}26` }, bar]} />
      <Text style={{ ...FONT.bold, fontSize: 13, width: 20, color: rank === 1 ? GT.gold : C.muted }}>#{rank}</Text>
      <Logo sym={sym} info={g.info} size={30} />
      <Txt v="label" lines={1}>{tickerOf(sym)}</Txt>
      {role}
      <Txt v="label" color={color} style={{ marginLeft: 'auto', fontVariant: ['tabular-nums'] }}>{signedPct(mv, 2)}</Txt>
    </Animated.View>
  );
}

/** A market in the lineup that this call isn't about. */
function Bystander({ g, sym, mv }: { g: GameApi; sym: string; mv: number }) {
  return (
    <View accessible accessibilityLabel={`${nameOf(g.info, sym)}, ${signedPct(mv, 2)}`}
      style={{ flex: 1, minWidth: 0, height: 52, borderRadius: GS.radius.stat, backgroundColor: GT.raised, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 6 }}>
      <Logo sym={sym} info={g.info} size={24} />
      <View style={{ minWidth: 0 }}>
        <Text numberOfLines={1} style={{ ...FONT.bold, fontSize: 13, color: C.ink }}>{tickerOf(sym)}</Text>
        <Text numberOfLines={1} style={{ ...FONT.semi, fontSize: 13, color: mv >= 0 ? C.up : C.down, fontVariant: ['tabular-nums'] }}>{signedPct(mv, 2)}</Text>
      </View>
    </View>
  );
}

/** One of the two markets the call is about. */
function DuelCard({ g, sym, mv, role, rank, you }: { g: GameApi; sym: string; mv: number; role: string; /** 0: level */ rank: number; you: boolean }) {
  return (
    <Animated.View layout={SLIDE} accessible accessibilityLabel={`${you ? 'Yours' : "Clashy Bot's"}, ${nameOf(g.info, sym)}, the ${role.toLowerCase()}, ${signedPct(mv, 3)}`}
      style={{ flex: 1, minWidth: 0, height: 150, borderRadius: GS.radius.card, alignItems: 'center', justifyContent: 'center', gap: 5, backgroundColor: you ? GT.selected : GT.raised, borderWidth: 2, borderColor: you ? C.brand : 'transparent' }}>
      {rank ? <Text style={{ position: 'absolute', left: 12, top: 9, ...FONT.bold, fontSize: 15, color: rank === 1 ? GT.gold : C.muted }}>#{rank}</Text> : null}
      <View style={{ position: 'absolute', right: 9, top: 9 }}><Tag text={you ? 'YOU' : 'BOT'} color={you ? C.brand : C.opp} /></View>
      <Logo sym={sym} info={g.info} size={48} />
      <Txt v="small" lines={1}><Text style={{ ...FONT.semi, color: C.ink }}>{tickerOf(sym)}</Text> {role.toLowerCase()}</Txt>
      <Txt v="title" lines={1} color={mv >= 0 ? C.up : C.down} style={{ fontSize: 26, lineHeight: 30, fontVariant: ['tabular-nums'] }}>{signedPct(mv, 3)}</Txt>
    </Animated.View>
  );
}
