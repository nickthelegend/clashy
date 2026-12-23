// Clash: the look of a real on-chain duel. Big faces, a slot-machine coin roll, giant UP / DOWN calls, a live
// tug-of-war, and the result. The chain plumbing stays in app/onchain.tsx; this file is only how it looks.
import { usePlay } from '@/games/kit/sound';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, ZoomIn, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import type { Profile } from '@/chain/social';
import { COIN_SYMBOLS } from '@/chain/client';
import { nonceLev } from '@/chain/match';
import { ProfileAvatar, STOCK_ART } from './feed';
import { ART, Txt } from './kit';
import { RoundStage, fmtScorePct } from './stage';
import { stakeAmt } from './money-copy';
import { C, FONT, fmtUsd } from './tokens';

const COIN_NAME: Record<string, string> = { SOL: 'Solana', BTC: 'Bitcoin', ETH: 'Ethereum', NVDA: 'NVIDIA', TSLA: 'Tesla', AAPL: 'Apple', SPY: 'S&P 500', GOOGL: 'Alphabet' };
const COIN_COLOR: Record<string, string> = { SOL: '#9B6BFF', BTC: '#F7931A', ETH: '#7C8CFF', NVDA: '#5B6CFF', TSLA: '#F0468C', AAPL: '#E8E2D4', SPY: '#FFC94A', GOOGL: '#3DDC97' };
export const coinName = (sym: string) => COIN_NAME[sym] ?? sym;
export const symbolsIn = (mask: number) => COIN_SYMBOLS.filter((_, i) => mask & (1 << i));

/** Leverage chips for a perps clash (the program allows 1x to 100x). */
export const PERPS_LEVERAGE = [2, 5, 10, 25, 50] as const;
/**
 * A perps clash advertises its leverage in the nonce it is opened with, so the board and the joiner know it before
 * anyone picks. Each player's leverage is still sealed in their own pick and recorded by the program at reveal.
 */
export const perpsNonce = (lev: number) => Date.now() * 1000 + Math.max(1, Math.min(100, Math.round(lev)));
/** The leverage a clash was opened at: 1 for a plain clash. */
export const clashLev = nonceLev;
/** A player's score in percent, from the two prices rather than the program's whole basis points: a quiet minute shows
 *  +0.005% against −0.005%, not two zeros. A tie shows what the program scored. */
export function duelPct(d: { pnlBps: number[]; entryPrice: number; exitPrice: number; side: number[]; lev: number[]; winner: number }, i: number) {
  if (!d.entryPrice || !d.exitPrice || !d.side[i] || d.winner === 3) return d.pnlBps[i] / 100;
  return Math.max(-100, (d.exitPrice / d.entryPrice - 1) * 100 * Math.max(1, d.lev[i]) * (d.side[i] === 2 ? -1 : 1));
}
/** Where a leveraged position is liquidated (a 100% loss): entry x (1 - 1/lev) long, entry x (1 + 1/lev) short. */
export const liqPrice = (entry: number, call: number, lev: number) => (call === 2 ? entry * (1 + 1 / lev) : entry * (1 - 1 / lev));

/** Real logos for the crypto coins (the stocks' logos are STOCK_ART). */
const COIN_LOGO: Record<string, number> = { SOL: ART.logoSOL, BTC: ART.logoBTC, ETH: ART.logoETH };
/** A coin or stock as a token: its real logo in a circle (a lettered disc only for an unknown symbol). */
export function CoinToken({ sym, size = 120 }: { sym: string; size?: number }) {
  const logo = STOCK_ART[sym] ?? COIN_LOGO[sym];
  if (logo) return <Image source={logo} style={{ width: size, height: size, borderRadius: size / 2 }} contentFit="cover" />;
  const c = COIN_COLOR[sym] ?? C.brand;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c, alignItems: 'center', justifyContent: 'center', borderWidth: size * 0.06, borderColor: 'rgba(255,255,255,0.35)' }}>
      <Text style={{ ...FONT.display, fontSize: size * 0.3, color: '#0A0A0D' }}>{sym}</Text>
    </View>
  );
}

