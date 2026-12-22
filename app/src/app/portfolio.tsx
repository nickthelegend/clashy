// Portfolio (/portfolio): everything you own, the way the best trading apps show it. Net worth is the same sum Home
// shows (wallet USDC + Stash cash + stocks bought through the Stash at the live on-chain price) plus your share of any
// squad chest. The chart is what you hold right now, valued at the prices Clashy's own crank recorded once a minute
// (GET /history on the sponsor relay); before the first recorded sample there is nothing, and the chart says so.
// Allocation, holdings with profit and loss, and the cash rows all come from chain reads. Nothing is invented.
import { router, type Href } from 'expo-router';
import { Image } from 'expo-image';
import { useMemo, useState, type ComponentRef } from 'react';
import { Platform, Pressable, ScrollView, Text, View, type GestureResponderEvent } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useChain } from '@/chain/useChain';
import { readPortfolio, readStash, usePoll, usePrices } from '@/chain/social';
import { readChestStakes, type ChestStake } from '@/chain/chest-stakes';
import { usePriceHistory, type PriceRange } from '@/chain/history-prices';
import { Stagger } from '@/ui/motion';
import { STOCK_ART } from '@/ui/feed';
import { ART, BackBtn, Bone, CRESTS, ErrorLine, LiveChart, LiveDot, Money, Row, SkeletonRows, Txt } from '@/ui/kit';
import { useDeskColumn } from '@/ui/layout';
import { Head, Stat } from '@/ui/practice-kit';
import { BigBtn, Segs, SignInStage } from '@/ui/stage';
import { TourScroll, TourTarget, useScreenTour, useTourScroll } from '@/tour';
import { C, FONT, S, fmtUsd } from '@/ui/tokens';

const CARD = '#111116';
const HAIR = '#1F1F27';
const CHART_H = 220;
const back = () => (router.canGoBack() ? router.back() : router.replace('/'));
const signed = (n: number) => `${n >= 0 ? '+' : '−'}$${Math.abs(n).toFixed(2)}`;
const pctText = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(2)}%`;
const when = (secs: number) => new Date(secs * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const RANGES: { key: PriceRange; label: string; secs: number; past: string }[] = [
  { key: '1h', label: '1H', secs: 3_600, past: 'Past hour' },
  { key: '24h', label: '24H', secs: 86_400, past: 'Past 24 hours' },
  { key: '7d', label: '7D', secs: 7 * 86_400, past: 'Past 7 days' },
];

/** Allocation colours: one per kind of money. */
const SLICE = { wallet: C.brand, stash: C.up, stocks: '#FFB547', chests: C.opp } as const;

const useHistory = (range: PriceRange) => usePriceHistory(range);

/** A tappable holding row: art, a name over a detail line, a value over a coloured line. */
function HoldRow({ art, name, line, value, sub, subColor, onPress, round }: {
  art: number; name: string; line: string; value: string; sub?: string; subColor?: string; onPress: () => void; round?: boolean;
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${name}, ${value}`}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 74, opacity: pressed ? 0.7 : 1 })}>
      <Image source={art} style={{ width: 50, height: 50, borderRadius: round ? 25 : 0 }} contentFit="contain" />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt v="label" lines={1}>{name}</Txt>
        <Txt v="small" lines={1} style={{ marginTop: 2 }}>{line}</Txt>
      </View>
      <View style={{ alignItems: 'flex-end', flexShrink: 0, maxWidth: '45%' }}>
        <Txt v="label" lines={1} style={{ fontVariant: ['tabular-nums'] }}>{value}</Txt>
        {sub ? <Txt v="small" color={subColor} lines={1} style={{ marginTop: 2, ...FONT.semi, fontVariant: ['tabular-nums'] }}>{sub}</Txt> : null}
      </View>
    </Pressable>
  );
}

function SignedOut({ onSignIn, status, error }: { onSignIn?: () => void; status: string; error?: string }) {
  return (
    <SignInStage loop="onInvest" title={status === 'out' ? 'All your money' : 'Wallet not ready'} onPress={status === 'out' ? onSignIn : undefined}
      note={status === 'out' ? undefined : status === 'setup' ? 'Setup required.' : error ?? 'The wallet couldn’t start.'} />
  );
}

