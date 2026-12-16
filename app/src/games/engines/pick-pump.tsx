// Pick the Pump (Long Tail edition): three Solana meme pools that launched today, the busiest by CoinGecko's
// last-hour trade count. Pick the one that gains most from open to close over the next whole UTC minute; CoinGecko's
// closed one-minute candles settle it (../pool-minute.ts scorePump). Each pool carries its rug check.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { getPoolCandles, getSolanaPools, type GeckoCandle, type GeckoPool, type PoolSource } from '@/data/coingecko';
import { GeckoCredit } from '@/ui/gecko-credit';
import { ErrorLine, Row, Txt } from '@/ui/kit';
import { RugCheckBadge } from '@/ui/rug-check';
import { TourTarget } from '@/tour';
import { FONT } from '@/ui/tokens';
import { CandleChart, CardHead, Clock, FactChips, GS, GT, Go, MiniPill, Note, Panel, fmtCompactUsd, fmtCount, fmtPctUnits, fmtPx, noTrade, type GameApi } from '../kit';
import { MINUTE as minute, PUMP_GRACE, PUMP_PAYS, nextMinute, scorePump } from '../pool-minute';
import { COMMIT_LEAD } from '@/chain/round-receipt';

const utc = (t: number) => new Date(t).toISOString().slice(11, 16) + ' UTC';
const DAY = 86_400_000;
type Call = { pools: GeckoPool[]; pick: number; target: number; source: PoolSource };

/** Polls a list (the fresh pools) every minute while `on`. */
function usePools(on: boolean) {
  const [state, set] = useState<{ data?: Awaited<ReturnType<typeof getSolanaPools>>; error?: string }>({});
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const run = () => getSolanaPools().then((data) => { if (alive) set({ data }); })
      .catch((e) => { if (alive) set((p) => ({ data: p.data, error: (e as Error).message })); })
      .finally(() => { if (alive) timer = setTimeout(run, minute); });
    void run();
    return () => { alive = false; clearTimeout(timer); };
  }, [on, attempt]);
  return { ...state, retry: () => retry((n) => n + 1) };
}

/** Polls each pool's closed candles every 10 s; one pool failing doesn't blank the others. */
function useTapes(addresses: string[], on: boolean) {
  const key = addresses.join(',');
  const [state, set] = useState<{ key?: string; tapes: (GeckoCandle[] | undefined)[]; errors: (string | undefined)[] }>({ tapes: [], errors: [] });
  useEffect(() => {
    if (!on || !key) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const list = key.split(',');
    const run = () => Promise.allSettled(list.map((a) => getPoolCandles(a))).then((rs) => {
      if (!alive) return;
      set((p) => ({ key, tapes: rs.map((r, i) => (r.status === 'fulfilled' ? r.value : p.key === key ? p.tapes[i] : undefined)),
        errors: rs.map((r) => (r.status === 'rejected' ? (r.reason as Error).message : undefined)) }));
    }).finally(() => { if (alive) timer = setTimeout(run, 10_000); });
    void run();
    return () => { alive = false; clearTimeout(timer); };
  }, [key, on]);
  return state.key === key ? state : { tapes: [], errors: [] };
}

const traded = (tape: GeckoCandle[] | undefined, now: number) => {
  const last = tape?.at(-1);
  return !!last && now - (last.t + minute) <= 3 * minute;
};

