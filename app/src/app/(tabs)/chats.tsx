// Chats, Instagram style: your squads' rooms in a strip up top, then three tabs. Messages are your direct messages,
// newest first, with unread counts. Notifications are who followed you or accepted your request, with Follow back,
// plus a link to game activity on your calls. Requests holds follow requests (Accept / Decline) and messages from
// people you don't follow yet. DMs and follows live on Clashy's social server (server/); squad rooms on the rollup.
import { router, type Href } from 'expo-router';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useChain } from '@/chain/useChain';
import { isTestAccount, useBoard, usePoll, useProfiles, type Profile } from '@/chain/social';
import { CHANNELS, metaOf, readChannelMetas, readMySquads, readSeen, seenOf } from '@/chain/squads';
import { social, useInbox, type SocialError, type FollowState, type Note, type Thread } from '@/chain/social-api';
import { Rise, RowIn } from '@/ui/motion';
import { ProfileAvatar } from '@/ui/feed';
import { useCreate } from '@/ui/create';
import { Plus, Search } from '@/ui/icons';
import { ART, Btn, CRESTS, ErrorLine, IconBtn, Pending, Row, SearchBar, SkeletonRows, Txt } from '@/ui/kit';
import { useDeskColumn, useLayout } from '@/ui/layout';
import { PublicKey } from '@solana/web3.js';
import { Thread as DmThread } from '@/app/dm/[peer]';
import { Sheet } from '@/ui/sheet';
import { ClayLoop } from '@/ui/clay';
import { Big, Segs } from '@/ui/stage';
import { C, FONT, S } from '@/ui/tokens';
import { previewText } from '@/stickers';
import { TourTarget } from '@/tour';

type Tab = 'messages' | 'notifications' | 'requests';
const TAB: Record<Tab, string> = { messages: 'Messages', notifications: 'Alerts', requests: 'Requests' };
const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;
export const when = (ms: number) => {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  return s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : s < 7 * 86400 ? `${Math.floor(s / 86400)}d` : new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};
const dm = (peer: string) => router.push(`/dm/${peer}` as Href);
/** A social-server failure as one short line: the server's own answer, or 'offline' when it can't be reached. */
const socialErr = (e: unknown) => ((e as SocialError)?.status ? (e as Error).message : 'Chats are offline right now.');

