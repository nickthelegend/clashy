// A squad's public page (/squad/<squad address>), for anyone, member or not: the banner and crest, name, level, members,
// chest, squad P&L (the chest's trading score plus members' stock positions at live prices), the war record with
// recent wars, the captain and members, and a read-only peek at #general when that channel exists. One big button:
// Join squad (joined exactly like Discover does: sponsored player account if needed, then join_clan) or Open squad.
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Image } from 'expo-image';
import { useMemo, useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PublicKey } from '@solana/web3.js';
import { P, base, clanName } from '@/chain/client';
import { ago, clanLevel, readChannel, reader, usePoll, usePrices, useProfiles, type Profile } from '@/chain/social';
import { fmtSquadScore, pnlColor, readStockPnl, saveSelected } from '@/chain/squads';
import { errText, short, useChain } from '@/chain/useChain';
import { previewText } from '@/stickers';
import { ProfileAvatar } from '@/ui/feed';
import { sharePage } from '@/ui/challenge';
import { ART, BackBtn, Bone, Btn, ErrorLine, IconBtn, Pending, Row, SkeletonRows, Txt } from '@/ui/kit';
import { Share, Swords } from '@/ui/icons';
import { useDeskColumn, useLayout } from '@/ui/layout';
import { BigBtn, Dock, dockSpace } from '@/ui/stage';
import { TourScroll, TourTarget, useScreenTour, useTourScroll } from '@/tour';
import { Facts, GOLD, Group, LevelBar, crestSrc } from '@/ui/squads/parts';
import { C, FONT, S } from '@/ui/tokens';

type Chain = ReturnType<typeof useChain>;
type MemberRow = { wallet: PublicKey; joinedAt: number; deposit: number };
type WarRow = { key: PublicKey; opp: PublicKey; oppName: string; status: number; result: 'won' | 'lost' | 'tie' | 'live' | 'declared'; mine: number; theirs: number; pot: number; endTs: number };
type SquadPage = {
  key: PublicKey; name: string; crest: number; captain: PublicKey; members: MemberRow[]; memberCount: number; chest: number; scorePnl: number;
  wins: number; losses: number; atWar: boolean; xp: number; level: number; levelFloor: number; levelNext: number; wars: WarRow[];
};

