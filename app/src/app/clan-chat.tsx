// A squad's chat channel (#general, #trades), live on the MagicBlock rollup (members only, enforced by the program).
// Route: /clan-chat?clan=<squad pubkey>&ch=<0|1>; without a squad it opens your main squad's #general. Messages are
// read from the channel account on the rollup, Discord style (grouped by author, avatar, name, time, day dividers).
// "Clash" opens a real 5 USDC duel on chain and posts it as a card anyone in the squad can accept; accepting takes you
// to the duel board where it is joined for real. Opening a channel the first time moves it onto the rollup.
// Stickers travel as a 16-byte token in an ordinary channel message, so they're on chain like everything else; they
// and 1-3 emoji show big without a bubble. Tap a sticker to open its pack.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import { BN, CRYPTO_MASK, NET, P, PublicKey, USDC, USDC_MINT, er, random32, readDuel, sha256, usdcAta } from '@/chain/client';
import { errText, short, useChain } from '@/chain/useChain';
import { channelState, readChannel, readClanServer, readMyClan, reader, usePoll, useProfiles, type ChatMsg } from '@/chain/social';
import { CHANNELS, channelName, isMember, markSeen } from '@/chain/squads';
import { ClayLoop } from '@/ui/clay';
import { ProfileAvatar } from '@/ui/feed';
import { ART, BackBtn, Btn, ErrorLine, Row, Txt } from '@/ui/kit';
import { Swords, TrendUp } from '@/ui/icons';
import { ChatComposer } from '@/ui/chat-composer';
import { PackSheet } from '@/ui/chat-bits';
import { ChatThread, type CMsg, type ReplyTo } from '@/ui/chat-thread';
import { Shield } from '@/ui/icons';
import { reactBody, replyBody, stickerBody, type Sticker } from '@/stickers';
import { useDeskColumn } from '@/ui/layout';
import { Big, Segs } from '@/ui/stage';
import { TradeCallSheet } from '@/ui/trade-share';
import { TourTarget, useScreenTour } from '@/tour';
import { CARD, HAIR, crestSrc } from '@/ui/squads/parts';
import { C, FONT } from '@/ui/tokens';
import { useMoneyGate } from '@/ui/money-gate';

const STAKE = 5;
const time = (ts: number) => new Date(ts * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function ChallengeCard({ m, mine, onAccept }: { m: ChatMsg; mine: boolean; onAccept: () => void }) {
  const duel = usePoll(() => readDuel(reader, m.refkey), 4000, [m.refkey.toBase58()]);
  const d = duel.status === 'ready' ? duel.data : null;
  const open = !!d && d.status === 0 && d.expiresAt > Date.now() / 1000;
  const state = !d ? (duel.status === 'error' ? "Can't load" : 'Loading…') : d.status === 0 ? (open ? 'Open' : 'Expired') : d.status === 6 ? 'Cancelled' : d.status === 5 ? 'Settled' : 'Accepted';
  return (
    <View style={{ marginTop: 6, backgroundColor: CARD, borderRadius: 16, borderWidth: 1, borderColor: open ? 'rgba(240,70,140,0.45)' : HAIR, padding: 12, flexDirection: 'row', gap: 10, alignItems: 'center', maxWidth: 420 }}>
      <Image source={ART.tileDuel} style={{ width: 46, height: 46 }} contentFit="contain" />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt v="label" style={{ ...FONT.semi, fontSize: 15 }}>Clash me</Txt>
        <Txt v="small" lines={1}>{STAKE} USDC each · one coin · 60 s</Txt>
        <Row style={{ gap: 5, marginTop: 3 }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: open ? C.opp : C.dim }} />
          <Txt v="small" color={open ? C.opp : C.muted} style={{ fontSize: 13, ...FONT.semi }}>{state}</Txt>
        </Row>
      </View>
      {open && !mine ? <Btn title="Accept" h={38} onPress={onAccept} /> : null}
    </View>
  );
}

