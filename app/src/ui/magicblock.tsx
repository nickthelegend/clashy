// The MagicBlock track: a clash's real on-chain steps as they happen, so players (and judges) can see where each part
// of the game runs. Every state shown comes from the duel account and the keeper on the rollup; nothing is simulated.
//   VRF roll → calls sealed (TEE rollup, or commit-reveal on Solana) → live on the rollup (crank ticks) → Magic Action payout
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { Easing, FadeIn, ZoomIn, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { C, FONT } from '@/ui/tokens';

export type MbStep = { key: string; label: string; detail: string; state: 'done' | 'active' | 'todo' };

/** MagicBlock's own mark colour on our dark cards. */
const MB = '#AB9FF2';

function Pulse() {
  const s = useSharedValue(1);
  useEffect(() => {
    s.value = withRepeat(withSequence(withTiming(1.9, { duration: 900, easing: Easing.out(Easing.quad) }), withTiming(1, { duration: 0 })), -1);
  }, [s]);
  const ring = useAnimatedStyle(() => ({ transform: [{ scale: s.value }], opacity: 2 - s.value }));
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: MB }, ring]} />;
}

function Dot({ state }: { state: MbStep['state'] }) {
  return (
    <View style={{ width: 22, height: 22, alignItems: 'center', justifyContent: 'center' }}>
      {state === 'active' ? <Pulse /> : null}
      {state === 'done' ? (
        <Animated.View entering={ZoomIn.springify().damping(12)} style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: MB, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ ...FONT.bold, fontSize: 13, color: C.onBrand, marginTop: -1 }}>✓</Text>
        </Animated.View>
      ) : (
        <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: state === 'active' ? MB : '#2A2833' }} />
      )}
    </View>
  );
}

/** The connector between two steps fills when the upper step completes. */
function Link({ filled }: { filled: boolean }) {
  const h = useSharedValue(filled ? 1 : 0);
  useEffect(() => { h.value = withTiming(filled ? 1 : 0, { duration: 520, easing: Easing.out(Easing.cubic) }); }, [filled, h]);
  const fill = useAnimatedStyle(() => ({ height: `${h.value * 100}%` }));
  return (
    <View style={{ width: 2, flex: 1, minHeight: 14, backgroundColor: '#24222C', marginVertical: 2, borderRadius: 1, overflow: 'hidden' }}>
      <Animated.View style={[{ width: 2, backgroundColor: MB }, fill]} />
    </View>
  );
}

/** The clash's four on-chain steps as one line: how far it is and what runs now. A tap opens every step. */
export function MagicBlockTrack({ steps, title = 'On MagicBlock' }: { steps: MbStep[]; title?: string }) {
  const [open, setOpen] = useState(false);
  const now = steps.find((x) => x.state === 'active') ?? [...steps].reverse().find((x) => x.state === 'done') ?? steps[0];
  return (
    <Animated.View entering={FadeIn.duration(320)}>
      <Pressable onPress={() => setOpen((o) => !o)} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${title}: ${now?.label ?? ''}`} style={{ minHeight: 48, justifyContent: 'center', gap: 9 }}>
        <View style={{ flexDirection: 'row', gap: 5 }}>
          {steps.map((x) => <View key={x.key} style={{ flex: 1, height: 5, borderRadius: 3, backgroundColor: x.state === 'done' ? MB : x.state === 'active' ? '#6E63B8' : '#24222C' }} />)}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
          <Text numberOfLines={1} style={{ ...FONT.regular, fontSize: 14, color: C.muted, flexShrink: 1 }}>{now?.label}</Text>
          <Text style={{ ...FONT.semi, fontSize: 14, color: C.brandSoft }}>{open ? 'Hide' : 'Steps'}</Text>
        </View>
      </Pressable>
      {open ? (
        <View style={{ paddingTop: 10 }}>
          {steps.map((st, i) => (
            <View key={st.key} style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ alignItems: 'center', width: 22 }}>
                <Dot state={st.state} />
                {i < steps.length - 1 ? <Link filled={st.state === 'done'} /> : null}
              </View>
              <View style={{ flex: 1, paddingBottom: i < steps.length - 1 ? 14 : 0, marginTop: 1 }}>
                <Text style={{ ...FONT.semi, fontSize: 16, color: st.state === 'todo' ? C.muted : C.ink }}>{st.label}</Text>
                {st.state !== 'todo' && st.detail ? <Text style={{ ...FONT.regular, fontSize: 14, color: C.muted, marginTop: 2 }}>{st.detail}</Text> : null}
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </Animated.View>
  );
}

/** A heartbeat for each MagicBlock crank tick: the number bumps and glows every time the rollup checks the clash. */
export function CrankBeat({ ticks }: { ticks: number }) {
  const g = useSharedValue(0);
  useEffect(() => { g.value = withSequence(withTiming(1, { duration: 90 }), withTiming(0, { duration: 520 })); }, [ticks, g]);
  const glow = useAnimatedStyle(() => ({ opacity: 0.35 + g.value * 0.65, transform: [{ scale: 1 + g.value * 0.12 }] }));
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Animated.View style={[{ width: 8, height: 8, borderRadius: 4, backgroundColor: MB }, glow]} />
      <Text style={{ ...FONT.semi, fontSize: 14, color: C.muted, fontVariant: ['tabular-nums'] }}>{ticks} price {ticks === 1 ? 'check' : 'checks'}, no fees</Text>
    </View>
  );
}
