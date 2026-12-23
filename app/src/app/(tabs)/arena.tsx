// Play: the mode picker. The 1v1 Clash is the poster on top, every other mode is one bright card (the squad war, the perps
// clash, Royale, the Weekly Cup, the bot, the games, the 50x duel, Season 0), then what is real on chain right now: live
// clashes, the top three players, the last results. A section with nothing in it isn't drawn.
import type React from 'react';
import { router, type Href } from 'expo-router';
import { useFightLevel } from '@/fight/use-level';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { COIN_SYMBOLS } from '@/chain/client';
import { useChain } from '@/chain/useChain';
import { useFeed, useLeaderboardOnchain, useLiveCounts, type FeedDuel } from '@/chain/reads';
import { isTestAccount, useProfiles, useRakeBps, winnerTakes, type Profile } from '@/chain/social';
import { CoinToken } from '@/ui/clash';
import { ProfileAvatar } from '@/ui/feed';
import { useLayout } from '@/ui/layout';
import { Sprite } from '@/ui/sprite';
import { Big, Grid, Poster, Wide } from '@/ui/stage';
import { ART, ErrorLine, LiveDot, Row, SkeletonRows, Txt } from '@/ui/kit';
import { C, FONT, S } from '@/ui/tokens';
import { MONEY, stakeAmt, usdcAmt } from '@/ui/money-copy';
import { TourScroll, TourTarget, useTourScroll } from '@/tour';
import { ENGINE_ART } from '@/games/art';
import { isQuiz } from '@/games/types';
import { GamePoster } from '@/games/kit';
import { GAMES } from '@/games/catalog';

/** Monday 00:00 UTC of the current week (the Weekly Cup resets then). */
const cupLeft = () => {
  const now = Date.now() / 1000;
  const d = Math.floor(now / 86_400);
  const end = (d - ((d + 3) % 7)) * 86_400 + 7 * 86_400;
  const left = Math.max(0, end - now);
  const days = Math.floor(left / 86_400), hrs = Math.floor((left % 86_400) / 3600);
  return days ? `${days}d ${hrs}h` : `${hrs}h ${Math.floor((left % 3600) / 60)}m`;
};

const go = (to: string) => () => router.push(to as Href);

function Head({ title, right, onRight, label, testID }: { title: string; right?: string; onRight?: () => void; label?: string; testID?: string }) {
  return (
    <Row style={{ justifyContent: 'space-between', marginTop: 28, marginBottom: 6, minHeight: 44 }}>
      <Text accessibilityRole="header" style={{ ...FONT.bold, fontSize: 24, letterSpacing: -0.7, color: C.ink }}>{title}</Text>
      {right ? <Pressable onPress={onRight} testID={testID} accessibilityRole="link" accessibilityLabel={label ?? right} style={{ height: 44, minWidth: 44, paddingLeft: 12, justifyContent: 'center', alignItems: 'flex-end' }}><Txt v="label" color={C.brandSoft}>{right}</Txt></Pressable> : null}
    </Row>
  );
}

/** One clash: both faces, the winner's name lit, the coin, and what it paid (or that it is live). */
function VersusRow({ d, names, live }: { d: FeedDuel; names: Map<string, Profile>; live?: boolean }) {
  const a = names.get(d.creator.toBase58()), b = names.get(d.joiner.toBase58());
  const sym = COIN_SYMBOLS[d.coin] ?? 'SOL';
  const won = d.winner === 1 ? a : d.winner === 2 ? b : null;
  const rake = useRakeBps();
  const pot = rake.status === 'ready' ? winnerTakes(d.stake, rake.data) : null;
  const name = (p: Profile | undefined, side: 1 | 2) => <Txt v="label" lines={1} color={live || d.winner === side || !won ? C.ink : C.muted}>{p?.name ?? 'someone'}</Txt>;
  return (
    <Pressable onPress={() => router.push(`/match/${d.key.toBase58()}` as Href)} accessibilityRole="button"
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 72, transform: [{ scale: pressed ? 0.98 : 1 }] })}>
      <View style={{ width: 76, height: 46 }}>
        <View style={{ position: 'absolute', left: 30, top: 0 }}><ProfileAvatar p={b} size={46} /></View>
        <View style={{ position: 'absolute', left: -3, top: -3, borderRadius: 27, borderWidth: 3, borderColor: C.bg }}><ProfileAvatar p={a} size={46} /></View>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>{name(a, 1)}{name(b, 2)}</View>
      {live ? <LiveDot /> : <Txt v="label" color={won ? C.up : C.muted} style={{ fontVariant: ['tabular-nums'] }}>{won ? (pot === null ? '…' : `+${(pot - d.stake).toFixed(2)}`) : 'Tie'}</Txt>}
      <CoinToken sym={sym} size={34} />
    </Pressable>
  );
}

