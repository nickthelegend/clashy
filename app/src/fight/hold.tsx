// The buttons you hold. Down the moment one is touched, up the moment the finger leaves, on touch, mouse and pen. In a
// browser each button follows its own pointers, and the browser's long-press menu and text selection stay out of it. On a
// phone the pad around them reads every finger (pad.ts says why).
import { useRef, type ComponentRef, type ReactNode } from 'react';
import { Platform, View, type GestureResponderEvent, type StyleProp, type ViewStyle } from 'react-native';
import { grips, inside, type Box, type Grip } from './pad';

const WEB = Platform.OS === 'web';
type PE = { pointerId: number; currentTarget: { setPointerCapture?: (id: number) => void }; preventDefault(): void };
export function Hold({ onDown, onUp, label, style, children }: { onDown: () => void; onUp: () => void; label: string; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const hands = WEB ? { onPointerDown: (e: PE) => { e.preventDefault(); try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* the pointer is gone */ } onDown(); }, onPointerUp: onUp, onPointerCancel: onUp, onContextMenu: (e: PE) => e.preventDefault() } : null;
  const web = WEB ? ({ touchAction: 'none', userSelect: 'none', WebkitTouchCallout: 'none', cursor: 'pointer' } as unknown as ViewStyle) : null;
  return <View {...(hands as object)} accessible accessibilityRole="button" accessibilityLabel={label} style={[style, web]}>{children}</View>;
}

/** Wraps the power bar (the top `powerH`) and the two buttons (the bottom `buttonsH`), and on a phone reads every finger. */
export function Pad({ onSides, onPower, powerH, buttonsH, gap, children }: { onSides: (held: (1 | -1)[]) => void; onPower: () => void; powerH: number; buttonsH: number; gap: number; children: ReactNode }) {
  const el = useRef<ComponentRef<typeof View>>(null), box = useRef<Box | null>(null), held = useRef<Grip[]>([]);
  const read = (e: GestureResponderEvent, gone: boolean) => {
    const b = box.current; if (!b) return;
    const all = e.nativeEvent.touches ?? [], changed = e.nativeEvent.changedTouches ?? [], of = (t: { identifier: string | number; pageX: number; pageY: number }) => ({ id: t.identifier, x: t.pageX, y: t.pageY });
    const now = grips(held.current, all.filter((t) => !gone || !changed.some((c) => c.identifier === t.identifier)).map(of), { x: b.x, y: b.y + b.h - buttonsH, w: b.w, h: buttonsH });
    const same = now.length === held.current.length && now.every((g, i) => g.d === held.current[i]!.d); held.current = now;
    if (!same) onSides(now.map((g) => g.d));
  };
  if (WEB) return <View style={{ gap }}>{children}</View>;
  return (
    <View ref={el} style={{ gap }} onLayout={() => el.current?.measure((_x, _y, w, h, x, y) => { box.current = { x, y, w, h }; })}
      onTouchStart={(e) => {
        read(e, false); const b = box.current;
        if (b && (e.nativeEvent.changedTouches ?? []).some((t) => inside({ id: t.identifier, x: t.pageX, y: t.pageY }, { x: b.x, y: b.y, w: b.w, h: powerH }))) onPower();
      }}
      onTouchMove={(e) => read(e, false)} onTouchEnd={(e) => read(e, true)} onTouchCancel={(e) => read(e, true)}>
      {children}
    </View>
  );
}
