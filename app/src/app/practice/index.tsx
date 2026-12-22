// Practice: /practice. Paper trading on real, live markets: Jupiter Perps (practice caps leverage at 50x) first, then crypto, pump.fun
// memecoins and tokenized stocks. A $10,000 paper balance on this device (per wallet when signed in), open trades with live P&L
// and liquidation prices, every market with its live Jupiter price, and the history of closed trades. No real USDC
// moves anywhere on this screen.
import { router, type Href } from 'expo-router';
import { useMemo, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Image } from 'expo-image';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { VENUES, ago, fmtPrice, signedUsd, summary, useCatalog, useLiquidations, useOrderFills, usePractice, usePrices, type Kind, type Market, type Position, type Px, type Venue } from '@/chain/practice';
import { VenueChip } from '@/ui/orderbook';
import { ART, BackBtn, Bone, ChangePill, ErrorLine, Money, Row, SearchBar, SkeletonRows, Txt } from '@/ui/kit';
import { useDeskColumn, useLayout } from '@/ui/layout';
import { Big, Segs } from '@/ui/stage';
import { TourScroll, TourTarget, useScreenTour, useTourScroll } from '@/tour';
import { BarBtn, CloseSheet, EmptyCard, Head, LiquidatedNotice, MarketLogo, OpenTrade, PaperBadge, ShareTrade, SideTag, Stat, myTradeHref } from '@/ui/practice-kit';
import { Sheet } from '@/ui/sheet';
import { C, FONT, S, fmtUsd } from '@/ui/tokens';

const back = () => (router.canGoBack() ? router.back() : router.replace('/'));
const TABS: { key: Kind; label: string }[] = [
  { key: 'perp', label: 'Perps' }, { key: 'crypto', label: 'Crypto' }, { key: 'meme', label: 'Memes' }, { key: 'stock', label: 'Stocks' },
];
const count = (n: number) => n.toLocaleString('en-US');
const usd2 = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function sub(m: Market, px?: Px) {
  if (m.kind === 'stock') return m.ticker ?? `${m.symbol}x`;
  if (m.kind === 'meme') { const cap = m.circSupply && px ? m.circSupply * px.usdPrice : m.mcap; return cap !== undefined ? `${fmtUsd(cap, { compact: true })} cap` : m.symbol; }
  if (m.kind === 'perp') return `Up to ${m.maxLev}x`;
  return m.symbol;
}

function MarketRow({ m, px }: { m: Market; px?: Px }) {
  const ch = px?.change24h ?? m.change24h;
  return (
    <Pressable onPress={() => router.push(`/practice/${m.id}` as Href)} accessibilityRole="button" accessibilityLabel={`Practice ${m.name}`}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 74, opacity: pressed ? 0.7 : 1 })}>
      <MarketLogo m={m} size={50} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt v="label" lines={1}>{m.name}</Txt>
        <Row style={{ gap: 6, marginTop: 2 }}>
          {m.kind === 'perp' && m.venue ? <VenueChip venue={m.venue} small /> : null}
          <Txt v="small" lines={1} style={{ flexShrink: 1 }}>{sub(m, px)}</Txt>
        </Row>
      </View>
      <View style={{ alignItems: 'flex-end', maxWidth: '42%' }}>
        {px ? <Txt v="label" lines={1} style={{ fontVariant: ['tabular-nums'] }}>{fmtPrice(px.usdPrice)}</Txt> : <Bone w={64} h={14} />}
        {ch !== undefined ? <ChangePill pct={ch} /> : null}
      </View>
    </Pressable>
  );
}

function HistoryRow({ c }: { c: import('@/chain/practice').Closed }) {
  return (
    <Pressable onPress={() => router.push(myTradeHref(c))} accessibilityRole="button" accessibilityLabel={`${c.symbol} trade, ${signedUsd(c.pnl)}`}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 74, opacity: pressed ? 0.7 : 1 })}>
      <MarketLogo m={c} size={50} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Row style={{ gap: 6 }}><Txt v="label" lines={1} style={{ flexShrink: 1 }}>{c.symbol}</Txt><SideTag p={c} /></Row>
        <Txt v="small" lines={1} color={c.reason === 'liquidated' ? C.down : C.muted}>{c.reason === 'liquidated' ? 'Liquidated ' : ''}{ago(c.closedAt)}</Txt>
      </View>
      <Txt v="label" color={c.pnl >= 0 ? C.up : C.down} style={{ fontSize: 17, fontVariant: ['tabular-nums'] }}>{signedUsd(c.pnl)}</Txt>
      <ShareTrade p={c} />
    </Pressable>
  );
}

