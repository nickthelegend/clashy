import { Image } from 'expo-image';
// Desktop shell pieces: collapsible sidebar (D1 full ↔ D2 icon rail) and the right rail.
import { router, type Href } from 'expo-router';
import { TabTrigger } from 'expo-router/ui';
import type { TabTriggerSlotProps } from 'expo-router/ui';
import { ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import type { PublicKey } from '@solana/web3.js';
import { COIN_SYMBOLS } from '@/chain/client';
import { useFeed, useLiveCounts, type FeedDuel } from '@/chain/reads';
import { ago, isTestAccount, useProfiles, useRakeBps, winnerTakes, type Profile } from '@/chain/social';
import { Collapse, Swords } from './icons';
import { TabIcon } from './tab-icons';
import { TourTarget } from '@/tour';
import { MarketRail } from './market-rail';
import { ART, Btn, LiveDot, PfpImage, Row, Txt, Wordmark } from './kit';
import { C, F, FONT, R } from './tokens';
import { stakeAmt, usdcAmt } from './money-copy';

type NavProps = Omit<TabTriggerSlotProps, 'ref'> & { label: string; icon: (on: boolean) => ReactNode; collapsed: boolean; tour: string };
function NavItem({ label, icon, collapsed, tour, isFocused, ref: _r, ...props }: NavProps & { ref?: unknown }) {
  return (
    <TourTarget id={tour}>
    <Pressable {...props} style={({ hovered }: { hovered?: boolean }) => ({
      flexDirection: 'row', alignItems: 'center', gap: 12, height: 44, borderRadius: R.md,
      paddingHorizontal: collapsed ? 0 : 12, justifyContent: collapsed ? 'center' : 'flex-start',
      backgroundColor: isFocused ? C.s2 : hovered ? '#0E0E10' : 'transparent',
    })}>
      {icon(!!isFocused)}
      {collapsed ? null : <Text style={{ ...FONT.semi, fontSize: 15, color: isFocused ? C.ink : C.muted }}>{label}</Text>}
    </Pressable>
    </TourTarget>
  );
}

const NAV: { name: string; label: string; tour: string; icon: (on: boolean) => ReactNode }[] = [
  { name: 'index', label: 'Home', tour: 'tab-home', icon: (on) => <TabIcon name="home" on={on} size={26} /> },
  { name: 'chats', label: 'Chats', tour: 'tab-chats', icon: (on) => <TabIcon name="chats" on={on} size={26} /> },
  { name: 'arena', label: 'Play', tour: 'tab-play', icon: (on) => <TabIcon name="play" on={on} size={26} /> },
  { name: 'clans', label: 'Squads', tour: 'tab-squads', icon: (on) => <TabIcon name="squads" on={on} size={26} /> },
  { name: 'profile', label: 'Profile', tour: 'tab-you', icon: (on) => <TabIcon name="you" on={on} size={26} /> },
];

export function Sidebar({ collapsed, onToggle, standalone }: { standalone?: boolean; collapsed: boolean; onToggle: () => void }) {
  return (
    <View style={{ width: collapsed ? 76 : 236, borderRightWidth: 1, borderRightColor: C.line, paddingVertical: 16, paddingHorizontal: collapsed ? 12 : 14 }}>
      <Row style={{ justifyContent: collapsed ? 'center' : 'space-between', marginBottom: 18, paddingHorizontal: collapsed ? 0 : 6 }}>
        {collapsed ? null : <Wordmark height={22} />}
        <Pressable onPress={onToggle} accessibilityRole="button" accessibilityLabel={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} style={{ width: 44, height: 44, margin: -12, alignItems: 'center', justifyContent: 'center' }}>
          <Collapse size={20} color={C.muted} open={!collapsed} />
        </Pressable>
      </Row>
      <View style={{ gap: 4 }}>
        {NAV.map((n) => standalone ? (
          <NavItem key={n.name} label={n.label} icon={n.icon} collapsed={collapsed} tour={n.tour}
            onPress={() => router.navigate((n.name === 'index' ? '/' : '/' + n.name) as Href)} />
        ) : (
          <TabTrigger key={n.name} name={n.name} asChild>
            <NavItem label={n.label} icon={n.icon} collapsed={collapsed} tour={n.tour} />
          </TabTrigger>
        ))}
        <Pressable onPress={() => router.push('/games' as never)} accessibilityRole="button" accessibilityLabel="Games" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, height: 44, borderRadius: R.md, paddingHorizontal: collapsed ? 0 : 12, justifyContent: collapsed ? 'center' : 'flex-start', marginTop: 10 }}>
          <Image source={ART.tileRoyale} style={{ width: 26, height: 26 }} contentFit="contain" />
          {collapsed ? null : <Text style={{ ...FONT.semi, fontSize: 15, color: C.muted }}>Games</Text>}
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => router.push('/wallet')} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, height: 44, borderRadius: R.md, paddingHorizontal: collapsed ? 0 : 12, justifyContent: collapsed ? 'center' : 'flex-start' }}>
          <TabIcon name="wallet" on={false} size={26} />
          {collapsed ? null : <Text style={{ ...FONT.semi, fontSize: 15, color: C.muted }}>Wallet</Text>}
        </Pressable>
      </View>
      <View style={{ flex: 1 }} />
      {collapsed ? (
        <Pressable accessibilityRole="button" onPress={() => router.push('/arena')} style={{ height: 52, borderRadius: 14, backgroundColor: C.brand, alignItems: 'center', justifyContent: 'center' }}>
          <Image source={ART.sidebarBattle} style={{ width: 30, height: 30 }} contentFit="contain" />
        </Pressable>
      ) : (
        <Btn title="Battle" h={52} icon={<Swords size={18} color={C.onBrand} />} onPress={() => router.push('/arena')} />
      )}
    </View>
  );
}

