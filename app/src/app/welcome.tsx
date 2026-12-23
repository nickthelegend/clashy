// Onboarding: three slides on what Clashy is (1v1 clashes, order books, squads), then "Play free": a practice clash
// against Clashy Bot with no sign-in. Signing in is there for anyone who wants it (an account, a real rival, a squad):
// sign in, then pick your name (and, if the wallet holds one, an NFT as your picture). Joining creates the player, the
// profile and the Stash on chain (sponsored). Home sends anyone signed in without a name back here (?step=name).
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useWalletNfts } from '@/chain/nfts';
import { saveMyPfp, usePfp } from '@/chain/pfp';
import { errText, useChain } from '@/chain/useChain';
import { ClayLoop, type ClayName } from '@/ui/clay';
import { Btn, ErrorLine, PfpImage, Row, Txt, Wordmark } from '@/ui/kit';
import { NftGrid, NftNote } from '@/ui/nft-picker';
import { useDeskColumn, useLayout } from '@/ui/layout';
import { Big } from '@/ui/stage';
import { LinearGradient } from 'expo-linear-gradient';
import { C, FONT, S } from '@/ui/tokens';
import { Sprite } from '@/ui/sprite';
import { REAL_MONEY } from '@/chain/client';

export const ONBOARDED_KEY = 'clashy:onboarded';

// What Clashy is, in the order that matters: the 1v1 clash first, the order books behind it, then squads. Only a
// real-money build says real money (see ui/money-copy.ts).
// fit: the three onboarding clips are 9:16 and fill the card; the square and wide clips sit whole on its black, never cropped.
const SLIDES: { loop: ClayName; title: string; body: string }[] = [
  { loop: 'hero', title: 'Clash 1v1', body: 'Higher or lower. 60 seconds.' },
  REAL_MONEY
    ? { loop: 'ko', title: 'Real perps', body: 'Orders go to Phoenix, Jupiter and Pacifica.' }
    : { loop: 'ko', title: 'Practice is free', body: 'Live prices. No sign-in.' },
  { loop: 'war', title: 'Squad up', body: 'Vote trades. Beat rival squads.' },
];

