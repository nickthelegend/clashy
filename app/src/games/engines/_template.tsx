// TEMPLATE (not registered): copy to engines/<id>.tsx to start a new engine. A complete, working one-market call:
// roll a market, pick a side, the bell settles on the first tick after it, Clashy Bot takes the other side.
// Replace the call with your own play; keep the contract (docs/GAMES.md) and the kit pieces (docs/GAME-KIT.md).
// p: { } (document every setting here, and read it with pNum / pStr / pBool)
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Row } from '@/ui/kit';
import { C } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { Choice, MarketHead, Panel, Pill, PxChart, Waiting, bellPrice, fmtPx, mktLine, mv, tickerOf, useClock, useDock, useRolled, useStage, above, type GameApi, type Tick } from '../kit';

type Call = 'up' | 'down';

export default function Template({ g }: { g: GameApi }) {
  const { def } = g;
  const roll = useRolled(g);
  const [call, setCall] = useState<Call | null>(null);
  const [entry, setEntry] = useState<Tick | null>(null);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const left = useClock(endsAt);
  const settled = useRef(false);

  // the bell: no deps on purpose (the feed re-renders every 1.5 s, the clock every 200 ms); the ref settles it once
  useEffect(() => {
    if (!entry || !endsAt || !call || !roll.sym || settled.current) return;
    const bell = bellPrice(g, roll.sym, endsAt);
    if (bell === 'wait') return;
    settled.current = true;
    if (bell === 'quiet') { g.abandon('No live price came after the bell, so your stake is back.'); return; }
    const move = bell.p / entry.p - 1;
    const won = move === 0 ? null : (move > 0) === (call === 'up');
    g.end(won === null ? 1 : won ? 2 : 0, won === null ? 'Dead flat. Stake back.' : won ? `Right. ${mv(move)}.` : `Wrong way. ${mv(move)}.`, [
      ['Market', mktLine(g, roll.sym)], ['Your call', call.toUpperCase()], ['Entry', fmtPx(entry.p)], ['At the bell', fmtPx(bell.p)], ['Move', mv(move)],
    ]);
  });

  const start = async (c: Call) => {
    const sym = roll.sym;
    if (!sym) return;
    const m = g.feed.mark(sym);
    // read the entry before taking the stake, and refuse a stale price
    if (!m || !g.feed.fresh(sym)) { g.fail(`Waiting for a live ${tickerOf(sym)} price.`); return; }
    const at = Date.now() + def.secs * 1000;
    if (!(await g.begin(at, above(tickerOf(sym), c === 'up' ? 'yes' : 'no', 0, `${tickerOf(sym)} ends ${c} from the entry`)))) return;
    setCall(c); setEntry({ t: m.t, p: m.p }); setEndsAt(at);
  };

  const sym = roll.sym, m = sym ? g.feed.mark(sym) : undefined, sgn = call === 'down' ? -1 : 1;
  // every render, whatever the phase: how the round is going, for the arena (Bo, LASER, the clock, the price line)
  useStage(g, {
    full: g.phase === 'live', sym, entry: entry?.p, from: entry?.t, left, lead: entry && m ? sgn * (m.p / entry.p - 1) * 100 : 0,
    you: call === 'up' ? '▲ Up' : '▼ Down', rival: call === 'up' ? '▼ Down' : '▲ Up',
  });
  // the bar under the thumb: the stake and the call before a round, nothing to press during it
  useDock(g, g.phase !== 'setup' ? null : (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        <Row style={{ gap: 10 }}>
          <Choice title="▲ Up" color={C.up} onPress={() => void start('up')} disabled={!sym || g.busy} />
          <Choice title="▼ Down" color={C.down} onPress={() => void start('down')} disabled={!sym || g.busy} />
        </Row>
      </TourTarget>
    </>
  ));

  if (g.phase === 'setup') {
    return (
      <View style={{ gap: 14 }}>
        <TourTarget id="g-pick">{sym ? <MarketHead g={g} sym={roll.shown(0) || sym} right={<Pill label="Roll again" onPress={roll.reroll} disabled={g.busy} />} /> : <Waiting text="Finding a live price…" tint={def.tint} />}</TourTarget>
        {sym ? <PxChart g={g} sym={sym} h={232} color={def.tint} /> : null}
      </View>
    );
  }
  return g.phase === 'done' && sym ? <Panel><MarketHead g={g} sym={sym} from={entry?.p} /></Panel> : null;
}