export default function Chats() {
  const insets = useSafeAreaInsets();
  const { desk } = useLayout();
  const deskCol = useDeskColumn();
  // Desktop: two panes, the list on the left and the open thread on the right (as on Instagram and Telegram web).
  const [open, setOpen] = useState<string | null>(null);
  const openPeer = useMemo(() => { try { return open ? new PublicKey(open) : null; } catch { return null; } }, [open]);
  const col = desk ? {} : deskCol;
  const pick = desk ? setOpen : dm;
  const chain = useChain();
  const me = chain.me;
  const [tab, setTab] = useState<Tab>('messages');
  const [q, setQ] = useState('');
  const [searching, setSearching] = useState(false);
  const [composing, setComposing] = useState(false);
  const inbox = useInbox();
  const profiles = useProfiles();
  const names = profiles.status === 'ready' ? profiles.data : null;
  const nameOf = (w: string) => names?.get(w)?.name ?? short(w);
  const c = inbox.data?.counts;
  const requests = (c?.followRequests ?? 0) + (c?.messageRequests ?? 0);

  const threads = (inbox.data?.threads ?? []).filter((t) => !t.request && (!q || nameOf(t.peer).toLowerCase().includes(q.toLowerCase())));
  const news: Record<Tab, number> = { messages: c?.unreadThreads ?? 0, notifications: c?.unreadNotifications ?? 0, requests };
  const openTab = (k: Tab) => {
    setTab(k);
    if (k === 'notifications' && c?.unreadNotifications && chain.wallet.signer) social(chain.wallet.signer, '/v1/notifications/read', { method: 'POST' }).then(inbox.reload).catch(() => {});
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg, flexDirection: desk ? 'row' : 'column' }}>
      <ScrollView style={desk ? { width: 400, flexGrow: 0, flexShrink: 0, borderRightWidth: 1, borderRightColor: C.line } : { flex: 1 }} contentContainerStyle={{ ...col, paddingTop: insets.top + 8, paddingHorizontal: S.gutter, paddingBottom: 28 }} keyboardShouldPersistTaps="handled">
        <Row style={{ gap: 8, marginBottom: 14, height: 52 }}>
          <Text style={{ ...FONT.bold, fontSize: 38, letterSpacing: -1.5, color: C.ink, flex: 1 }}>Chats</Text>
          {me ? <IconBtn label="Search chats" onPress={() => setSearching((s) => !s)}><Search size={20} color={C.ink} /></IconBtn> : null}
          <TourTarget id="chats-new">
          <Pressable onPress={() => (me ? setComposing(true) : chain.wallet.login?.())} accessibilityRole="button" accessibilityLabel="New message"
            style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, backgroundColor: C.brand, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.95 : 1 }] })}>
            <Plus size={22} color={C.onBrand} />
          </Pressable>
          </TourTarget>
        </Row>
        {searching ? <View style={{ marginBottom: 12 }}><SearchBar value={q} onChange={setQ} placeholder="Search your messages" /></View> : null}

        {!me ? (
          <>{desk ? null : <SignIn onPress={() => chain.wallet.login?.()} />}<Rise i={1}><PublicArena /></Rise></>
        ) : (
          <>
            <Rise i={1}><TourTarget id="chats-squads"><SquadStrip me={me} /></TourTarget></Rise>
            <Rise i={2}><TourTarget id="chats-tabs" style={{ marginTop: 16 }}><Segs name="Inbox" items={['messages', 'notifications', 'requests'] as const} value={tab} onChange={openTab}
              label={(k) => (
                <Row style={{ gap: 6 }}>
                  <Txt v="label" lines={1} color={k === tab ? '#000' : C.ink}>{TAB[k]}</Txt>
                  {news[k] ? <Txt v="label" color={k === tab ? '#5B4FB0' : C.brandSoft} style={{ fontVariant: ['tabular-nums'] }}>{news[k]}</Txt> : null}
                </Row>
              )} /></TourTarget></Rise>
            {inbox.error && !inbox.data ? <ErrorLine msg="Chats are offline right now." onRetry={inbox.reload} />
              : inbox.loading && !inbox.data ? <SkeletonRows n={5} />
                : tab === 'messages' ? (
                  threads.length === 0 ? (
                    <Pending art={ART.emptyChats} title={q ? 'No chats match' : requests ? `${requests} new request${requests === 1 ? '' : 's'}` : 'No messages yet'} primary={!q && requests > 0}
                      action={q ? undefined : requests ? 'See who' : 'New message'} onAction={() => (requests ? openTab('requests') : setComposing(true))} />
                  ) : threads.map((t, i) => <RowIn key={t.peer} i={i}><ThreadRow t={t} me={me.toBase58()} p={names?.get(t.peer)} name={nameOf(t.peer)} on={desk && t.peer === open} onOpen={pick} /></RowIn>)
                ) : tab === 'notifications' ? (
                  <Notifications notes={inbox.data?.notifications ?? []} names={names} nameOf={nameOf} onChange={inbox.reload} />
                ) : (
                  <Requests follow={inbox.data?.followRequests ?? []} msgs={(inbox.data?.threads ?? []).filter((t) => t.request)} names={names} nameOf={nameOf} me={me.toBase58()} onChange={inbox.reload} />
                )}
            {inbox.error && inbox.data ? <ErrorLine msg="Chats are offline right now." onRetry={inbox.reload} /> : null}
          </>
        )}
      </ScrollView>
      {desk ? (
        <View style={{ flex: 1, minWidth: 0 }}>
          {openPeer ? <DmThread key={open!} peer={openPeer} embedded /> : (
            <View style={{ flex: 1, justifyContent: 'center', padding: S.gutter, width: '100%', maxWidth: 480, alignSelf: 'center' }}>
              {me ? <Pending art={ART.emptyChats} title="Your messages" action="New message" onAction={() => setComposing(true)} />
                : <SignIn onPress={() => chain.wallet.login?.()} />}
            </View>
          )}
        </View>
      ) : null}
      <NewMessage open={composing} onClose={() => setComposing(false)} names={names} me={me?.toBase58()} />
    </View>
  );
}