function NameStep({ onDone, onGuest }: { onDone: () => void; onGuest: () => void }) {
  const chain = useChain();
  const { wallet, me, hasProfile, busy, err, sponsor } = chain;
  const [name, setName] = useState('');
  // the name the last Join was for: a "taken" error is about that name, so it goes once the name is edited
  const [tried, setTried] = useState<string>();
  // the picture: the default Clashy pfp, or an NFT this wallet holds (saved on the social server, checked on chain)
  const nfts = useWalletNfts(me);
  const pfp = usePfp(me?.toBase58());
  const [showNfts, setShowNfts] = useState(false);
  const [pfpBusy, setPfpBusy] = useState<string | null>(null);
  const [pfpErr, setPfpErr] = useState<string>();
  const pick = async (mint: string | null) => {
    if (!wallet.signer) return;
    setPfpErr(undefined); setPfpBusy(mint ?? pfp?.mint ?? '');
    try { await saveMyPfp(wallet.signer, mint); } catch (e) { setPfpErr(errText(e)); } finally { setPfpBusy(null); }
  };
  useEffect(() => { if (me && hasProfile) onDone(); }, [me?.toBase58(), hasProfile]); // eslint-disable-line react-hooks/exhaustive-deps
  // a build whose network isn't ready (the mainnet build before the mainnet deploy, or no Privy app id) says so plainly
  if (wallet.status === 'setup') {
    return (
      <View style={{ alignItems: 'center', paddingHorizontal: S.gutter }}>
        <Sprite name="bo-shrug" size={190} />
        <Big center style={{ marginTop: 14 }}>Setup required</Big>
        <Txt v="body" color="#B9B9C2" style={{ marginTop: 8, textAlign: 'center', maxWidth: 320 }}>Not connected to a network yet.</Txt>
      </View>
    );
  }
  if (wallet.status === 'out') {
    return (
      <View style={{ alignItems: 'center', paddingHorizontal: S.gutter }}>
        <Sprite name="bo-wave" size={190} />
        <Big center style={{ marginTop: 14 }}>Meet your rivals</Big>
        <Txt v="body" color="#B9B9C2" style={{ marginTop: 8, textAlign: 'center', maxWidth: 320 }}>{wallet.signInHint ?? 'Email or Google'}</Txt>
        {wallet.error ? <Txt v="small" color="#FF8A8A" style={{ marginTop: 8, textAlign: 'center', maxWidth: 320 }}>{wallet.error}</Txt> : null}
        <Btn title="Sign in" h={60} style={{ marginTop: 22, alignSelf: 'stretch' }} onPress={() => wallet.login?.()} />
        <Btn title="Play free first" kind="ghost" h={54} style={{ marginTop: 10, alignSelf: 'stretch' }} onPress={onGuest} />
        <Txt v="small" style={{ marginTop: 12, textAlign: 'center', maxWidth: 320 }}>
          By signing in you confirm you're 18+ and accept the{' '}
          <Text accessibilityRole="link" onPress={() => router.push('/legal/terms' as Href)} style={{ color: C.brandSoft }}>Terms</Text>
          {' '}and{' '}
          <Text accessibilityRole="link" onPress={() => router.push('/legal/privacy' as Href)} style={{ color: C.brandSoft }}>Privacy</Text>.
        </Txt>
      </View>
    );
  }
  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: S.gutter, paddingBottom: 20 }} keyboardShouldPersistTaps="handled">
      <View style={{ alignItems: 'center' }}>
        <View>
          <PfpImage uri={pfp?.image} seed={me?.toBase58()} label={name || undefined} size={120} />
          <Sprite name="bo-wave" size={84} style={{ position: 'absolute', left: -96, bottom: -4 }} />
        </View>
        <Big center style={{ marginTop: 16 }}>Pick your name</Big>
      </View>
      <View style={{ marginTop: 18, flexDirection: 'row', alignItems: 'center', backgroundColor: C.s1, borderRadius: 20, paddingHorizontal: 18, height: 62 }}>
        <Txt v="h2" color={C.muted}>@</Txt>
        <TextInput value={name} onChangeText={(t) => setName(t.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 16))} placeholder="your_name" placeholderTextColor={C.dim}
          autoCapitalize="none" autoCorrect={false} autoFocus style={{ flex: 1, color: C.ink, ...FONT.semi, fontSize: 20, marginLeft: 4 }} />
      </View>
      {nfts.status === 'ready' && nfts.nfts.length ? (
        <>
          <Pressable onPress={() => { Haptics.selectionAsync(); setShowNfts((v) => !v); }} accessibilityRole="button" accessibilityState={{ expanded: showNfts }} 
            style={{ alignSelf: 'center', marginTop: 14, paddingHorizontal: 18, height: 44, borderRadius: 22, backgroundColor: C.s2, justifyContent: 'center' }}>
            <Txt v="label">{showNfts ? 'Hide NFTs' : pfp ? 'Change NFT' : 'Use an NFT'}</Txt>
          </Pressable>
          {showNfts ? (
            <View style={{ marginTop: 12 }}>
              <NftGrid list={nfts} picked={pfp?.mint ?? null} busy={pfpBusy} onPick={(n) => pick(n?.mint ?? null)} />
              <NftNote list={nfts} />
            </View>
          ) : null}
        </>
      ) : null}
      {pfpErr ? <ErrorLine msg={pfpErr} /> : null}
      {err && (tried === undefined || tried === name) ? <ErrorLine msg={err} /> : null}
      <Btn title={busy === 'join' ? 'Setting you up…' : !sponsor ? 'Connecting…' : name.length < 3 ? '3 letters or more' : `Join as @${name}`} h={60} style={{ marginTop: 20 }}
        disabled={!!busy || name.length < 3 || !sponsor || !me} onPress={() => { setTried(name); void chain.join(name, 0)(); }} />
    </ScrollView>
  );
}

