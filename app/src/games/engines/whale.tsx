// Whale Call (Long Tail edition, Dec 12): a trade of $1,000 or more just hit one of CoinGecko's trending Solana pools.
// FOLLOW the whale or FADE it over the next whole UTC minute; that minute's closed candle settles it
// (../pool-minute.ts scorePoolMinute). The whale's own Solana transaction is one tap away, and it goes on the receipt.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import { getPoolCandles, getWhales, type Whale } from '@/data/coingecko';
import { GeckoCredit } from '@/ui/gecko-credit';
import { RugCheckBadge } from '@/ui/rug-check';
import { ErrorLine, Row, Txt } from '@/ui/kit';
import { TourTarget } from '@/tour';
import { C, FONT } from '@/ui/tokens';
import { CandleChart, CardHead, Choice, Clock, FactChips, MiniPill, Note, Panel, Tag, fmtCompactUsd, fmtPx, noTrade, type GameApi } from '../kit';
import { MINUTE, nextMinute, scorePoolMinute } from '../pool-minute';
import { WHALE_FRESH_MS, whaleSide } from '../long-tail-rules';
import { COMMIT_LEAD } from '@/chain/round-receipt';

const utc = (t: number) => new Date(t).toISOString().slice(11, 19) + ' UTC';
const ago = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s ago` : `${Math.floor(ms / 60_000)} min ago`);
type Call = { whale: Whale; call: 'follow' | 'fade'; side: 'up' | 'down'; target: number };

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

export default function WhaleCall({ g }: { g: GameApi }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const [skip, setSkip] = useState(0);
  const [call, setCall] = useState<Call>();
  const feed = usePoll(g.phase === 'setup' ? getWhales : undefined, 15_000);
  const fresh = useMemo(() => (feed.data?.whales ?? []).filter((w) => now - w.at <= WHALE_FRESH_MS), [feed.data, now]);
  const whale = call?.whale ?? (fresh.length ? fresh[skip % fresh.length] : undefined);
  const address = whale?.pool;
  const readTape = useMemo(() => (address ? () => getPoolCandles(address) : undefined), [address]);
  const tape = usePoll(g.phase === 'done' ? undefined : readTape, 10_000);
  const settled = useRef(false);
  const starting = useRef(false);
  const source = feed.data?.source ?? 'CoinGecko';
  const end = call ? call.target + MINUTE : null;

  useEffect(() => {
    if (g.phase !== 'live' || !call || settled.current) return;
    const r = scorePoolMinute(call.target, call.side, now, tape.data ?? []);
    if (r.kind === 'wait') return;
    settled.current = true;
    if (r.kind === 'refund') return void g.abandon('No traded candle arrived for your minute. Your stake is back.');
    const bar = r.candle;
    const w = call.whale;
    const verdict = r.multiplier === 1 ? 'Flat minute. Stake returned.' : r.multiplier === 2 ? (call.call === 'follow' ? 'You rode the whale.' : 'You faded the whale and won.') : (call.call === 'follow' ? 'The whale was wrong this minute.' : 'The whale was right this minute.');
    g.end(r.multiplier, verdict, [
      ['Solana pool', w.name], ['Whale trade', `${w.kind === 'buy' ? 'Buy' : 'Sell'} of ${fmtCompactUsd(w.usd)} at ${utc(w.at)}`],
      ['Whale transaction', w.tx], ['Your call', `${call.call === 'follow' ? 'Follow' : 'Fade'} (${call.side})`],
      ['Minute (UTC)', new Date(bar.t).toISOString()], ['Open → close', `${fmtPx(bar.o)} → ${fmtPx(bar.c)}`], ['Data', source],
    ], { mode: 'whale-call', source: source === 'CoinGecko' ? 'coingecko' : 'geckoterminal', pool: w.pool, whale: w.tx, kind: w.kind, usd: w.usd,
      call: call.call, minute: bar.t, o: bar.o, c: bar.c, mult: r.multiplier });
  }, [call, g, tape.data, now, source]);

  const go = async (choice: Call['call']) => {
    if (starting.current || !whale || now - whale.at > WHALE_FRESH_MS || !tape.data?.length) return;
    starting.current = true;
    const target = nextMinute(Date.now() + COMMIT_LEAD);
    try {
      if (await g.begin(target + MINUTE, noTrade('A practice call on a whale trade in a trending Solana pool.'))) setCall({ whale, call: choice, side: whaleSide(whale.kind, choice), target });
    } finally { starting.current = false; }
  };

  if (g.phase === 'done') return null;
  if (!whale) return <Panel>{feed.error ? <ErrorLine msg={feed.error} onRetry={feed.retry} />
    : <Note>{feed.data ? `No trade of $${feed.data.minUsd.toLocaleString('en-US')} or more on CoinGecko’s ${feed.data.pools} trending Solana pools in the last five minutes. Checking every 15 s.` : 'Watching CoinGecko’s trending Solana pools for whales…'}</Note>}</Panel>;
  const buy = whale.kind === 'buy';
  return <View style={{ gap: 12 }}>
    <TourTarget id="g-pick"><Panel tint={buy ? C.up : C.down} style={{ gap: 10 }}>
      <CardHead caption={`Whale ${buy ? 'buy' : 'sell'} · ${ago(now - whale.at)}`} right={<GeckoCredit source={source} />} />
      <Row style={{ alignItems: 'center', gap: 10, marginTop: -6 }}>
        <Txt v="label" color={buy ? C.up : C.down} style={{ ...FONT.displayB, fontSize: 40, letterSpacing: -1.2, fontVariant: ['tabular-nums'] }}>{fmtCompactUsd(whale.usd)}</Txt>
        <Tag text={buy ? 'BUY' : 'SELL'} color={buy ? C.up : C.down} />
      </Row>
      <FactChips items={[whale.name, whale.dex, whale.liquidity !== null && `Liquidity ${fmtCompactUsd(whale.liquidity)}`]} />
      <RugCheckBadge address={whale.pool} />
      <Row style={{ gap: 8, flexWrap: 'wrap' }}>
        {g.phase === 'setup' && fresh.length > 1 ? <MiniPill label={`Next whale · ${(skip % fresh.length) + 1}/${fresh.length}`} tint={g.def.tint} onPress={() => setSkip((n) => n + 1)} /> : null}
        <MiniPill label={`Whale tx ${whale.tx.slice(0, 4)}…${whale.tx.slice(-4)} · Solscan ↗`} onPress={() => void Linking.openURL('https://solscan.io/tx/' + whale.tx)} />
      </Row>
    </Panel></TourTarget>
    {tape.error ? <ErrorLine msg={tape.error} onRetry={tape.retry} /> : null}
    {tape.data?.length ? <Panel><CardHead caption="1-minute candles · USD" right={<GeckoCredit source={source} />} /><CandleChart seen={tape.data.slice(-16)} w={g.width - 34} h={160} tint={g.def.tint} /></Panel>
      : !tape.error ? <Panel><Note>{tape.data ? 'This pool has no closed candles with trades yet.' : 'Loading candles…'}</Note></Panel> : null}
    {call ? <Panel><Clock left={end ? Math.max(0, (end - now) / 1000) : null} total={120} label={end && now >= end ? 'waiting for the closed candle' : 'to candle close'} />
      <Note>You {call.call === 'follow' ? 'followed' : 'faded'} the whale: {call.side}. Scoring {utc(call.target)} to {utc(call.target + MINUTE)}.</Note></Panel>
      : <>
        {g.stakeRow}
        <TourTarget id="g-go" style={{ gap: 8, flexDirection: 'row' }}>
          <Choice title="Follow" sub={buy ? 'It keeps pumping' : 'It keeps dumping'} color={buy ? C.up : C.down} onPress={() => void go('follow')} disabled={!tape.data?.length || g.busy} />
          <Choice title="Fade" sub={buy ? 'The pump fades' : 'The dip gets bought'} color={buy ? C.down : C.up} onPress={() => void go('fade')} disabled={!tape.data?.length || g.busy} />
        </TourTarget>
      </>}
  </View>;
}
