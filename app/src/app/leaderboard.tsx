// Leaderboard: the best clashers of all time, ranked from the player accounts of the Clashy program on Solana.
// Rank points and Elo move only when an on-chain clash settles; names and faces come from on-chain profiles.
import { router, type Href } from 'expo-router';
import type { ComponentRef } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RowIn, Stagger } from '@/ui/motion';
import { useDeskColumn } from '@/ui/layout';
import { TourScroll, TourTarget, useScreenTour, useTourScroll } from '@/tour';
import { useLeaderboardOnchain, type PlayerRow } from '@/chain/reads';
import { isTestAccount, useProfiles, type Profile } from '@/chain/social';
import { useWallet } from '@/chain/wallet';
import { ProfileAvatar } from '@/ui/feed';
import { RankStrip } from '@/ui/lobby';
import { BackBtn, Bone, ErrorLine, Row, SkeletonRows, Txt, rankFor } from '@/ui/kit';
import { Step } from '@/ui/podium';
import { GOLD } from '@/ui/squads/parts';
import { Big, BigBtn, Dock, dockSpace } from '@/ui/stage';
import { C, FONT, S } from '@/ui/tokens';

const winRate = (p: PlayerRow) => (p.wins + p.losses ? Math.round((p.wins / (p.wins + p.losses)) * 100) : 0);
const open = (p: PlayerRow) => () => router.push(`/u/${p.owner.toBase58()}` as Href);

export default function Leaderboard() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(720);
  const board = useLeaderboardOnchain();
  const profiles = useProfiles();
  const names = profiles.status === 'ready' ? profiles.data : new Map<string, Profile>();
  const me = useWallet().signer?.publicKey.toBase58();
  // players with a name; test accounts from the automated runs stay off the public board
  const rows = board.status === 'ready' ? board.data.filter((p) => names.has(p.owner.toBase58()) && !isTestAccount(names.get(p.owner.toBase58()))) : [];
  const myIdx = rows.findIndex((r) => r.owner.toBase58() === me);
  const mine = myIdx >= 0 ? rows[myIdx] : undefined;
  const ts = useTourScroll<ComponentRef<typeof ScrollView>>();
  useScreenTour('leaderboard', board.status === 'ready' && profiles.status === 'ready');

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
    <ScrollView ref={ts.ref} onScroll={ts.onScroll} scrollEventThrottle={16} style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ ...col, paddingTop: insets.top + 8, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + dockSpace }}>
      <TourScroll value={ts.scroller}>
      <Stagger>
      <Row style={{ height: 48 }}><BackBtn onPress={() => (router.canGoBack() ? router.back() : router.replace('/arena' as Href))} /></Row>
      <Big center>Best of all time</Big>

      {board.status === 'loading' || profiles.status === 'loading' ? <View style={{ marginTop: 20 }}><Bone w="100%" h={280} r={28} /><SkeletonRows n={3} /></View> : board.status === 'error' ? <ErrorLine msg={board.error} /> : (
        <>
          <TourTarget id={rows.length ? 'lb-podium' : 'lb-empty'} style={{ marginTop: 22 }}>
            <Row style={{ alignItems: 'flex-end', gap: 8 }}>
              {[1, 0, 2].map((place) => {
                const r = rows[place], p = r ? names.get(r.owner.toBase58()) : undefined;
                return <Step key={place} place={place} name={r?.owner.toBase58() === me ? 'You' : p?.name} value={r ? `${r.rp} pts` : undefined} color={place === 0 ? GOLD : C.muted}
                  face={r ? (size) => <ProfileAvatar p={p} size={size} /> : undefined} onPress={r ? open(r) : () => router.push('/clash' as Href)} />;
              })}
            </Row>
          </TourTarget>
          <View style={{ marginTop: 14 }}>
            {rows.slice(3).map((r, i) => {
              const p = names.get(r.owner.toBase58());
              const isMe = r.owner.toBase58() === me;
              return (
                <RowIn key={r.owner.toBase58()} i={i}>
                <Pressable onPress={open(r)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 68, opacity: pressed ? 0.7 : 1 })}>
                  <Txt v="label" color={C.muted} style={{ width: 26, textAlign: 'center', fontVariant: ['tabular-nums'] }}>{i + 4}</Txt>
                  <ProfileAvatar p={p} size={48} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Txt v="label" lines={1} color={isMe ? C.brandSoft : C.ink}>{isMe ? 'You' : p?.name}</Txt>
                    <Txt v="small" lines={1}>{r.wins}W {r.losses}L{r.wins + r.losses >= 5 ? `, ${winRate(r)}%` : ''}</Txt>
                  </View>
                  <Txt v="label" style={{ fontSize: 17, fontVariant: ['tabular-nums'] }}>{r.rp}</Txt>
                </Pressable>
                </RowIn>
              );
            })}
          </View>
        </>
      )}

      <Text style={{ ...FONT.bold, fontSize: 26, letterSpacing: -0.95, color: C.ink, marginTop: 34, marginBottom: 14 }}>The ladder</Text>
      <TourTarget id="lb-ladder"><RankStrip current={mine ? rankFor(mine.rp).n : 1} /></TourTarget>
      </Stagger>
      </TourScroll>
    </ScrollView>
      <Dock><TourTarget id="lb-me">
        <Row style={{ gap: 14 }}>
          <View style={{ minWidth: 96 }}>
            <Txt v="h2" color={mine ? C.brandSoft : C.ink} style={{ fontVariant: ['tabular-nums'] }}>{mine ? `#${myIdx + 1}` : 'Unranked'}</Txt>
            <Txt v="small">{mine ? `${mine.wins}W ${mine.losses}L` : 'Win to rank'}</Txt>
          </View>
          <BigBtn title="Clash" onPress={() => router.push('/clash' as Href)} />
        </Row>
      </TourTarget></Dock>
    </View>
  );
}