export default function ClanChat() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(720);
  const chain = useChain();
  const { me, progs, sponsor, onBase, onEr } = chain;
  const gate = useMoneyGate();
  const params = useLocalSearchParams<{ clan?: string; ch?: string }>();
  const ch = Math.max(0, Math.min(3, Math.floor(Number(params.ch ?? 0)) || 0));
  const paramClan = useMemo(() => { try { return params.clan ? new PublicKey(params.clan) : null; } catch { return null; } }, [params.clan]);
  const myClan = usePoll(() => (paramClan ? Promise.resolve(paramClan) : me ? readMyClan(me) : Promise.resolve(null)), 8000, [me?.toBase58(), paramClan?.toBase58()]);
  const clan = myClan.status === 'ready' ? myClan.data : null;
  const ck = clan?.toBase58();
  const member = usePoll(() => (clan && me ? isMember(clan, me) : Promise.resolve(false)), 8000, [ck, me?.toBase58()]);
  const server = usePoll(() => (clan ? readClanServer(clan) : Promise.resolve(null)), 10000, [ck]);
  const chat = usePoll(() => (clan ? readChannel(clan, ch) : Promise.resolve(null)), 1500, [ck, ch]);
  const state = usePoll(() => (clan ? channelState(clan, ch) : Promise.resolve('none' as const)), 4000, [ck, ch]);
  const profiles = useProfiles();
  const prof = profiles.status === 'ready' ? profiles.data : new Map();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string>();
  const [reply, setReply] = useState<ReplyTo | null>(null);
  const msgs = chat.status === 'ready' && chat.data ? chat.data.msgs : [];
  const count = chat.status === 'ready' && chat.data ? chat.data.count : 0;
  useEffect(() => { setReply(null); }, [ck, ch]);
  // this device has now seen every message in the channel (drives the unread badges in the Squads rail)
  useEffect(() => { if (clan && chat.status === 'ready') markSeen(clan, ch, count); }, [ck, ch, count, chat.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const st = state.status === 'ready' ? state.data : 'none';
  const chName = channelName(ch);
  const s = server.status === 'ready' ? server.data : null;
  const notMember = member.status === 'ready' && !member.data && !!me;
  /** The thread and its composer: a live channel, or a new one a member can start by writing in it. */
  const canChat = !!clan && !notMember && (st === 'live' || (state.status === 'ready' && member.status === 'ready' && member.data === true));
  useScreenTour('squadchat', st === 'live' && !!clan && member.status === 'ready' && member.data === true);

  const run = (name: string, fn: () => Promise<unknown>) => async () => {
    if (busy) return;
    setBusy(name); setErr(undefined);
    try { await fn(); chat.reload(); state.reload(); } catch (e) { setErr(errText(e)); } finally { setBusy(null); }
  };
  /** A new squad's channel is made by its first message: opened on Solana, moved to the rollup, then written to. */
  const ensureChannel = async () => {
    if (st === 'live') return;
    if (!me || !progs || !sponsor || !clan) throw new Error("Sending is offline right now.");
    const channel = P.channel(clan, ch);
    // a squadmate may do the same step at the same moment: only a step nobody did is a failure
    const step = async (left: 'none' | 'base', fn: () => Promise<unknown>) => {
      if ((await channelState(clan, ch)) !== left) return;
      try { await fn(); } catch (e) { if ((await channelState(clan, ch)) === left) throw e; }
    };
    await step('none', () => onBase(`Open #${chName}`, () => progs.base.methods.openChannel(ch).accountsPartial({ wallet: me, payer: sponsor, clan, channel }).rpc()));
    await step('base', () => onBase(`Move #${chName} to the rollup`, () => progs.base.methods.delegateChannel(clan, ch).accountsPartial({ wallet: me, payer: sponsor, channel })
      .remainingAccounts([{ pubkey: NET.erValidator, isSigner: false, isWritable: false }]).rpc()));
    for (let i = 0; i < 20 && !(await er.getAccountInfo(channel).catch(() => null)); i++) await new Promise((ok) => setTimeout(ok, 500));
    state.reload();
  };
  const say = async (body: string, kind = 0, ref = PublicKey.default) => {
    await ensureChannel();
    return onEr(kind === 1 ? 'Post a challenge' : 'Message', progs!.er.methods.postMessage(body, kind, ref)
      .accountsPartial({ author: me!, channel: P.channel(clan!, ch), member: P.member(clan!, me!) }));
  };
  // every message is one on-chain post (120 bytes); a reply carries a short link to the message it answers
  const post = (raw: string, after?: () => void) => run('send', async () => {
    if (!raw) return;
    if (chain.wallet.status === 'out') return chain.wallet.login?.();
    if (!progs || !me || !clan) throw new Error("Sending is offline right now.");
    const body = reply && !raw.startsWith('\u2063rx:') ? replyBody(reply.id, raw) : raw;
    if (new TextEncoder().encode(body).length > 120) throw new Error(reply ? 'Too long for a reply' : 'Too long (120 bytes max)');
    await say(body);
    after?.();
  })();
  const send = () => post(text.trim(), () => { setText(''); setReply(null); });
  const [pack, setPack] = useState<string | null>(null);
  const sendSticker = (s: Sticker) => post(stickerBody(s), () => setReply(null));
  const quick = () => post('🔥', () => setReply(null));
  // a trade card from the 📎 sheet: errors show in the sheet, so this throws instead of using run()
  const [calling, setCalling] = useState(false);
  const postCard = async (card: string) => {
    if (!progs || !me || !clan) throw new Error('Sending is offline right now.');
    const body = reply ? replyBody(reply.id, card) : card;
    if (new TextEncoder().encode(body).length > 120) throw new Error('Too long for a reply');
    await say(body);
    setReply(null); chat.reload();
  };
  const react = (to: number, emoji: string) => run('react', async () => {
    if (!progs || !me || !clan) throw new Error("Sending is offline right now.");
    await say(reactBody(to, emoji));
  })();
  const items: CMsg[] = useMemo(() => msgs.map((m) => ({ id: m.i, author: m.author.toBase58(), at: m.ts * 1000, body: m.text, kind: m.kind })), [msgs]);
  const who = (a: string) => {
    const p = prof.get(a);
    const capt = !!s?.captain && s.captain.toBase58() === a;
    return {
      name: p?.name ?? short(a),
      badge: capt ? <Image source={ART.crown} style={{ width: 13, height: 13 }} contentFit="contain" /> : undefined,
      avatar: <ProfileAvatar p={p} size={30} />,
      onPress: () => router.push(`/u/${a}` as Href),
    };
  };
  const challenge = run('challenge', async () => {
    if (!me || !progs || !sponsor) throw new Error("Sending is offline right now.");
    if (!(await gate.ensure())) return; // 18+ once, and not where money play is off (src/ui/money-gate.tsx)
    const nonce = Date.now();
    const duel = P.duel(me, nonce);
    const seed = random32();
    await AsyncStorage.setItem(`clashy:chain:secret:${duel.toBase58()}`, JSON.stringify({ seed: [...seed] }));
    const seedHash = [...(await sha256(seed))];
    await onBase(`Open a ${STAKE} USDC duel`, () => progs.base.methods.openDuel(new BN(nonce), new BN(STAKE * USDC), CRYPTO_MASK, 60, new BN(1800), seedHash)
      .accountsPartial({ creator: me, payer: sponsor, duel, vault: P.vault(duel), creatorUsdc: usdcAta(me), usdcMint: USDC_MINT }).rpc());
    await AsyncStorage.setItem('clashy:chain:active', duel.toBase58());
    await say(`Duel me: ${STAKE} USDC, one coin, 60 s`, 1, duel);
  });
  // the duel board lists every open challenge with Join; the joiner's own seed is made there
  const accept = () => router.push('/onchain' as Href);
  const switchTo = (id: number) => id !== ch && router.setParams({ ch: String(id) });
  const back = () => (router.canGoBack() ? router.back() : router.replace('/clans' as Href));

  const Empty = ({ title, body, action, onAction, disabled }: { title: string; body?: string; action?: string; onAction?: () => void; disabled?: boolean }) => (
    <View style={{ alignItems: 'center', marginTop: 36, paddingHorizontal: 20 }}>
      <ClayLoop name="chat" size={300} />
      <Big center size={38} style={{ marginTop: 6 }}>{title}</Big>
      {body ? <Txt v="small" style={{ marginTop: 6, textAlign: 'center', lineHeight: 18 }}>{body}</Txt> : null}
      {action ? <Btn title={action} h={60} style={{ marginTop: 24, alignSelf: 'stretch' }} disabled={disabled} onPress={onAction} /> : null}
    </View>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior="padding">{/* Android too: the app is edge-to-edge (Expo 58), so adjustResize no longer lifts the composer above the keyboard */}
      <View style={[{ flex: 1, paddingTop: insets.top + 8 }, col]}>
        {/* header: the squad's banner with its crest, name, members and the rollup light */}
        <View style={{ paddingHorizontal: 12, paddingBottom: 10 }}>
          <View>
            <Row style={{ gap: 10 }}>
              <BackBtn onPress={back} />
              {s ? <Image source={crestSrc(s.crest)} style={{ width: 52, height: 52 }} contentFit="contain" /> : null}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Txt v="label" lines={1} style={{ fontSize: 19, ...FONT.bold }}>{s ? s.name : myClan.status === 'ready' && !clan ? 'No squad' : 'Loading…'}</Txt>
                <Row style={{ gap: 5 }}>
                  {st === 'live' ? <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: C.up }} accessibilityLabel="Live on the rollup" /> : null}
                  <Txt v="small" style={{ flexShrink: 1 }} lines={1}>{s ? `${s.members.length} member${s.members.length === 1 ? '' : 's'}` : ' '}</Txt>
                </Row>
              </View>
              {st === 'live' && !notMember && clan ? (
                <TourTarget id="sc-clash">
                <Pressable onPress={challenge} disabled={!!busy} accessibilityRole="button" accessibilityLabel={`Post a ${STAKE} USDC clash challenge`}
                  style={({ pressed }) => ({ height: 46, paddingHorizontal: 18, borderRadius: 23, backgroundColor: C.opp, flexDirection: 'row', alignItems: 'center', gap: 5, opacity: busy && busy !== 'challenge' ? 0.5 : 1, transform: [{ scale: pressed ? 0.95 : 1 }] })}>
                  <Swords size={17} color="#2A0216" /><Txt v="label" color="#2A0216">{busy === 'challenge' ? '…' : 'Clash'}</Txt>
                </Pressable>
                </TourTarget>
              ) : null}
            </Row>
            {clan ? (
              <TourTarget id="sc-channels" style={{ marginTop: 10 }}>
                <Segs name="Channel" items={CHANNELS.map((c) => c.id)} value={ch} onChange={switchTo} label={(id) => `#${CHANNELS.find((c) => c.id === id)!.name}`} />
              </TourTarget>
            ) : null}
          </View>
        </View>

        {canChat ? (
          <TourTarget id="sc-thread" style={{ flex: 1 }}>
          <ChatThread msgs={items} me={me?.toBase58()} group who={who} onReply={setReply} onReact={react} onPack={setPack}
            special={(m, mine) => (m.kind === 1 ? (() => {
              const raw = msgs.find((x) => x.i === m.id);
              if (!raw) return null;
              return (
                <View style={{ marginTop: 10 }}>
                  <Row style={{ gap: 8, paddingLeft: 6, justifyContent: 'center' }}>
                    <Swords size={13} color={C.opp} />
                    <Txt v="small"><Txt v="small" color={C.ink} style={{ ...FONT.semi }}>{who(m.author).name}</Txt> wants a clash, {time(raw.ts)}</Txt>
                  </Row>
                  <View style={{ marginTop: 6, alignSelf: mine ? 'flex-end' : 'flex-start', width: '86%' }}><ChallengeCard m={raw} mine={mine} onAccept={accept} /></View>
                </View>
              );
            })() : null)}
            top={(
              <View style={{ alignItems: 'center', paddingTop: 6, paddingBottom: 8 }}>
                {s ? <Image source={crestSrc(s.crest)} style={{ width: 120, height: 120 }} contentFit="contain" /> : null}
                {msgs.length ? null : <Big center size={32} style={{ marginTop: 8 }}>Say gm</Big>}
                {count > msgs.length ? <Txt v="small" style={{ marginTop: 8 }}>Latest {msgs.length} of {count}</Txt> : null}
              </View>
            )}
            footer={chat.status === 'error' ? <ErrorLine msg="Chat is offline right now." onRetry={chat.reload} /> : null} />
          </TourTarget>
        ) : (
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 12 }} keyboardShouldPersistTaps="handled">
            {myClan.status === 'ready' && !clan ? (
              <Empty title="Find your people" action="Find a squad" onAction={() => router.replace('/squads/discover' as Href)} />
            ) : notMember ? (
              <Empty title="Members only" action="Find a squad" onAction={() => router.replace('/squads/discover' as Href)} />
            ) : state.status === 'loading' || myClan.status === 'loading' ? (
              <Txt v="small" style={{ textAlign: 'center', marginTop: 30 }}>Loading #{chName}…</Txt>
            ) : (
              <Empty title="No messages yet" />
            )}
            {chat.status === 'error' ? <ErrorLine msg="Chat is offline right now." onRetry={chat.reload} /> : null}
          </ScrollView>
        )}
        {err ? <View style={{ paddingHorizontal: 14 }}><ErrorLine msg={err} /></View> : null}
        {canChat ? (
          <TourTarget id="sc-composer">
          <ChatComposer value={text} onChange={setText} onSend={send} onSticker={sendSticker} onQuick={quick} placeholder={`Message #${chName}`} maxLength={120} busy={!!busy}
            reply={reply} onCancelReply={() => setReply(null)}
            attach={[
              { key: 'trade', label: 'Trade', color: '#2FB86A', icon: <TrendUp size={24} color="#fff" />, onPress: () => setCalling(true) },
              { key: 'clash', label: busy === 'challenge' ? 'Posting…' : `Clash, ${STAKE} USDC`, color: '#F0468C', icon: <Swords size={24} color="#fff" />, onPress: challenge },
              { key: 'squad', label: 'Squad page', color: '#3A8DFF', icon: <Shield size={24} color="#fff" />, onPress: () => router.push(`/squad/${ck}` as Href) },
            ]} />
          </TourTarget>
        ) : null}
      </View>
      <PackSheet packId={pack} onClose={() => setPack(null)} onSend={canChat ? sendSticker : undefined} />
      <TradeCallSheet open={calling} onClose={() => setCalling(false)} onPost={postCard} />
    </KeyboardAvoidingView>
  );
}