/** Signed out: the talking clay bubbles and one button. */
function SignIn({ onPress }: { onPress: () => void }) {
  const { desk } = useLayout();
  return (
    <TourTarget id="chats-signin">
      <View style={{ alignItems: 'center' }}>
        <ClayLoop name="chat" size={desk ? 340 : 250} />
        <Big center size={desk ? 48 : 38}>Trash talk included</Big>
        <Btn title="Sign in" h={58} style={{ alignSelf: 'stretch', marginTop: 20 }} onPress={onPress} />
      </View>
    </TourTarget>
  );
}

/** The latest public posts, for someone who hasn't signed in. */
function PublicArena() {
  const board = useBoard();
  const profiles = useProfiles();
  const names = profiles.status === 'ready' ? profiles.data : null;
  const messages = board.status === 'ready' ? board.data.filter((p) => p.text && !isTestAccount(names?.get(p.author.toBase58()))).slice(0, 4) : [];
  if (board.status === 'error') return <ErrorLine msg="Posts are offline right now." onRetry={board.reload} />;
  if (board.status === 'loading' || !messages.length) return null;
  return (
    <View style={{ marginTop: 26 }}>
      <Txt v="h2">In the arena</Txt>
      {messages.map((p) => (
        <Pressable key={p.seq} onPress={() => router.push(`/post/${p.seq}` as Href)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', gap: 12, paddingVertical: 12, opacity: pressed ? 0.7 : 1 })}>
          <ProfileAvatar p={names?.get(p.author.toBase58())} size={48} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt v="label" lines={1}>{names?.get(p.author.toBase58())?.name ?? short(p.author.toBase58())}</Txt>
            <Txt v="body" lines={2} color={C.muted}>{previewText(p.text)}</Txt>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

/** Your squads' rooms, like Instagram's notes row: one crest per squad, a dot when its #general has news. */
function SquadStrip({ me }: { me: import('@solana/web3.js').PublicKey }) {
  const { openSearch } = useCreate();
  const squads = usePoll(() => readMySquads(me), 10_000, [me.toBase58()]);
  const keys = squads.status === 'ready' ? squads.data.map((s) => s.key) : [];
  const sig = keys.map((k) => k.toBase58()).join(',');
  const metas = usePoll(() => readChannelMetas(keys), 6000, [sig]);
  const seen = usePoll(() => readSeen(keys), 6000, [sig]);
  if (squads.status !== 'ready') return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingRight: 8, paddingTop: 6 }}>
      {squads.data.map((sq) => {
        const unread = CHANNELS.reduce((n, ch) => {
          const m = metaOf(metas.status === 'ready' ? metas.data : null, sq.key, ch.id);
          return n + (m ? Math.max(0, m.count - seenOf(seen.status === 'ready' ? seen.data : null, sq.key, ch.id)) : 0);
        }, 0);
        return (
          <Pressable key={sq.key.toBase58()} onPress={() => router.push({ pathname: '/clan-chat', params: { clan: sq.key.toBase58(), ch: '0' } } as unknown as Href)}
            accessibilityRole="button" accessibilityLabel={`${sq.name} squad chat${unread ? `, ${unread} new` : ''}`} style={{ width: 76, alignItems: 'center' }}>
            <View style={{ width: 72, height: 72 }}>
              <Image source={CRESTS[sq.crest % CRESTS.length]} style={{ width: 72, height: 72, borderRadius: 22 }} contentFit="cover" />
              {unread ? <View style={{ position: 'absolute', top: -6, right: -6, minWidth: 26, height: 26, borderRadius: 13, paddingHorizontal: 6, backgroundColor: C.brand, borderWidth: 3, borderColor: C.bg, alignItems: 'center', justifyContent: 'center' }}><Txt v="small" color={C.onBrand} style={{ fontSize: 13, ...FONT.bold }}>{unread > 99 ? '99+' : unread}</Txt></View> : null}
            </View>
            <Txt v="small" lines={1} color={C.ink} style={{ marginTop: 6 }}>{sq.name}</Txt>
          </Pressable>
        );
      })}
      <Pressable onPress={() => openSearch('squads')} accessibilityRole="button" accessibilityLabel="Find a squad" style={{ width: 76, alignItems: 'center' }}>
        <View style={{ width: 72, height: 72, borderRadius: 22, backgroundColor: C.s2, alignItems: 'center', justifyContent: 'center' }}><Search size={26} color={C.brandSoft} /></View>
        <Txt v="small" lines={1} style={{ marginTop: 6 }}>Find more</Txt>
      </Pressable>
    </ScrollView>
  );
}

function ThreadRow({ t, me, p, name, on, onOpen = dm }: { t: Thread; me: string; p?: Profile; name: string; on?: boolean; onOpen?: (peer: string) => void }) {
  const mine = t.last.sender === me;
  return (
    <Pressable onPress={() => onOpen(t.peer)} accessibilityRole="button" accessibilityLabel={`Chat with ${name}${t.unread ? `, ${t.unread} unread` : ''}`}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, opacity: pressed ? 0.6 : 1, ...(on ? { backgroundColor: C.s1, marginHorizontal: -10, paddingHorizontal: 10, borderRadius: 14 } : {}) })}>
      <ProfileAvatar p={p} size={58} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt v="label" lines={1} style={{ ...(t.unread ? FONT.bold : FONT.semi) }}>{name}</Txt>
        <Txt v="small" lines={1} color={t.unread ? C.ink : C.muted} style={{ marginTop: 2, ...(t.unread ? FONT.semi : {}) }}>{mine ? 'You: ' : ''}{previewText(t.last.body)} · {when(t.last.at)}</Txt>
      </View>
      {t.unread ? <View style={{ minWidth: 26, height: 26, borderRadius: 13, paddingHorizontal: 7, backgroundColor: C.brand, alignItems: 'center', justifyContent: 'center' }}><Txt v="small" color={C.onBrand} style={{ ...FONT.bold }}>{t.unread > 99 ? '99+' : t.unread}</Txt></View> : null}
    </Pressable>
  );
}