/** "3h", "12m": time until a unix timestamp. */
const left = (ts: number) => { const s = Math.max(0, ts - Date.now() / 1000); return s < 3600 ? `${Math.ceil(s / 60)}m` : s < 86_400 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 86_400)}d ${Math.floor((s % 86_400) / 3600)}h`; };
const parseKey = (s?: string | string[]) => { try { return s ? new PublicKey(Array.isArray(s) ? s[0] : s) : null; } catch { return null; } };

/** The squad account, its Member accounts (captain first, then by join date) and its wars, from the Clashy program. */
async function readSquadPage(key: PublicKey): Promise<SquadPage | null> {
  const c = await reader.account.clan.fetchNullable(key);
  if (!c) return null;
  const [members, wars] = await Promise.all([
    reader.account.member.all([{ memcmp: { offset: 8, bytes: key.toBase58() } }]),
    reader.account.war.all(),
  ]);
  const ours = wars.filter((w) => (w.account.clanA.equals(key) || w.account.clanB.equals(key)) && w.account.status !== 3);
  const oppKeys = ours.map((w) => (w.account.clanA.equals(key) ? w.account.clanB : w.account.clanA));
  const opps = oppKeys.length ? await reader.account.clan.fetchMultiple(oppKeys) : [];
  const chest = Number(c.chest) / 1e6;
  return {
    key, name: clanName(c.name), crest: c.crest, captain: c.captain, memberCount: c.members, chest, scorePnl: Number(c.scorePnl) / 1e6,
    wins: c.wins, losses: c.losses, atWar: !c.war.equals(PublicKey.default), ...clanLevel(c.wins, c.members, chest),
    members: members.map((m) => ({ wallet: m.account.wallet, joinedAt: Number(m.account.joinedAt), deposit: Number(m.account.deposit) / 1e6 }))
      .sort((a, b) => Number(b.wallet.equals(c.captain)) - Number(a.wallet.equals(c.captain)) || a.joinedAt - b.joinedAt),
    wars: ours.map((w, i) => {
      const a = w.account.clanA.equals(key);
      const side = a ? 1 : 2;
      const { status, winner } = w.account;
      const result: WarRow['result'] = status === 0 ? 'declared' : status === 1 ? 'live' : winner === 3 ? 'tie' : winner === side ? 'won' : 'lost';
      const opp = opps[i];
      return {
        key: w.publicKey, opp: oppKeys[i], oppName: opp ? clanName(opp.name) : short(oppKeys[i].toBase58()), status, result,
        mine: Number(w.account.returnBps[a ? 0 : 1]) / 100, theirs: Number(w.account.returnBps[a ? 1 : 0]) / 100,
        pot: (Number(w.account.stake) * 2) / 1e6, endTs: Number(w.account.endTs),
      };
    }).sort((x, y) => Number(y.status === 1) - Number(x.status === 1) || y.endTs - x.endTs),
  };
}

/** join_clan needs the player account; make it first if this wallet has none (sponsored). Same as Discover. */
async function ensurePlayer(chain: Chain) {
  const { me, progs, sponsor, onBase } = chain;
  if (!me || !progs || !sponsor) throw new Error("Sending is offline right now.");
  if (!(await base.getAccountInfo(P.player(me)))) await onBase('Create player account', () => progs.base.methods.initPlayer().accountsPartial({ owner: me, payer: sponsor }).rpc());
  return { me, progs, sponsor };
}

export default function SquadPublic() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(720);
  const { desk } = useLayout();
  const { id } = useLocalSearchParams<{ id: string }>();
  const key = useMemo(() => parseKey(id), [id]);
  const chain = useChain();
  const { me } = chain;
  const squad = usePoll(() => (key ? readSquadPage(key) : Promise.resolve(null)), 8000, [key?.toBase58(), chain.tick]);
  const chat = usePoll(() => (key ? readChannel(key, 0) : Promise.resolve(null)), 6000, [key?.toBase58()]);
  const profiles = useProfiles();
  const prices = usePrices();
  const pricesReady = prices.status === 'ready';
  const px = useRef<Record<string, number>>({});
  if (prices.status === 'ready') px.current = prices.data;
  const s = squad.status === 'ready' ? squad.data : null;
  const memberSig = s ? s.members.map((m) => m.wallet.toBase58()).join(',') : '';
  const stocks = usePoll(() => (s && pricesReady ? readStockPnl(s.members.map((m) => m.wallet), px.current) : Promise.resolve(null)), 10_000, [memberSig, pricesReady]);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const ts = useTourScroll<ComponentRef<typeof ScrollView>>();
  useScreenTour('squad', !!s);

  const prof = profiles.status === 'ready' ? profiles.data : new Map<string, Profile>();
  const nameOf = (k: PublicKey) => prof.get(k.toBase58())?.name ?? short(k.toBase58());
  const isMember = !!me && !!s && s.members.some((m) => m.wallet.equals(me));
  const stockPnl = stocks.status === 'ready' && stocks.data ? [...stocks.data.values()].reduce((a, r) => a + r.pnl, 0) : null;
  const priced = stocks.status === 'ready' && stocks.data ? [...stocks.data.values()].every((r) => r.priced) : true;
  const pnl = s && stockPnl !== null ? s.scorePnl + stockPnl : null;
  const capt = s ? prof.get(s.captain.toBase58()) : undefined;
  const liveWar = s?.wars.find((w) => w.status === 1);
  const pastWars = s ? s.wars.filter((w) => w.status === 2).slice(0, 4) : [];
  const msgs = chat.status === 'ready' && chat.data ? chat.data.msgs.slice(-4) : [];
  const shown = s ? (showAll ? s.members : s.members.slice(0, 6)) : [];

  const back = () => (router.canGoBack() ? router.back() : router.replace('/squads/discover' as Href));
  const openSquad = (k: PublicKey) => { saveSelected(k); router.dismissTo({ pathname: '/clans', params: { clan: k.toBase58() } } as unknown as Href); };
  const share = () => s && void sharePage(`/squad/${s.key.toBase58()}`, `Join my squad ${s.name} on Clashy ⚔️`, true);
  const join = async () => {
    if (!s || busy) return;
    if (!chain.me) { chain.wallet.login?.(); return; }
    setBusy(true); setErr(undefined);
    try {
      const { me: w, progs, sponsor } = await ensurePlayer(chain);
      await chain.onBase(`Join ${s.name}`, () => progs.base.methods.joinClan().accountsPartial({ wallet: w, payer: sponsor, clan: s.key, member: P.member(s.key, w) }).rpc());
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      await saveSelected(s.key);
      openSquad(s.key);
    } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };

  const top = (
    <Row style={{ gap: 10 }}>
      <BackBtn onPress={back} />
      <View style={{ flex: 1 }} />
      {s ? <IconBtn size={44} onPress={share} label="Share"><Share size={20} color={C.ink} /></IconBtn> : null}
    </Row>
  );

  // bad link / not found / failed read
  if (!key || (squad.status === 'ready' && !s) || (squad.status === 'error' && !s)) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ ...col, paddingTop: insets.top + 8, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + 30 }}>
        {top}
        <View style={{ marginTop: 18 }}>
          {squad.status === 'error' && key ? (
            <Pending art={ART.offline} title="Can't load this squad" action="Try again" onAction={squad.reload} />
          ) : (
            <Pending art={ART.emptySearch} title={key ? 'Squad not found' : 'Not a squad link'} action="See squads" onAction={() => router.replace('/squads/discover' as Href)} />
          )}
        </View>
      </ScrollView>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView ref={ts.ref} onScroll={ts.onScroll} scrollEventThrottle={16} contentContainerStyle={{ ...col, paddingTop: insets.top + 8, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + dockSpace }}>
        <TourScroll value={ts.scroller}>
        {top}

        {!s ? (
          <View style={{ marginTop: 14 }}>
            <Bone w="100%" h={270} r={24} />
            <Row style={{ gap: 8, marginTop: 12 }}><Bone w="48%" h={76} r={18} /><Bone w="48%" h={76} r={18} /></Row>
            <View style={{ marginTop: 18 }}><SkeletonRows n={4} /></View>
          </View>
        ) : (
          <>
            {/* the crest, the name, the numbers */}
            <TourTarget id="squad-card">
              <View style={{ alignItems: 'center' }}>
                <Animated.View entering={ZoomIn.springify().damping(13)}>
                  <Image source={crestSrc(s.crest)} style={{ width: desk ? 220 : 176, height: desk ? 220 : 176, borderRadius: 48 }} contentFit="cover" />
                </Animated.View>
                <Text numberOfLines={1} adjustsFontSizeToFit style={{ ...FONT.bold, fontSize: desk ? 56 : 42, letterSpacing: desk ? -2.2 : -1.7, color: C.ink, marginTop: 14, textAlign: 'center', maxWidth: '100%' }}>{s.name}</Text>
                <Row style={{ gap: 8, height: 32 }}>
                  <Image source={ART.crown} accessibilityLabel="Captain" style={{ width: 22, height: 22 }} contentFit="contain" />
                  <Txt v="label" lines={1} color={GOLD}>{capt?.name ? `@${capt.name}` : short(s.captain.toBase58())}</Txt>
                </Row>
              </View>
              <View style={{ marginTop: 16 }}><LevelBar level={s.level} xp={s.xp} floor={s.levelFloor} next={s.levelNext} /></View>
            </TourTarget>
            <TourTarget id="squad-stats" style={{ marginTop: 22 }}>
              <Facts items={[
                { k: 'Score', v: pnl === null || !priced ? '…' : fmtSquadScore(pnl), color: pnl === null || !priced ? C.muted : pnlColor(pnl, C.up, C.down, C.ink) },
                { k: 'Chest', v: `$${s.chest.toFixed(2)}` },
                { k: 'Wars', v: s.wins + s.losses ? `${s.wins} – ${s.losses}` : 'None' },
              ]} />
            </TourTarget>
            {stocks.status === 'error' ? <ErrorLine msg="Prices are offline right now." onRetry={stocks.reload} /> : null}

            {/* wars */}
            <TourTarget id="squad-wars">
            {liveWar ? (
              <Pressable onPress={() => router.push(`/war/${liveWar.key.toBase58()}` as Href)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 28, paddingHorizontal: 18, height: 104, backgroundColor: '#FF7A3D', marginTop: 24, transform: [{ scale: pressed ? 0.98 : 1 }] })}>
                <Image source={ART.tileWar} style={{ width: 84, height: 84 }} contentFit="contain" />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Txt v="h2" lines={1} color="#1F0A00">War with {liveWar.oppName}</Txt>
                  <Txt v="label" lines={1} color="#1F0A00">${liveWar.pot.toFixed(2)} pot · {liveWar.endTs > Date.now() / 1000 ? `${left(liveWar.endTs)} left` : 'settling'}</Txt>
                </View>
              </Pressable>
            ) : null}
            {pastWars.length ? <Group title="Wars" /> : null}
            {pastWars.map((w) => (
              <Pressable key={w.key.toBase58()} onPress={() => router.push(`/war/${w.key.toBase58()}` as Href)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, opacity: pressed ? 0.7 : 1 })}>
                <View style={{ width: 46, height: 46, borderRadius: 16, backgroundColor: w.result === 'won' ? C.up : w.result === 'lost' ? C.down : C.s2, alignItems: 'center', justifyContent: 'center' }}>
                  <Swords size={22} color={w.result === 'won' ? '#04120A' : w.result === 'lost' ? '#1F0402' : C.ink} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Txt v="label" lines={1}>{w.result === 'won' ? 'Beat' : w.result === 'lost' ? 'Lost to' : 'Tied with'} {w.oppName}</Txt>
                  {w.endTs ? <Txt v="small" lines={1}>{ago(w.endTs)} ago</Txt> : null}
                </View>
                <Txt v="label" style={{ fontVariant: ['tabular-nums'] }} color={w.mine > 0 ? C.up : w.mine < 0 ? C.down : C.muted}>{w.mine >= 0 ? '+' : '−'}{Math.abs(w.mine).toFixed(2)}%</Txt>
              </Pressable>
            ))}
            </TourTarget>

            {/* members */}
            <Group title={`${s.memberCount} ${s.memberCount === 1 ? 'member' : 'members'}`} />
            {shown.map((m) => {
              const p = prof.get(m.wallet.toBase58());
              const isCapt = m.wallet.equals(s.captain);
              const isMe = !!me && m.wallet.equals(me);
              return (
                <Pressable key={m.wallet.toBase58()} onPress={() => router.push(`/u/${m.wallet.toBase58()}` as Href)} accessibilityRole="button"
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, opacity: pressed ? 0.7 : 1 })}>
                  <ProfileAvatar p={p} size={46} />
                  <Txt v="label" lines={1} color={isCapt ? GOLD : C.ink} style={{ flex: 1 }}>{p?.name ?? short(m.wallet.toBase58())}</Txt>
                  {isMe ? <Txt v="small">You</Txt> : null}
                  {m.deposit > 0 ? <Txt v="label" style={{ fontVariant: ['tabular-nums'] }}>${m.deposit.toFixed(2)}</Txt> : null}
                </Pressable>
              );
            })}
            {s.members.length > 6 ? (
              <Pressable onPress={() => setShowAll((v) => !v)} accessibilityRole="button" style={{ height: 48, justifyContent: 'center' }}>
                <Txt v="label" color={C.brandSoft}>{showAll ? 'Show fewer' : `Show all ${s.members.length}`}</Txt>
              </Pressable>
            ) : null}

            {/* the squad's chat, read only */}
            {msgs.length ? (
              <>
                <Group title="Chat" />
                {msgs.map((m) => (
                  <Row key={m.i} style={{ gap: 12, minHeight: 56 }}>
                    <ProfileAvatar p={prof.get(m.author.toBase58())} size={38} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Txt v="small" lines={1}>{nameOf(m.author)} · {ago(m.ts)}</Txt>
                      <Txt v="body" lines={2} color={C.ink}>{m.kind === 1 ? 'Wants a clash' : previewText(m.text)}</Txt>
                    </View>
                  </Row>
                ))}
              </>
            ) : null}
            {isMember && chat.status === 'ready' ? (
              <Btn title="Open chat" kind="ghost" h={52} style={{ marginTop: 14 }} onPress={() => router.push({ pathname: '/clan-chat', params: { clan: s.key.toBase58(), ch: '0' } } as unknown as Href)} />
            ) : null}
            {chat.status === 'error' ? <ErrorLine msg="Chat is offline right now." onRetry={chat.reload} /> : null}
            {squad.status === 'error' ? <ErrorLine msg="Squad is offline right now." onRetry={squad.reload} /> : null}
          </>
        )}
        </TourScroll>
      </ScrollView>

      {/* the one action */}
      {s ? (
        <Dock>
          {err ? <ErrorLine msg={err} /> : null}
          {isMember
            ? <TourTarget id="squad-open"><Row><BigBtn title="Open squad" onPress={() => openSquad(s.key)} /></Row></TourTarget>
            : <TourTarget id="squad-join"><Row><BigBtn title={busy ? 'Joining…' : me ? 'Join for free' : 'Sign in to join'} disabled={busy} onPress={join} /></Row></TourTarget>}
        </Dock>
      ) : null}
    </View>
  );
}
