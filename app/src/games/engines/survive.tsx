// Survive (Nov 20): pick a leverage (and a side); the liquidation price is 1/leverage away (side 'both': either way).
// Still standing at the bell pays a fixed multiplier priced from the market's live volatility (97% of fair odds),
// shown for every leverage before you start and locked when you do. A liquidation pays nothing and ends it there.
// p: { levs: number[], side: 'choose' | 'both' | 'long' | 'short' }
import { startOf } from '../kit/wallet-round';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { Row, Txt } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';
import { TourTarget } from '@/tour';
import { tickerOf, type Tick } from '../feed';
import { Choice, GS, GT, Go, MarketHead, Note, Pill, PxChart, Waiting, absPct, bellPrice, fmtPx, mktLine, pNums, pStr, roundPath, secsIn, usd, useClock, useDock, usePlay, useRolled, useStage, above, inside, type Dot, type GameApi, type Level, type Line } from '../kit';
import { fmtX, pStay, pTouch, payoutFor, sigmaOf } from '../odds';
import { LevWord, levWord } from '../lev-word';

type Dir = 'long' | 'short' | 'both';
type Final = { at: Tick; dead: boolean };
/** The room to the liquidation price, cut into this many blocks. */
const BLOCKS = 10;

export default function Survive({ g }: { g: GameApi }) {
  const { def } = g;
  const levs = pNums(g, 'levs', [10, 25, 50, 100]).filter((x) => x >= 1);
  const sideP = pStr(g, 'side', ['choose', 'both', 'long', 'short'] as const, 'choose');
  const both = sideP === 'both';
  const { sym, shown, reroll } = useRolled(g);
  const [lev, setLev] = useState(levs[Math.min(1, levs.length - 1)] ?? 10);
  const [dir, setDir] = useState<Dir | null>(null);
  const [entry, setEntry] = useState<Tick | null>(null);
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [locked, setLocked] = useState<{ lev: number; mult: number } | null>(null);
  const [final, setFinal] = useState<Final | null>(null);
  const left = useClock(endsAt);
  const settled = useRef(false);

  // live odds: survive one side (no touch of the liquidation price) or both sides (stay inside ±1/lev)
  const sigma = sym ? sigmaOf(g.feed, sym) : 0;
  const payFor = (l: number) => (both ? payoutFor(pStay(1 / l, sigma, def.secs)) : payoutFor(1 - pTouch(1 / l, sigma, def.secs)));

  const go = async (d: Dir, mult: number) => {
    if (!sym) return;
    const m = g.feed.mark(sym);
    if (!m || !g.feed.fresh(sym)) { g.fail(`Waiting for a live ${tickerOf(sym)} price.`); return; }
    const t0 = Date.now();
    const end = t0 + def.secs * 1000;
    const tk = tickerOf(sym);
    const call = d === 'long' ? above(tk, 'yes', -1e4 / lev, `${tk} ends above your ${lev}x liquidation`, { approx: true, gameLev: lev })
      : d === 'short' ? above(tk, 'no', 1e4 / lev, `${tk} ends below your ${lev}x liquidation`, { approx: true, gameLev: lev })
      : inside(tk, 'yes', 1e4 / lev, `${tk} ends inside both ${lev}x liquidations`, { approx: true, gameLev: lev });
    const r = await g.begin(end, call);
    if (!r) return;
    const b = startOf(r, m.p, t0, def.secs);
    setDir(d); setEntry({ t: b.t, p: b.p }); setEndsAt(b.endsAt); setLocked({ lev, mult });
  };

  const liqOf = (e: number, l: number, d: Dir) => ({ lo: d === 'short' ? null : e * (1 - 1 / l), hi: d === 'long' ? null : e * (1 + 1 / l) });

  useEffect(() => {
    if (!sym || !entry || !dir || !endsAt || !locked || settled.current || g.phase !== 'live') return;
    const { lo, hi } = liqOf(entry.p, locked.lev, dir);
    const b = bellPrice(g, sym, endsAt);
    const bell = typeof b === 'object' ? b : undefined;
    const path = roundPath(g, sym, entry, bell);
    const dead = path.find((x) => (lo !== null && x.p <= lo) || (hi !== null && x.p >= hi));
    if (!dead && !bell) {
      if (b === 'quiet') { settled.current = true; g.abandon(`No live ${tickerOf(sym)} price came in at the bell, so your stake is back.`); }
      return;
    }
    settled.current = true;
    const at = dead ?? bell!;
    setFinal({ at, dead: !!dead });
    const moves = path.filter((x) => x.t <= at.t).map((x) => x.p / entry.p - 1);
    const worst = dir === 'long' ? Math.max(0, -Math.min(...moves)) : dir === 'short' ? Math.max(0, Math.max(...moves)) : Math.max(...moves.map(Math.abs));
    const lines: Line[] = [
      ['Market', mktLine(g, sym)],
      [LevWord(locked.lev), `${locked.lev}× ${dir === 'both' ? 'both ways' : dir}`],
      ['Locked payout', fmtX(locked.mult)],
      ['Entry', fmtPx(entry.p)],
      ['Liquidation', [lo, hi].filter((x): x is number => x !== null).map(fmtPx).join(' / ')],
      dead ? ['Liquidated', `${fmtPx(dead.p)}, ${secsIn(dead.t, entry.t)}`] : ['Price at the bell', fmtPx(bell!.p)],
      ['Closest call', `${absPct(worst)} of ${absPct(1 / locked.lev)}`],
    ];
    if (dead) g.end(0, `${tickerOf(sym)} liquidated you ${secsIn(dead.t, entry.t)}.`, lines);
    else g.end(locked.mult, `Still standing at ${locked.lev}×. Paid ${fmtX(locked.mult)}.`, lines);
  });

  const m = sym ? g.feed.mark(sym) : undefined;
  const pay = payFor(lev);
  const cur = final ? final.at.p : m?.p ?? entry?.p;
  const d = locked ? 1 / locked.lev : 1;
  const move = entry && cur ? cur / entry.p - 1 : 0;
  /** The way left to the nearest liquidation price, as a share of the price. */
  const room = final?.dead ? 0 : Math.max(0, Math.min(dir === 'short' ? Infinity : d + move, dir === 'long' ? Infinity : d - move));
  const blocks = final?.dead ? 0 : Math.max(1, Math.min(BLOCKS, Math.ceil((room / d) * BLOCKS - 1e-9)));
  useStage(g, {
    // every block lost is a blow on you, every one won back is yours
    strip: true, left, bad: BLOCKS - blocks, danger: blocks <= 3, ko: final?.dead,
    note: locked ? `Pays ${usd(g.stake * locked.mult)}` : undefined, you: locked ? `${dir === 'both' ? '' : dir === 'short' ? '▼ ' : '▲ '}${locked.lev}×` : undefined,
  });
  useDock(g, g.phase !== 'setup' ? null : (
    <>
      {g.stakeRow}
      <TourTarget id="g-go">
        {sideP === 'choose' ? (
          <Row style={{ gap: 12 }}>
            <Choice title="▲ Long" sub={sym ? `Pays ${fmtX(pay)}` : undefined} color={C.up} onPress={() => void go('long', pay)} disabled={!sym || g.busy} h={88} />
            <Choice title="▼ Short" sub={sym ? `Pays ${fmtX(pay)}` : undefined} color={C.down} onPress={() => void go('short', pay)} disabled={!sym || g.busy} h={88} />
          </Row>
        ) : (
          <Go title={`Start at ${lev}×${both ? '' : ` ${sideP}`}`} sub={sym ? `Pays ${fmtX(pay)}` : undefined} color={def.tint} ink={GT.onTint} onPress={() => void go(sideP, pay)} disabled={!sym || g.busy} />
        )}
      </TourTarget>
    </>
  ));

  if (g.phase === 'setup') {
    if (!sym) return <Waiting text="Finding a market with a live price…" />;
    const p = m?.p;
    const preview: Level[] = p ? [
      ...(sideP !== 'short' ? [{ p: p * (1 - 1 / lev), color: C.down, label: sideP === 'choose' ? 'Long liquidation' : 'Liquidation' }] : []),
      ...(sideP !== 'long' ? [{ p: p * (1 + 1 / lev), color: C.down, label: sideP === 'choose' ? 'Short liquidation' : 'Liquidation' }] : []),
    ] : [];
    return (
      <View style={{ gap: 14 }}>
        <MarketHead g={g} sym={shown(0) || sym} right={<Pill label="Roll again" onPress={reroll} />} />
        <TourTarget id="g-pick">
          <Row style={{ gap: 8, alignItems: 'stretch' }}>
            {levs.map((l) => <LevTile key={l} lev={l} pay={payFor(l)} both={both} on={l === lev} tint={def.tint} onPress={() => setLev(l)} />)}
          </Row>
        </TourTarget>
        {/* the lines close in on the price as the multiplier goes up */}
        <PxChart g={g} sym={sym} h={164} color={def.tint} levels={preview} />
        <Note center>Liquidated pays nothing</Note>
      </View>
    );
  }

  // until the position is open the arena says Go!
  if (!sym || !dir || !entry || !locked) return null;
  const { lo, hi } = liqOf(entry.p, locked.lev, dir);
  const levels: Level[] = [lo, hi].filter((x): x is number => x !== null).map((p) => ({ p, color: C.down, label: 'Liquidation' }));
  const dots: Dot[] = final?.dead ? [{ t: final.at.t, p: final.at.p, color: C.down, label: 'KO' }] : [];
  return (
    <View style={{ gap: 14 }}>
      <Room blocks={blocks} room={room} tint={def.tint} dead={!!final?.dead} />
      <PxChart g={g} sym={sym} from={entry.t} until={final?.at.t ?? (g.phase === 'done' ? Infinity : undefined)} entry={entry.p} h={300} levels={levels} dots={dots} />
    </View>
  );
}