export default function Play() {
  const insets = useSafeAreaInsets();
  const chain = useChain();
  const ws = chain.wallet.status;
  const guest = ws === 'out' || ws === 'setup' || ws === 'error';
  const counts = useLiveCounts();
  const feed = useFeed();
  const profiles = useProfiles();
  const board = useLeaderboardOnchain();
  const names = profiles.status === 'ready' ? profiles.data : new Map<string, Profile>();
  const waiting = counts.status === 'ready' ? counts.data.openDuels : null;
  const real = (d: FeedDuel) => !isTestAccount(names.get(d.creator.toBase58())) && !isTestAccount(names.get(d.joiner.toBase58()));
  const live = feed.status === 'ready' ? feed.data.live.filter(real) : [];
  const settled = feed.status === 'ready' ? feed.data.settled.filter((d) => real(d) && d.ts > 0).slice(0, 6) : [];
  const ts = useTourScroll<React.ComponentRef<typeof ScrollView>>();
  const top = board.status === 'ready' ? board.data.filter((p) => names.has(p.owner.toBase58()) && !isTestAccount(names.get(p.owner.toBase58()))).slice(0, 3) : [];

  const level = useFightLevel();
  const { desk } = useLayout();
  const { width, height } = useWindowDimensions();
  const cols = desk ? 4 : 2;
  const heroH = desk ? Math.min(430, height * 0.46) : Math.min(400, Math.max(270, height * 0.42));
  const modes: { id: string; title: string; chip?: string; bg: string; art?: number; node?: React.ReactNode; size?: number; to: string; label?: string }[] = [
    { id: 'arena-war', title: 'Squad war', bg: '#7C8AFF', art: ART.tileWar, size: 1, to: '/clans', label: 'Squad war. Squads stake together and the better return takes the pot.' },
    { id: 'arena-own', title: 'Perps clash', chip: 'Practice', bg: '#FF7DB3', node: <Sprite name="bo-rocket" size={desk ? 170 : 136} />, to: '/practice/own', label: 'Perps clash, practice. Each side opens its own perps order; the best return in 60 seconds wins.' },
    { id: 'arena-royale', title: 'Royale', chip: `${stakeAmt(2)} in`, bg: '#FFC94A', art: ART.tileRoyale, to: '/onchain-royale' },
    { id: 'arena-cup', title: 'Weekly Cup', chip: cupLeft(), bg: '#C4B5FF', art: ART.tileCup, to: '/cup', label: `Weekly Cup, ends in ${cupLeft()}` },
    { id: 'arena-practice', title: 'Fight LASER', chip: level > 1 ? `Level ${level} · Free` : 'Free', bg: '#8CE8B8', node: <Sprite name="laser-taunt" size={desk ? 165 : 130} />, to: '/fight', label: 'Fight LASER, free. Sixty seconds on a live price.' },
    { id: 'arena-allgames', title: `${GAMES.length} games`, chip: 'Free', bg: '#F1E4CB', art: ENGINE_ART.cashout, to: '/games' },
    { id: 'arena-perps', title: '50× duel', chip: MONEY.usdc, bg: '#FF9A6B', art: ENGINE_ART.race, to: '/clash?mode=perps', label: `USDC duel, up to 50 times leverage, ${MONEY.usdc}` },
    { id: 'arena-season', title: 'Season 0', chip: 'Opens Jan 2027', bg: '#8FD3FF', art: ART.week, to: '/season' },
  ];

  return (
    <ScrollView ref={ts.ref} onScroll={ts.onScroll} scrollEventThrottle={16} style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ paddingHorizontal: S.gutter, paddingBottom: insets.bottom + 148, maxWidth: 1080, width: '100%', alignSelf: 'center' }}>
      <TourScroll value={ts.scroller}>
      <TourTarget id="arena-clash">
        <Pressable onPress={go('/clash')} accessibilityRole="button" accessibilityLabel="Clash. Find a rival">
          <Wide>
            {(w) => (
              <View style={{ width: w, height: heroH + insets.top, overflow: 'hidden', backgroundColor: '#000' }}>
                <Image source={ART.bannerDuel} style={{ position: 'absolute', left: (w - Math.max(w, (heroH + insets.top) * 1.05)) / 2, top: 0, width: Math.max(w, (heroH + insets.top) * 1.05), height: heroH + insets.top }} contentFit="cover" />
                <LinearGradient colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.72)', '#000']} locations={[0, 0.62, 1]} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: desk ? 210 : 170 }} />
              </View>
            )}
          </Wide>
          <Row style={{ marginTop: desk ? -92 : -72, justifyContent: 'space-between', alignItems: 'flex-end' }}>
            <Big size={desk ? 84 : 62}>Clash</Big>
            {waiting ? <Row style={{ gap: 7, marginBottom: 12 }}><LiveDot /><Txt v="label">{waiting} waiting</Txt></Row> : <Txt v="label" style={{ marginBottom: 12 }}>From {stakeAmt(5)}</Txt>}
          </Row>
          <View style={{ height: 60, borderRadius: 20, backgroundColor: C.brand, alignItems: 'center', justifyContent: 'center', marginTop: 12 }}>
            <Text style={{ ...FONT.bold, fontSize: 20, letterSpacing: -0.4, color: C.onBrand }}>Find a rival</Text>
          </View>
        </Pressable>
      </TourTarget>

      {/* money, top right, as in every game: the wallet's balance, or the way in */}
      <TourTarget id="arena-wallet" style={{ position: 'absolute', right: S.gutter, top: insets.top + 12 }}>
        <Pressable onPress={go('/wallet')} accessibilityRole="button" accessibilityLabel={guest ? 'Sign in' : 'Wallet'}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.s2, borderRadius: 22, paddingHorizontal: 16, height: 44, transform: [{ scale: pressed ? 0.96 : 1 }] })}>
          {guest ? null : <Image source={ART.logoUSDC} style={{ width: 20, height: 20 }} />}
          <Txt v="label" style={{ fontVariant: ['tabular-nums'] }}>{guest ? 'Sign in' : chain.bal == null ? '…' : usdcAmt(chain.bal)}</Txt>
        </Pressable>
      </TourTarget>

      <TourTarget id="arena-games" style={{ marginTop: 14 }}>
        <Grid items={modes} cols={cols}>
          {(m, w) => <TourTarget key={m.id} id={m.id}><Poster w={w} h={desk ? 230 : Math.min(196, Math.round(w * 1.08))} title={m.title} chip={m.chip} bg={m.bg} art={m.art} node={m.node} size={m.size} label={m.label} onPress={go(m.to)} /></TourTarget>}
        </Grid>
      </TourTarget>

      <TourTarget id="arena-live">
        {feed.status === 'error' ? <View style={{ marginTop: 16 }}><ErrorLine msg={feed.error} /></View> : live.length ? (
          <>
            <Head title="Live" />
            {live.slice(0, 4).map((d) => <VersusRow key={d.key.toBase58()} d={d} names={names} live />)}
          </>
        ) : null}
      </TourTarget>

      {top.length ? (
        <>
          <Head title="Top players" right="All" onRight={go('/leaderboard')} label="All players" />
          <TourTarget id="arena-top">
            {top.length < 3 ? top.map((p) => {
              const prof = names.get(p.owner.toBase58());
              return (
                <Pressable key={p.owner.toBase58()} onPress={() => router.push(`/u/${p.owner.toBase58()}` as Href)} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 }}>
                  <ProfileAvatar p={prof} size={46} />
                  <Txt v="label" lines={1} style={{ flex: 1 }}>{prof?.name}</Txt>
                  <Txt v="label" color={C.up}>{p.wins} {p.wins === 1 ? 'win' : 'wins'}</Txt>
                </Pressable>
              );
            }) : <Row style={{ alignItems: 'flex-end', justifyContent: 'center', gap: 10 }}>
              {[1, 0, 2].filter((i) => top[i]).map((i) => {
                const p = top[i]!, prof = names.get(p.owner.toBase58());
                return (
                  <Pressable key={p.owner.toBase58()} onPress={() => router.push(`/u/${p.owner.toBase58()}` as Href)} accessibilityRole="button" accessibilityLabel={`Number ${i + 1}, ${prof?.name}, ${p.wins} wins`}
                    style={({ pressed }) => ({ flex: 1, maxWidth: 220, alignItems: 'center', transform: [{ scale: pressed ? 0.96 : 1 }] })}>
                    <ProfileAvatar p={prof} size={i === 0 ? 76 : 60} />
                    <Txt v="label" lines={1} style={{ marginTop: 8, maxWidth: '96%' }}>{prof?.name}</Txt>
                    <View style={{ alignSelf: 'stretch', height: [96, 72, 56][i], marginTop: 8, borderTopLeftRadius: 20, borderTopRightRadius: 20, backgroundColor: ['#FFC94A', '#C4B5FF', '#FF9A6B'][i], alignItems: 'center', justifyContent: 'center' }}>
                      <Text style={{ ...FONT.bold, fontSize: 26, letterSpacing: -0.8, color: '#150A1E' }}>{p.wins}</Text>
                      {i === 0 ? <Text style={{ ...FONT.semi, fontSize: 14, color: '#150A1E', opacity: 0.78 }}>wins</Text> : null}
                    </View>
                  </Pressable>
                );
              })}
            </Row>}
          </TourTarget>
        </>
      ) : board.status === 'loading' ? <View style={{ marginTop: 26 }}><SkeletonRows n={1} /></View> : null}

      {settled.length ? (
        <>
          <Head title="Last clashes" right="Watch a war" onRight={go('/war')} testID="arena-watch-war" />
          {settled.slice(0, 4).map((d) => <VersusRow key={d.key.toBase58()} d={d} names={names} />)}
        </>
      ) : <Pressable onPress={go('/war')} accessibilityRole="link" testID="arena-watch-war" style={{ height: 52, justifyContent: 'center', alignItems: 'center', marginTop: 14 }}><Txt v="label" color={C.brandSoft}>Watch a squad war</Txt></Pressable>}

      <Head title="Quiz" right="All" onRight={go('/games?shelf=quiz')} label="All quiz games" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -S.gutter }} contentContainerStyle={{ gap: 10, paddingHorizontal: S.gutter }}>
        {GAMES.filter((g) => isQuiz(g)).slice(0, 6).map((g) => <GamePoster key={g.id} g={g} w={Math.min(160, width * 0.4)} />)}
      </ScrollView>
      </TourScroll>
    </ScrollView>
  );
}
