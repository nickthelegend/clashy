// One short note at the bottom of the screen ("Link copied"), said from anywhere: `say('Link copied')`.
import { useEffect, useSyncExternalStore } from 'react';
import { View } from 'react-native';
import Animated, { FadeInDown, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Txt } from './kit';

let now: { text: string; id: number } | null = null;
const subs = new Set<() => void>();
const set = (v: typeof now) => { now = v; for (const f of subs) f(); };
export const say = (text: string) => set({ text, id: (now?.id ?? 0) + 1 });

export function ToastHost() {
  const { bottom } = useSafeAreaInsets();
  const t = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => now, () => null);
  useEffect(() => { if (!t) return; const h = setTimeout(() => { if (now?.id === t.id) set(null); }, 2200); return () => clearTimeout(h); }, [t]);
  return t ? (
    <View pointerEvents="none" style={{ position: 'absolute', left: 16, right: 16, bottom: bottom + 104, alignItems: 'center' }}>
      <Animated.View key={t.id} entering={FadeInDown.duration(180)} exiting={FadeOut.duration(160)} accessibilityLiveRegion="polite"
        style={{ backgroundColor: '#F4F4F6', borderRadius: 24, minHeight: 48, paddingHorizontal: 22, justifyContent: 'center' }}>
        <Txt v="label" color="#0B0B0F">{t.text}</Txt>
      </Animated.View>
    </View>
  ) : null;
}
