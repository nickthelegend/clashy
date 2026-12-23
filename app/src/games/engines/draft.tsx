import { paired } from '../kit/perp-plan';
// Draft (Nov 20): n markets on the board; draft k of them. With `snake` you and Clashy Bot take turns (it picks at
// random from what's left, after a short beat so you see it); otherwise it gets k at random from the rest when you
// start. Over the round each team scores the average move of its picks since the start: the better team wins 2×,
// a dead heat is a push.
// p: { n = 6, k = 3, snake = false }
import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';
import { Row, Txt } from '@/ui/kit';
import { C } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { tickerOf, useLivePool } from '../feed';
import { Go, MarketChart, MarketTile, Note, Panel, Pill, Tag, bellPrices, clampInt, lengthLabel, poolList, rollable, useClock, useDock, usePlay, useRoll, useStage, type GameApi, type Line } from '../kit';
import { pick, sample, signedPct } from '../odds';

export default function Draft({ g }: { g: GameApi }) {
  const { def } = g;
  const n = clampInt(def.p?.n, 4, 9, 6);
  const k = clampInt(def.p?.k, 1, Math.floor(n / 2), Math.min(3, Math.floor(n / 2)));
  const snake = !!def.p?.snake;
  const live = useLivePool(def.pool);
  const [board, setBoard] = useState<string[] | null>(null);
  const [mine, setMine] = useState<string[]>([]);
  const [bot, setBot] = useState<string[]>([]);
  const [entries, setEntries] = useState<Record<string, number> | null>(null);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [final, setFinal] = useState<Record<string, number> | null>(null);
  /** The pick whose chart is up during the round: tap another tile to see that one. */
  const [look, setLook] = useState<string | null>(null);
  const left = useClock(endsAt);
  const settled = useRef(false);
  const bell = useRef<Record<string, number>>({});
  const play = usePlay();

  useEffect(() => { if (!board && live.length >= n) setBoard(sample(rollable(g, live, n), n)); }, [board, live.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useRoll(useMemo(() => poolList(def.pool), [def.pool]), board, 850);

  // snake: Clashy Bot's turn comes after each of yours
  const botTurn = snake && g.phase === 'setup' && !!board && mine.length > bot.length && bot.length < k;
  useEffect(() => {
    if (!botTurn || !board) return;
    const t = setTimeout(() => {
      setBot((b) => {
        const rest = board.filter((s) => !mine.includes(s) && !b.includes(s));
        return rest.length && b.length < mine.length ? [...b, pick(rest)] : b;
      });
      play('block', { vol: 0.6 });
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }, 700 + Math.random() * 600);
    return () => clearTimeout(t);
  }, [botTurn, mine.length, bot.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const reroll = () => { setMine([]); setBot([]); setBoard(sample(rollable(g, live, n), n)); };
  const tap = (s: string) => {
    if (bot.includes(s)) return;
    if (snake) {
      if (botTurn || mine.includes(s) || mine.length >= k) return;
      setMine((m) => [...m, s]);
      return;
    }
    setMine((m) => (m.includes(s) ? m.filter((x) => x !== s) : m.length >= k ? m : [...m, s]));
  };
  const drafted = mine.length === k && (!snake || bot.length === k);

  const go = async () => {
    if (!board || !drafted) return;
    const theirs = snake ? bot : sample(board.filter((s) => !mine.includes(s)), k);
    const all = [...mine, ...theirs];
    const stale = all.find((s) => !g.feed.fresh(s));
    if (stale) { g.fail(`Waiting for a live ${tickerOf(stale)} price.`); return; }
    const e: Record<string, number> = {};
    for (const s of all) e[s] = g.feed.mark(s)!.p;
    const end = Date.now() + def.secs * 1000;
    if (!(await g.begin(end, paired(mine, theirs, 'exact')))) return;
    setBot(theirs); setEntries(e); setEndsAt(end);
  };

  // the bell: every pick's first live price at or after it
  useEffect(() => {
    if (!entries || !endsAt || settled.current || g.phase !== 'live') return;
    if (Date.now() < endsAt) return;
    const all = [...mine, ...bot];
    const px = bellPrices(g, all, endsAt, bell);
    if (!px) {
      if (Date.now() > endsAt + 15_000) {
        settled.current = true;
        g.abandon('Not every pick sent a live price at the bell, so your stake is back.');
      }
      return;
    }
    settled.current = true;
    setFinal(px);
    const mv = (s: string) => px[s]! / entries[s]! - 1;
    const avg = (team: string[]) => team.reduce((a, s) => a + mv(s), 0) / team.length;
    const a = avg(mine), b = avg(bot);
    const lines: Line[] = [
      ...mine.map((s): Line => [`You · ${tickerOf(s)}`, signedPct(mv(s), 3)]),
      ['Your average', signedPct(a, 3)],
      ...bot.map((s): Line => [`Clashy Bot · ${tickerOf(s)}`, signedPct(mv(s), 3)]),
      ['Clashy Bot average', signedPct(b, 3)],
    ];
    if (a === b) g.end(1, 'Dead level. Push.', lines);
    else if (a > b) g.end(2, `Your team ${signedPct(a, 3)}, Clashy Bot's ${signedPct(b, 3)}. You win.`, lines);
    else g.end(0, `Clashy Bot's team ${signedPct(b, 3)} beats your ${signedPct(a, 3)}.`, lines);
  });

  // both teams' average move since the start (at the bell's prices once they are in)
  const moveOf = (s: string) => { const p = final ? final[s] : g.feed.mark(s)?.p; const e = entries?.[s]; return p && e ? p / e - 1 : 0; };
  const avgOf = (team: string[]) => (team.length ? team.reduce((a, s) => a + moveOf(s), 0) / team.length : 0);
  const ours = avgOf(mine), theirs = avgOf(bot);
  useStage(g, { strip: true, left: final ? 0 : left, lead: entries ? (ours - theirs) * 100 : undefined, you: entries ? signedPct(ours, 3) : undefined, rival: entries ? signedPct(theirs, 3) : undefined });
  useDock(g, g.phase !== 'setup' || !board ? null : (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <Go title={drafted ? 'Start the race' : `Pick ${k - mine.length} more`} sub={`${lengthLabel(def.secs)} · better average wins 2×`} onPress={() => void go()} disabled={!drafted || g.busy} color={def.tint} ink="#0A0A0D" />
      </TourTarget>
    </>
  ));

  if (!board) {
    return <Panel><Note center>{live.length ? `Finding ${n} markets with a live price…` : 'Loading live prices…'}</Note></Panel>;
  }

  const tag = (s: string) => (mine.includes(s) || bot.includes(s) ? (
    <Animated.View entering={ZoomIn.springify().mass(1).damping(11).stiffness(240)}>
      {mine.includes(s) ? <Tag text="YOU" color={C.brand} /> : <Tag text="BOT" color={C.opp} />}
    </Animated.View>
  ) : null);

  if (g.phase === 'setup') {
    const status = snake
      ? drafted ? 'Teams set.' : botTurn ? 'Bot is picking…' : `Your pick ${mine.length + 1} of ${k}`
      : drafted ? `Bot gets ${k} of the rest.` : `Draft ${k} of ${n}`;
    return (
      <View style={{ gap: 10 }}>
        <Row style={{ justifyContent: 'space-between', gap: 10 }}>
          <Txt v="label" color={botTurn ? C.opp : undefined} style={{ fontSize: 17 }}>{status}</Txt>
          <Pill label="Roll again" onPress={reroll} disabled={botTurn} />
        </Row>
        <TourTarget id="g-pick">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {board.map((s, i) => {
              const me = mine.includes(s);
              return <MarketTile key={s} g={g} of={board.length} sym={shown(i) || s} selected={me} disabled={bot.includes(s) || (!me && (mine.length >= k || botTurn))} onPress={() => tap(s)} mark={tag(s)} />;
            })}
          </View>
        </TourTarget>
      </View>
    );
  }

  // live and done: both teams in one field, best move first; the averages are over the fighters' heads
  const field = [...mine, ...bot].sort((x, y) => moveOf(y) - moveOf(x));
  const chart = look ?? mine[0];
  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {field.map((s, i) => <MarketTile key={s} g={g} of={field.length} sym={s} from={entries?.[s]} rank={i + 1} selected={mine.includes(s)} mark={tag(s)} onPress={() => setLook(s)} />)}
      </View>
      {chart && entries && endsAt ? <MarketChart g={g} sym={chart} from={endsAt - def.secs * 1000} entry={entries[chart]} h={field.length > 6 ? 130 : 170} label={`${tickerOf(chart)} entry`} /> : null}
    </View>
  );
}
