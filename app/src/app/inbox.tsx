// Inbox: your 7-day streak and what needs you, all derived from the chain: replies and likes on your calls (the
// rollup board), duel challenges posted in your clan's #general, clan votes still open, every war one of your squads is
// in (called, live, or holding your money), your Weekly Cup place and your Stash goal. Nothing is stored or invented: each row links to the real thing.
import { router, type Href } from 'expo-router';
import type { ComponentRef } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import { PublicKey } from '@solana/web3.js';
import { useWallet } from '@/chain/wallet';
import { readBoard, readChannel, readClanServer, readMyClan, readProfile, readStash, usePoll, useProfiles, ago } from '@/chain/social';
import { readMySquads, readWarNews } from '@/chain/squads';
import { TourScroll, TourTarget, useScreenTour, useTourScroll } from '@/tour';
import { Stagger } from '@/ui/motion';
import { ProfileAvatar } from '@/ui/feed';
import { Lottie } from '@/ui/lottie';
import { ART, BackBtn, Btn, Pending, Row, SkeletonRows, Txt } from '@/ui/kit';
import { useDeskColumn } from '@/ui/layout';
import { SignInStage } from '@/ui/stage';
import { C, FONT, fmtUsd } from '@/ui/tokens';

type Item = { key: string; ts: number; who?: PublicKey; art?: number; title: string; body: string; action?: { label: string; to: Href } };

async function readInbox(me: PublicKey) {
  const [board, clan, stash, wars] = await Promise.all([readBoard(), readMyClan(me), readStash(me), readMySquads(me).then((s) => readWarNews(s, me))]);
  const items: Item[] = [];
  // a war waits for nobody: it sits on top until it's dealt with
  for (const w of wars) items.push({ key: `w${w.key.toBase58()}${w.squad.toBase58()}`, ts: Date.now() / 1000 + 1, art: ART.tileWar, title: w.news.title, body: w.news.line, action: { label: w.news.action, to: `/onchain-clan?clan=${w.squad.toBase58()}` as Href } });
  const mine = board.filter((p) => p.author.equals(me));
  for (const p of board) {
    if (p.replyTo === null || p.author.equals(me)) continue;
    const parent = mine.find((m) => m.seq === p.replyTo);
    if (parent) items.push({ key: `r${p.seq}`, ts: p.ts, who: p.author, title: 'replied to your call', body: p.text, action: { label: 'View', to: '/' } });
  }
  for (const m of mine) if (m.likes > 0) items.push({ key: `l${m.seq}`, ts: m.ts, art: ART.megaphone, title: `${m.likes} like${m.likes === 1 ? '' : 's'} on your call`, body: m.text });
  if (clan) {
    const [server, chat] = await Promise.all([readClanServer(clan), readChannel(clan, 0)]);
    for (const msg of chat?.msgs ?? []) {
      if (msg.kind === 1 && !msg.author.equals(me) && Date.now() / 1000 - msg.ts < 3600) {
        items.push({ key: `c${msg.i}`, ts: msg.ts, who: msg.author, title: 'wants a clash', body: msg.text, action: { label: 'Play', to: `/clash?join=${msg.refkey.toBase58()}` } });
      }
    }
    if (server && server.openVotes > 0) {
      items.push({ key: 'votes', ts: Date.now() / 1000, art: ART.stash, title: `${server.openVotes} squad call${server.openVotes === 1 ? '' : 's'} live`, body: server.name, action: { label: 'Vote', to: '/clans' } });
    }
  }
  if (stash && stash.goal > 0) {
    const pct = Math.min(100, Math.round((stash.balance / stash.goal) * 100));
    items.push({ key: 'goal', ts: 0, art: ART.goal, title: `${pct}% of your goal`, body: `${fmtUsd(stash.balance)} of ${fmtUsd(stash.goal)}${stash.goalName ? ` · ${stash.goalName}` : ''}`, action: { label: 'Stash', to: '/stash' as Href } });
  }
  return items.sort((a, b) => b.ts - a.ts);
}

