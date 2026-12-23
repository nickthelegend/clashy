// A button you hold. Down the moment it is touched, up the moment the finger leaves, on touch, mouse and pen; the browser's
// own long-press menu and text selection stay out of it.
import { Platform, View, type StyleProp, type ViewStyle } from 'react-native';
import type { ReactNode } from 'react';

type PE = { pointerId: number; currentTarget: { setPointerCapture?: (id: number) => void }; preventDefault(): void };
export function Hold({ onDown, onUp, label, style, children }: { onDown: () => void; onUp: () => void; label: string; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const hands = Platform.OS === 'web'
    ? { onPointerDown: (e: PE) => { e.preventDefault(); try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* the pointer is gone */ } onDown(); }, onPointerUp: onUp, onPointerCancel: onUp, onContextMenu: (e: PE) => e.preventDefault() }
    : { onTouchStart: onDown, onTouchEnd: onUp, onTouchCancel: onUp };
  const web = Platform.OS === 'web' ? ({ touchAction: 'none', userSelect: 'none', WebkitTouchCallout: 'none', cursor: 'pointer' } as unknown as ViewStyle) : null;
  return <View {...(hands as object)} accessible accessibilityRole="button" accessibilityLabel={label} style={[style, web]}>{children}</View>;
}