/** The opponents, face to face. */
export function FaceOff({ me, rival, meLabel = 'You', rivalLabel, size = 92 }: { me?: Profile; rival?: Profile | null; meLabel?: string; rivalLabel?: string; size?: number }) {
  const pulse = useSharedValue(1);
  useEffect(() => { pulse.value = withRepeat(withSequence(withTiming(1.08, { duration: 600 }), withTiming(1, { duration: 600 })), -1); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const vs = useAnimatedStyle(() => ({ transform: [{ scale: pulse.value }, { rotate: '-8deg' }] }));
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14 }}>
      <Animated.View entering={FadeInDown.springify()} style={{ alignItems: 'center', width: size + 30 }}>
        <View style={{ borderRadius: size, borderWidth: 4, borderColor: C.brand, padding: 3 }}><ProfileAvatar p={me} size={size} /></View>
        <Txt v="label" style={{ marginTop: 8, ...FONT.semi, fontSize: 16 }} lines={1}>{meLabel}</Txt>
      </Animated.View>
      <Animated.View style={vs}>
        <Text style={{ ...FONT.bold, fontSize: 38, letterSpacing: -1.2, color: '#FFC94A', }}>VS</Text>
      </Animated.View>
      <Animated.View entering={FadeInDown.delay(120).springify()} style={{ alignItems: 'center', width: size + 30 }}>
        <View style={{ borderRadius: size, borderWidth: 4, borderColor: rival ? C.opp : '#2A2A33', padding: 3 }}>
          {rival === null ? (
            <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#1C1C22', alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ ...FONT.display, fontSize: size * 0.45, color: '#3A3A44' }}>?</Text>
            </View>
          ) : <ProfileAvatar p={rival} size={size} />}
        </View>
        <Txt v="label" style={{ marginTop: 8, ...FONT.semi, fontSize: 16 }} lines={1} color={rival === null ? C.muted : C.ink}>{rivalLabel ?? 'Rival'}</Txt>
      </Animated.View>
    </View>
  );
}

/** Slot-machine roll: spins through the pool while the VRF works, then lands on the rolled coin. */
export function CoinRoll({ pool, landed, size = 150 }: { pool: string[]; landed?: string | null; size?: number }) {
  // the spin is keyed to the wall clock, so both players' phones show the same coin at the same moment
  const tick = () => Math.floor(Date.now() / 110) % Math.max(1, pool.length);
  const [i, setI] = useState(tick);
  useEffect(() => {
    if (landed) return;
    const h = setInterval(() => setI(tick()), 55);
    return () => clearInterval(h);
  }, [landed, pool.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const sym = landed ?? pool[i] ?? '…';
  return (
    <View style={{ alignItems: 'center' }}>
      <Animated.View key={landed ? `l-${sym}` : `s-${i}`} entering={landed ? ZoomIn.springify().damping(9) : FadeIn.duration(80)}>
        <CoinToken sym={sym} size={size} />
      </Animated.View>
      <Text style={{ ...FONT.bold, fontSize: 34, color: C.ink, marginTop: 10, letterSpacing: -1.2 }}>{landed ? coinName(sym) : 'Rolling'}</Text>
    </View>
  );
}

/** The two giant calls. */
export function CallButtons({ onUp, onDown, disabled, upLabel = 'Higher', downLabel = 'Lower', h = 116 }: { onUp: () => void; onDown: () => void; disabled?: boolean; upLabel?: string; downLabel?: string; /** Under 100 the arrow sits beside the word. */ h?: number }) {
  const play = usePlay();
  const big = (label: string, up: boolean, on: () => void) => (
    <Pressable onPress={() => { play('tap', { rate: up ? 1.1 : 0.9 }); on(); }} disabled={disabled} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => ({ flex: 1, height: h, flexDirection: h < 100 ? 'row' : 'column', borderRadius: 28, gap: 12, backgroundColor: up ? C.up : C.down, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.96 : 1 }], opacity: disabled ? 0.45 : 1 })}>
      <View style={{ width: 0, height: 0, borderLeftWidth: 16, borderRightWidth: 16, borderLeftColor: 'transparent', borderRightColor: 'transparent', ...(up ? { borderBottomWidth: 24, borderBottomColor: '#04120A' } : { borderTopWidth: 24, borderTopColor: '#1F0402' }) }} />
      <Text style={{ ...FONT.bold, fontSize: 28, letterSpacing: -0.8, color: up ? '#04120A' : '#1F0402' }}>{label}</Text>
    </Pressable>
  );
  return <View style={{ flexDirection: 'row', gap: 12 }}>{big(upLabel, true, onUp)}{big(downLabel, false, onDown)}</View>;
}

