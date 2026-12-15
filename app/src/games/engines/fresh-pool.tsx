// A call covers the next whole UTC minute. Only that minute's closed, traded base-token candle can settle it.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import { getPoolCandles, getSolanaPools, type GeckoCandle, type GeckoPool, type PoolSource } from '@/data/coingecko';
import { GeckoCredit } from '@/ui/gecko-credit';
import { RugCheckBadge } from '@/ui/rug-check';
import { ErrorLine, Row, Txt } from '@/ui/kit';
import { TourTarget } from '@/tour';
import { C, FONT } from '@/ui/tokens';
import { CandleChart, CardHead, Choice, Clock, FactChips, MiniPill, Note, Panel, fmtCompactUsd, fmtPx, noTrade, type GameApi } from '../kit';

import { MINUTE as minute, nextMinute, scorePoolMinute } from '../pool-minute';
import { COMMIT_LEAD } from '@/chain/round-receipt';

const utc = (t: number) => new Date(t).toISOString().slice(11, 19) + ' UTC';
type Call = { pool: GeckoPool; side: 'up' | 'down'; target: number; source: PoolSource };

function useResource<T>(read: (() => Promise<T>) | undefined, period: number) {
  const [state, set] = useState<{ read?: () => Promise<T>; data?: T; error?: string }>({});
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!read) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    async function run() {
      try {
        const data = await read!();
        if (alive) set({ read, data });
      } catch (e) {
        if (alive) set((prev) => ({ read, data: prev.read === read ? prev.data : undefined, error: (e as Error).message }));
      } finally { if (alive) timer = setTimeout(run, period); }
    }
    void run();
    return () => { alive = false; clearTimeout(timer); };
  }, [read, period, attempt]);
  return { ...(state.read === read ? state : {}), retry: () => retry((n) => n + 1) };
}