/** Right rail: clashes on chain (live first, then waiting, then results), the live market list, and two ways in. */
export function RightRail() {
  const counts = useLiveCounts();
  const feed = useFeed();
  const rake = useRakeBps();
  const live = feed.status === 'ready' ? feed.data.live : [];
  // Live clashes first, then challenges waiting for a rival, then the latest results, so the rail is never blank.
  const profiles = useProfiles();
  const prof = profiles.status === 'ready' ? profiles.data : new Map<string, Profile>();
  const nameOf = (k: PublicKey) => prof.get(k.toBase58())?.name ?? `${k.toBase58().slice(0, 4)}…${k.toBase58().slice(-4)}`;
  // the automated test suites' accounts stay off the public rail, as on Home
  const real = (d: FeedDuel) => !isTestAccount(prof.get(d.creator.toBase58())) && !isTestAccount(prof.get(d.joiner.toBase58()));
  const rows = feed.status === 'ready' ? [
    ...feed.data.live.map((d) => ({ d, tag: 'live' as const })),
    ...feed.data.open.map((d) => ({ d, tag: 'open' as const })),
    ...feed.data.settled.filter(real).map((d) => ({ d, tag: 'settled' as const })),
  ].slice(0, 5) : [];
  const c = counts.status === 'ready' ? counts.data : null;
  return (
    <ScrollView style={{ width: 340, flexGrow: 0, flexShrink: 0, borderLeftWidth: 1, borderLeftColor: C.line }} contentContainerStyle={{ padding: 16, gap: 22 }}>
      {rows.length ? <View style={{ gap: 6 }}>
        <Row style={{ justifyContent: 'space-between', paddingHorizontal: 6 }}>
          <Txt v="h2">{live.length ? 'Live clashes' : 'Latest clashes'}</Txt>
          {live.length ? <Row style={{ gap: 6 }}><LiveDot color={C.down} /><Txt v="small">{`${live.length} live`}</Txt></Row> : null}
        </Row>
        {rows.map(({ d, tag }) => (
          <Pressable key={d.key.toBase58()} onPress={() => router.push((tag === 'settled' ? `/match/${d.key.toBase58()}` : `/clash?join=${d.key.toBase58()}`) as Href)} accessibilityRole="button" accessibilityLabel={`${COIN_SYMBOLS[d.coin] ?? 'Coin'} clash, ${tag}`}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 5, paddingHorizontal: 6, opacity: pressed ? 0.6 : 1 })}>
            {(() => {
              const tie = d.winner === 3;
              const [w, l] = d.winner === 1 ? [d.creator, d.joiner] : [d.joiner, d.creator];
              const who = tag === 'settled' && !tie ? w : d.creator;
              return (
                <>
                  <PfpImage seed={who.toBase58()} size={30} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Txt v="small" color={C.ink} lines={1} style={{ ...FONT.semi }}>
                      {tag !== 'settled' ? `${nameOf(d.creator)} · ${COIN_SYMBOLS[d.coin] ?? '?'}` : tie ? `${nameOf(d.creator)} drew ${nameOf(d.joiner)}` : `${nameOf(w)} beat ${nameOf(l)}`}
                    </Txt>
                    <Txt v="small" lines={1} style={{ fontSize: 13 }}>{COIN_SYMBOLS[d.coin] ?? '?'} · {usdcAmt(d.stake * 2, 0)} pot{tag === 'settled' && d.ts ? ` · ${ago(d.ts)} ago` : ''}</Txt>
                  </View>
                  {tag === 'live' ? <Row style={{ gap: 5 }}><LiveDot color={C.down} /><Txt v="small">live</Txt></Row>
                    : tag === 'open' ? <Txt v="small" color={C.brandSoft}>join</Txt>
                    : tie ? <Txt v="small">refund</Txt> : <Txt v="small" color={C.up} style={{ ...FONT.semi }}>+{rake.status === 'ready' ? (winnerTakes(d.stake, rake.data) - d.stake).toFixed(2) : '…'}</Txt>}
                </>
              );
            })()}
          </Pressable>
        ))}
      </View> : null}
      <MarketRail />
      <View style={{ gap: 8 }}>
        {c?.openRoyales ? <Btn title={`Join a Royale lobby · ${c.openRoyales} open`} kind="ghost" h={48} onPress={() => router.push('/onchain-royale' as Href)} /> : null}
        <Btn title={`Clash for ${stakeAmt(5)}`} kind="ghost" h={48} onPress={() => router.push('/onchain')} />
        <Btn title="Your squad" kind="ghost" h={48} onPress={() => router.push('/onchain-clan')} />
      </View>
    </ScrollView>
  );
}