function Loading() {
  return (
    <View style={{ marginTop: 18 }}>
      <Bone w={70} h={12} />
      <Bone w={210} h={48} r={12} style={{ marginTop: 8 }} />
      <Bone w={150} h={18} r={8} style={{ marginTop: 8 }} />
      <Bone w="100%" h={CHART_H} r={22} style={{ marginTop: 18 }} />
      <Bone w="100%" h={50} r={14} style={{ marginTop: 12 }} />
      <View style={{ marginTop: 20 }}><SkeletonRows n={3} square /></View>
    </View>
  );
}

export default function PortfolioScreen() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(720);
  const chain = useChain();
  const { me, bal, wallet, tick } = chain;
  const key = me?.toBase58();

  const prices = usePrices();
  const stash = usePoll(() => (me ? readStash(me) : Promise.resolve(null)), 6000, [key, tick]);
  const port = usePoll(() => (me ? readPortfolio(me) : Promise.resolve([])), 6000, [key, tick]);
  const chests = usePoll(() => (me ? readChestStakes(me) : Promise.resolve([] as ChestStake[])), 15_000, [key, tick]);
  const [range, setRange] = useState<PriceRange>('24h');
  const hist = useHistory(range);
  const [chartW, setChartW] = useState(0);
  const [scrub, setScrub] = useState<number | null>(null);

  const px = prices.status === 'ready' ? prices.data : {};
  const walletCash = bal ?? 0;
  const stashCash = stash.status === 'ready' && stash.data ? stash.data.balance : 0;
  const chestList = chests.status === 'ready' ? chests.data : [];
  const chestVal = chestList.reduce((a, c) => a + c.value, 0);
  // stocks: the shares in your Holding accounts (bought through the Stash), marked to the live on-chain price
  const held = (port.status === 'ready' ? port.data : []).filter((x) => x.shares > 0).map((x) => {
    const price = px[x.stock.symbol];
    const value = price ? x.shares * price : 0;
    const pnl = price ? value - x.cost : 0;
    return { ...x, price, value, pnl, pnlPct: price && x.cost > 0 ? (pnl / x.cost) * 100 : 0 };
  }).sort((a, b) => b.value - a.value);
  const unpriced = held.filter((h) => !h.price);
  const stockVal = held.reduce((a, h) => a + h.value, 0);
  const stockCost = held.reduce((a, h) => a + (h.price ? h.cost : 0), 0);
  const stockPnl = held.reduce((a, h) => a + h.pnl, 0);
  const cash = walletCash + stashCash + chestVal;
  const worth = cash + stockVal;

  // the chart: today's holdings × each recorded price, + today's cash; a sample missing a held stock is skipped
  const rangeDef = RANGES.find((r) => r.key === range)!;
  const series = useMemo(() => {
    const pts = (hist.data?.points ?? []).flatMap((pt) => {
      let v = cash;
      for (const h of held) {
        const p = pt.p[h.stock.symbol];
        if (!p) return [];
        v += h.shares * p;
      }
      return [{ t: pt.t, v }];
    });
    return pts;
  }, [hist.data, cash, held.map((h) => `${h.stock.symbol}:${h.shares}`).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const nowSecs = Math.floor(Date.now() / 1000);
  // the line ends on the live value (live on-chain prices), so it meets the big number
  const line = series.length >= 2 && !unpriced.length ? [...series, { t: nowSecs, v: worth }] : series;
  const recording = series.length < 2;
  const startV = line[0]?.v ?? worth;
  const shown = scrub !== null && line[scrub] ? line[scrub] : null;
  const headV = shown ? shown.v : worth;
  const change = headV - startV;
  const changePct = startV > 0 ? (change / startV) * 100 : 0;
  const coversRange = !!line[0] && line[0].t <= nowSecs - rangeDef.secs + 5 * 60;
  const changeLabel = shown ? when(shown.t) : coversRange ? rangeDef.past : line[0] ? `Since ${when(line[0].t)}` : rangeDef.past;
  const up = change >= 0;
  const lineColor = held.length === 0 ? C.brand : up ? C.up : C.down;

  // scrubbing: same x mapping as LiveChart (4 px left inset, 74 px right gutter for its price tag)
  const scrubAt = (x: number) => {
    if (line.length < 2 || chartW <= 0) return;
    const i = Math.round(((x - 4) / (chartW - 74)) * (line.length - 1));
    setScrub(Math.max(0, Math.min(line.length - 1, i)));
  };
  const scrubX = scrub !== null && line.length >= 2 ? 4 + (scrub / (line.length - 1)) * (chartW - 74) : null;
  const touchX = (e: GestureResponderEvent) => e.nativeEvent.locationX;
  const hover = Platform.OS === 'web' ? {
    onPointerMove: (e: { nativeEvent: { offsetX?: number } }) => { if (typeof e.nativeEvent.offsetX === 'number') scrubAt(e.nativeEvent.offsetX); },
    onPointerLeave: () => setScrub(null),
  } : {};

  // the wallet balance comes from useChain; when Solana cannot be read there is no honest net worth to show
  const balErr = bal == null ? chain.err : undefined;
  const loading = !!me && ((bal == null && !balErr) || stash.status === 'loading' || port.status === 'loading' || prices.status === 'loading' || chests.status === 'loading');
  const nothing = !loading && port.status === 'ready' && stash.status === 'ready' && worth < 0.005 && held.length === 0 && chestList.length === 0;
  const slices = [
    { key: 'wallet', label: 'Cash in wallet', value: walletCash, color: SLICE.wallet },
    { key: 'stash', label: 'Stash cash', value: stashCash, color: SLICE.stash },
    { key: 'stocks', label: 'Stocks', value: stockVal, color: SLICE.stocks },
    ...(chestList.length ? [{ key: 'chests', label: 'Squad chests', value: chestVal, color: SLICE.chests }] : []),
  ].filter((s) => s.value > 0.004);
  const ts = useTourScroll<ComponentRef<typeof ScrollView>>();
  useScreenTour('portfolio', !!me && !balErr && !loading && !nothing);

  return (
    <ScrollView ref={ts.ref} onScroll={ts.onScroll} scrollEventThrottle={16} style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ ...col, paddingTop: insets.top + 8, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + 36 }}>
      <TourScroll value={ts.scroller}>
      <Stagger>
      <Row style={{ gap: 10 }}>
        <BackBtn onPress={back} />
        <Txt v="title">Portfolio</Txt>
      </Row>

      {!me ? (
        wallet.status === 'loading' || wallet.status === 'creating' ? <Loading /> : <SignedOut onSignIn={wallet.login} status={wallet.status} error={wallet.error} />
      ) : balErr ? (
        <View style={{ marginTop: 22 }}>
          <Txt v="h2">Can’t read your wallet</Txt>
          <ErrorLine msg={balErr} onRetry={chain.refresh} />
        </View>
      ) : loading ? <Loading /> : (
        <>
          {/* net worth: one big number, cents dimmed; scrubbing the chart shows that moment instead */}
          <TourTarget id="port-worth" style={{ marginTop: 18 }}>
          <Animated.View entering={FadeInDown.duration(300)}>
            <Money value={headV} size={68} />
            <Row style={{ gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
              {!recording ? <Txt v="label" color={up ? C.up : C.down} style={{ fontVariant: ['tabular-nums'] }}>{signed(change)} ({pctText(changePct)})</Txt> : null}
              {recording ? null : <Txt v="small">{changeLabel}</Txt>}
            </Row>
          </Animated.View>
          </TourTarget>

          {nothing ? (
            <View style={{ marginTop: 22, alignItems: 'center' }}>
              <Image source={ART.coinsPile} style={{ width: 200, height: 200 }} contentFit="contain" />
              <Row style={{ gap: 10, marginTop: 18, alignSelf: 'stretch' }}>
                <BigBtn title="Add USDC" onPress={() => router.push('/wallet' as Href)} />
                <BigBtn title="Buy a stock" bg={C.s2} fg={C.ink} onPress={() => router.push('/stash' as Href)} />
              </Row>
            </View>
          ) : (
            <>
              {/* chart */}
              <TourTarget id="port-chart" style={{ marginTop: 16 }}>
              <View onLayout={(e) => setChartW(Math.floor(e.nativeEvent.layout.width))} style={{ marginHorizontal: -4 }}>
                {chartW <= 0 ? <View style={{ height: CHART_H }} /> : hist.error && !hist.data ? (
                  <View style={{ width: chartW, height: CHART_H, borderRadius: 22, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 }}>
                    <Txt v="label" style={{ textAlign: 'center' }}>No price history</Txt>
                    <View style={{ alignSelf: 'stretch', marginTop: 6 }}><ErrorLine msg={hist.error} onRetry={hist.reload} /></View>
                  </View>
                ) : !hist.data ? <Bone w={chartW} h={CHART_H} r={22} /> : recording ? (
                  <View style={{ width: chartW, height: CHART_H, borderRadius: 22, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 }}>
                    <LiveDot color={C.brandSoft} />
                    <Txt v="label" style={{ marginTop: 10, textAlign: 'center' }}>Recording prices…</Txt>
                    {hist.data.first ? <Txt v="small" style={{ marginTop: 4, textAlign: 'center', lineHeight: 18 }}>Since {when(hist.data.first)}</Txt> : null}
                  </View>
                ) : (
                  <Animated.View entering={FadeIn.duration(260)} style={{ width: chartW, height: CHART_H }}>
                    <LiveChart data={line.map((x) => x.v)} w={chartW} h={CHART_H} color={lineColor} minSpan={0.002} />
                    <View
                      style={{ position: 'absolute', left: 0, top: 0, width: chartW, height: CHART_H }}
                      onStartShouldSetResponder={() => true}
                      onResponderGrant={(e) => scrubAt(touchX(e))}
                      onResponderMove={(e) => scrubAt(touchX(e))}
                      onResponderRelease={() => setScrub(null)}
                      onResponderTerminate={() => setScrub(null)}
                      {...hover}>
                      {scrubX !== null ? <View pointerEvents="none" style={{ position: 'absolute', left: scrubX, top: 0, bottom: 0, width: 1, backgroundColor: C.muted }} /> : null}
                    </View>
                  </Animated.View>
                )}
              </View>
              <View style={{ marginTop: 10 }}><Segs name="Range" items={RANGES.map((r) => r.key)} value={range} onChange={(r) => { setScrub(null); setRange(r); }} label={(k) => RANGES.find((r) => r.key === k)!.label} /></View>
              </TourTarget>
              {hist.error && hist.data ? <ErrorLine msg={hist.error} onRetry={hist.reload} /> : null}
              {unpriced.length ? <ErrorLine msg={`No price for ${unpriced.map((h) => h.stock.symbol).join(', ')}, so the total leaves it out.`} /> : null}

              {/* quick numbers */}
              <Row style={{ gap: 8, marginTop: 26 }}>
                <Stat label="Cash" value={fmtUsd(walletCash + stashCash)} />
                <Stat label="In stocks" value={fmtUsd(stockVal)} />
                <Stat label="Stock profit" value={held.length ? signed(stockPnl) : '–'} color={held.length ? (stockPnl >= 0 ? C.up : C.down) : undefined} />
              </Row>

              {/* allocation */}
              {slices.length ? (
                <>
                  <TourTarget id="port-alloc" style={{ marginTop: 28 }}>
                    <View style={{ flexDirection: 'row', height: 22, borderRadius: 11, overflow: 'hidden', gap: 3 }}>
                      {slices.map((s) => <View key={s.key} style={{ flexGrow: s.value, flexBasis: 0, minWidth: 6, backgroundColor: s.color }} />)}
                    </View>
                    <View style={{ marginTop: 16, gap: 12 }}>
                      {slices.map((s) => (
                        <Row key={s.key} style={{ gap: 10 }}>
                          <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: s.color }} />
                          <Txt v="body" lines={1} style={{ flex: 1 }}>{s.label}</Txt>
                          <Txt v="label" style={{ fontVariant: ['tabular-nums'] }}>{worth > 0 ? `${((s.value / worth) * 100).toFixed(s.value / worth < 0.1 ? 1 : 0)}%` : '–'}</Txt>
                        </Row>
                      ))}
                    </View>
                  </TourTarget>
                </>
              ) : null}

              {/* stocks */}
              <Head title="Stocks" />
              {port.status === 'error' ? <ErrorLine msg={port.error} onRetry={port.reload} /> : held.length === 0 ? (
                <TourTarget id="port-nostocks">
                <Pressable onPress={() => router.push('/stash' as Href)} accessibilityRole="button" style={({ pressed }) => ({ backgroundColor: '#FFC94A', borderRadius: 28, height: 112, paddingLeft: 20, paddingRight: 8, flexDirection: 'row', alignItems: 'center', transform: [{ scale: pressed ? 0.98 : 1 }] })}>
                  <Text style={{ ...FONT.bold, fontSize: 24, letterSpacing: -0.9, color: '#1A1206', flex: 1 }}>Buy your first</Text>
                  {['NVDA', 'TSLA', 'AAPL'].map((k, i) => <Image key={k} source={STOCK_ART[k]} style={{ width: 62, height: 62, marginLeft: i ? -14 : 0 }} contentFit="contain" />)}
                </Pressable>
                </TourTarget>
              ) : (
                <TourTarget id="port-stocks">
                <View>
                  {held.map((h) => (
                    <HoldRow key={h.stock.symbol} art={STOCK_ART[h.stock.symbol]} name={h.stock.name}
                      line={`${h.shares.toFixed(4)} shares`}
                      value={h.price ? fmtUsd(h.value) : 'No price'}
                      sub={h.price ? `${signed(h.pnl)}${h.cost > 0 ? ` (${pctText(h.pnlPct)})` : ''}` : undefined}
                      subColor={h.pnl >= 0 ? C.up : C.down}
                      onPress={() => router.push(`/stock/${h.stock.symbol}` as Href)} />
                  ))}
                </View>
                </TourTarget>
              )}

              {/* cash */}
              <Head title="Cash" />
              <View>
                <HoldRow art={ART.logoUSDC} round name="Wallet" line="USDC" value={fmtUsd(walletCash)} onPress={() => router.push('/wallet' as Href)} />
                <HoldRow art={ART.stash} name="Stash" line={stash.status === 'ready' && !stash.data ? 'Not opened yet' : 'Savings'} value={fmtUsd(stashCash)} onPress={() => router.push('/stash' as Href)} />
              </View>
              {stash.status === 'error' ? <ErrorLine msg={stash.error} onRetry={stash.reload} /> : null}

              {/* squad chests: your pro-rata share of each chest you put money in */}
              {chestList.length ? (
                <>
                  <Head title="Your share of chests" />
                  <View>
                    {chestList.map((c) => {
                      const pnl = c.value - c.deposit;
                      return (
                        <HoldRow key={c.clan.toBase58()} art={CRESTS[((c.crest % CRESTS.length) + CRESTS.length) % CRESTS.length]} name={c.name || 'Squad'}
                          line={`Put in ${fmtUsd(c.deposit)}`} value={fmtUsd(c.value)}
                          sub={Math.abs(pnl) >= 0.005 ? signed(pnl) : undefined} subColor={pnl >= 0 ? C.up : C.down}
                          onPress={() => router.push(`/squad/${c.clan.toBase58()}` as Href)} />
                      );
                    })}
                  </View>
                </>
              ) : null}
              {chests.status === 'error' ? <ErrorLine msg={`Squad chests: ${chests.error}`} onRetry={chests.reload} /> : null}
              {prices.status === 'error' ? <ErrorLine msg={prices.error} onRetry={prices.reload} /> : null}

            </>
          )}
        </>
      )}
      </Stagger>
      </TourScroll>
    </ScrollView>
  );
}