/** A live clash on the arena: the clock, the price line since the start, both fighters, who is ahead and both scores. */
export function LiveBoard({ rival, myPnl, theirPnl, myCall, theirCall, sym, price, entry, left, onRollup, perps, line = [] }: {
  me?: Profile; rival?: Profile; myPnl: number; theirPnl: number; myCall: number; theirCall: number; sym: string; price: number | null; entry: number; left: number | null; onRollup: boolean;
  /** Prices since the round started, oldest first. */
  line?: number[];
  /** A perps clash: each side's leverage and whether the chain knocked it out. With `onSize` (the practice perps clash),
   *  myPnl/theirPnl are the SCORE (net ÷ size) that decides the round, and each side's return on margin is shown only
   *  as context under it, so the big numbers and the bar always lead with the side the bell would pick. */
  perps?: { myLev: number; theirLev: number; myKo: boolean; theirKo: boolean; onSize?: { myRoi: number; theirRoi: number } };
}) {
  // knocked out: the chain says so, or the loss on margin reached the whole stake
  const myOut = !!perps && (perps.myKo || (perps.onSize ? perps.onSize.myRoi : myPnl) <= -100);
  const theirOut = !!perps && (perps.theirKo || (perps.onSize ? perps.onSize.theirRoi : theirPnl) <= -100);
  const note = (out: boolean, call: number, lev?: number, roi?: number) => out ? 'Lost the whole stake'
    : roi !== undefined ? `${fmtScorePct(roi)} on margin` : lev && lev > 1 ? `KO at ${entry ? fmtUsd(liqPrice(entry, call, lev)) : '…'}` : undefined;
  return (
    <RoundStage sym={sym} price={price} entry={entry} left={left} over={!onRollup} line={price === null ? line : [entry, ...line, price]}
      you={{ name: 'You', call: myCall, lev: perps?.myLev, score: myPnl, out: myOut, note: note(myOut, myCall, perps?.myLev, perps?.onSize?.myRoi) }}
      them={{ name: rival?.name ?? 'Rival', call: theirCall, lev: perps?.theirLev, score: theirPnl, out: theirOut, note: note(theirOut, theirCall, perps?.theirLev, perps?.onSize?.theirRoi) }} />
  );
}

/** One open clash on the board: who, how much, and the button to take it. */
export function OpenClash({ who, stake, secs, mask, lev = 1, onJoin, disabled }: { who?: Profile; stake: number; secs: number; mask: number; lev?: number; onJoin: () => void; disabled?: boolean }) {
  const stocks = (mask & 0b1111_1000) !== 0 && (mask & 0b111) === 0;
  return (
    <Animated.View entering={FadeInDown.springify()} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 72 }}>
      <ProfileAvatar p={who} size={50} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt v="label" lines={1}>{who?.name ?? 'Someone'}</Txt>
        <Txt v="small" lines={1}>{stakeAmt(stake)} · {lev > 1 ? `${lev}×` : stocks ? 'stocks, 1 h' : secs >= 3600 ? '1 h' : `${secs} s`}</Txt>
      </View>
      <Pressable onPress={onJoin} disabled={disabled} accessibilityRole="button" accessibilityLabel={`Clash ${who?.name ?? 'this player'} for ${stakeAmt(stake)}`} style={({ pressed }) => ({ backgroundColor: C.brand, borderRadius: 24, paddingHorizontal: 22, height: 48, justifyContent: 'center', opacity: disabled ? 0.45 : 1, transform: [{ scale: pressed ? 0.95 : 1 }] })}>
        <Text style={{ ...FONT.bold, fontSize: 17, letterSpacing: -0.3, color: C.onBrand }}>Clash</Text>
      </Pressable>
    </Animated.View>
  );
}
export const Badge = ({ text, color }: { text: string; color: string }) => (
  <View style={{ borderRadius: 7, paddingHorizontal: 7, paddingVertical: 2, backgroundColor: color + '26' }}><Txt v="small" color={color} style={{ ...FONT.bold, fontSize: 13 }}>{text}</Txt></View>
);
