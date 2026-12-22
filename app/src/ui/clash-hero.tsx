// Home's fight: SOL's live price over the clay arena, and the two calls as the buttons. Higher or Lower starts a real
// 60-second practice round against Clashy Bot at that price with one tap and no sign-in; Find a rival goes to a clash
// with a person. Your fighter acts out the call you press.
import * as Haptics from 'expo-haptics';
import { router, useIsFocused, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { usePriceHistory } from '@/chain/history-prices';
import { CLASH_SECS, newRound, useFeedPrice, type Call } from '@/chain/paper-clash';
import { usePractice } from '@/chain/practice';
import { errText } from '@/chain/useChain';
import { ArenaStage } from '@/ui/arena-stage';
import { CoinToken } from '@/ui/clash';
import { ErrorLine } from '@/ui/kit';
import { useLayout } from '@/ui/layout';
import { C, FONT } from '@/ui/tokens';

const COIN = 'SOL';
const STAKE = 10;

/** One flat call button: the arrow points where you think the price goes. */
export function CallBtn({ call, onPress, onIn, disabled, h = 60 }: { call: Call; onPress: () => void; onIn?: () => void; disabled?: boolean; h?: number }) {
  const up = call === 'up';
  return (
    <Pressable onPress={onPress} onPressIn={onIn} onHoverIn={onIn} disabled={disabled} accessibilityRole="button" accessibilityLabel={up ? 'Higher' : 'Lower'}
      style={({ pressed }) => ({ flex: 1, height: h, borderRadius: 20, backgroundColor: up ? C.up : C.down, flexDirection: 'row', gap: 9, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.45 : 1, transform: [{ scale: pressed ? 0.96 : 1 }] })}>
      <View style={{ width: 0, height: 0, borderLeftWidth: 8, borderRightWidth: 8, borderLeftColor: 'transparent', borderRightColor: 'transparent', ...(up ? { borderBottomWidth: 12, borderBottomColor: '#04120A' } : { borderTopWidth: 12, borderTopColor: '#1F0402' }) }} />
      <Text style={{ ...FONT.bold, fontSize: 21, letterSpacing: -0.4, color: up ? '#04120A' : '#1F0402' }}>{up ? 'Higher' : 'Lower'}</Text>
    </Pressable>
  );
}

/** Who stands where: a name over each fighter, and what they are. */
export function FighterTag({ text, chip, color, align }: { text: string; chip?: string; color: string; align: 'left' | 'right' }) {
  return (
    <View style={{ position: 'absolute', bottom: 0, [align]: 0, flexDirection: 'row', alignItems: 'center', gap: 7, height: 30, paddingHorizontal: 11, borderRadius: 15, backgroundColor: 'rgba(0,0,0,0.72)' }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
      <Text numberOfLines={1} style={{ ...FONT.semi, fontSize: 14, color: C.ink, maxWidth: 130 }}>{text}</Text>
      {chip ? <Text style={{ ...FONT.semi, fontSize: 14, color: C.muted }}>{chip}</Text> : null}
    </View>
  );
}

export function ClashHero({ name, record }: { name?: string; record?: string }) {
  const { height: winH, width: winW } = useWindowDimensions();
  const { desk } = useLayout();
  const focused = useIsFocused();
  const [w, setW] = useState(desk ? 0 : winW);
  const feed = useFeedPrice(COIN, focused);
  const hist = usePriceHistory(focused ? '1h' : null);
  const pr = usePractice();
  const [act, setAct] = useState<{ call: Call; n: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const price = feed.last?.price ?? null;
  const past = (hist.data?.points ?? []).map((x) => x.p[COIN]).filter((x): x is number => typeof x === 'number');
  const line = [...past, ...feed.seen.map((x) => x.p)];
  const live = pr.book?.liveClash ?? null;
  const toRound = () => router.push('/practice/clash' as Href);

  const pose = (call: Call) => setAct((a) => ({ call, n: (a?.n ?? 0) + 1 }));
  const start = async (call: Call) => {
    if (busy) return;
    const stake = Math.min(STAKE, Math.floor(pr.book?.balance ?? 0));
    // no live price yet, or no practice money left: the practice screen says so and offers the way on
    if (!feed.last || !feed.fresh || !pr.ready || stake < 1) { toRound(); return; }
    setBusy(true); setErr(undefined);
    pose(call);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      await pr.startClash(newRound({ coin: COIN, stake, lev: 1, call, price: feed.last.price, now: Date.now() }));
      setTimeout(() => { toRound(); setBusy(false); }, 420);   // the fighter's jump, then the round
    } catch (e) { setErr(errText(e)); setBusy(false); }
  };

  const stageH = desk ? Math.min(560, Math.max(420, winH * 0.56)) : Math.min(430, Math.max(300, winH * 0.5));
  const sky = desk ? 170 : 128;
  const big = desk ? 104 : 72;
  const [whole, cents] = price === null ? ['', ''] : price.toFixed(2).split('.');
  return (
    <View onLayout={(e) => setW(Math.round(e.nativeEvent.layout.width))}>
      {w > 0 ? (
        <ArenaStage w={w} h={stageH} line={line} sky={sky}
          me={act ? (act.call === 'up' ? 'bo-long' : 'bo-short') : 'bo-idle'} meKey={String(act?.n ?? 0)} onMeDone={act && !busy ? () => setAct(null) : undefined}
          them={act ? 'laser-faceoff' : 'laser-idle'}>
          <View style={{ position: 'absolute', top: desk ? 18 : 4, left: 0, right: 0, alignItems: 'center' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
              <CoinToken sym={COIN} size={desk ? 32 : 26} />
              <Text style={{ ...FONT.semi, fontSize: desk ? 24 : 19, letterSpacing: -0.4, color: C.ink }}>{COIN} in {CLASH_SECS} seconds?</Text>
            </View>
            <Text accessibilityLabel={price === null ? 'Loading the live price' : `SOL is ${price.toFixed(2)} dollars`} style={{ ...FONT.bold, fontSize: big, lineHeight: big * 1.12, letterSpacing: -big * 0.045, color: C.ink, fontVariant: ['tabular-nums'] }}>
              {price === null ? ' ' : <>${whole}<Text style={{ color: C.muted }}>.{cents}</Text></>}
            </Text>
          </View>
          <View style={{ position: 'absolute', left: desk ? 28 : 14, right: desk ? 28 : 14, bottom: desk ? 22 : 10 }}>
            <FighterTag text={name ? `@${name}` : 'You'} chip={record} color="#5B6CFF" align="left" />
            <FighterTag text="Bot" chip="Free" color={C.opp} align="right" />
          </View>
        </ArenaStage>
      ) : <View style={{ height: stageH }} />}
      <View style={{ flexDirection: desk ? 'row' : 'column', gap: 10, paddingHorizontal: desk ? 28 : 18, paddingTop: 12 }}>
        {live ? (
          <Pressable onPress={toRound} accessibilityRole="button" style={({ pressed }) => ({ flex: desk ? 2 : undefined, height: 60, borderRadius: 20, backgroundColor: C.up, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.97 : 1 }] })}>
            <Text style={{ ...FONT.bold, fontSize: 20, letterSpacing: -0.4, color: '#04120A' }}>Back to your clash</Text>
          </Pressable>
        ) : (
          <View style={{ flex: desk ? 2 : undefined, flexDirection: 'row', gap: 10 }}>
            <CallBtn call="up" onPress={() => start('up')} onIn={desk && !busy ? () => pose('up') : undefined} disabled={busy} />
            <CallBtn call="down" onPress={() => start('down')} onIn={desk && !busy ? () => pose('down') : undefined} disabled={busy} />
          </View>
        )}
        <Pressable onPress={() => router.push('/clash' as Href)} accessibilityRole="button" accessibilityLabel="Find a rival"
          style={({ pressed }) => ({ flex: desk ? 1 : undefined, height: desk ? 60 : 54, borderRadius: desk ? 20 : 18, backgroundColor: C.brand, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.97 : 1 }] })}>
          <Text style={{ ...FONT.semi, fontSize: 18, letterSpacing: -0.3, color: C.onBrand }}>Find a rival</Text>
        </Pressable>
      </View>
      {err ? <View style={{ paddingHorizontal: 18 }}><ErrorLine msg={err} /></View> : null}
    </View>
  );
}