export default function Inbox() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(720);
  const wallet = useWallet();
  const me = wallet.signer?.publicKey ?? null;
  const prof = usePoll(() => (me ? readProfile(me) : Promise.resolve(null)), 10000, [me?.toBase58()]);
  const inbox = usePoll(() => (me ? readInbox(me) : Promise.resolve([])), 6000, [me?.toBase58()]);
  const profiles = useProfiles();
  const names = profiles.status === 'ready' ? profiles.data : new Map();
  const p = prof.status === 'ready' ? prof.data : null;
  const today = Math.floor(Date.now() / 86_400_000);
  // the on-chain streak only updates on activity: it is still alive if the last active day was today or yesterday
  const streak = p && today - p.lastActiveDay <= 1 ? p.dayStreak : 0;
  const doneToday = !!p && p.lastActiveDay === today;
  const filled = Math.min(7, streak);
  const ts = useTourScroll<ComponentRef<typeof ScrollView>>();
  useScreenTour('inbox', wallet.status !== 'loading' && (!me || inbox.status !== 'loading'));

  return (
    <ScrollView ref={ts.ref} onScroll={ts.onScroll} scrollEventThrottle={16} style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ ...col, paddingTop: insets.top + 8, paddingHorizontal: 16, paddingBottom: 40 }}>
      <TourScroll value={ts.scroller}>
      <Stagger>
      <Row style={{ gap: 10, height: 48, marginBottom: 6 }}>
        <BackBtn onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
        <Txt v="title" style={{ flex: 1 }}>Inbox</Txt>
      </Row>
      {!me ? <SignInStage loop="bell" title="Who’s talking?" target="inbox-signin" onPress={() => wallet.login?.()} reserve={480} /> : <>
      <TourTarget id="inbox-streak">
      <View style={{ borderRadius: 30, padding: 20, backgroundColor: '#FF9F1C' }}>
        <Row style={{ gap: 6 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ ...FONT.bold, fontSize: 38, letterSpacing: -1.6, color: '#2B1400' }}>{streak > 0 ? `${streak} ${streak === 1 ? 'day' : 'days'}` : 'Day one?'}</Text>
            <Text style={{ ...FONT.semi, fontSize: 16, color: '#2B1400', opacity: 0.8 }}>{doneToday ? 'Today counts' : streak > 0 ? 'Play today to keep it' : 'Play today'}</Text>
          </View>
          <View style={{ width: 96, height: 84 }}><View style={{ position: 'absolute', right: -16, top: -30 }}><Lottie name="flame" size={140} loop /></View></View>
        </Row>
        <Row style={{ gap: 6, marginTop: 14 }}>
          {Array.from({ length: 7 }, (_, i) => (
            <View key={i} style={{ flex: 1, height: 14, borderRadius: 7, backgroundColor: i < filled ? '#2B1400' : 'rgba(43,20,0,0.18)' }} />
          ))}
        </Row>
      </View>
      </TourTarget>

      <View style={{ height: 18 }} />
      {inbox.status === 'loading' ? <SkeletonRows n={4} /> : inbox.status === 'error' ? <Txt v="small">Inbox is offline right now.</Txt> : inbox.data.length === 0 ? (
          <TourTarget id="inbox-empty"><Pending art={ART.bellArt} title="All caught up" body="" /></TourTarget>
        ) : <TourTarget id="inbox-list">{inbox.data.map((it) => (
          <Row key={it.key} style={{ gap: 14, minHeight: 78 }}>
            {it.who ? <ProfileAvatar p={names.get(it.who.toBase58())} size={50} /> : <Image source={it.art} style={{ width: 50, height: 50 }} contentFit="contain" />}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Txt v="label" lines={2}>{it.who ? <Txt v="label" style={{ ...FONT.bold }}>{names.get(it.who.toBase58())?.name ?? 'someone'} </Txt> : null}{it.title}</Txt>
              <Txt v="small" lines={2}>{it.body}{it.ts > 1e9 && it.ts < Date.now() / 1000 - 1 ? `, ${ago(it.ts)} ago` : ''}</Txt>
            </View>
            {it.action ? <Btn title={it.action.label} kind="ghost" h={44} onPress={() => router.push(it.action!.to)} /> : null}
          </Row>
        ))}</TourTarget>}
      </>}
      <TourTarget id="inbox-cup" style={{ marginTop: 16 }}>
      <Pressable onPress={() => router.push('/cup' as Href)} accessibilityRole="button" style={({ pressed }) => ({ backgroundColor: '#8C7BFF', borderRadius: 30, height: 120, paddingLeft: 20, flexDirection: 'row', alignItems: 'center', overflow: 'hidden', transform: [{ scale: pressed ? 0.98 : 1 }] })}>
        <Text style={{ ...FONT.bold, fontSize: 26, letterSpacing: -1, color: '#120A2E', flex: 1 }}>Weekly Cup</Text>
        <Image source={ART.cupBig} style={{ width: 118, height: 118, marginRight: 8 }} contentFit="contain" />
      </Pressable>
      </TourTarget>
      </Stagger>
      </TourScroll>
    </ScrollView>
  );
}
