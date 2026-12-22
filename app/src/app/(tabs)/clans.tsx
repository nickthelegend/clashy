// Squads, laid out like a Discord server list. The rail holds every squad you are in (one Member account each), with
// an unread badge from chat activity, then Discover (✦) and Start a squad (+). The selected squad shows its server:
// banner, members and who is in a clash right now, level and XP (from wars won, members and chest), quick tiles, and
// channel groups: CHALLENGES (members' open duels, the Weekly Cup), PORTFOLIO (the chest and its votes), LOBBY
// (members with live presence from duels on the rollup) and CHAT (#general, #trades on the MagicBlock rollup).
// Every number is read from program accounts; nothing is invented.
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import { PublicKey } from '@solana/web3.js';
import { COIN_SYMBOLS, P } from '@/chain/client';
import { useClansOnchain, useFeed } from '@/chain/reads';
import { readClanServer, reader, usePoll, usePrices, useProfiles, isTestAccount, isTestSquad } from '@/chain/social';
import {
  CHANNELS, fmtSquadScore, loadSelected, metaOf, pnlColor, readChannelMetas, readMySquads, readSeen, readStockPnl, readWarNews, saveSelected, seenOf,
} from '@/chain/squads';
import { errText, short, useChain } from '@/chain/useChain';
import { Rise } from '@/ui/motion';
import { ClayLoop } from '@/ui/clay';
import { ProfileAvatar } from '@/ui/feed';
import { sharePage } from '@/ui/challenge';
import { ART, Btn, ErrorLine, Row, SkeletonRows, Txt, Bone } from '@/ui/kit';
import { Crown, Swords } from '@/ui/icons';
import { useDeskColumn, useLayout } from '@/ui/layout';
import { Big, BigBtn, Grid, Poster, Scene } from '@/ui/stage';
import { Sheet, SheetTile } from '@/ui/sheet';
import { Badge, Channel, GOLD, Group, LevelBar, RailButton, RailIcon, Tile, crestSrc } from '@/ui/squads/parts';
import { CreateSquadSheet } from '@/ui/squads/sheets';
import { useCreate } from '@/ui/create';
import { C, FONT, S } from '@/ui/tokens';
import { usdcAmt } from '@/ui/money-copy';
import { previewText } from '@/stickers';
import { TourTarget } from '@/tour';

const RAIL = 72;
/** Monday 00:00 UTC of the current week (the Weekly Cup resets then). */
const cupLeft = () => {
  const now = Date.now() / 1000;
  const d = Math.floor(now / 86_400);
  const end = (d - ((d + 3) % 7)) * 86_400 + 7 * 86_400;
  const left = Math.max(0, end - now);
  const days = Math.floor(left / 86_400), hrs = Math.floor((left % 86_400) / 3600);
  return days ? `${days}d ${hrs}h` : `${hrs}h ${Math.floor((left % 3600) / 60)}m`;
};

