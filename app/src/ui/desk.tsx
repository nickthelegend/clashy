import { Image } from 'expo-image';
// Desktop shell pieces: collapsible sidebar (D1 full ↔ D2 icon rail) and the right rail.
import { router, type Href } from 'expo-router';
import { TabTrigger } from 'expo-router/ui';
import type { TabTriggerSlotProps } from 'expo-router/ui';
import { ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useFeed, useLiveCounts } from '@/chain/reads';
import { Collapse, Swords } from './icons';
import { TabIcon } from './tab-icons';
import { TourTarget } from '@/tour';
import { ART, Art, Btn, LiveDot, Row, Txt, Wordmark } from './kit';
import { C, F, FONT, R } from './tokens';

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
  { name: 'arena', label: 'Arena', tour: 'tab-play', icon: (on) => <TabIcon name="play" on={on} size={26} /> },
  { name: 'clans', label: 'Squads', tour: 'tab-squads', icon: (on) => <TabIcon name="squads" on={on} size={26} /> },
  { name: 'profile', label: 'Profile', tour: 'tab-you', icon: (on) => <TabIcon name="you" on={on} size={26} /> },
];

export function Sidebar({ collapsed, onToggle, standalone }: { standalone?: boolean; collapsed: boolean; onToggle: () => void }) {
  return (
    <View style={{ width: collapsed ? 76 : 236, borderRightWidth: 1, borderRightColor: C.line, paddingVertical: 16, paddingHorizontal: collapsed ? 12 : 14 }}>
      <Row style={{ justifyContent: collapsed ? 'center' : 'space-between', marginBottom: 18, paddingHorizontal: collapsed ? 0 : 6 }}>
        {collapsed ? null : <Wordmark height={22} />}
        <Pressable onPress={onToggle} hitSlop={8} accessibilityLabel={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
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
        <Pressable onPress={() => router.push('/wallet')} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, height: 44, borderRadius: R.md, paddingHorizontal: collapsed ? 0 : 12, justifyContent: collapsed ? 'center' : 'flex-start' }}>
          <TabIcon name="wallet" on={false} size={26} />
          {collapsed ? null : <Text style={{ ...FONT.semi, fontSize: 15, color: C.muted }}>Wallet</Text>}
        </Pressable>
      </View>
      <View style={{ flex: 1 }} />
      {collapsed ? (
        <Pressable onPress={() => router.push('/arena')} style={{ height: 52, borderRadius: 14, backgroundColor: C.brand, alignItems: 'center', justifyContent: 'center' }}>
          <Image source={ART.sidebarBattle} style={{ width: 30, height: 30 }} contentFit="contain" />
        </Pressable>
      ) : (
        <Btn title="Battle" h={52} icon={<Swords size={18} color="#fff" />} onPress={() => router.push('/arena')} />
      )}
    </View>
  );
}

/** Right rail: what is live on chain right now, and your clan. Read from the Clashy program; nothing invented. */
export function RightRail() {
  const counts = useLiveCounts();
  const feed = useFeed();
  const live = feed.status === 'ready' ? feed.data.live : [];
  // Live clashes first, then challenges waiting for a rival, then the latest results, so the rail is never blank.
  const rows = feed.status === 'ready' ? [
    ...feed.data.live.map((d) => ({ d, tag: 'live' as const })),
    ...feed.data.open.map((d) => ({ d, tag: 'open' as const })),
    ...feed.data.settled.map((d) => ({ d, tag: 'settled' as const })),
  ].slice(0, 8) : [];
  const c = counts.status === 'ready' ? counts.data : null;
  return (
    <ScrollView style={{ width: 340, flexGrow: 0, flexShrink: 0, borderLeftWidth: 1, borderLeftColor: C.line }} contentContainerStyle={{ padding: 16, gap: 14 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        {/* nothing live: the rail is the latest results, so it says so instead of "Live duels · 0 live" */}
        <Row style={{ gap: 8 }}><Txt v="h2">{live.length || feed.status !== 'ready' ? 'Live duels' : 'Latest duels'}</Txt>{live.length ? <Image source={ART.railLive} style={{ width: 54, height: 24 }} contentFit="contain" /> : null}</Row>
        {live.length ? <Row style={{ gap: 6 }}><LiveDot color={C.down} /><Txt v="small">{`${live.length} live`}</Txt></Row> : <Txt v="small">{feed.status === 'ready' ? 'none live' : '…'}</Txt>}
      </Row>
      <View style={{ backgroundColor: C.s1, borderRadius: R.lg, padding: 14, gap: 8 }}>
        {counts.status === 'error' ? <Txt v="small" color={C.down}>{counts.error}</Txt> : feed.status === 'error' ? <Txt v="small" color={C.down}>{feed.error}</Txt> : rows.length ? rows.map(({ d, tag }) => (
          <Pressable key={d.key.toBase58()} onPress={() => router.push('/onchain')} accessibilityRole="button" accessibilityLabel={`${['SOL', 'BTC', 'ETH'][d.coin] ?? 'Coin'} clash, ${tag}`}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4, opacity: pressed ? 0.6 : 1 })}>
            <Txt v="small" color={C.ink}>{['SOL', 'BTC', 'ETH'][d.coin] ?? '…'} · {d.stake * 2} USDC pot</Txt>
            <Row style={{ gap: 6 }}>
              {tag === 'live' ? <LiveDot color={C.down} /> : null}
              <Txt v="small" color={tag === 'open' ? C.brandSoft : undefined}>{tag === 'live' ? 'live' : tag === 'open' ? 'join' : 'settled'}</Txt>
            </Row>
          </Pressable>
        )) : (
          <View style={{ alignItems: 'center', gap: 8 }}>
            <Art src={ART.radar} size={64} radius={0} />
            <Txt v="small" style={{ textAlign: 'center', lineHeight: 18 }}>No live clashes</Txt>
          </View>
        )}
        <Txt v="small" style={{ textAlign: 'center' }}>{c ? `${c.openDuels} open challenge${c.openDuels === 1 ? '' : 's'} · ${c.openRoyales} Royale lobb${c.openRoyales === 1 ? 'y' : 'ies'}` : ' '}</Txt>
        <Btn title="Clash for $5" kind="ghost" h={36} onPress={() => router.push('/onchain')} />
      </View>
      <Row style={{ justifyContent: 'space-between', marginTop: 4 }}>
        <Txt v="h2">Squads</Txt>
        <Pressable onPress={() => router.push('/clans')}><Txt v="small">All squads</Txt></Pressable>
      </Row>
      <View style={{ backgroundColor: C.s1, borderRadius: R.lg, padding: 14, gap: 10 }}>
        <Row style={{ gap: 10 }}><Art src={ART.crestCreate} size={40} radius={0} /><View style={{ flex: 1 }}><Txt v="label">{c ? `${c.clans} squad${c.clans === 1 ? '' : 's'}` : 'Squads'}</Txt></View></Row>
        <Btn title="Your squad" kind="ghost" h={36} onPress={() => router.push('/onchain-clan')} />
      </View>
    </ScrollView>
  );
}
