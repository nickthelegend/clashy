import * as Haptics from 'expo-haptics';
import { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';

/** A sideways knock for the board, `px` wide, with a buzz: put `style` on an Animated.View and call `knock`. */
export function useKnock() {
  const x = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const knock = (px: number) => {
    x.set(withSequence(withTiming(-px, { duration: 45 }), withTiming(px * 0.7, { duration: 55 }), withSpring(0, { mass: 1, damping: 9, stiffness: 340 })));
    void Haptics.impactAsync(px > 6 ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  };
  return { style, knock };
}
