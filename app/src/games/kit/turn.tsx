// A tile that turns over, drawn as a squash across its middle, the same on phones and on the web. It is a component and not one of
// Reanimated's ready-made entrances, for two reasons: its 3D flips start exactly edge-on (a shape with no size, the suspect in a crash
// of Android's own drawing thread), and on the web a custom entrance leaves its tile with position: absolute, out of its row.
import { useEffect, type ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';

/** Give it a new `key` to turn it again. `up`: head first, like a switch; otherwise like a card. `on` false: it is simply there. */
export function Turn({ up = false, on = true, delay = 0, style, children }: { up?: boolean; on?: boolean; delay?: number; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const still = useReducedMotion() || !on, at = useSharedValue(still ? 1 : 0);
  // once, when it appears: `delay` is only read then
  useEffect(() => { if (!still) at.set(withDelay(delay, withTiming(1, { duration: 320, easing: Easing.out(Easing.back(1.3)) }))); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const turn = useAnimatedStyle(() => { const s = 0.3 + 0.7 * at.get(); return { opacity: at.get() > 0 ? 1 : 0, transform: [up ? { scaleY: s } : { scaleX: s }] }; });
  return <Animated.View style={[style, turn]}>{children}</Animated.View>;
}
