// Category War (Long Tail edition, Dec 12): CoinGecko's own categories as narratives. Each one is a basket of its
// biggest coins by market cap. You back a narrative, Clashy Bot backs another, and after five minutes the basket that
// moved more (market-cap weighted, from each coin's CoinGecko quote at entry to its first quote after the bell) wins.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, View } from 'react-native';
import { getNarratives, type Narrative } from '@/data/coingecko';
import { GeckoCredit } from '@/ui/gecko-credit';
import { ErrorLine, Row, Txt } from '@/ui/kit';
import { TourTarget } from '@/tour';
import { C, FONT } from '@/ui/tokens';
import { BotSays, Clock, GS, GT, Go, Note, Panel, Sides, fmtPctUnits, fmtPx, noTrade, type GameApi } from '../kit';
import { BELL_GRACE_MS, ENTRY_FRESH_MS, basketMove, settleNarrative, type BasketLeg } from '../long-tail-rules';
import { pick, sample } from '../odds';

const LINEUP = 4;
const pct = (f: number) => fmtPctUnits(f * 100, Math.abs(f) < 0.001 ? 3 : 2);
type Side = { id: string; label: string; legs: BasketLeg[] };

/** Polls the narratives every 15 s while `on`; keeps the last good answer when a read fails. */
function useNarratives(on: boolean) {
  const [state, set] = useState<{ data?: Awaited<ReturnType<typeof getNarratives>>; error?: string }>({});
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const run = () => getNarratives().then((data) => { if (alive) set({ data }); })
      .catch((e) => { if (alive) set((p) => ({ data: p.data, error: (e as Error).message })); })
      .finally(() => { if (alive) timer = setTimeout(run, 15_000); });
    void run();
    return () => { alive = false; clearTimeout(timer); };
  }, [on, attempt]);
  return { ...state, retry: () => retry((n) => n + 1) };
}

/** The coins with a fresh quote, re-weighted by their market-cap weight. */
function entryLegs(n: Narrative, now: number): BasketLeg[] {
  return n.coins.flatMap((c) => (c.quote && now - c.quote.t <= ENTRY_FRESH_MS ? [{ id: c.id, weight: c.weight, p0: c.quote.p, t0: c.quote.t }] : []));
}