/** One slide: the clay scene from edge to edge, two words and one line. */
function Slide({ loop, title, body, w, h, on }: { loop: ClayName; title: string; body: string; w: number; h: number; on: boolean }) {
  const { desk } = useLayout();
  const side = (flip: boolean) => <LinearGradient colors={['#000', 'rgba(0,0,0,0)']} start={{ x: flip ? 1 : 0, y: 0 }} end={{ x: flip ? 0 : 1, y: 0 }} style={{ position: 'absolute', top: 0, bottom: 0, width: w * 0.16, ...(flip ? { right: 0 } : { left: 0 }) }} pointerEvents="none" />;
  return (
    <View style={{ width: w }}>
      <View style={{ width: w, height: h, overflow: 'hidden' }}>
        <ClayLoop name={loop} width={w} height={h} cover still={!on} />
        <LinearGradient colors={['rgba(0,0,0,0)', '#000']} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: h * 0.26 }} pointerEvents="none" />
        {desk ? side(false) : null}{desk ? side(true) : null}
      </View>
      <Big center size={desk ? 68 : 52} style={{ marginTop: 8 }}>{title}</Big>
      <Txt v="body" color={C.muted} style={{ marginTop: 10, textAlign: 'center', fontSize: 18 }}>{body}</Txt>
    </View>
  );
}

export default function Welcome() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(820);
  const { desk } = useLayout();
  const { width, height } = useWindowDimensions();
  const w = Math.min(width, 820);
  // header, title, line, dots, button and sign-in link take about 330 px; the scene gets the rest
  const h = Math.max(220, Math.min(620, height - insets.top - insets.bottom - (desk ? 376 : 352)));
  const params = useLocalSearchParams<{ step?: string }>();
  const [i, setI] = useState(0);
  const [naming, setNaming] = useState(params.step === 'name');
  const list = useRef<FlatList>(null);
  const finish = async (to: string = '/') => {
    try { await AsyncStorage.setItem(ONBOARDED_KEY, '1'); } catch { /* storage unavailable: show again next time */ }
    router.replace(to as Href);
  };
  /** Play free: straight into a practice clash against Clashy Bot, no sign-in. */
  const guest = () => finish('/practice/clash');
  const next = () => {
    Haptics.selectionAsync();
    if (i < SLIDES.length - 1) { list.current?.scrollToIndex({ index: i + 1 }); setI(i + 1); } else void guest();
  };
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, ...col, paddingTop: insets.top + 10, paddingBottom: insets.bottom + 14 }}>
      <Row style={{ justifyContent: 'space-between', paddingHorizontal: S.gutter, marginBottom: 10 }}>
        <Wordmark height={22} />
        {naming ? null : <Pressable onPress={() => void finish()} accessibilityRole="button" style={{ height: 44, paddingHorizontal: 8, justifyContent: 'center' }}><Txt v="label">Skip</Txt></Pressable>}
      </Row>
      {naming ? <View style={{ flex: 1, justifyContent: 'center', width: '100%', maxWidth: 460, alignSelf: 'center' }}><NameStep onDone={() => void finish()} onGuest={() => void guest()} /></View> : (
        <>
          <FlatList
            ref={list}
            data={SLIDES}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={(e) => setI(Math.round(e.nativeEvent.contentOffset.x / w))}
            keyExtractor={(s) => s.title}
            getItemLayout={(_, k) => ({ length: w, offset: w * k, index: k })}
            extraData={i}
            renderItem={({ item, index }) => <Slide {...item} w={w} h={h} on={index === i} />}
          />
          <Row style={{ gap: 6, justifyContent: 'center', marginBottom: 18 }}>
            {SLIDES.map((s, k) => <View key={s.title} style={{ width: k === i ? 22 : 6, height: 6, borderRadius: 3, backgroundColor: k === i ? C.ink : '#333' }} />)}
          </Row>
          <View style={{ paddingHorizontal: S.gutter, width: '100%', maxWidth: 460, alignSelf: 'center' }}>
            <Btn title={i < SLIDES.length - 1 ? 'Next' : 'Play free'} h={60} onPress={next} />
            <Pressable onPress={() => setNaming(true)} accessibilityRole="button" hitSlop={6} style={{ alignSelf: 'center', minHeight: 44, justifyContent: 'center', marginTop: 4 }}>
              <Txt v="label">Sign in</Txt>
            </Pressable>
          </View>
        </>
      )}
    </View>
  );
}