export default function PracticeHome() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(720);
  const pr = usePractice();
  const { desk: wide } = useLayout();
  const { cat, error: catErr, reload } = useCatalog();
  const [tab, setTab] = useState<Kind>('perp');
  const [q, setQ] = useState('');
  const [closing, setClosing] = useState<Position | null>(null);
  const [resetting, setResetting] = useState(false);
  const [resetErr, setResetErr] = useState<string>();
  const [allHistory, setAllHistory] = useState(false);
  const [venue, setVenue] = useState<Venue | 'all'>('all');
  const [cancelErr, setCancelErr] = useState<string>();

  const all = useMemo(() => (cat ? [...cat.stocks, ...cat.crypto, ...cat.perps, ...cat.memes] : []), [cat]);
  const query = q.trim().toLowerCase();
  const list = useMemo(() => {
    if (!cat) return [];
    if (query) return all.filter((m) => m.name.toLowerCase().includes(query) || m.symbol.toLowerCase().includes(query) || (m.ticker ?? '').toLowerCase().includes(query) || m.mint === q.trim()).slice(0, 40);
    const perps = venue === 'all' ? cat.perps : cat.perps.filter((m) => m.venue === venue);
    return { stock: cat.stocks, crypto: cat.crypto, perp: perps, meme: cat.memes }[tab].slice(0, 60);
  }, [cat, all, tab, query, q, venue]);
  const perpTotal = cat ? (venue === 'all' ? cat.perps.length : cat.perps.filter((m) => m.venue === venue).length) : 0;

  const openMints = [...(pr.book?.open.map((p) => p.mint) ?? []), ...(pr.book?.orders?.map((o) => o.mint) ?? [])].join(',');
  const mints = useMemo(() => [...list.map((m) => m.mint), ...(openMints ? openMints.split(',') : [])], [list, openMints]);
  const { prices, error: pxErr, at } = usePrices(mints);
  const liq = useLiquidations(pr, prices);
  const fills = useOrderFills(pr);
  const orders = pr.book?.orders ?? [];
  const s = pr.book ? summary(pr.book, prices) : null;
  const closed = pr.book?.closed ?? [];
  const shownHistory = allHistory ? closed : closed.slice(0, 10);
  const ts = useTourScroll<ComponentRef<typeof ScrollView>>();
  useScreenTour('practice', pr.ready);

  const done = (pr.book?.clashes ?? []).filter((c) => c.result === 'won' || c.result === 'lost');
  const won = done.filter((c) => c.result === 'won').length;
  const record = done.length ? `You ${won}, Bot ${done.length - won}` : null;

  const doReset = async () => {
    setResetErr(undefined);
    try { await pr.reset(); setResetting(false); } catch (e) { setResetErr((e as Error).message); }
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView ref={ts.ref} onScroll={ts.onScroll} scrollEventThrottle={16} style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ ...col, paddingTop: insets.top + 8, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + 40 }}>
        <TourScroll value={ts.scroller}>
        <Row style={{ gap: 10, height: 48 }}>
          <BackBtn onPress={back} />
          <View style={{ flex: 1 }} />
          <Pressable onPress={() => { setResetErr(undefined); setResetting(true); }} disabled={!pr.ready} accessibilityRole="button" accessibilityLabel="Reset to $10,000"
            style={({ pressed }) => ({ height: 44, paddingHorizontal: 18, borderRadius: 22, backgroundColor: C.s2, justifyContent: 'center', opacity: pr.ready ? 1 : 0.5, transform: [{ scale: pressed ? 0.96 : 1 }] })}>
            <Txt v="label">Reset</Txt>
          </Pressable>
        </Row>

        <TourTarget id="prac-balance" style={{ marginTop: 6 }}>
        <Animated.View entering={FadeIn.duration(260)}>
          <View style={{ alignItems: 'center', gap: 6 }}>
            {s ? <Money value={s.value} size={wide ? 88 : 64} /> : <Bone w={220} h={70} r={18} />}
            <PaperBadge />
          </View>
          <Row style={{ gap: 8, marginTop: 24 }}>
            <Stat label="All time" value={s ? signedUsd(s.allTime) : '…'} color={s && s.allTime !== 0 ? (s.allTime > 0 ? C.up : C.down) : undefined} />
            <Stat label="Today" value={s ? signedUsd(s.today) : '…'} color={s && s.today !== 0 ? (s.today > 0 ? C.up : C.down) : undefined} />
            <Stat label="Wins" value={s && s.winRate !== null ? `${Math.round(s.winRate)}%` : '–'} />
          </Row>
        </Animated.View>
        </TourTarget>
        {liq.last ? <LiquidatedNotice c={liq.last} onDismiss={liq.dismiss} /> : null}

        {/* the practice clash against the bot */}
        <TourTarget id="prac-bot" style={{ marginTop: 22 }}>
        <Pressable onPress={() => router.push('/practice/clash' as Href)} accessibilityRole="button" accessibilityLabel="Practice clash against Clashy Bot"
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', height: 132, paddingLeft: 22, borderRadius: 30, overflow: 'hidden', backgroundColor: '#FF7FB0', transform: [{ scale: pressed ? 0.98 : 1 }] })}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ ...FONT.bold, fontSize: 28, letterSpacing: -1.1, color: '#2A0216' }}>{pr.book?.liveClash ? 'Back to it' : 'Clash the Bot'}</Text>
            <Text style={{ ...FONT.semi, fontSize: 16, color: '#2A0216', opacity: 0.8 }}>{record ?? '60 seconds'}</Text>
          </View>
          <Image source={ART.tileDuel} style={{ width: 130, height: 130, marginRight: 8 }} contentFit="contain" />
        </Pressable>
        </TourTarget>

        {/* open trades */}
        {pr.book?.open.length ? (
          <>
            <Head title="Open trades" />
            <View style={{ gap: 10 }}>
              {pr.book.open.map((p) => <OpenTrade key={p.id} p={p} px={prices[p.mint]} onClose={() => setClosing(p)} onPress={() => router.push(myTradeHref(p))} />)}
            </View>
          </>
        ) : null}

        {fills.last ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.upBg, borderRadius: 18, padding: 12, marginTop: 14 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Txt v="label" color={C.up}>Limit order filled</Txt>
              <Txt v="small" style={{ marginTop: 2 }}>{fills.last.symbol} {fills.last.side} {fills.last.lev}x at {fmtPrice(fills.last.entry)}</Txt>
            </View>
            <Pressable accessibilityRole="button" onPress={fills.dismiss} hitSlop={8} style={{ height: 44, paddingHorizontal: 10, justifyContent: 'center' }}><Txt v="small" color={C.ink}>OK</Txt></Pressable>
          </View>
        ) : null}

        {orders.length ? (
          <>
            <Head title="Orders" />
            <View>
              {orders.map((o) => (
                <Pressable key={o.id} onPress={() => router.push(`/practice/${o.marketId}` as Href)}
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 74, opacity: pressed ? 0.7 : 1 })}>
                  <MarketLogo m={o as unknown as Market} size={50} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Row style={{ gap: 6 }}><Txt v="label" lines={1} style={{ flexShrink: 1 }}>{o.symbol}</Txt><SideTag p={{ kind: 'perp', side: o.side, lev: o.lev }} /></Row>
                    <Txt v="small" lines={1} style={{ marginTop: 2 }}>{usd2(o.margin)} at {fmtPrice(o.limit)}</Txt>
                  </View>
                  <Pressable onPress={() => { setCancelErr(undefined); pr.cancel(o.id).catch((e) => setCancelErr((e as Error).message)); }} accessibilityRole="button" accessibilityLabel="Cancel order"
                    style={({ pressed }) => ({ height: 44, paddingHorizontal: 18, borderRadius: 22, backgroundColor: C.s2, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.96 : 1 }] })}>
                    <Txt v="label">Cancel</Txt>
                  </Pressable>
                </Pressable>
              ))}
            </View>
            {cancelErr ? <ErrorLine msg={cancelErr} /> : null}
          </>
        ) : null}

        {/* markets */}
        <Head title="Markets" />
        <TourTarget id="prac-markets">
          <Segs name="Kind of market" items={TABS.map((t) => t.key)} value={tab} onChange={(k) => { setTab(k); setQ(''); }} label={(k) => TABS.find((t) => t.key === k)!.label} />
          <View style={{ marginTop: 10 }}>
            <SearchBar value={q} onChange={setQ} placeholder="Search markets" />
          </View>
        </TourTarget>
        {tab === 'perp' && !query && cat ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 10, marginHorizontal: -S.gutter }} contentContainerStyle={{ paddingHorizontal: S.gutter, gap: 8 }}>
            {(['all', 'phoenix', 'pacifica', 'jupiter'] as const).map((v) => {
              const on = venue === v;
              return (
                <Pressable key={v} onPress={() => setVenue(v)} accessibilityRole="button" accessibilityState={{ selected: on }}
                  style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: on ? '#2B2640' : 'transparent', flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Txt v="label" color={on ? C.brandSoft : C.muted}>{v === 'all' ? 'All' : VENUES[v].name}</Txt>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}
        {tab === 'perp' && cat && Object.keys(cat.venueErrors).length ? (
          <ErrorLine msg={Object.entries(cat.venueErrors).map(([v, e]) => `${VENUES[v as Venue].name}: ${e}`).join(' ')} onRetry={reload} />
        ) : null}
        {pxErr ? <ErrorLine msg={pxErr} /> : null}
        <View style={{ marginTop: 10 }}>
          {catErr && !cat ? (
            <ErrorLine msg={catErr} onRetry={reload} />
          ) : !cat ? (
            <SkeletonRows n={6} />
          ) : list.length === 0 ? (
            query ? (
              <EmptyCard art={ART.emptySearch} title="No match" />
            ) : (
              <EmptyCard art={ART.emptySearch} title="No markets right now" />
            )
          ) : (
            <View>
              {list.map((m) => <MarketRow key={m.id} m={m} px={prices[m.mint]} />)}
            </View>
          )}
        </View>
        {cat && !query && tab === 'meme' ? <Txt v="small" style={{ marginTop: 8, lineHeight: 17 }}>Memecoins can go to zero.</Txt> : null}
        {cat && !query && tab === 'perp' && perpTotal > list.length ? (
          <Txt v="small" style={{ marginTop: 8, lineHeight: 17 }}>Search for {perpTotal - list.length} more.</Txt>
        ) : null}

        {/* history */}
        {closed.length ? (
          <>
            <Head title="History" />
            {shownHistory.map((c) => <HistoryRow key={c.id} c={c} />)}
            {closed.length > 10 ? (
              <Pressable onPress={() => setAllHistory((x) => !x)} accessibilityRole="button" style={{ height: 52, alignItems: 'center', justifyContent: 'center' }}>
                <Txt v="label" color={C.brandSoft}>{allHistory ? 'Show fewer' : `All ${closed.length}`}</Txt>
              </Pressable>
            ) : null}
          </>
        ) : null}

        <Txt v="small" style={{ marginTop: 26, textAlign: 'center' }}>Saved on this device</Txt>
        </TourScroll>
      </ScrollView>

      <CloseSheet p={closing} px={closing ? prices[closing.mint] : undefined} pr={pr} onClose={() => setClosing(null)} />

      <Sheet open={resetting} onClose={() => setResetting(false)}>
        <View style={{ alignItems: 'center', paddingTop: 4 }}>
          <Big center size={34}>Reset to $10,000?</Big>
          <Txt v="body" color={C.muted} style={{ textAlign: 'center', marginTop: 8 }}>This wipes your trades and history.</Txt>
        </View>
        {resetErr ? <ErrorLine msg={resetErr} /> : null}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 18 }}>
          <BarBtn title="Keep them" bg={C.s2} fg={C.ink} onPress={() => setResetting(false)} h={58} />
          <BarBtn title="Reset" bg={C.down} fg="#1F0402" onPress={doReset} h={58} />
        </View>
      </Sheet>
    </View>
  );
}
