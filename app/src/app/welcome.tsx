// Onboarding: four slides on what Clashy is (1v1 PvP trading, real perps and order books, squads and wars, and stocks
// savings last), then sign in, then pick your name (and, if the wallet holds one, an NFT as your picture). Joining creates the
// player, the profile and the Stash on chain (sponsored). Home sends anyone signed in without a name back here (?step=name).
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
import { C, F, FONT, S } from '@/ui/tokens';
import { Sprite } from '@/ui/sprite';

export const ONBOARDED_KEY = 'clashy:onboarded';

// What Clashy is, in the order that matters: PvP trading first, perps and order books, squads, and stocks savings last.
// fit: the three onboarding clips are 9:16 and fill the card; the square and wide clips sit whole on its black, never cropped.
const SLIDES: { loop: ClayName; fill?: boolean; title: string; body: string }[] = [
  { loop: 'hero', title: 'Clash 1v1. Squad up. Play 150+ games.', body: 'Clash a rival on the same coin, long or short. War rival squads with a shared chest. Or play 150+ games on live prices.' },
  { loop: 'ko', title: 'Real perps. Real order books.', body: 'Trade Jupiter, Phoenix and Pacifica perps on their live prices and books. Get liquidated and you are knocked out.' },
  { loop: 'war', title: 'Squad up and go to war.', body: 'Pool a USDC chest with your crew, vote on trades together, and take on rival squads in wars and Royale.' },
  { loop: 'onInvest', fill: true, title: 'Stack real stocks on the side.', body: 'Save USDC in your Stash and buy tokenized NVIDIA, Apple or the S&P 500 from $5. The shares are yours.' },
];