/** What stands between you and the liquidation price: a wall of blocks. The price knocks them out one by one, and they climb
 *  back when it turns. */
function Room({ blocks, room, tint, dead }: { blocks: number; room: number; tint: string; dead: boolean }) {
  const play = usePlay(), was = useRef(blocks);
  useEffect(() => {
    const lost = blocks < was.current;
    if (blocks === was.current) return;
    was.current = blocks;
    if (dead) return; // the arena plays the knockout
    play(!lost ? 'combo' : blocks <= 3 ? 'hurt' : 'block', { vol: lost ? 0.6 : 0.45, rate: lost ? 1 : 0.8 + 0.05 * blocks });
    void Haptics.impactAsync(lost && blocks <= 3 ? Haptics.ImpactFeedbackStyle.Heavy : Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, [blocks]); // eslint-disable-line react-hooks/exhaustive-deps
  const color = blocks <= 3 ? C.down : tint;
  return (
    <View accessibilityLabel={dead ? 'Liquidated' : `${absPct(room)} to liquidation`} style={{ gap: 8 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Txt v="label">{dead ? 'Liquidated' : 'To liquidation'}</Txt>
        <Text style={{ ...FONT.bold, fontSize: 20, letterSpacing: -0.4, color: blocks <= 3 ? C.down : C.ink, fontVariant: ['tabular-nums'] }}>{absPct(room)}</Text>
      </Row>
      <Row style={{ gap: 4 }}>
        {Array.from({ length: BLOCKS }, (_, i) => <Block key={i} on={i < blocks} color={color} />)}
      </Row>
    </View>
  );
}

/** One block: it drops out of its slot when the price takes it, and springs back in. */
function Block({ on, color }: { on: boolean; color: string }) {
  const gone = useSharedValue(on ? 0 : 1);
  useEffect(() => { gone.set(withSpring(on ? 0 : 1, on ? { mass: 1, damping: 10, stiffness: 240 } : { mass: 1, damping: 16, stiffness: 120 })); }, [on, gone]);
  const st = useAnimatedStyle(() => { const f = gone.get(); return { opacity: 1 - f, transform: [{ translateY: f * 34 }, { rotate: `${f * 38}deg` }] }; });
  return (
    <View style={{ flex: 1, height: 34, borderRadius: 8, backgroundColor: GT.track }}>
      <Animated.View style={[{ flex: 1, borderRadius: 8, backgroundColor: color }, st]} />
    </View>
  );
}

function LevTile({ lev, pay, both, on, tint, onPress }: { lev: number; pay: number; both: boolean; on: boolean; tint: string; onPress: () => void }) {
  const play = usePlay();
  const ink = on ? GT.onTint : C.ink;
  return (
    <Pressable onPress={() => { void Haptics.selectionAsync().catch(() => {}); play('tap'); onPress(); }} accessibilityRole="button" accessibilityState={{ selected: on }}
      accessibilityLabel={`${lev}× ${levWord(lev)}, pays ${fmtX(pay)}`}
      style={({ pressed }) => ({ flex: 1, height: 92, borderRadius: GS.radius.tile, alignItems: 'center', justifyContent: 'center', gap: 1, backgroundColor: on ? tint : GT.raised, transform: [{ scale: pressed ? 0.94 : 1 }] })}>
      <Text numberOfLines={1} style={{ ...FONT.bold, fontSize: 24, letterSpacing: -0.6, color: ink }}>{lev}×</Text>
      <Text numberOfLines={1} style={{ ...FONT.bold, fontSize: 15, color: on ? ink : tint, fontVariant: ['tabular-nums'] }}>Pays {fmtX(pay)}</Text>
      <Text numberOfLines={1} style={{ ...FONT.semi, fontSize: 13, color: on ? 'rgba(10,10,13,0.7)' : C.muted, fontVariant: ['tabular-nums'] }}>{both ? '±' : ''}{absPct(1 / lev)} away</Text>
    </Pressable>
  );
}
