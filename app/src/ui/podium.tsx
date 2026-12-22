// One step of a podium: the face, the name, the score and a gold, silver or bronze step with its place. Squads
// (Discover) and players (Leaderboard, Weekly Cup) stand on the same one. An empty step asks for someone to take it.
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { Txt } from '@/ui/kit';
import { useLayout } from '@/ui/layout';
import { C, FONT } from '@/ui/tokens';

const STEP = [
  { h: 116, size: 104, bg: '#FFC94A', ink: '#3A2600', label: '1st' },
  { h: 80, size: 78, bg: '#C9CEDB', ink: '#23272F', label: '2nd' },
  { h: 56, size: 70, bg: '#D98B52', ink: '#2E1405', label: '3rd' },
];
/** `place` counts from 0. Lay them out as 1, 0, 2. */
export function Step({ place, face, name, value, color, onPress, scale }: { place: number; face?: (size: number) => ReactNode; name?: string; value?: string; color?: string; onPress: () => void; scale?: number }) {
  const { desk } = useLayout();
  const st = STEP[place], k = scale ?? (desk ? 1.4 : 1);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={face ? `${st.label}: ${name}, ${value}` : `${st.label} place is open`}
      style={({ pressed }) => ({ flex: 1, minWidth: 0, alignItems: 'center', transform: [{ scale: pressed ? 0.97 : 1 }] })}>
      {face ? (
        <>
          {face(Math.round(st.size * k))}
          <Txt v="label" lines={1} style={{ marginTop: 8, maxWidth: '100%' }}>{name}</Txt>
          <Txt v="label" color={color} style={{ fontVariant: ['tabular-nums'] }}>{value}</Txt>
        </>
      ) : (
        <View style={{ width: st.size * k * 0.8, height: st.size * k * 0.8, borderRadius: st.size, backgroundColor: C.s2, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ ...FONT.bold, fontSize: 32, color: C.brandSoft, marginTop: -3 }}>+</Text>
        </View>
      )}
      <Animated.View entering={FadeInDown.delay(120 + (2 - place) * 110).springify().damping(16)}
        style={{ marginTop: 10, alignSelf: 'stretch', height: st.h * k, borderTopLeftRadius: 20, borderTopRightRadius: 20, backgroundColor: face ? st.bg : '#17171C', alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ ...FONT.bold, fontSize: (place === 0 ? 48 : 36) * k, letterSpacing: -2, color: face ? st.ink : C.muted }}>{place + 1}</Text>
      </Animated.View>
    </Pressable>
  );
}