export default function FreshPool({ g }: { g: GameApi }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const [picked, select] = useState<string>();
  const [call, setCall] = useState<Call>();
  const pools = useResource(g.phase === 'setup' ? getSolanaPools : undefined, minute);
  // busiest first: a pool that traded a lot in the last hour is the one most likely to trade in the next minute
  const candidates = useMemo(() => pools.data?.fresh && [...pools.data.fresh].sort((a, b) => (b.trades1h ?? 0) - (a.trades1h ?? 0)), [pools.data]);
  const pool = call?.pool ?? candidates?.find((p) => p.address === picked) ?? candidates?.[0];
  // A stable loader prevents an old response for a different pool appearing under this one's name.
  const address = pool?.address;
  const read = useMemo(() => address ? () => getPoolCandles(address) : undefined, [address]);
  const tape = useResource(g.phase === 'done' ? undefined : read, 10_000);
  const latest = tape.data?.at(-1);
  const available = !!latest && !!pool && recent(latest, now) && now - pool.createdAt < 86_400_000 && !tape.error && !pools.error;
  const end = call ? call.target + minute : null;
  const left = end ? Math.max(0, (end - now) / 1000) : null;
  const settled = useRef(false);
  const starting = useRef(false);

  useEffect(() => {
    if (g.phase !== 'live' || !call || !end || settled.current) return;
    const result = scorePoolMinute(call.target, call.side, now, tape.data ?? []);
    if (result.kind === 'settled') {
      settled.current = true;
      const bar = result.candle;
      const verdict = result.multiplier === 1 ? 'Flat candle. Stake returned.' : result.multiplier === 2 ? 'You called the candle.' : 'The candle went the other way.';
      g.end(result.multiplier, verdict, [
        ['Solana pool', call.pool.name], ['Pool address', call.pool.address], ['Minute (UTC)', new Date(bar.t).toISOString()],
        ['Your call', call.side], ['Open → close', fmtPx(bar.o) + ' → ' + fmtPx(bar.c)], ['Volume (USD)', String(bar.v)],
        ['Data', call.source],
      ], {
        mode: 'fresh-pool', pool: call.pool.address, source: call.source === 'CoinGecko' ? 'coingecko' : 'geckoterminal',
        side: call.side, minute: bar.t, o: bar.o, c: bar.c, v: bar.v, mult: result.multiplier,
      });
    } else if (result.kind === 'refund') {
      settled.current = true;
      g.abandon('No traded candle arrived for your minute. Your stake is back.');
    }
  }, [call, end, g, tape.data, now]);

  const go = async (side: Call['side']) => {
    if (starting.current || !available || !pool || !latest) return;
    const lockedAt = Date.now();
    if (!recent(latest, lockedAt) || lockedAt - pool.createdAt >= 86_400_000) return;
    starting.current = true;
    const target = nextMinute(lockedAt + COMMIT_LEAD);
    try {
      const source = pools.data?.source ?? 'CoinGecko';
      if (await g.begin(target + minute, noTrade('A practice call on a newly traded Solana pool.'))) {
        setCall({ pool, target, side, source });
        g.commit?.({ mode: 'fresh-pool', source: source === 'CoinGecko' ? 'coingecko' : 'geckoterminal', pool: pool.address, side, minute: target });
      }
    } finally { starting.current = false; }
  };

  if (g.phase === 'done') return null;
  if (!pool) return <Panel>{pools.error ? <ErrorLine msg={pools.error} onRetry={pools.retry} />
    : <Note>{candidates ? 'No new pump.fun meme pools in the current Solana lists. Checking again in a minute.' : 'Finding new Solana pools…'}</Note>}</Panel>;
  return <View style={{ gap: 12 }}>
    <TourTarget id="g-pick"><Panel tint={g.def.tint} style={{ gap: 12 }}>
      <CardHead caption="Born today on Solana" right={pools.data ? <GeckoCredit source={pools.data.source} /> : null} />
      <Txt v="label" style={{ ...FONT.displayB, fontSize: 28, letterSpacing: -0.8, marginTop: -6 }}>{pool.name}</Txt>
      <FactChips items={[pool.dex, `Born ${new Date(pool.createdAt).toISOString().slice(11, 16)} UTC`, pool.liquidity !== null && `Liquidity ${fmtCompactUsd(pool.liquidity)}`]} />
      <RugCheckBadge address={pool.address} />
      <Row style={{ gap: 8, flexWrap: 'wrap' }}>
        {g.phase === 'setup' && candidates && candidates.length > 1 ? <MiniPill label="Next pool ›" tint={g.def.tint} onPress={() => select(candidates[(candidates.indexOf(pool) + 1) % candidates.length]!.address)} /> : null}
        <MiniPill label="GeckoTerminal ↗" onPress={() => void Linking.openURL('https://www.geckoterminal.com/solana/pools/' + pool.address)} />
      </Row>
    </Panel></TourTarget>
    {pools.error ? <ErrorLine msg={pools.error} onRetry={pools.retry} /> : null}
    {tape.error ? <ErrorLine msg={tape.error} onRetry={tape.retry} /> : null}
    {tape.data?.length ? <Panel><CardHead caption="1-minute candles · USD" right={<GeckoCredit source={pools.data?.source} />} /><CandleChart seen={tape.data.slice(-16)} w={g.width - 34} h={170} tint={g.def.tint} /></Panel>
      : !tape.error ? <Panel><Note>{tape.data ? 'This pool has no closed candles with trades yet.' : 'Loading trades for this pool…'}</Note></Panel> : null}
    {call ? <Panel><Clock left={left} total={120} label={left === 0 ? 'waiting for the closed candle' : 'to candle close'} />
      <Note>Your call is {call.side}. Scoring {utc(call.target)} to {utc(end!)}.</Note></Panel> :
      <>{g.stakeRow}
        <TourTarget id="g-go" style={{ gap: 8, flexDirection: 'row' }}><Choice title="Up" sub="Next minute closes higher" color={C.up} onPress={() => void go('up')} disabled={!available || g.busy} />
        <Choice title="Down" sub="Next minute closes lower" color={C.down} onPress={() => void go('down')} disabled={!available || g.busy} />
        </TourTarget>
        {latest && !recent(latest, now) ? <Note>{candidates && candidates.length > 1 ? 'This pool hasn’t traded in the last few minutes. Tap Next fresh pool for a busier one, or wait for a trade.' : 'Waiting for this pool to trade again.'}</Note> : null}
      </>}
  </View>;
}

function recent(candle: GeckoCandle, now: number) {
  const age = now - (candle.t + minute);
  return age >= 0 && age <= 2 * minute;
}
