// Survive Ten (Long Tail edition, Dec 12): a pump.fun pool launched today, its rug check and its holder count. Pick a
// floor (5, 10 or 20% under where the next ten minutes open) and call HOLDS or BREAKS. CoinGecko's closed one-minute
// candles settle it (../long-tail-rules.ts scoreFloor). Payouts come from how often busy pools launched that day
// actually broke each floor, measured on CoinGecko's own candles.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { getPoolCandles, getPoolHolders, getSolanaPools, type GeckoCandle, type GeckoPool, type PoolSource } from '@/data/coingecko';
import { GeckoCredit } from '@/ui/gecko-credit';
import { RugCheckBadge } from '@/ui/rug-check';
import { ErrorLine, Row, Txt } from '@/ui/kit';
import { TourTarget } from '@/tour';
import { C, FONT } from '@/ui/tokens';
import { CandleChart, CardHead, Choice, Clock, FactChips, MiniPill, GS, GT, Note, Panel, fmtCompactUsd, fmtCount, fmtPx, fmtX, noTrade, type GameApi } from '../kit';
import { MINUTE, nextMinute } from '../pool-minute';
import { FLOORS, SURVIVE_MEASURED, SURVIVE_MS, floorPays, scoreFloor } from '../long-tail-rules';
import { COMMIT_LEAD } from '@/chain/round-receipt';

const utc = (t: number) => new Date(t).toISOString().slice(11, 16) + ' UTC';
const DAY = 86_400_000;
type Call = { pool: GeckoPool; floor: number; side: 'holds' | 'breaks'; pays: number; target: number; source: PoolSource };

function usePoll<T>(read: (() => Promise<T>) | undefined, period: number) {
  const [state, set] = useState<{ read?: () => Promise<T>; data?: T; error?: string }>({});
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!read) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const run = () => read().then((data) => { if (alive) set({ read, data }); })
      .catch((e) => { if (alive) set((p) => ({ read, data: p.read === read ? p.data : undefined, error: (e as Error).message })); })
      .finally(() => { if (alive) timer = setTimeout(run, period); });
    void run();
    return () => { alive = false; clearTimeout(timer); };
  }, [read, period, attempt]);
  // paused (no read): keep showing the last answer, e.g. the pool's credit and holder count through a round
  return { ...(state.read === read || !read ? state : {}), retry: () => retry((n) => n + 1) };
}

