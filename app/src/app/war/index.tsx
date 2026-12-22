// Every squad war on this network, for anyone (/war): live first, then the newest. Each opens its read-only page,
// /war/<address> (src/app/war/[id].tsx). Wars played by the e2e test squads are listed too, marked as test wars: today
// they are the only wars on devnet, and the page is how a visitor sees a real one.
import { router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NET } from '@/chain/client';
import { errText } from '@/chain/useChain';
import { WAR_STATUS, readWars, type WarListRow } from '@/chain/war-view';
import { ART, BackBtn, ErrorLine, Pending, Row, SkeletonRows, Txt } from '@/ui/kit';
import { useDeskColumn } from '@/ui/layout';
import { GOLD, crestSrc } from '@/ui/squads/parts';
import { Big, BigBtn, Dock, dockSpace } from '@/ui/stage';
import { C, S, fmtUsd } from '@/ui/tokens';

export default function Wars() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(720);
  const [rows, setRows] = useState<WarListRow[] | null>(null);
  const [err, setErr] = useState<string>();
  const [n, setN] = useState(0);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let alive = true;
    readWars().then((r) => alive && (setRows(r), setErr(undefined))).catch((e) => alive && setErr(`Cannot read wars from ${NET.label}: ${errText(e)}`));
    return () => { alive = false; };
  }, [n]);
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ ...col, paddingTop: insets.top + 6, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + dockSpace }}>
        <Row style={{ height: 48 }}><BackBtn onPress={() => (router.canGoBack() ? router.back() : router.replace('/clans' as Href))} /></Row>
        <Big style={{ marginTop: 4, marginBottom: 14 }}>Squad wars</Big>
        {err ? <ErrorLine msg={err} onRetry={() => setN((x) => x + 1)} /> : null}
        {!rows && !err ? <SkeletonRows n={6} square /> : null}
        {rows && !rows.length ? <Pending art={ART.tileWar} title="No wars yet" action="Find a squad" onAction={() => router.push('/squads/discover' as Href)} /> : null}
        {rows?.slice(0, all ? undefined : 8).map((w) => {
          const live = w.status === 1, won = w.status === 2 && w.winner !== 3 ? w.winner : 0;
          const res = live ? 'Live now' : w.status === 2 ? (won ? `${won === 1 ? w.a : w.b} won` : 'Tie') : w.lapsed ? 'Never started' : WAR_STATUS[w.status] ?? '';
          return (
            <Pressable key={w.key.toBase58()} onPress={() => router.push(`/war/${w.key.toBase58()}` as Href)} accessibilityRole="button" accessibilityLabel={`${w.a} against ${w.b}, ${res}`}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 88, opacity: pressed ? 0.7 : 1, ...(live ? { backgroundColor: '#FF7A3D', borderRadius: 28, paddingHorizontal: 16, marginBottom: 8 } : {}) })}>
              <View style={{ width: 92, height: 60 }}>
                <Crest n={w.crestB} x={34} dim={won === 1} /><Crest n={w.crestA} x={0} dim={won === 2} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Txt v="label" lines={1} color={live ? '#200B00' : C.ink}>{res}</Txt>
                <Txt v="small" lines={1} color={live ? '#200B00' : C.muted}>{won ? `Beat ${won === 1 ? w.b : w.a}` : `${w.a} vs ${w.b}`}</Txt>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Txt v="label" color={live ? '#200B00' : C.ink} style={{ fontVariant: ['tabular-nums'] }}>{fmtUsd(w.pot / 1e6)}</Txt>
                {w.test ? <Txt v="small" color={live ? '#200B00' : GOLD}>Test</Txt> : null}
              </View>
            </Pressable>
          );
        })}
        {rows && rows.length > 8 && !all ? <Pressable onPress={() => setAll(true)} accessibilityRole="button" style={{ height: 52, alignItems: 'center', justifyContent: 'center' }}><Txt v="label" color={C.brandSoft}>All {rows.length} wars</Txt></Pressable> : null}
      </ScrollView>
      <Dock><Row><BigBtn title="Start a war" onPress={() => router.push('/onchain-clan' as Href)} /></Row></Dock>
    </View>
  );
}

function Crest({ n, x, dim }: { n: number | null; x: number; dim: boolean }) {
  return (
    <View style={{ position: 'absolute', left: x, top: 1, borderRadius: 19, borderWidth: 3, borderColor: C.bg, backgroundColor: C.s2, overflow: 'hidden' }}>
      {n === null ? <View style={{ width: 52, height: 52 }} /> : <Image source={crestSrc(n)} style={{ width: 52, height: 52, opacity: dim ? 0.35 : 1 }} contentFit="cover" />}
    </View>
  );
}
