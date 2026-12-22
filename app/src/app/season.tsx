// Season 0: /season. A Clashy season is a squad-war league: free to enter, prizes funded by sponsors, never by players.
// Season 0 hasn't opened (practice money, planned for January 2027, sponsor slot open), so there are no standings and
// the page doesn't draw any. Sponsors book it on clashy.fun/sponsors.
import { Image } from 'expo-image';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { Linking, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ART, BackBtn, Row, Txt } from '@/ui/kit';
import { useDeskColumn, useLayout } from '@/ui/layout';
import { Sheet } from '@/ui/sheet';
import { GOLD } from '@/ui/squads/parts';
import { Big, BigBtn, Dock, Scene, dockSpace, useSceneH } from '@/ui/stage';
import { C, S } from '@/ui/tokens';

const SPONSORS = 'https://clashy.fun/sponsors';
const RULES: [number, string][] = [
  [ART.tileWar, 'Squads fight squads for two to four weeks. The better return wins each war.'],
  [ART.crestCreate, 'Joining is free. Season 0 runs on practice money.'],
  [ART.winTrophy, 'A sponsor pays the prize. Players never do.'],
  [ART.limits, '18+. Void where prohibited. Full rules come before it opens.'],
];
const BANNER = require('../../assets/art/banner-war.webp');

export default function Season() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(720);
  const { desk } = useLayout();
  const h = useSceneH(desk ? 380 : 420);
  const [rules, setRules] = useState(false);
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ ...col, paddingTop: insets.top + 8, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + dockSpace }}>
        <Row style={{ height: 48, zIndex: 1 }}><BackBtn onPress={() => (router.canGoBack() ? router.back() : router.replace('/arena' as Href))} /></Row>
        <View style={{ marginTop: -48 }}><Scene art={BANNER} h={h} soft={desk ? 0.16 : undefined} /></View>
        <View style={{ alignItems: 'center', marginTop: -10 }}>
          <Big center size={desk ? 92 : 64}>Season 0</Big>
          <Txt v="h2" color={GOLD} style={{ marginTop: 4 }}>Opens January 2027</Txt>
          <Txt v="body" color={C.muted} style={{ marginTop: 10, textAlign: 'center' }}>Free to enter. Sponsors pay the prize.</Txt>
        </View>
        <Row style={{ gap: 10, marginTop: 24 }}>
          <BigBtn title="The rules" h={54} bg={C.s2} fg={C.ink} onPress={() => setRules(true)} />
          <BigBtn title="Sponsor it" h={54} bg={C.s2} fg={GOLD} onPress={() => Linking.openURL(SPONSORS)} />
        </Row>
      </ScrollView>
      <Dock><Row><BigBtn title="Find a squad" onPress={() => router.push('/squads/discover' as Href)} /></Row></Dock>
      <Sheet open={rules} onClose={() => setRules(false)} title="The rules">
        {RULES.map(([art, t]) => (
          <Row key={t} style={{ gap: 14, minHeight: 84 }}>
            <Image source={art} style={{ width: 60, height: 60 }} contentFit="contain" />
            <Txt v="body" style={{ flex: 1 }}>{t}</Txt>
          </Row>
        ))}
      </Sheet>
    </View>
  );
}
