// Settings: one grouped page for everything about your account. Your profile up top (picture, name, player number),
// then Money (wallet balance, Stash balance), Play safe (your daily limit and break, as the program holds them), Squads,
// Help, Account (address, explorer, export key, sign out) and Legal (shown signed out too), with the app version at
// the foot. Every value is read from the chain; rows without a real value say so instead of guessing.
import Constants from 'expo-constants';
import { PACKS } from '@/stickers';
import { setMuted, useMuted } from '@/fight/use-sfx';
import { router, type Href } from 'expo-router';
import { Image } from 'expo-image';
import { useState, type ComponentRef, type ReactNode } from 'react';
import { Linking, Platform, Pressable, ScrollView, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IS_LOCAL_NET, NET } from '@/chain/client';
import { readProfile, readStash, usePoll } from '@/chain/social';
import { readMySquads } from '@/chain/squads';
import { short, useChain } from '@/chain/useChain';
import { ProfileAvatar } from '@/ui/feed';
import { ART, BackBtn, Bone, Btn, ErrorLine, Pending, Row, Txt } from '@/ui/kit';
import { useDeskColumn, useLayout } from '@/ui/layout';
import { Big, Scene, useSceneH } from '@/ui/stage';
import { C, S, fmtUsd } from '@/ui/tokens';
import { TourScroll, TourTarget, replayTour, useScreenTour, useTourScroll } from '@/tour';

const TOUR_BOT = require('../../assets/art/avatar-bot.webp');

const BANNER = require('../../assets/art/onboarding.webp');
const WIDE = require('../../assets/art/banner-duel.webp');
// app.json is the fallback when the native manifest has no version (some web builds)
const VERSION: string = Constants.expoConfig?.version ?? (require('../../app.json') as { expo: { version: string } }).expo.version;
/** The commit this build was made from (scripts/build-android.sh and deploy-web.sh refuse a dirty tree and set it). */
const COMMIT = process.env.EXPO_PUBLIC_CLASHY_COMMIT?.slice(0, 7);

const fmtWhen = (ts: number) => new Date(ts * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/* ---------- grouped rows ---------- */
function Group({ title, children, tour }: { title: string; children: ReactNode; /** A tour target id for the rows. */ tour?: string }) {
  return (
    <View style={{ marginTop: 30 }}>
      <Txt v="h2" style={{ marginBottom: 6 }}>{title}</Txt>
      {tour ? <TourTarget id={tour}>{children}</TourTarget> : children}
    </View>
  );
}

function SettingRow({ art, label, sub, value, onPress, danger, loading, logo }: {
  art?: number; label: string; sub?: string; value?: string; onPress: () => void; danger?: boolean; loading?: boolean; /** A real brand logo (USDC, Solana) is round. */ logo?: boolean;
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={value ? `${label}, ${value}` : label}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: art ? 68 : 54, opacity: pressed ? 0.7 : 1 })}>
      {art ? <View style={{ width: 48, alignItems: 'center' }}><Image source={art} style={{ width: logo ? 38 : 48, height: logo ? 38 : 48, borderRadius: logo ? 19 : 0 }} contentFit="contain" /></View> : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt v="label" lines={1} color={danger ? C.down : C.ink} style={{ fontSize: 17 }}>{label}</Txt>
        {sub ? <Txt v="small" lines={2}>{sub}</Txt> : null}
      </View>
      {loading ? <Bone w={54} h={14} /> : value ? <Txt v="label" lines={1} color={C.muted} style={{ maxWidth: 170, textAlign: 'right', fontVariant: ['tabular-nums'] }}>{value}</Txt> : null}
      {!danger ? <Txt v="h2" color={C.dim}>›</Txt> : null}
    </Pressable>
  );
}