function NameStep({ onDone }: { onDone: () => void }) {
  const chain = useChain();
  const { wallet, me, hasProfile, busy, err, sponsor } = chain;
  const [name, setName] = useState('');
  // the picture: the initials disc, or an NFT this wallet holds (saved on the social server, checked on chain)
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
        <ClayLoop name="stash" size={200} style={{ borderRadius: 32 }} />
        <Txt v="title" style={{ marginTop: 20, fontSize: 30, textAlign: 'center' }}>Setup required</Txt>
        <Txt v="body" color="#B9B9C2" style={{ marginTop: 8, textAlign: 'center', maxWidth: 320 }}>{(wallet.error ?? 'This build is not connected to a network yet.').replace(/^Setup required:\s*/, '')}</Txt>
      </View>
    );
  }
  if (wallet.status === 'out') {
    return (
      <View style={{ alignItems: 'center', paddingHorizontal: S.gutter }}>
        <ClayLoop name="stash" size={200} style={{ borderRadius: 32 }} />
        <Txt v="title" style={{ marginTop: 20, fontSize: 30, textAlign: 'center' }}>Sign in</Txt>
        <Txt v="body" color="#B9B9C2" style={{ marginTop: 8, textAlign: 'center', maxWidth: 320 }}>Email or Google. You get a wallet that holds USDC only: no seed phrase, no SOL. Every fee is on Clashy.</Txt>
        <Btn title="Sign in" kind="white" style={{ marginTop: 22, alignSelf: 'stretch' }} onPress={() => wallet.login?.()} />
        <Txt v="small" style={{ marginTop: 12, textAlign: 'center', fontSize: 12, lineHeight: 17, maxWidth: 320 }}>
          By continuing you confirm you're 18 or older and agree to the{' '}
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
        <Txt v="title" style={{ marginTop: 16, fontSize: 30 }}>Pick your name</Txt>
        <Txt v="body" color="#B9B9C2" style={{ marginTop: 6, textAlign: 'center' }}>It's on your calls, clashes and squads. Yours alone, on chain.</Txt>
      </View>
      <View style={{ marginTop: 18, flexDirection: 'row', alignItems: 'center', backgroundColor: C.s1, borderRadius: 14, paddingHorizontal: 14, height: 52 }}>
        <Txt v="label" color={C.muted} style={{ fontSize: 18 }}>@</Txt>
        <TextInput value={name} onChangeText={(t) => setName(t.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 16))} placeholder="your_name" placeholderTextColor={C.dim}
          autoCapitalize="none" autoCorrect={false} autoFocus style={{ flex: 1, color: C.ink, ...FONT.semi, fontSize: 18, marginLeft: 4 }} />
        <Txt v="small" style={{ fontSize: 12 }}>{name.length}/16</Txt>
      </View>
      {nfts.status === 'ready' && nfts.nfts.length ? (
        <>
          <Pressable onPress={() => { Haptics.selectionAsync(); setShowNfts((v) => !v); }} accessibilityRole="button" accessibilityState={{ expanded: showNfts }} hitSlop={8}
            style={{ alignSelf: 'center', marginTop: 14, paddingHorizontal: 14, height: 34, borderRadius: 17, backgroundColor: C.s2, justifyContent: 'center' }}>
            <Txt v="label" style={{ fontSize: 13.5 }}>{showNfts ? 'Hide NFTs' : pfp ? 'Change NFT' : 'Use an NFT'}</Txt>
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
      {err ? <ErrorLine msg={err} /> : null}
      <Btn title={busy === 'join' ? 'Setting you up…' : !sponsor ? 'Connecting…' : name.length < 3 ? 'At least 3 characters' : `Join as @${name}`} kind="white" style={{ marginTop: 20 }}
        disabled={!!busy || name.length < 3 || !sponsor || !me} onPress={chain.join(name, 0)} />
      <Txt v="small" style={{ marginTop: 10, textAlign: 'center' }}>Creates your player, your name and your Stash on Solana. Clashy pays the fees.</Txt>
    </ScrollView>
  );
}

export default function Welcome() {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(880);
  const { desk } = useLayout();
  const { width, height } = useWindowDimensions();
  const w = Math.min(width, 880);
  const spread = w >= 760;
  // The 9:16 clip fits the window height (header, dots and button take about 230 px), a little larger on desktop.
  const artW = Math.round(Math.max(160, Math.min(w - 80, desk ? 380 : 270, (height - insets.top - insets.bottom - 230) * 9 / 16)));
  const params = useLocalSearchParams<{ step?: string }>();
  const [i, setI] = useState(0);
  const [naming, setNaming] = useState(params.step === 'name');
  const list = useRef<FlatList>(null);
  const finish = async () => {
    try { await AsyncStorage.setItem(ONBOARDED_KEY, '1'); } catch { /* storage unavailable: show again next time */ }
    router.replace('/');
  };
  const next = () => {
    Haptics.selectionAsync();
    if (i < SLIDES.length - 1) { list.current?.scrollToIndex({ index: i + 1 }); setI(i + 1); } else setNaming(true);
  };
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, ...col, paddingTop: insets.top + 10, paddingBottom: insets.bottom + 14 }}>
      <Row style={{ justifyContent: 'space-between', paddingHorizontal: S.gutter, marginBottom: 10 }}>
        <Wordmark height={22} />
        {naming ? null : <Pressable onPress={() => setNaming(true)} hitSlop={10}><Txt v="small" color={C.ink}>Skip</Txt></Pressable>}
      </Row>
      {naming ? <View style={{ flex: 1, justifyContent: 'center', width: '100%', maxWidth: 460, alignSelf: 'center' }}><NameStep onDone={finish} /></View> : (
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
            renderItem={({ item }) => (
              <View style={{ width: w, flexDirection: spread ? 'row' : 'column', gap: spread ? 50 : 0, paddingHorizontal: S.gutter, justifyContent: 'center', alignItems: 'center' }}>
                <ClayLoop name={item.loop} width={artW} height={artW * (16 / 9)} cover={!!item.fill} style={{ borderRadius: 32 }} />
                <View style={{ maxWidth: spread ? 380 : undefined, alignItems: 'center' }}><Txt v="title" style={{ marginTop: 24, fontSize: 30, textAlign: 'center' }}>{item.title}</Txt>
                <Txt v="body" color="#B9B9C2" style={{ marginTop: 10, textAlign: 'center', lineHeight: 21, maxWidth: 330 }}>{item.body}</Txt></View>
              </View>
            )}
          />
          <Row style={{ gap: 6, justifyContent: 'center', marginBottom: 18 }}>
            {SLIDES.map((s, k) => <View key={s.title} style={{ width: k === i ? 22 : 6, height: 6, borderRadius: 3, backgroundColor: k === i ? C.ink : '#333' }} />)}
          </Row>
          <View style={{ paddingHorizontal: S.gutter, width: '100%', maxWidth: 460, alignSelf: 'center' }}>
            <Btn title={i < SLIDES.length - 1 ? 'Next' : 'Get started'} kind="white" onPress={next} />
          </View>
        </>
      )}
    </View>
  );
}