export default function SurviveTen({ g }: { g: GameApi }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const [picked, select] = useState<string>();
  const [floor, setFloor] = useState<number>(FLOORS[1].pct);
  const [call, setCall] = useState<Call>();
  const pools = usePoll(g.phase === 'setup' ? getSolanaPools : undefined, MINUTE);
  // pools that went quiet (no closed candle in the last few minutes, often a rug) are skipped, and the screen says so
  const [quiet, setQuiet] = useState<{ address: string; name: string }[]>([]);
  const busiest = useMemo(() => pools.data?.fresh && [...pools.data.fresh].filter((p) => (p.trades1h ?? 0) > 0).sort((a, b) => (b.trades1h ?? 0) - (a.trades1h ?? 0)), [pools.data]);
  const candidates = useMemo(() => {
    const live = busiest?.filter((p) => !quiet.some((q) => q.address === p.address));
    return live?.length ? live : busiest;
  }, [busiest, quiet]);
  const pool = call?.pool ?? candidates?.find((p) => p.address === picked) ?? candidates?.[0];
  const address = pool?.address;
  const readTape = useMemo(() => (address ? () => getPoolCandles(address) : undefined), [address]);
  const readHolders = useMemo(() => (address ? () => getPoolHolders(address) : undefined), [address]);
  const tape = usePoll(g.phase === 'done' ? undefined : readTape, 10_000);
  const holders = usePoll(g.phase === 'setup' ? readHolders : undefined, 300_000);
  const latest = tape.data?.at(-1);
  const available = !!latest && !!pool && now - (latest.t + MINUTE) <= 3 * MINUTE && now - pool.createdAt < DAY && !tape.error;
  const settled = useRef(false);
  const starting = useRef(false);
  useEffect(() => {
    if (g.phase !== 'setup' || call || !pool || !latest || now - (latest.t + MINUTE) <= 3 * MINUTE) return;
    if (!candidates?.some((p) => p.address !== pool.address)) return; // nothing busier to move to
    setQuiet((q) => (q.some((x) => x.address === pool.address) ? q : [...q, { address: pool.address, name: pool.name }]));
  }, [g.phase, call, pool, latest, now, candidates]);
  const end = call ? call.target + SURVIVE_MS : null;
  const status = call ? scoreFloor(call.target, call.floor, call.side, now, tape.data ?? []) : null;

  useEffect(() => {
    if (g.phase !== 'live' || !call || !status || settled.current || status.kind === 'wait') return;
    settled.current = true;
    if (status.kind === 'refund') return void g.abandon('The pool didn’t trade in your ten minutes. Your stake is back.');
    const mult = status.won ? call.pays : 0;
    const verdict = status.broke ? `It broke the −${call.floor}% floor at ${utc(status.at!)}.` : `It held above the −${call.floor}% floor for ten minutes.`;
    g.end(mult, verdict + (status.won ? ' You called it.' : ''), [
      ['Solana pool', call.pool.name], ['Pool address', call.pool.address],
      ['Your call', `${call.side === 'holds' ? 'Holds' : 'Breaks'} −${call.floor}% · pays ${fmtX(call.pays)}`],
      ['Window (UTC)', `${utc(call.target)} → ${utc(call.target + SURVIVE_MS)}`],
      ['Entry (first open)', fmtPx(status.entry)], ['Floor', fmtPx(status.line)], ['Lowest close', fmtPx(status.low)],
      ['Traded minutes', String(status.minutes)], ['Data', call.source],
    ], { mode: 'survive-ten', source: call.source === 'CoinGecko' ? 'coingecko' : 'geckoterminal', pool: call.pool.address, call: call.side, floor: call.floor,
      minute: call.target, entry: status.entry, low: status.low, broke: status.broke ? status.at : null, mult });
  }, [call, g, status]);

  const go = async (side: Call['side']) => {
    if (starting.current || !available || !pool) return;
    const f = FLOORS.find((x) => x.pct === floor)!;
    const pays = floorPays(f.hit)[side];
    starting.current = true;
    const target = nextMinute(Date.now() + COMMIT_LEAD);
    try {
      const source = pools.data?.source ?? 'CoinGecko';
      if (await g.begin(target + SURVIVE_MS + 2 * MINUTE, noTrade('A practice call on a Solana pool launched today.'))) setCall({ pool, floor, side, pays, target, source });
    } finally { starting.current = false; }
  };

  if (g.phase === 'done') return null;
  if (!pool) return <Panel>{pools.error ? <ErrorLine msg={pools.error} onRetry={pools.retry} />
    : <Note>{candidates ? 'No pump.fun pool launched today is trading right now. Checking again in a minute.' : 'Finding busy Solana pools launched today…'}</Note>}</Panel>;
  const h = holders.data?.points;
  const holderLine = h && h.length ? `${fmtCount(h.at(-1)!.n)} holders${h.length > 1 ? ` (${h.at(-1)!.n >= h[0]!.n ? '+' : '−'}${fmtCount(Math.abs(h.at(-1)!.n - h[0]!.n))} since ${utc(h[0]!.t)})` : ''}` : null;
  const f = FLOORS.find((x) => x.pct === floor)!;
  const pays = floorPays(f.hit);
  return <View style={{ gap: 12 }}>
    <TourTarget id="g-pick"><Panel tint={g.def.tint} style={{ gap: 12 }}>
      <CardHead caption="Launched today on Solana" right={pools.data ? <GeckoCredit source={pools.data.source} /> : null} />
      <Txt v="label" style={{ ...FONT.displayB, fontSize: 28, letterSpacing: -0.8, marginTop: -6 }}>{pool.name}</Txt>
      <FactChips items={[pool.dex, `${Math.max(1, Math.floor((now - pool.createdAt) / 3_600_000))} h old`, `${fmtCount(pool.trades1h ?? 0)} trades / h`, pool.liquidity !== null && `Liquidity ${fmtCompactUsd(pool.liquidity)}`, holderLine ?? (holders.error ? 'Holders unavailable' : 'Reading holders…')]} />
      <RugCheckBadge address={pool.address} />
      <Row style={{ gap: 8, flexWrap: 'wrap' }}>
        {g.phase === 'setup' && candidates && candidates.length > 1 ? <MiniPill label="Next pool ›" tint={g.def.tint} onPress={() => select(candidates[(candidates.indexOf(pool) + 1) % candidates.length]!.address)} /> : null}
        <MiniPill label="GeckoTerminal ↗" onPress={() => void Linking.openURL('https://www.geckoterminal.com/solana/pools/' + pool.address)} />
      </Row>
      {g.phase === 'setup' && quiet.length ? <Note>Skipped {quiet.map((q) => q.name).join(', ')}: no recent trades.</Note> : null}
    </Panel></TourTarget>
    {tape.error ? <ErrorLine msg={tape.error} onRetry={tape.retry} /> : null}
    {tape.data?.length ? <Panel><CardHead caption="1-minute candles · USD" right={<GeckoCredit source={pools.data?.source} />} /><CandleChart seen={tape.data.slice(-20)} w={g.width - 34} h={160} tint={g.def.tint} /></Panel>
      : !tape.error ? <Panel><Note>{tape.data ? 'No traded candles yet.' : 'Loading candles…'}</Note></Panel> : null}
    {call ? <Panel style={{ gap: 6 }}>
      <Clock left={end ? Math.max(0, (end - now) / 1000) : null} total={SURVIVE_MS / 1000} label={now < call.target ? `starts ${utc(call.target)}` : 'of the ten minutes left'} />
      <Note>You called {call.side === 'holds' ? 'HOLDS' : 'BREAKS'} at −{call.floor}% · pays {fmtX(call.pays)}.</Note>
      {status && 'entry' in status && status.entry !== undefined ? <Note>Entry {fmtPx(status.entry)} · floor {fmtPx(status.line)} · lowest close so far {fmtPx(status.low)}</Note>
        : <Note>Waiting for the first traded minute from {utc(call.target)}.</Note>}
    </Panel> : <>
      <CardHead caption="How far can it fall?" />
      <Row style={{ gap: 8 }}>
        {FLOORS.map((x) => {
          const on = x.pct === floor;
          return <Pressable key={x.pct} onPress={() => setFloor(x.pct)} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`Floor minus ${x.pct} percent`}
            style={({ pressed }) => ({ flex: 1, minHeight: 76, borderRadius: GS.radius.card, padding: 10, alignItems: 'center', justifyContent: 'center', gap: 2, backgroundColor: on ? GT.selected : pressed ? GT.panelPressed : GT.panel, borderWidth: 2, borderColor: on ? g.def.tint : 'transparent' })}>
            <Txt v="label" color={on ? g.def.tint : C.ink} style={{ ...FONT.displayB, fontSize: 22, fontVariant: ['tabular-nums'] }}>−{x.pct}%</Txt>
            <Txt v="small">{Math.round(x.hit * 100)}% broke it</Txt>
          </Pressable>;
        })}
      </Row>
      <Note>Ten minutes from {utc(nextMinute(now + COMMIT_LEAD))}. Odds from {fmtCount(SURVIVE_MEASURED.windows)} real windows on {SURVIVE_MEASURED.pools} new pools.</Note>
      {g.stakeRow}
      <TourTarget id="g-go" style={{ gap: 8, flexDirection: 'row' }}>
        <Choice title="Holds" sub={`Pays ${fmtX(pays.holds)}`} color={C.up} onPress={() => void go('holds')} disabled={!available || g.busy} />
        <Choice title="Breaks" sub={`Pays ${fmtX(pays.breaks)}`} color={C.down} onPress={() => void go('breaks')} disabled={!available || g.busy} />
      </TourTarget>
      {!available && latest ? <Note>This pool hasn’t traded in the last few minutes. Tap Next pool for a busier one.</Note> : null}
    </>}
  </View>;
}