export default function Squads() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(820);
  const { desk } = useLayout();
  const chain = useChain();
  const { openSearch } = useCreate();
  const { me, wallet } = chain;
  const params = useLocalSearchParams<{ clan?: string }>();
  const [sel, setSel] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [menu, setMenu] = useState(false);
  const [leaveErr, setLeaveErr] = useState<string>();
  const [leaving, setLeaving] = useState(false);

  const mine = usePoll(() => (me ? readMySquads(me) : Promise.resolve([])), 6000, [me?.toBase58(), chain.tick]);
  const squads = mine.status === 'ready' ? mine.data : [];
  const keysSig = squads.map((s) => s.key.toBase58()).join(',');

  useFocusEffect(useCallback(() => {
    loadSelected().then((v) => { if (v) setSel(v); });
    mine.reload();
  }, [])); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (params.clan) setSel(params.clan); }, [params.clan]);

  const current = squads.find((s) => s.key.toBase58() === sel) ?? squads[0] ?? null;
  const clanKey = current?.key ?? null;
  const pick = (k: PublicKey) => { setSel(k.toBase58()); saveSelected(k); };

  const server = usePoll(() => (clanKey ? readClanServer(clanKey) : Promise.resolve(null)), 5000, [clanKey?.toBase58(), chain.tick]);
  const wars = usePoll(() => (me && squads.length ? readWarNews(squads, me) : Promise.resolve([])), 10_000, [me?.toBase58(), keysSig, chain.tick]);
  const myWars = wars.status === 'ready' && clanKey ? wars.data.filter((w) => w.squad.equals(clanKey)) : [];
  const metas = usePoll(() => readChannelMetas(squads.map((s) => s.key)), 4000, [keysSig]);
  const seen = usePoll(() => readSeen(squads.map((s) => s.key)), 2500, [keysSig]);
  const profiles = useProfiles();
  const prices = usePrices();
  const feed = useFeed();
  const prof = profiles.status === 'ready' ? profiles.data : new Map();
  const s = server.status === 'ready' && server.data && clanKey && server.data.key.equals(clanKey) ? server.data : null;
  const memberSig = s ? s.members.map((m) => m.toBase58()).join(',') : '';
  const pricesReady = prices.status === 'ready';
  const px = useRef<Record<string, number>>({});
  if (prices.status === 'ready') px.current = prices.data;
  const stocks = usePoll(() => (s && pricesReady ? readStockPnl(s.members, px.current) : Promise.resolve(null)), 10000, [memberSig, pricesReady]);
  const chestScore = current && s ? current.scorePnl : 0;
  const stockPnl = stocks.status === 'ready' && stocks.data ? [...stocks.data.values()].reduce((a, r) => a + r.pnl, 0) : null;
  const squadPnl = stockPnl === null ? null : chestScore + stockPnl;

  const m = metas.status === 'ready' ? metas.data : null;
  const sn = seen.status === 'ready' ? seen.data : null;
  const unreadOf = (k: PublicKey) => CHANNELS.reduce((a, c) => a + Math.max(0, (metaOf(m, k, c.id)?.count ?? 0) - seenOf(sn, k, c.id)), 0);

  const inSquad = useMemo(() => new Set(s?.members.map((x) => x.toBase58()) ?? []), [memberSig]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = feed.status === 'ready' ? feed.data : null;
  const openDuels = f ? f.open.filter((d) => inSquad.has(d.creator.toBase58())) : [];
  const liveDuels = f ? f.live.filter((d) => inSquad.has(d.creator.toBase58()) || inSquad.has(d.joiner.toBase58())) : [];
  const busyIn = new Set(liveDuels.flatMap((d) => [d.creator.toBase58(), d.joiner.toBase58()]).filter((k) => inSquad.has(k)));
  const nameOf = (k: PublicKey) => prof.get(k.toBase58())?.name ?? short(k.toBase58());

  const openChat = (id: number) => clanKey && router.push({ pathname: '/clan-chat', params: { clan: clanKey.toBase58(), ch: String(id) } } as unknown as Href);
  const openChest = () => clanKey && router.push({ pathname: '/onchain-clan', params: { clan: clanKey.toBase58() } } as unknown as Href);
  const invite = () => s && void sharePage(`/squad/${s.key.toBase58()}`, `Join my squad ${s.name} on Clashy ⚔️`, true);
  const leave = async () => {
    if (!s || !me || !chain.progs) return;
    setLeaving(true); setLeaveErr(undefined);
    try {
      const mem = await reader.account.member.fetch(P.member(s.key, me));
      if (Number(mem.shares) > 0) throw new Error('Cash out your chest shares first.');
      await chain.onBase(`Leave ${s.name}`, () => chain.progs!.base.methods.leaveClan().accountsPartial({ wallet: me, clan: s.key, member: P.member(s.key, me), rentPayer: mem.rentPayer }).rpc());
      setMenu(false); setSel(null); mine.reload();
    } catch (e) { setLeaveErr(errText(e)); } finally { setLeaving(false); }
  };

  const loading = wallet.status === 'loading' || (me && mine.status === 'loading');
  const none = !loading && (!me || (mine.status === 'ready' && squads.length === 0));

  return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: insets.top }}>
      <View style={[{ flex: 1, flexDirection: 'row' }, me ? col : null]}>
        {/* rail: every squad I'm in, then discover and create */}
        {me ? <View style={{ width: RAIL, borderRightWidth: 1, borderRightColor: C.line }}>
          <ScrollView contentContainerStyle={{ alignItems: 'center', paddingTop: 10, paddingBottom: 20 }} showsVerticalScrollIndicator={false}>
            <TourTarget id="squads-rail" style={{ alignItems: 'center', alignSelf: 'stretch' }}>
            {loading ? [0, 1].map((i) => <Bone key={i} w={48} h={48} r={24} style={{ marginVertical: 3 }} />) : null}
            {squads.map((q) => (
              <RailIcon key={q.key.toBase58()} crest={q.crest} label={q.name} selected={!!clanKey && q.key.equals(clanKey)} unread={unreadOf(q.key)} onPress={() => pick(q.key)} />
            ))}
            {squads.length ? <View style={{ width: 30, height: 2, borderRadius: 1, backgroundColor: '#24242C', marginVertical: 8 }} /> : null}
            <RailButton glyph="✦" label="Find other squads" onPress={() => openSearch('squads')} />
            <RailButton glyph="+" label="Start a squad" onPress={() => (me ? setCreating(true) : wallet.login?.())} />
            </TourTarget>
          </ScrollView>
        </View> : null}

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ ...(me ? null : col), paddingHorizontal: me ? 14 : S.gutter, paddingTop: none ? 0 : 10, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
          <Rise key={loading ? 'loading' : current ? current.key.toBase58() : 'none'}>
          {loading ? (
            <View><Bone w="100%" h={240} r={20} /><View style={{ height: 14 }} /><SkeletonRows n={4} square /></View>
          ) : none ? (
            <TourTarget id="squads-empty"><EmptySquads signedOut={!me} onLogin={() => wallet.login?.()} onCreate={() => setCreating(true)} /></TourTarget>
          ) : current ? (
            <>
              {/* the squad: its town, its crest, its money */}
              <TourTarget id="squads-main">
                <View style={{ height: desk ? 210 : 176, borderRadius: 28, overflow: 'hidden', backgroundColor: '#0B0B12' }}>
                  <ClayLoop name="clanCity" width="100%" height={desk ? 210 : 176} cover />
                  <Pressable onPress={() => setMenu(true)} accessibilityRole="button" accessibilityLabel="Squad menu" style={{ position: 'absolute', right: 10, top: 10, width: 44, height: 44, borderRadius: 22, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }}>
                    <Txt v="h2" style={{ marginTop: -10 }}>…</Txt>
                  </Pressable>
                </View>
                <Row style={{ justifyContent: 'space-between', marginTop: -44, alignItems: 'flex-end' }}>
                  <Image source={crestSrc(current.crest)} style={{ width: 92, height: 92, borderRadius: 24 }} contentFit="cover" />
                  {myWars.some((w) => w.status === 1) ? <Badge text="At war" color={C.opp} /> : null}
                </Row>
                <Text numberOfLines={1} adjustsFontSizeToFit style={{ ...FONT.bold, fontSize: 32, letterSpacing: -1.2, color: C.ink, marginTop: 10 }}>{current.name}</Text>
                <View style={{ marginTop: 14 }}><LevelBar level={current.level} xp={current.xp} floor={current.levelFloor} next={current.levelNext} /></View>
                <Row style={{ marginTop: 18, gap: 12 }}>
                  <View style={{ flex: 1 }}>
                    <Txt v="label" color={C.muted}>Score</Txt>
                    <Text numberOfLines={1} adjustsFontSizeToFit style={{ ...FONT.bold, fontSize: 34, letterSpacing: -1.3, fontVariant: ['tabular-nums'], color: squadPnl === null ? C.muted : pnlColor(squadPnl, C.up, C.down, C.ink) }}>{squadPnl === null ? '…' : fmtSquadScore(squadPnl)}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Txt v="label" color={C.muted}>Chest</Txt>
                    <Text numberOfLines={1} adjustsFontSizeToFit style={{ ...FONT.bold, fontSize: 34, letterSpacing: -1.3, fontVariant: ['tabular-nums'], color: C.ink }}>${current.chest.toFixed(2)}</Text>
                  </View>
                </Row>
              </TourTarget>
              {myWars.slice(0, 2).map((w) => (
                <Pressable key={w.key.toBase58()} onPress={openChest} accessibilityRole="button" accessibilityLabel={`${w.news.title}. ${w.news.line}`} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 28, paddingHorizontal: 16, minHeight: 96, backgroundColor: '#FF7A3D', marginTop: 16, transform: [{ scale: pressed ? 0.98 : 1 }] })}>
                  <Image source={ART.tileWar} style={{ width: 72, height: 72 }} contentFit="contain" />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Txt v="h2" lines={2} color="#1F0A00">{w.news.title}</Txt>
                    <Txt v="label" lines={1} color="#1F0A00" style={{ fontVariant: ['tabular-nums'] }}>{w.news.line}</Txt>
                  </View>
                </Pressable>
              ))}
              <TourTarget id="squads-tiles" style={{ marginTop: 16 }}>
                <Row style={{ gap: 10 }}>
                  <Tile art={ART.stash} label="Chest" onPress={openChest} />
                  <Tile art={ART.cupBig} label="Cup" onPress={() => router.push('/cup' as Href)} />
                  <Tile art={ART.invite} label="Invite" onPress={invite} />
                </Row>
              </TourTarget>

              <TourTarget id="squads-challenges">
              <Group title="Clashes" />
              <Channel name="Open clashes" glyph={(c) => <Swords size={20} color={c} />} badge={openDuels.length ? `${openDuels.length} open` : undefined} live={liveDuels.length > 0} unread={openDuels.length > 0}
                sub={openDuels.length ? `${[...new Set(openDuels.map((d) => nameOf(d.creator)))].join(', ')} want${openDuels.length === 1 ? 's' : ''} a clash` : liveDuels.length ? `${liveDuels.length} live now` : 'None right now'}
                onPress={() => router.push('/onchain' as Href)} />
              <Channel name="Weekly Cup" glyph={(c) => <Crown size={20} color={c} />} sub={`${cupLeft()} left`} onPress={() => router.push('/cup' as Href)} />
              </TourTarget>

              <TourTarget id="squads-chest">
                            <Channel name="Chest votes" glyph="$" badge={current.openVotes ? `${current.openVotes} vote${current.openVotes === 1 ? '' : 's'}` : undefined} badgeColor={GOLD} unread={current.openVotes > 0}
                sub={current.openVotes ? 'Vote now' : 'None open'} onPress={openChest} />
              </TourTarget>

              <Group title={`${s ? s.members.length : current.members} ${current.members === 1 ? 'member' : 'members'}`} right={busyIn.size ? <Txt v="label" color={C.up}>{busyIn.size} clashing</Txt> : null} />
              {!s ? <SkeletonRows n={2} /> : [...s.members].sort((a, b) => Number(busyIn.has(b.toBase58())) - Number(busyIn.has(a.toBase58())) || Number(s.captain.equals(b)) - Number(s.captain.equals(a))).map((mk) => {
                const p = prof.get(mk.toBase58());
                const duel = liveDuels.find((d) => d.creator.equals(mk) || d.joiner.equals(mk));
                const open = openDuels.find((d) => d.creator.equals(mk));
                const isMe = !!me && mk.equals(me);
                return (
                  <Pressable key={mk.toBase58()} onPress={() => router.push(`/u/${mk.toBase58()}` as Href)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, opacity: pressed ? 0.7 : 1 })}>
                    <View style={{ opacity: duel || isMe ? 1 : 0.75 }}>
                      <ProfileAvatar p={p} size={46} />
                      <View style={{ position: 'absolute', right: -2, bottom: -2, width: 15, height: 15, borderRadius: 8, backgroundColor: duel ? C.up : open ? GOLD : '#3A3A44', borderWidth: 2.5, borderColor: C.bg }} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Row style={{ gap: 6 }}>
                        <Txt v="label" lines={1} color={s.captain.equals(mk) ? GOLD : C.ink} style={{ flexShrink: 1 }}>{p?.name ?? short(mk.toBase58())}</Txt>
                        {s.captain.equals(mk) ? <Image source={ART.crown} style={{ width: 20, height: 20 }} contentFit="contain" /> : null}
                        {isMe ? <Txt v="small">You</Txt> : null}
                      </Row>
                      {duel ? <Txt v="small" lines={1} color={C.up}>Clashing on {COIN_SYMBOLS[duel.coin] ?? 'a coin'} · {duel.stake.toFixed(0)} USDC</Txt>
                        : open ? <Txt v="small" lines={1} color={GOLD}>Open clash · {open.stake.toFixed(0)} USDC</Txt>
                        : p && p.dayStreak > 1 ? <Txt v="small" lines={1}>{p.dayStreak}-day streak</Txt> : null}
                    </View>
                  </Pressable>
                );
              })}

              <Group title="Chat" />
              {CHANNELS.map((c) => {
                const meta = metaOf(m, current.key, c.id);
                const unread = Math.max(0, (meta?.count ?? 0) - seenOf(sn, current.key, c.id));
                const last = meta?.last;
                return (
                  <Channel key={c.id} name={c.name} unread={unread > 0} badge={unread ? `${unread > 99 ? '99+' : unread} new` : undefined} badgeColor={C.opp} count={unread ? undefined : meta?.count}
                    sub={!meta ? 'Loading…' : last ? `${nameOf(last.author)}: ${last.kind === 1 ? 'clash challenge' : previewText(last.text)}` : 'Say hello'}
                    onPress={() => openChat(c.id)} />
                );
              })}
              {server.status === 'error' ? <ErrorLine msg="Squads are offline right now." onRetry={server.reload} /> : null}
              {metas.status === 'error' ? <ErrorLine msg="Chat is offline right now." /> : null}
            </>
          ) : null}
          {mine.status === 'error' ? <ErrorLine msg="Squads are offline right now." onRetry={mine.reload} /> : null}
          </Rise>
        </ScrollView>
      </View>

      <CreateSquadSheet open={creating} onClose={() => setCreating(false)} chain={chain} onCreated={(k) => { setCreating(false); pick(k); mine.reload(); }} />
      <Sheet open={menu} onClose={() => { setMenu(false); setLeaveErr(undefined); }} title={current?.name}>
        <SheetTile art={<Image source={ART.invite} style={{ width: 48, height: 48 }} contentFit="contain" />} title="Invite friends" line="Share the squad" onPress={() => { setMenu(false); setTimeout(invite, 260); }} />
        <SheetTile art={<Image source={ART.stash} style={{ width: 48, height: 48 }} contentFit="contain" />} title="Chest and wars" line="Deposit, vote, war" accent={C.up} onPress={() => { setMenu(false); setTimeout(openChest, 260); }} />
        <SheetTile art={<Image source={ART.chat} style={{ width: 48, height: 48 }} contentFit="contain" />} title="Open #general" line="Squad chat" accent={C.opp} onPress={() => { setMenu(false); setTimeout(() => openChat(0), 260); }} />
        {leaveErr ? <ErrorLine msg={leaveErr} /> : null}
        <Btn title={leaving ? 'Leaving…' : `Leave ${current?.name ?? 'squad'}`} kind="ghost" h={48} style={{ marginTop: 4 }} disabled={leaving} onPress={leave} />
      </Sheet>
    </View>
  );
}

