// Discover squads (fomo Clans style): every squad on chain ranked by combined real P&L (the chest's realised trading
// score plus members' stock positions marked to the crank's prices), the top three in a carousel, your best squad
// pinned, a search, and a drawer per squad with its banner, level, members, chest and a Join button. Starting a squad
// opens its own drawer. Squads run by chain-test accounts stay off this public board.
import { router, type Href } from 'expo-router';
import { Image } from 'expo-image';
import { useMemo, useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { PublicKey } from '@solana/web3.js';
import { isTestAccount, isTestSquad, usePoll, usePrices, useProfiles } from '@/chain/social';
import { fmtSquadScore, pnlColor, readMySquads, readSquadBoard, saveSelected, type SquadRank } from '@/chain/squads';
import { useChain } from '@/chain/useChain';
import { TourScroll, TourTarget, useScreenTour, useTourScroll } from '@/tour';
import { ART, BackBtn, Bone, ErrorLine, Pending, Row, SearchBar, SkeletonRows, Txt } from '@/ui/kit';
import { useDeskColumn, useLayout } from '@/ui/layout';
import { Step } from '@/ui/podium';
import { BigBtn, Dock, dockSpace } from '@/ui/stage';
import { GOLD, crestSrc } from '@/ui/squads/parts';
import { CreateSquadSheet, SquadSheet } from '@/ui/squads/sheets';
import { C, FONT, S } from '@/ui/tokens';

export default function DiscoverSquads() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(760);
  const { desk } = useLayout();
  const chain = useChain();
  const { me } = chain;
  const prices = usePrices();
  const profiles = useProfiles();
  const pricesReady = prices.status === 'ready';
  // the poll reads the latest prices through a ref (its closure is made once per dependency change)
  const px = useRef<Record<string, number>>({});
  if (prices.status === 'ready') px.current = prices.data;
  const board = usePoll(() => (pricesReady ? readSquadBoard(px.current) : Promise.resolve(null)), 8000, [pricesReady, chain.tick]);
  const mine = usePoll(() => (me ? readMySquads(me) : Promise.resolve([])), 6000, [me?.toBase58(), chain.tick]);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<SquadRank | null>(null);
  const [creating, setCreating] = useState(false);

  const prof = profiles.status === 'ready' ? profiles.data : new Map();
  const mySet = useMemo(() => new Set(mine.status === 'ready' ? mine.data.map((s) => s.key.toBase58()) : []), [mine]);
  // public board: hide squads whose captain is a chain-test account, unless you are in them
  const rows = board.status === 'ready' && board.data && profiles.status === 'ready'
    ? board.data.filter((s) => mySet.has(s.key.toBase58()) || (!isTestSquad(s.name) && !isTestAccount(prof.get(s.captain.toBase58())))) : [];
  const rankOf = (k: PublicKey) => rows.findIndex((r) => r.key.equals(k)) + 1;
  const list = q.trim() ? rows.filter((r) => r.name.toLowerCase().includes(q.trim().toLowerCase())) : rows;
  const top = rows.slice(0, 3);
  const myBest = rows.find((r) => mySet.has(r.key.toBase58()));
  const goTo = (k: PublicKey) => { saveSelected(k); setOpen(null); router.dismissTo({ pathname: '/clans', params: { clan: k.toBase58() } } as unknown as Href); };
  const loading = board.status === 'loading' || (board.status === 'ready' && !board.data) || profiles.status === 'loading';
  const ts = useTourScroll<ComponentRef<typeof ScrollView>>();
  useScreenTour('discover', !loading && open === null && !creating);
  const rankRows = list.map((s) => <RankRow key={s.key.toBase58()} s={s} rank={rankOf(s.key)} mine={mySet.has(s.key.toBase58())} onPress={() => setOpen(s)} />);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView ref={ts.ref} onScroll={ts.onScroll} scrollEventThrottle={16} contentContainerStyle={{ ...col, paddingTop: insets.top + 4, paddingBottom: insets.bottom + dockSpace }} keyboardShouldPersistTaps="handled">
        <TourScroll value={ts.scroller}>
        <Row style={{ gap: 10, paddingHorizontal: S.gutter, height: 48 }}>
          <BackBtn onPress={() => (router.canGoBack() ? router.back() : router.replace('/clans' as Href))} />
          <View style={{ flex: 1 }} />
        </Row>

        {/* the podium: #2, #1, #3 on gold, silver and bronze steps */}
        {loading ? (
          <View style={{ paddingHorizontal: S.gutter, marginTop: 6 }}><Bone w="100%" h={desk ? 360 : 280} r={28} /></View>
        ) : top.length ? (
          <TourTarget id="disc-podium">
            <Text style={{ ...FONT.bold, fontSize: desk ? 56 : 42, letterSpacing: desk ? -2.2 : -1.7, color: C.ink, textAlign: 'center' }}>Top squads</Text>
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginTop: 14, gap: 8, paddingHorizontal: S.gutter }}>
              {[1, 0, 2].map((i) => { const s = top[i]; return (
                <Step key={i} place={i} name={s?.name} value={s ? fmtSquadScore(s.pnl) : undefined} color={s ? pnlColor(s.pnl, C.up, C.down, C.muted) : undefined}
                  face={s ? (size) => <Image source={crestSrc(s.crest)} style={{ width: size, height: size, borderRadius: size * 0.26 }} contentFit="cover" /> : undefined}
                  onPress={() => (s ? setOpen(s) : me ? setCreating(true) : chain.wallet.login?.())} />
              ); })}
            </View>
          </TourTarget>
        ) : null}

        <View style={{ paddingHorizontal: S.gutter, marginTop: 20 }}>
          <TourTarget id="disc-search"><SearchBar value={q} onChange={setQ} placeholder="Search squads" /></TourTarget>

          {myBest && !q && rankOf(myBest.key) > 3 ? <View style={{ marginTop: 10 }}><RankRow s={myBest} rank={rankOf(myBest.key)} mine onPress={() => setOpen(myBest)} /><View style={{ height: 1, backgroundColor: C.line }} /></View> : null}
          <View style={{ height: 8 }} />
          {loading ? <SkeletonRows n={5} square /> : board.status === 'error' ? <ErrorLine msg="Squads are offline right now." onRetry={board.reload} /> : list.length === 0 ? (
            q ? <Pending art={ART.emptySearch} title="No squads match" action="Start a squad" onAction={() => setCreating(true)} />
              : <Pending art={ART.clubhouse} title="No squads yet" action="Start a squad" onAction={() => setCreating(true)} />
          ) : (
            // the tour lights the first three rows; the rest follow outside it
            <>
              <TourTarget id="disc-list">{rankRows.slice(0, 3)}</TourTarget>
              {rankRows.slice(3)}
            </>
          )}
        </View>
        </TourScroll>
      </ScrollView>

      <Dock max={760}>
        <TourTarget id="disc-create"><Row><BigBtn title="Start a squad" onPress={() => (me ? setCreating(true) : chain.wallet.login?.())} /></Row></TourTarget>
      </Dock>

      <SquadSheet squad={open} rank={open ? rankOf(open.key) : 0} mine={!!open && mySet.has(open.key.toBase58())} profiles={prof} chain={chain} onClose={() => setOpen(null)} onOpen={goTo} />
      <CreateSquadSheet open={creating} onClose={() => setCreating(false)} chain={chain} onCreated={(k) => { setCreating(false); goTo(k); }} />
    </View>
  );
}

function RankRow({ s, rank, mine, onPress }: { s: SquadRank; rank: number; mine: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${rank}. ${s.name}, ${fmtSquadScore(s.pnl)}`} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 72, opacity: pressed ? 0.7 : 1 })}>
      <Txt v="label" color={rank <= 3 ? GOLD : C.muted} style={{ width: 22, textAlign: 'center' }}>{rank}</Txt>
      <Image source={crestSrc(s.crest)} style={{ width: 52, height: 52, borderRadius: 15 }} contentFit="cover" />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt v="label" lines={1} color={mine ? C.brandSoft : C.ink}>{s.name}</Txt>
        <Txt v="small" lines={1}>{s.atWar ? 'At war' : `${s.members} member${s.members === 1 ? '' : 's'}`}</Txt>
      </View>
      <Txt v="label" color={pnlColor(s.pnl, C.up, C.down, C.muted)} style={{ fontSize: 17, fontVariant: ['tabular-nums'] }}>{fmtSquadScore(s.pnl)}</Txt>
    </Pressable>
  );
}