function FollowBtn({ who, state, onDone, small }: { who: string; state: FollowState; onDone: () => void; small?: boolean }) {
  const chain = useChain();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const go = async () => {
    setBusy(true); setErr(undefined);
    try { await social(chain.wallet.signer, `/v1/follow/${who}`, { method: state === 'none' ? 'POST' : 'DELETE' }); Haptics.selectionAsync(); onDone(); }
    catch (e) { setErr(socialErr(e)); } finally { setBusy(false); }
  };
  const on = state !== 'none';
  return (
    <View style={{ alignItems: 'flex-end' }}>
      <Pressable onPress={go} disabled={busy} accessibilityRole="button" accessibilityLabel={on ? 'Unfollow' : 'Follow back'}
        style={({ pressed }) => ({ height: 44, paddingHorizontal: 18, borderRadius: 22, backgroundColor: on ? C.s2 : C.brand, alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.6 : 1, transform: [{ scale: pressed ? 0.95 : 1 }] })}>
        <Txt v="label" color={on ? C.ink : C.onBrand}>{state === 'accepted' ? 'Following' : state === 'pending' ? 'Requested' : 'Follow back'}</Txt>
      </Pressable>
      {err ? <Txt v="small" color={C.down} style={{ fontSize: 13, marginTop: 2 }} lines={2}>{err}</Txt> : null}
    </View>
  );
}

const NOTE_TEXT: Record<Note['kind'], string> = { follow: 'Follows you now', follow_request: 'Wants to follow you', follow_accept: 'Said yes' };
function Notifications({ notes, names, nameOf, onChange }: { notes: Note[]; names: Map<string, Profile> | null; nameOf: (w: string) => string; onChange: () => void }) {
  return (
    <View>
      <Pressable onPress={() => router.push('/inbox' as Href)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 76, opacity: pressed ? 0.7 : 1 })}>
        <Image source={ART.bellArt} style={{ width: 58, height: 58 }} contentFit="contain" />
        <Txt v="label" style={{ flex: 1 }}>Game activity</Txt>
        <Txt v="h2" color={C.muted}>›</Txt>
      </Pressable>
      {notes.length === 0 ? null : notes.map((n) => (
        <Row key={n.id} style={{ gap: 12, paddingVertical: 10 }}>
          <Pressable accessibilityRole="button" onPress={() => router.push(`/u/${n.actor}` as Href)} accessibilityLabel={`${nameOf(n.actor)}'s profile`}><ProfileAvatar p={names?.get(n.actor)} size={58} /></Pressable>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt v="label" lines={1}>{nameOf(n.actor)}</Txt>
            <Txt v="small" lines={1}>{NOTE_TEXT[n.kind]} {when(n.at)}</Txt>
          </View>
          {n.kind === 'follow' ? <FollowBtn who={n.actor} state={n.youFollow} onDone={onChange} small /> : !n.read ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: C.brand }} /> : null}
        </Row>
      ))}
    </View>
  );
}

