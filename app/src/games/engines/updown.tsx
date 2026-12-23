// Up or down (Nov 20): one market (rolled, chosen, or hidden until the bell), one call. Clashy Bot takes the other side
// for the same stake. At the bell the first live price decides it: right doubles the stake, a flat market is a push.
// p: { roll?: boolean = true, blind?: boolean, lev?: number (shows the call's P&L at that leverage, for flavour) }
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { CallButtons } from '@/ui/clash';
import { Txt } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { nameOf, poolOf, tickerOf, useLivePool, type PoolKey } from '../feed';
import { Logo, MarketChart, MarketHead, MarketTile, Note, Panel, fmtPx, rollable, useClock, useDock, useRoll, useStage, above, type GameApi } from '../kit';
import { pick, signedPct } from '../odds';

type Call = 'up' | 'down';

export default function UpDown({ g }: { g: GameApi }) {
  const { def } = g;
  const roll = def.p?.roll !== false;
  const blind = !!def.p?.blind;
  const lev = Number(def.p?.lev ?? 1);
  const live = useLivePool(def.pool as PoolKey[]);
  const [sym, setSym] = useState<string | null>(null);
  const [call, setCall] = useState<Call | null>(null);
  const [entry, setEntry] = useState<number | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const left = useClock(endsAt);
  const settled = useRef(false);
  // the price at the bell: after it the YOU / BOT cards stay on the result instead of following the live price
  const [exit, setExit] = useState<number | null>(null);

  // roll a market as soon as the pool has live prices
  useEffect(() => { if (roll && !sym && live.length) setSym(pick(rollable(g, live, 1))); }, [roll, sym, live.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useRoll(useMemo(() => poolOf(def.pool as PoolKey[]), [def.pool]), roll && sym ? [sym] : null, 800);

  const go = async (c: Call) => {
    if (!sym) return;
    const m = g.feed.mark(sym);
    if (!m || !g.feed.fresh(sym)) { g.fail(`Waiting for a live ${tickerOf(sym)} price.`); return; }
    const end = Date.now() + def.secs * 1000;
    const r = await g.begin(end, above(tickerOf(sym), c === 'up' ? 'yes' : 'no', 0, `${tickerOf(sym)} ends ${c} from the entry`, { gameLev: lev }));
    if (!r) return;
    const s = r === true ? { entry: m.p, endsAt: end } : r;
    setCall(c); setEntry(s.entry); setStartedAt(Date.now()); setEndsAt(s.endsAt);
  };

  // the bell: settle on the first live price at or after it
  useEffect(() => {
    if (!sym || !entry || !endsAt || settled.current || g.phase !== 'live') return;
    const m = g.feed.mark(sym);
    if (Date.now() < endsAt) return;
    if (m && m.t >= endsAt) {
      settled.current = true;
      setExit(m.p);
      const mv = m.p / entry - 1;
      const won = mv === 0 ? null : (mv > 0) === (call === 'up');
      const lines: [string, string][] = [
        ['Market', `${nameOf(g.info, sym)} (${tickerOf(sym)})`],
        ['Your call', call === 'up' ? 'Up' : 'Down'],
        ['Clashy Bot', call === 'up' ? 'Down' : 'Up'],
        ['Entry', fmtPx(entry)],
        ['Price at the bell', fmtPx(m.p)],
        ['Move', signedPct(mv, 3)],
      ];
      g.end(won === null ? 1 : won ? 2 : 0, won === null ? 'Dead flat. Push.' : won ? `${tickerOf(sym)} went ${mv > 0 ? 'up' : 'down'} ${(Math.abs(mv) * 100).toFixed(3)}%. You called it.` : `${tickerOf(sym)} went ${mv > 0 ? 'up' : 'down'} ${(Math.abs(mv) * 100).toFixed(3)}%. Clashy Bot takes it.`, lines);
    } else if (Date.now() > endsAt + 15_000) {
      settled.current = true;
      g.abandon(`No live ${tickerOf(sym)} price came in at the bell, so your stake is back.`);
    }
  });

  const m = sym ? g.feed.mark(sym) : undefined;
  const now = exit ?? m?.p;
  const mv = entry && now ? now / entry - 1 : 0;

  useStage(g, {
    left, sym: blind && g.phase === 'live' ? null : sym, entry, from: startedAt, lead: entry && call ? (call === 'up' ? mv : -mv) * 100 : 0,
    you: call ? (call === 'up' ? '▲ Up' : '▼ Down') : undefined, rival: call ? (call === 'up' ? '▼ Down' : '▲ Up') : undefined,
    note: blind && g.phase === 'live' ? `Mystery ${signedPct(mv, 3)}` : lev > 1 && entry ? `${signedPct((call === 'up' ? mv : -mv) * lev, 1)} at ${lev}×` : undefined,
    full: g.phase === 'live', noteColor: mv === 0 ? undefined : (call === 'up') === (mv > 0) ? C.up : C.down,
  });

  const pays = sym && g.pays?.(above(tickerOf(sym), 'yes', 0, ''));
  useDock(g, g.phase !== 'setup' ? null : (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <CallButtons h={88} onUp={() => void go('up')} onDown={() => void go('down')} disabled={!sym || g.busy} />
      </TourTarget>
    </>
  ));

  if (g.phase === 'setup') {
    return (
      <View style={{ gap: 14 }}>
        <TourTarget id="g-pick">
          {roll ? (
            <Panel style={{ alignItems: 'center', gap: 10 }}>
              {blind ? (
                <View style={{ width: 84, height: 84, borderRadius: 42, backgroundColor: '#1D1A28', alignItems: 'center', justifyContent: 'center' }}>
                  <Txt v="title" color={C.brandSoft} style={{ fontSize: 40 }}>?</Txt>
                </View>
              ) : sym ? <Logo sym={shown(0) || sym} info={g.info} size={84} /> : <View style={{ width: 84, height: 84 }} />}
              <Txt v="title" style={{ fontSize: 24 }}>{blind ? 'Mystery market' : sym ? nameOf(g.info, shown(0) || sym) : 'Rolling…'}</Txt>
              <Note center>{blind ? 'Hidden until the bell' : sym ? `${tickerOf(sym)} · ${fmtPx(m?.p)} · ${def.secs} s round` : 'Finding a market with a live price…'}</Note>
              {!blind && sym ? (
                <Pressable onPress={() => setSym(pick(rollable(g, live.filter((s) => s !== sym), 1)) ?? sym)} accessibilityRole="button" style={{ paddingHorizontal: 18, height: 44, borderRadius: 22, backgroundColor: '#1D1D24', justifyContent: 'center' }}>
                  <Txt v="small" color={C.ink} style={{ ...FONT.semi }}>Roll again</Txt>
                </Pressable>
              ) : null}
            </Panel>
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {live.slice(0, 9).map((s) => <MarketTile key={s} g={g} sym={s} selected={s === sym} onPress={() => setSym(s)} />)}
            </View>
          )}
        </TourTarget>
        {sym && !blind ? <MarketChart g={g} sym={sym} h={150} /> : null}
        <Note center>Right wins {pays || '2×'}</Note>
      </View>
    );
  }

  // the round is all on the arena: the price in the sky, the clock, the two calls and who is ahead
  if (!sym || g.phase === 'live') return null;
  return <Panel><MarketHead g={g} sym={sym} from={entry ?? undefined} /></Panel>;
}
