// Weekly Cup: who is clashing best this week. Standing = clash points from 1v1 clashes settled on chain since Monday
// 00:00 UTC, on the leaderboard's scale (+25 a win, −15 a loss), wins break ties. Stakes and stock holdings don't count:
// the Cup ranks calls, not balances. Resets Monday 00:00 UTC. Read from the chain; nothing is entered by hand.
import { router, type Href } from 'expo-router';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import { useEffect, useState, type ComponentRef } from 'react';
import { PublicKey } from '@solana/web3.js';
import { useWallet } from '@/chain/wallet';
import { isTestAccount, reader, usePoll, useProfiles, type Profile } from '@/chain/social';
import { ProfileAvatar } from '@/ui/feed';
import { BackBtn, ErrorLine, MEDALS, Row, SkeletonRows, Txt } from '@/ui/kit';
import { useDeskColumn, useLayout } from '@/ui/layout';
import { GOLD } from '@/ui/squads/parts';
import { BigBtn, Dock, Scene, dockSpace, useSceneH } from '@/ui/stage';
import { TourScroll, TourTarget, useScreenTour, useTourScroll } from '@/tour';
import { C, FONT, S } from '@/ui/tokens';

const WEEK = 7 * 86_400;
/** Monday 00:00 UTC of the current week. */
const weekStart = (now = Date.now() / 1000) => { const d = Math.floor(now / 86_400); const dow = (d + 3) % 7; return (d - dow) * 86_400; };

const WIN_PTS = 25;
const LOSS_PTS = 15;
type Row_ = { owner: PublicKey; profile?: Profile; wins: number; losses: number; total: number };
async function standings(profiles: Map<string, Profile>): Promise<Row_[]> {
  const start = weekStart();
  // 1v1 clashes settled this week with a winner (ties and refunds score nothing)
  const duels = (await reader.account.duel.all()).filter((d) => d.account.status === 5 && Number(d.account.endTs) >= start);
  const score = new Map<string, Row_>();
  const get = (k: PublicKey) => score.get(k.toBase58()) ?? score.set(k.toBase58(), { owner: k, profile: profiles.get(k.toBase58()), wins: 0, losses: 0, total: 0 }).get(k.toBase58())!;
  for (const { account: d } of duels) {
    if (d.winner !== 1 && d.winner !== 2) continue;
    const [w, l] = d.winner === 1 ? [d.creator, d.joiner] : [d.joiner, d.creator];
    get(w).wins += 1;
    get(l).losses += 1;
  }
  return [...score.values()].filter((r) => !isTestAccount(r.profile) && !!r.profile)
    .map((r) => ({ ...r, total: r.wins * WIN_PTS - r.losses * LOSS_PTS }))
    .sort((a, b) => b.total - a.total || b.wins - a.wins);
}
const pts = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(n)}`;

const BANNER = require('../../assets/art/banner-cup.webp');

export default function Cup() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(720);
  const wallet = useWallet();
  const me = wallet.signer?.publicKey?.toBase58();
  const profiles = useProfiles();
  const ready = profiles.status === 'ready';
  const board = usePoll(() => (ready ? standings(profiles.data) : Promise.resolve([])), 8000, [ready]);
  const [now, setNow] = useState(Date.now() / 1000);
  useEffect(() => { const h = setInterval(() => setNow(Date.now() / 1000), 1000); return () => clearInterval(h); }, []);
  const left = Math.max(0, weekStart(now) + WEEK - now);
  const parts = [Math.floor(left / 86_400), Math.floor((left % 86_400) / 3600), Math.floor((left % 3600) / 60), Math.floor(left % 60)];
  const rows = board.status === 'ready' ? board.data : [];
  const { desk } = useLayout();
  const sceneH = useSceneH(desk ? 380 : 470);
  const clock = parts[0] ? `${parts[0]}d ${String(parts[1]).padStart(2, '0')}h` : [parts[1], parts[2], parts[3]].map((n) => String(n).padStart(2, '0')).join(':');
  const myIdx = rows.findIndex((r) => r.owner.toBase58() === me);
  const ts = useTourScroll<ComponentRef<typeof ScrollView>>();
  useScreenTour('cup', ready && board.status === 'ready' && rows.length > 0);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
    <ScrollView ref={ts.ref} onScroll={ts.onScroll} scrollEventThrottle={16} style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ ...col, paddingTop: insets.top + 8, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + dockSpace }}>
      <TourScroll value={ts.scroller}>
      <Row style={{ height: 48 }}><BackBtn onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} /></Row>
      <View style={{ marginTop: -48, zIndex: -1 }}><Scene art={BANNER} h={sceneH} soft={desk ? 0.16 : undefined} /></View>
      <TourTarget id="cup-clock" style={{ marginTop: -14, alignItems: 'center' }}>
        <Text accessibilityLabel={`Ends in ${parts[0]} days ${parts[1]} hours`} style={{ ...FONT.bold, fontSize: desk ? 104 : 68, lineHeight: desk ? 110 : 74, letterSpacing: desk ? -5 : -3, color: GOLD, fontVariant: ['tabular-nums'] }}>{clock}</Text>
        <Txt v="h2">Weekly Cup</Txt>
      </TourTarget>

      {board.status === 'error' ? <ErrorLine msg={board.error} /> : board.status === 'loading' || !ready ? <SkeletonRows n={4} /> : rows.length ? (
        <TourTarget id="cup-podium" style={{ marginTop: 20 }}>
          {rows.slice(0, 20).map((r, i) => {
            const mine = r.owner.toBase58() === me;
            return (
              <Pressable key={r.owner.toBase58()} onPress={() => router.push(`/u/${r.owner.toBase58()}` as Href)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 72, opacity: pressed ? 0.7 : 1 })}>
                {i < 3 ? <Image source={MEDALS[i]} accessibilityLabel={`${i + 1}`} style={{ width: 34, height: 34 }} contentFit="contain" /> : <Txt v="label" color={C.muted} style={{ width: 34, textAlign: 'center' }}>{i + 1}</Txt>}
                <ProfileAvatar p={r.profile} size={52} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Txt v="label" lines={1} color={mine ? C.brandSoft : C.ink}>{mine ? 'You' : r.profile?.name ?? 'player'}</Txt>
                  <Txt v="small">{r.wins}W {r.losses}L</Txt>
                </View>
                <Txt v="h2" color={r.total >= 0 ? C.up : C.down} style={{ fontVariant: ['tabular-nums'] }}>{pts(r.total)}</Txt>
              </Pressable>
            );
          })}
        </TourTarget>
      ) : <Txt v="body" color={C.muted} style={{ textAlign: 'center', marginTop: 14 }}>First win takes the lead.</Txt>}
      </TourScroll>
    </ScrollView>
      <Dock><TourTarget id="cup-me">
        <Row style={{ gap: 14 }}>
          {myIdx >= 0 ? (
            <View style={{ minWidth: 92 }}>
              <Txt v="h2" color={C.brandSoft} style={{ fontVariant: ['tabular-nums'] }}>#{myIdx + 1}</Txt>
              <Txt v="small">{pts(rows[myIdx].total)} pts</Txt>
            </View>
          ) : null}
          <BigBtn title="Play for points" hint="25 for a win, 15 off for a loss" onPress={() => router.push('/arena')} />
        </Row>
      </TourTarget></Dock>
    </View>
  );
}