export default function NarrativeWar({ g }: { g: GameApi }) {
  const { def } = g;
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const feed = useNarratives(g.phase !== 'done');
  const all = feed.data?.narratives ?? [];
  const [lineupIds, setLineupIds] = useState<string[] | null>(null);
  const [mine, setMine] = useState<string | null>(null);
  const [you, setYou] = useState<Side | null>(null);
  const [bot, setBot] = useState<Side | null>(null);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const settled = useRef(false);

  const roll = () => { if (all.length >= 2) { setLineupIds(sample(all.map((n) => n.id), Math.min(LINEUP, all.length))); setMine(null); } };
  useEffect(() => { if (!lineupIds && all.length >= 2) roll(); }, [all.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const lineup = useMemo(() => (lineupIds ?? []).flatMap((id) => all.filter((n) => n.id === id)), [lineupIds, all]);

  // record each coin's first CoinGecko quote at or after the bell
  useEffect(() => {
    if (!endsAt || !you || !bot || !feed.data) return;
    const quotes = new Map(feed.data.narratives.flatMap((n) => n.coins.map((c) => [c.id, c.quote] as const)));
    const mark = (s: Side) => {
      let changed = false;
      const legs = s.legs.map((l) => {
        const q = quotes.get(l.id);
        if (l.p1 !== undefined || !q || q.t < endsAt) return l;
        changed = true;
        return { ...l, p1: q.p, t1: q.t };
      });
      return changed ? { ...s, legs } : s;
    };
    const a = mark(you), b = mark(bot);
    if (a !== you) setYou(a);
    if (b !== bot) setBot(b);
  }, [feed.data, endsAt]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (g.phase !== 'live' || !you || !bot || !endsAt || settled.current) return;
    const r = settleNarrative(you.legs, bot.legs, endsAt, now);
    if (r.kind === 'wait') return;
    settled.current = true;
    if (r.kind === 'refund') return void g.abandon('CoinGecko didn’t quote enough of a basket after the bell, so your stake is back.');
    const verdict = r.multiplier === 1 ? 'Dead heat. Push.' : r.multiplier === 2 ? `${you.label} beat ${bot.label}.` : `${bot.label} beat ${you.label}. Clashy Bot takes it.`;
    g.end(r.multiplier, verdict, [
      ['Your narrative', `${you.label} ${pct(r.you.move)}`],
      ['Clashy Bot', `${bot.label} ${pct(r.bot.move)}`],
      ['Scored on', `${r.you.coins} and ${r.bot.coins} coins, weighted by market cap`],
      ['Window (UTC)', `${new Date(startedAt!).toISOString().slice(11, 19)} → ${new Date(endsAt).toISOString().slice(11, 19)}`],
      ['Data', 'CoinGecko categories and prices'],
    ], { mode: 'category-war', you: { cat: you.id, move: r.you.move, coins: r.you.coins }, bot: { cat: bot.id, move: r.bot.move, coins: r.bot.coins }, start: startedAt!, end: endsAt, mult: r.multiplier });
  });

  const go = async () => {
    const choice = lineup.find((n) => n.id === mine);
    if (!choice) return;
    const t = Date.now();
    const rivals = lineup.filter((n) => n.id !== choice.id && entryLegs(n, t).length >= 3);
    const legs = entryLegs(choice, t);
    if (legs.length < 3 || !rivals.length) { g.fail('Waiting for fresh CoinGecko prices on these baskets.'); return; }
    const rival = pick(rivals);
    const end = t + def.secs * 1000;
    if (!(await g.begin(end, noTrade('A practice race between two CoinGecko categories.')))) return;
    setYou({ id: choice.id, label: choice.label, legs }); setBot({ id: rival.id, label: rival.label, legs: entryLegs(rival, t) });
    setStartedAt(t); setEndsAt(end);
  };

  if (g.phase === 'done') return null;
  if (!lineup.length) return <Panel>{feed.error ? <ErrorLine msg={feed.error} onRetry={feed.retry} /> : <Note center>Loading CoinGecko’s categories…</Note>}</Panel>;

  if (g.phase === 'setup') {
    return <View style={{ gap: 12 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Txt v="label" style={{ fontSize: 17 }}>Which narrative runs hotter?</Txt>
        <Pressable onPress={roll} accessibilityRole="button" hitSlop={8} style={{ paddingHorizontal: 14, height: 36, borderRadius: 18, backgroundColor: '#1D1D24', justifyContent: 'center' }}>
          <Txt v="small" color={C.ink} style={{ ...FONT.semi }}>Roll again</Txt>
        </Pressable>
      </Row>
      <TourTarget id="g-pick" style={{ gap: 8 }}>
        {lineup.map((n) => {
          const sel = n.id === mine;
          const live = entryLegs(n, now).length;
          return <Pressable key={n.id} onPress={() => setMine(n.id)} accessibilityRole="button" accessibilityState={{ selected: sel }} accessibilityLabel={`Back ${n.label}`}
            style={({ pressed }) => ({ borderRadius: GS.radius.card, padding: 14, gap: 6, backgroundColor: sel ? GT.selected : pressed ? GT.panelPressed : GT.panel, borderWidth: 2, borderColor: sel ? def.tint : 'transparent' })}>
            <Row style={{ justifyContent: 'space-between', gap: 8 }}>
              <Txt v="label" lines={1} style={{ flexShrink: 1 }}>{n.label}</Txt>
              {n.change24h !== null ? <Txt v="small" color={n.change24h >= 0 ? C.up : C.down} style={{ ...FONT.semi, fontVariant: ['tabular-nums'] }}>{fmtPctUnits(n.change24h)} 24h</Txt> : null}
            </Row>
            <Row style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              {n.coins.slice(0, 6).map((c) => <Row key={c.id} style={{ gap: 4, alignItems: 'center', paddingHorizontal: 8, height: 26, borderRadius: 13, backgroundColor: '#1D1D24' }}>
                {c.thumb ? <Image source={{ uri: c.thumb }} style={{ width: 16, height: 16, borderRadius: 8 }} accessibilityIgnoresInvertColors /> : null}
                <Txt v="small" color={C.ink}>{c.symbol} {Math.round(c.weight * 100)}%</Txt>
              </Row>)}
            </Row>
            <Note>CoinGecko category “{n.name}” · {live} of {n.coins.length} coins priced in the last 2 min</Note>
          </Pressable>;
        })}
      </TourTarget>
      <GeckoCredit />
      {g.stakeRow}
      <TourTarget id="g-go">
        <Go title={mine ? `Back ${lineup.find((n) => n.id === mine)?.label}` : 'Pick a narrative'} sub="Five minutes, market-cap weighted" onPress={() => void go()} disabled={!mine || g.busy} color={def.tint} ink={GT.onTint} />
      </TourTarget>
      <Note center>Clashy Bot backs another. The basket that moves more wins 2×.</Note>
    </View>;
  }

  // live: each side's weighted move on the latest CoinGecko quotes
  const quotes = new Map((feed.data?.narratives ?? []).flatMap((n) => n.coins.map((c) => [c.id, c.quote] as const)));
  const symbols = new Map(all.flatMap((n) => n.coins.map((c) => [c.id, c.symbol] as const)));
  const liveMove = (s: Side) => basketMove(s.legs.map((l) => ({ ...l, p1: l.p1 ?? quotes.get(l.id)?.p ?? l.p0 }))).move;
  const a = you ? liveMove(you) : 0, b = bot ? liveMove(bot) : 0;
  const left = endsAt ? Math.max(0, (endsAt - now) / 1000) : null;
  const waiting = endsAt !== null && now >= endsAt;
  return <View style={{ gap: 12 }}>
    <Panel><Clock left={left} total={def.secs} tint={def.tint} label={waiting ? 'waiting for CoinGecko’s quotes after the bell' : 'to the bell'} /></Panel>
    {you && bot ? <Sides you={{ title: pct(a), color: a >= 0 ? C.up : C.down, sub: you.label }} bot={{ title: pct(b), color: b >= 0 ? C.up : C.down, sub: bot.label }} lead={a === b ? null : a > b ? 'you' : 'bot'} /> : null}
    {you ? <Panel style={{ gap: 4 }}>
      <Txt v="label">{you.label} basket</Txt>
      {you.legs.map((l) => {
        const q = quotes.get(l.id);
        const p = l.p1 ?? q?.p ?? l.p0;
        return <Row key={l.id} style={{ justifyContent: 'space-between' }}>
          <Txt v="small" lines={1} style={{ flexShrink: 1 }}>{symbols.get(l.id) ?? l.id} · {Math.round(l.weight * 100)}%</Txt>
          <Txt v="small" color={p >= l.p0 ? C.up : C.down} style={{ fontVariant: ['tabular-nums'] }}>{fmtPx(l.p0)} → {fmtPx(p)}{l.p1 !== undefined ? ' ✓' : ''}</Txt>
        </Row>;
      })}
      <Note>✓ = CoinGecko’s first quote after the bell. Coins still unquoted {Math.round(BELL_GRACE_MS / 1000)} s after the bell are left out.</Note>
    </Panel> : null}
    {g.phase === 'live' && bot ? <BotSays text={a === b ? 'Neck and neck.' : a > b ? `${you?.label} is ahead of my ${bot.label}.` : `My ${bot.label} is ahead. For now.`} /> : null}
    <GeckoCredit />
  </View>;
}