function Requests({ follow, msgs, names, nameOf, me, onChange }: { follow: { who: string; at: number }[]; msgs: Thread[]; names: Map<string, Profile> | null; nameOf: (w: string) => string; me: string; onChange: () => void }) {
  const chain = useChain();
  const [busy, setBusy] = useState<string>();
  const [err, setErr] = useState<string>();
  const act = async (who: string, d: 'accept' | 'decline') => {
    setBusy(who); setErr(undefined);
    try { await social(chain.wallet.signer, `/v1/requests/${who}/${d}`, { method: 'POST' }); Haptics.selectionAsync(); onChange(); }
    catch (e) { setErr(socialErr(e)); } finally { setBusy(undefined); }
  };
  if (!follow.length && !msgs.length) return <Pending art={ART.invite} title="No requests" />;
  return (
    <View>
      {follow.length ? <Txt v="h2" style={{ marginTop: 6, marginBottom: 4 }}>Followers</Txt> : null}
      {follow.map((r) => (
        <Row key={r.who} style={{ gap: 12, paddingVertical: 10 }}>
          <Pressable accessibilityRole="button" onPress={() => router.push(`/u/${r.who}` as Href)}><ProfileAvatar p={names?.get(r.who)} size={58} /></Pressable>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt v="label" lines={1}>{nameOf(r.who)}</Txt>
            <Txt v="small">{when(r.at)}</Txt>
          </View>
          <Pressable onPress={() => act(r.who, 'accept')} disabled={busy === r.who} accessibilityRole="button" accessibilityLabel={`Accept ${nameOf(r.who)}`}
            style={{ height: 44, paddingHorizontal: 18, borderRadius: 22, backgroundColor: C.brand, justifyContent: 'center', opacity: busy === r.who ? 0.6 : 1 }}>
            <Txt v="label" color={C.onBrand}>Accept</Txt>
          </Pressable>
          <Pressable onPress={() => act(r.who, 'decline')} disabled={busy === r.who} accessibilityRole="button" accessibilityLabel={`Decline ${nameOf(r.who)}`}
            style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: C.s2, justifyContent: 'center' }}>
            <Txt v="label">Decline</Txt>
          </Pressable>
        </Row>
      ))}
      {err ? <ErrorLine msg={err} /> : null}
      {msgs.length ? <Txt v="h2" style={{ marginTop: 18, marginBottom: 2 }}>Messages</Txt> : null}
      {msgs.map((t) => <ThreadRow key={t.peer} t={t} me={me} p={names?.get(t.peer)} name={nameOf(t.peer)} />)}
    </View>
  );
}

/** Start a chat with any player on Clashy. */
function NewMessage({ open, onClose, names, me }: { open: boolean; onClose: () => void; names: Map<string, Profile> | null; me?: string }) {
  const [q, setQ] = useState('');
  const list = useMemo(() => [...(names?.values() ?? [])]
    .filter((p) => p.owner.toBase58() !== me && !isTestAccount(p) && (!q || p.name.toLowerCase().includes(q.toLowerCase())))
    .slice(0, 40), [names, q, me]);
  return (
    <Sheet open={open} onClose={onClose} title="New message">
      <SearchBar value={q} onChange={setQ} placeholder="Search players" />
      <View style={{ marginTop: 8 }}>
        {!names ? <SkeletonRows n={4} /> : list.length === 0 ? <Txt v="small" style={{ textAlign: 'center', marginTop: 16 }}>No players match</Txt> : list.map((p) => (
          <Pressable key={p.owner.toBase58()} onPress={() => { onClose(); dm(p.owner.toBase58()); }} accessibilityRole="button" accessibilityLabel={`Message ${p.name}`}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, opacity: pressed ? 0.6 : 1 })}>
            <ProfileAvatar p={p} size={52} />
            <Txt v="label" lines={1} style={{ flex: 1 }}>{p.name}</Txt>
          </Pressable>
        ))}
      </View>
    </Sheet>
  );
}
