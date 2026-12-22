// Royale: the look of the on-chain last-one-standing game. Hearts, seat dots, a draining round ring around the
// coin, the table of players as faces, and the open-Royale cards. The chain plumbing stays in app/onchain-royale.tsx.
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, ZoomIn } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import type { Profile } from '@/chain/social';
import { CoinToken, coinName } from './clash';
import { ProfileAvatar } from './feed';
import { FX } from './fx';
import { ART, Txt } from './kit';
import { C, FONT } from './tokens';

/** The Royale's own accent: gold, the crown and the pot. */
export const GOLD = '#FFC94A';

/** A row of hearts: full for the lives left, broken for the ones lost. */
export function Hearts({ lives, max, size = 16, gap = 2 }: { lives: number; max: number; size?: number; gap?: number }) {
  return (
    <View style={{ flexDirection: 'row', gap }} accessibilityLabel={`${lives} of ${max} hearts left`}>
      {Array.from({ length: max }, (_, i) => (
        <Image key={i} source={i < lives ? FX.heart : FX.heartBroken} style={{ width: size, height: size, opacity: i < lives ? 1 : 0.35 }} contentFit="contain" />
      ))}
    </View>
  );
}

/** Hearts each player starts with: tap the hearts themselves. */
export function HeartPicker({ value, onChange, max = 3, size = 46 }: { value: number; onChange: (n: number) => void; max?: number; size?: number }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Hearts each" style={{ flexDirection: 'row', gap: 4 }}>
      {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
        <Pressable key={n} onPress={() => { Haptics.selectionAsync(); onChange(n); }} accessibilityRole="radio" accessibilityState={{ checked: n === value }} accessibilityLabel={`${n} heart${n > 1 ? 's' : ''}`}
          style={({ pressed }) => ({ width: size + 8, height: size + 8, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.88 : 1 }] })}>
          <Image source={FX.heart} style={{ width: size, height: size, opacity: n <= value ? 1 : 0.2 }} contentFit="contain" />
        </Pressable>
      ))}
    </View>
  );
}

/** The round clock: a ring around the coin that drains as the call window closes. */
export function RoundRing({ sym, left, total, size = 190 }: { sym: string; left: number; total: number; size?: number }) {
  const stroke = 8;
  const r = (size - stroke) / 2;
  const len = 2 * Math.PI * r;
  const frac = total > 0 ? Math.max(0, Math.min(1, left / total)) : 0;
  const color = left <= 0 ? '#3A3A44' : left < 3 ? C.opp : GOLD;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke="#1C1C22" strokeWidth={stroke} fill="none" />
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={stroke} fill="none" strokeLinecap="round"
          strokeDasharray={`${len} ${len}`} strokeDashoffset={len * (1 - frac)} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </Svg>
      <CoinToken sym={sym} size={size - 62} />
    </View>
  );
}

/** Slot-machine roll for the table's coin: spins while it is being picked, then lands. */
export function TableRoll({ pool, landed, size = 120 }: { pool: string[]; landed?: string | null; size?: number }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (landed) return;
    const h = setInterval(() => setI((x) => (x + 1) % Math.max(1, pool.length)), 110);
    return () => clearInterval(h);
  }, [landed, pool.length]);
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

export type Seat = { key: string; profile?: Profile; name: string; lives: number; you: boolean; host: boolean; called?: boolean; winner?: boolean };

/** The table: every player as a face with their hearts; knocked-out players greyed, empty seats as hollow rings. */
export function Table({ seats, startLives, empty = 0, showCalls }: { seats: Seat[]; startLives: number; empty?: number; showCalls?: boolean }) {
  const W = 74;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 8, rowGap: 14 }}>
      {seats.map((s, i) => {
        const out = s.lives === 0;
        const ring = s.winner ? GOLD : s.you ? C.brand : out ? '#26262E' : '#2E2E38';
        return (
          <Animated.View key={s.key} entering={FadeInDown.delay(i * 40).springify()} style={{ width: W, alignItems: 'center', opacity: out ? 0.38 : 1 }}>
            <View>
              <View style={{ borderRadius: 40, borderWidth: 3, borderColor: ring, padding: 2 }}><ProfileAvatar p={s.profile} size={54} /></View>
              {s.host ? <Image source={ART.crown} accessibilityLabel="Host" style={{ position: 'absolute', top: -15, left: 18, width: 28, height: 28 }} contentFit="contain" /> : null}
              {showCalls && !out ? (
                <View style={{ position: 'absolute', bottom: -2, right: -2, width: 24, height: 24, borderRadius: 12, backgroundColor: s.called ? C.up : '#2A2A33', borderWidth: 3, borderColor: C.bg, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ ...FONT.bold, fontSize: 13, color: s.called ? '#03140A' : C.muted }}>{s.called ? '✓' : '…'}</Text>
                </View>
              ) : null}
            </View>
            <Text numberOfLines={1} style={{ ...FONT.semi, fontSize: 14, color: s.you ? C.brandSoft : C.ink, marginTop: 5, maxWidth: W }}>{s.name}</Text>
            <View style={{ marginTop: 3 }}>{out ? <Text style={{ ...FONT.bold, fontSize: 13, color: C.down, letterSpacing: 0.5 }}>Out</Text> : <Hearts lives={s.lives} max={startLives} size={startLives > 2 ? 12 : 14} gap={1} />}</View>
          </Animated.View>
        );
      })}
      {Array.from({ length: empty }, (_, i) => (
        <View key={`e-${i}`} style={{ width: W, alignItems: 'center' }}>
          <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: '#141418', alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ ...FONT.semi, fontSize: 24, color: C.muted }}>+</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

/** One open Royale: the host, how full it is, the pot, and the way in. */
export function OpenRoyale({ host, hostName, taken, max, lives, pot, age, mine, onJoin, onOpen, disabled, stale }: {
  host?: Profile; hostName: string; taken: number; max: number; lives: number; pot: number; age: string; mine: boolean;
  onJoin: () => void; onOpen: () => void; disabled?: boolean; stale?: boolean;
}) {
  const full = taken >= max;
  const label = mine ? 'Open' : full ? 'Full' : 'Join';
  return (
    <Animated.View entering={FadeInDown.springify()} accessibilityHint={age} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 76, opacity: stale ? 0.7 : 1 }}>
      <ProfileAvatar p={host} size={50} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt v="label" lines={1}>{mine ? 'Your table' : hostName}</Txt>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
          <Txt v="small">{taken} of {max}</Txt>
          <Hearts lives={lives} max={lives} size={16} gap={1} />
        </View>
      </View>
      <Txt v="label" color={GOLD} style={{ fontVariant: ['tabular-nums'] }}>{pot.toFixed(2)}</Txt>
      <Pressable onPress={mine ? onOpen : onJoin} disabled={!mine && (disabled || full)} accessibilityRole="button" accessibilityLabel={`${label} ${mine ? 'your table' : `${hostName}'s table`}`}
        style={({ pressed }) => ({ backgroundColor: mine ? C.s2 : GOLD, borderRadius: 24, paddingHorizontal: 22, height: 48, alignItems: 'center', justifyContent: 'center', opacity: !mine && (disabled || full) ? 0.45 : 1, transform: [{ scale: pressed ? 0.95 : 1 }] })}>
        <Text style={{ ...FONT.bold, fontSize: 17, letterSpacing: -0.3, color: mine ? C.ink : '#1A1206' }}>{label}</Text>
      </Pressable>
    </Animated.View>
  );
}