export default function PickPump({ g }: { g: GameApi }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const [call, setCall] = useState<Call>();
  const [picked, setPicked] = useState<number>();
  const pools = usePools(g.phase === 'setup');
  // the busiest fresh pools by CoinGecko's last-hour trades; the lineup is frozen once the pick is in
  const lineup = useMemo(() => call?.pools ?? [...(pools.data?.fresh ?? [])]
    // a drained pool (rugged: liquidity gone) still ranks on last hour's trades but never trades again, which held
    // the round on "Waiting for all three pools" forever; leave it out
    .filter((p) => (p.trades1h ?? 0) > 0 && (p.liquidity === null || p.liquidity >= 1000))
    .sort((a, b) => (b.trades1h ?? 0) - (a.trades1h ?? 0)).slice(0, 3), [call, pools.data]);
  const addresses = lineup.map((p) => p.address);
  const { tapes, errors } = useTapes(addresses, g.phase !== 'done');
  const ready = lineup.length === 3 && lineup.every((p, i) => traded(tapes[i], now) && now - p.createdAt < DAY) && !pools.error;
  const settled = useRef(false);
  const starting = useRef(false);
  const end = call ? call.target + minute : null;
  const left = end ? Math.max(0, (end - now) / 1000) : null;

  useEffect(() => {
    if (g.phase !== 'live' || !call || settled.current) return;
    const result = scorePump(call.target, call.pick, now, call.pools.map((_, i) => tapes[i] ?? []));
    if (result.kind === 'wait') return;
    settled.current = true;
    if (result.kind === 'refund') return void g.abandon('None of the three pools traded in your minute. Your stake is back.');
    const mine = call.pools[call.pick]!;
    const winner = call.pools[result.top[0]!]!;
    const verdict = result.multiplier === PUMP_PAYS ? `${mine.name} pumped the most.` : result.multiplier === 1 ? 'A tie at the top. Stake returned.' : `${winner.name} pumped more.`;
    const move = (i: number) => {
      const l = result.legs[i]!;
      return l.candle ? `${fmtPctUnits(l.move * 100)} (${fmtPx(l.candle.o)} → ${fmtPx(l.candle.c)})` : '0% (no trades)';
    };
    g.end(result.multiplier, verdict, [
      ['Minute (UTC)', new Date(call.target).toISOString()],
      ...call.pools.map((p, i) => [`${i === call.pick ? 'Your pick · ' : ''}${p.name}`, move(i)] as [string, string]),
      ['Data', call.source],
    ], {
      mode: 'pick-pump', source: call.source === 'CoinGecko' ? 'coingecko' : 'geckoterminal', minute: call.target, pick: call.pick,
      pools: call.pools.map((p, i) => ({ pool: p.address, o: result.legs[i]!.candle?.o ?? 0, c: result.legs[i]!.candle?.c ?? 0 })), mult: result.multiplier,
    });
  }, [call, g, tapes, now]);

  const go = async () => {
    if (starting.current || !ready || picked === undefined) return;
    const lockedAt = Date.now();
    starting.current = true;
    const target = nextMinute(lockedAt + COMMIT_LEAD);
    try {
      const source = pools.data?.source ?? 'CoinGecko';
      if (await g.begin(target + minute + PUMP_GRACE, noTrade('A practice pick across three new Solana pools.'))) {
        setCall({ pools: lineup, pick: picked, target, source });
        g.commit?.({ mode: 'pick-pump', source: source === 'CoinGecko' ? 'coingecko' : 'geckoterminal', pools: lineup.map((p) => p.address), pick: picked, minute: target });
      }
    } finally { starting.current = false; }
  };

  if (g.phase === 'done') return null;
  if (lineup.length < 3) return <Panel>{pools.error ? <ErrorLine msg={pools.error} onRetry={pools.retry} />
    : <Note>{pools.data ? `${lineup.length} of 3 fresh Solana meme pools are trading right now. Checking again in a minute.` : 'Finding the busiest new Solana pools…'}</Note>}</Panel>;
  const chosen = call?.pick ?? picked;
  return <View style={{ gap: 10 }}>
    <CardHead caption="Three pools born today · pick one" right={pools.data ? <GeckoCredit source={pools.data.source} /> : null} />
    <TourTarget id="g-pick" style={{ gap: 10 }}>
      {lineup.map((p, i) => {
        const tape = tapes[i];
        const sel = chosen === i;
        return <Pressable key={p.address} onPress={() => !call && setPicked(i)} disabled={!!call} accessibilityRole="button" accessibilityState={{ selected: sel }} accessibilityLabel={`Pick ${p.name}`}
          style={({ pressed }) => ({ borderRadius: GS.radius.card, padding: 14, backgroundColor: sel ? GT.selected : pressed ? GT.panelPressed : GT.panel, borderWidth: 2, borderColor: sel ? g.def.tint : 'transparent', gap: 6 })}>
          <Row style={{ justifyContent: 'space-between', gap: 8 }}>
            <Txt v="label" lines={1} style={{ flexShrink: 1, ...FONT.displayB, fontSize: 22, letterSpacing: -0.6 }}>{p.name}</Txt>
            {sel ? <View style={{ backgroundColor: g.def.tint, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 }}><Txt v="small" color={GT.onTint} style={{ ...FONT.bold, fontSize: 11 }}>{call ? 'YOUR PICK' : 'PICKED'}</Txt></View> : null}
          </Row>
          <FactChips items={[`${fmtCount(p.trades1h ?? 0)} trades / h`, p.liquidity !== null && `Liquidity ${fmtCompactUsd(p.liquidity)}`, `${Math.max(1, Math.floor((now - p.createdAt) / 3_600_000))} h old`]} />
          <RugCheckBadge address={p.address} />
          {tape?.length ? <CandleChart seen={tape.slice(-12)} w={g.width - 28} h={72} labels={false} tint={g.def.tint} />
            : <Note>{errors[i] ? `Candles: ${errors[i]}` : 'Loading candles…'}</Note>}
          <Row><MiniPill label="GeckoTerminal ↗" onPress={() => void Linking.openURL('https://www.geckoterminal.com/solana/pools/' + p.address)} /></Row>
        </Pressable>;
      })}
    </TourTarget>
    {call ? <Panel><Clock left={left} total={120} label={left === 0 ? 'waiting for the closed candles' : 'to candle close'} />
      <Note>Scoring {utc(call.target)} to {utc(end!)}. Biggest gain from open to close wins.</Note></Panel>
      : <>
        <Note>Biggest gain next minute pays {PUMP_PAYS}×.</Note>
        {g.stakeRow}
        <TourTarget id="g-go"><Go title={picked === undefined ? 'Pick a pool' : `Pick ${lineup[picked]!.name.split(' / ')[0]}`} sub={`for the ${utc(nextMinute(now + COMMIT_LEAD))} minute`} color={g.def.tint} ink={GT.onTint}
          disabled={!ready || picked === undefined || g.busy} onPress={() => void go()} /></TourTarget>
        {!ready ? <Note>Waiting for all three pools to trade again.</Note> : null}
      </>}
  </View>;
}