/* ---------- screen ---------- */
export default function Settings() {
  const muted = useMuted();
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(640);
  const chain = useChain();
  const { wallet, me, bal } = chain;
  const key = me?.toBase58();
  const prof = usePoll(() => (me ? readProfile(me) : Promise.resolve(null)), 6000, [key, chain.tick]);
  const stash = usePoll(() => (me ? readStash(me) : Promise.resolve(null)), 8000, [key, chain.tick]);
  const squads = usePoll(() => (me ? readMySquads(me) : Promise.resolve([])), 10_000, [key, chain.tick]);
  const [copied, setCopied] = useState(false);
  const { desk } = useLayout();
  const h = useSceneH(desk ? 420 : 400);

  const go = (to: string) => () => router.push(to as Href);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/' as Href));
  const explorer = () => key && Linking.openURL(`https://explorer.solana.com/address/${key}${IS_LOCAL_NET ? `?cluster=custom&customUrl=${encodeURIComponent(NET.base)}` : ''}`);
  const copy = async () => {
    if (!key) return;
    try { if (Platform.OS === 'web' && navigator.clipboard) await navigator.clipboard.writeText(key); } catch { return; }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const p = prof.status === 'ready' ? prof.data : null;
  const now = Date.now() / 1000;
  const usedToday = p && p.day === Math.floor(now / 86_400) ? p.stakedToday : 0;
  const onBreak = !!p && p.breakUntil > now;
  const st = stash.status === 'ready' ? stash.data : undefined;
  const n = squads.status === 'ready' ? squads.data.length : null;
  const errs = [prof, stash, squads].flatMap((x) => (x.status === 'error' ? [x] : []));
  const ts = useTourScroll<ComponentRef<typeof ScrollView>>();
  // signed in only: signed out the page is a single sign-in card
  useScreenTour('settings', !!me && prof.status !== 'loading');

  return (
    <ScrollView ref={ts.ref} onScroll={ts.onScroll} scrollEventThrottle={16} style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ ...col, paddingTop: insets.top + 8, paddingHorizontal: S.gutter, paddingBottom: insets.bottom + 40 }}>
      <TourScroll value={ts.scroller}>
      <Row style={{ height: 48 }}><BackBtn onPress={back} /></Row>

      {wallet.status === 'setup' || wallet.status === 'error' ? (
        <Pending art={ART.emptyOffline} title="Setup required" body={wallet.status === 'setup' ? 'Sign-in isn’t set up yet.' : wallet.error ?? 'The wallet couldn’t start.'} />
      ) : wallet.status === 'out' ? (
        <Animated.View entering={FadeInDown.duration(320)}>
          <View style={{ marginTop: -48, zIndex: -1 }}><Scene art={desk ? WIDE : BANNER} h={h} soft={desk ? 0.16 : undefined} /></View>
          <Big center>Join the fight</Big>
          <Btn title="Sign in" h={60} style={{ marginTop: 20 }} onPress={() => wallet.login?.()} />
          <Txt v="small" color={wallet.error ? '#FF8A8A' : C.muted} style={{ marginTop: 10, textAlign: 'center' }}>{wallet.error ?? wallet.signInHint ?? 'Email or Google'}</Txt>
        </Animated.View>
      ) : !me ? (
        <View style={{ alignItems: 'center', gap: 14, marginTop: 24 }}><Bone w={112} h={112} r={56} /><Txt v="body" color={C.muted}>{wallet.status === 'creating' ? 'Making your wallet…' : 'Loading…'}</Txt></View>
      ) : (
        <>
          {/* profile */}
          <Animated.View entering={FadeInDown.duration(300)}>
            <TourTarget id="set-profile">
            <Pressable onPress={go(p ? '/edit-profile' : '/welcome?step=name')} accessibilityRole="button" accessibilityLabel={p ? 'Edit profile' : 'Pick a name'}
              style={({ pressed }) => ({ alignItems: 'center', opacity: pressed ? 0.8 : 1 })}>
              {prof.status === 'loading' ? <Bone w={112} h={112} r={56} /> : <ProfileAvatar p={p ?? undefined} size={112} />}
              <Big center size={36} style={{ marginTop: 12 }}>{p ? p.name : prof.status === 'loading' ? ' ' : 'No name yet'}</Big>
              <Txt v="label" color={C.brandSoft} style={{ marginTop: 6 }}>{p ? 'Edit profile' : 'Pick a name'}</Txt>
            </Pressable>
            </TourTarget>
          </Animated.View>

          <Group title="Money" tour="set-money">
            <SettingRow art={ART.logoUSDC} logo label="Wallet" value={bal == null ? undefined : fmtUsd(bal)} loading={bal == null} onPress={go('/wallet')} />
            <SettingRow art={ART.stash} label="Stash" sub={st?.goalName ? `Saving for ${st.goalName}` : undefined}
              value={st === undefined ? undefined : st === null ? 'Not opened' : fmtUsd(st.balance)} loading={stash.status === 'loading'} onPress={go('/stash')} />
            <SettingRow art={ART.logoSOL} logo label="Mainnet Lite" onPress={go('/lite')} />
          </Group>

          <Group title="Play safe" tour="set-safe">
            <SettingRow art={ART.limits} label="Daily stake limit"
              sub={p?.pendingAt ? `Rises to ${fmtUsd(p.pendingLimit)} on ${fmtWhen(p.pendingAt)}` : p ? `${fmtUsd(usedToday)} used today` : undefined}
              value={p ? `${fmtUsd(p.dailyLimit)} a day` : prof.status === 'ready' ? 'Pick a name first' : undefined} loading={prof.status === 'loading'} onPress={go('/stash')} />
            <SettingRow art={ART.breakMoon} label="Take a break" value={p ? (onBreak ? `Until ${fmtWhen(p.breakUntil)}` : 'Off') : undefined} loading={prof.status === 'loading'} onPress={go('/stash')} />
          </Group>

          <Group title="You">
            <SettingRow art={ART.invite} label="Profile and privacy" onPress={go('/edit-profile')} />
            <SettingRow art={ART.megaphone} label="Sound" value={muted ? 'Off' : 'On'} onPress={() => setMuted(!muted)} />
            <SettingRow art={PACKS[0].cover} label="Stickers" value={`${PACKS.length} packs`} onPress={go('/stickers')} />
            <SettingRow art={ART.clubhouse} label="Your squads" value={n === null ? undefined : String(n)} loading={squads.status === 'loading'} onPress={go('/clans')} />
          </Group>

          <Group title="Help">
            <TourTarget id="set-replay">
              <SettingRow art={TOUR_BOT} label="Replay tour" onPress={() => void replayTour()} />
            </TourTarget>
            <SettingRow art={ART.onboarding} label="How it works" onPress={go('/help')} />
          </Group>

          <Group title="Account">
            <SettingRow art={ART.coinsPile} label="Wallet address" sub={wallet.signer?.kind === 'privy' ? wallet.signer.label : wallet.signer?.label} value={copied ? 'Copied' : short(key!)} onPress={copy} />
            <SettingRow art={ART.logoSOL} logo label="Solana Explorer" onPress={explorer} />
            {wallet.exportKey ? <SettingRow art={ART.limits} label="Export key" onPress={wallet.exportKey} /> : null}
            {wallet.logout ? <SettingRow label="Sign out" danger onPress={wallet.logout} /> : null}
          </Group>
          {errs.map((e, i) => <ErrorLine key={i} msg={e.error} onRetry={e.reload} />)}
        </>
      )}

      {/* signed in or out: the legal pages are always one tap away */}
      <Group title="Legal">
        <SettingRow label="Terms" onPress={go('/legal/terms')} />
        <SettingRow label="Privacy" onPress={go('/legal/privacy')} />
        <SettingRow label="Responsible play" onPress={go('/legal/responsible')} />
      </Group>

      <Txt v="small" style={{ textAlign: 'center', marginTop: 30 }}>Clashy {VERSION}{COMMIT ? ` (${COMMIT})` : ''}{IS_LOCAL_NET ? ', test network' : ''}</Txt>
      </TourScroll>
    </ScrollView>
  );
}