/** No squads yet: the hill town, one way in, and the real squads to look at. */
function EmptySquads({ signedOut, onLogin, onCreate }: { signedOut: boolean; onLogin: () => void; onCreate: () => void }) {
  const { openSearch } = useCreate();
  const { desk } = useLayout();
  const { height } = useWindowDimensions();
  const clans = useClansOnchain();
  const profiles = useProfiles();
  const prof = profiles.status === 'ready' ? profiles.data : null;
  // the public board: every squad but the chain-test ones; signed out it is the whole list (read-only), signed in the top 3
  const pub = clans.status === 'ready' && prof ? clans.data.filter((c) => !isTestSquad(c.name) && !isTestAccount(prof.get(c.captain.toBase58()))) : [];
  const top = signedOut ? pub : pub.slice(0, 3);
  return (
    <View>
      <Scene art={ART.clanCity} h={desk ? 420 : Math.min(400, Math.max(230, height * 0.4))} />
      <Big center style={{ marginTop: desk ? -52 : -26 }}>Fight as a squad</Big>
      <Row style={{ gap: 10, marginTop: 22, alignSelf: 'center', width: '100%', maxWidth: 520 }}>
        {signedOut ? <BigBtn title="Sign in to join" onPress={onLogin} /> : (
          <>
            <BigBtn title="Find a squad" onPress={() => openSearch('squads')} />
            <BigBtn title="Start one" bg={C.s2} fg={C.ink} onPress={onCreate} />
          </>
        )}
      </Row>
      {signedOut && clans.status === 'error' ? <ErrorLine msg={clans.error} /> : null}
      {top.length ? (
        <View style={{ marginTop: 26 }}>
          {top.map((c) => (
            <Pressable key={c.key.toBase58()} onPress={() => router.push(`/squad/${c.key.toBase58()}` as Href)} accessibilityRole="button" accessibilityLabel={`${c.name}, ${c.members} members`} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 76, opacity: pressed ? 0.7 : 1 })}>
              <Image source={crestSrc(c.crest)} style={{ width: 58, height: 58 }} contentFit="contain" />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Txt v="h2" lines={1}>{c.name}</Txt>
                <Txt v="small" lines={1}>{c.members} member{c.members === 1 ? '' : 's'}{c.chest > 0 ? ` · ${usdcAmt(c.chest)}` : ''}</Txt>
              </View>
            </Pressable>
          ))}
        </View>
      ) : null}
      {/* a squad war anyone can open, read from chain (no sign-in): /war lists them, /war/<address> shows one */}
      <View style={{ marginTop: 26 }}>
        <Grid items={['war', 'season'] as const} cols={2}>
          {(k, w) => k === 'war'
            ? <View key={k} testID="squads-watch-war"><Poster w={w} h={Math.min(230, w * 1.05)} bg="#FF7A3D" art={ART.tileWar} title="Watch a war" onPress={() => router.push('/war' as Href)} /></View>
            : <Poster key={k} w={w} h={Math.min(230, w * 1.05)} bg="#5B6CFF" fg="#fff" art={ART.cupBig} title="Season 0" chip="January 2027" onPress={() => router.push('/season' as Href)} />}
        </Grid>
      </View>
    </View>
  );
}
