// Squad building blocks shared by the Squads tab, Discover and the squad drawers: the Discord-style rail icon, the
// banner, the level bar, channel groups and rows, the member stack. Pure presentation: every value comes in as props.
import { Image } from 'expo-image';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { Profile } from '@/chain/social';
import { ProfileAvatar } from '@/ui/feed';
import { ART, CRESTS, Row, Txt } from '@/ui/kit';
import { C, FONT } from '@/ui/tokens';

export const GOLD = '#FFC94A';
export const CARD = '#15151B';
export const HAIR = '#23232B';
export const crestSrc = (n: number) => CRESTS[n % CRESTS.length];

/** A squad icon in the rail: squircle when selected, white pill on the left edge (tall = selected, short = unread). */
export function RailIcon({ crest, selected, unread, label, onPress }: { crest: number; selected: boolean; unread: number; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} accessibilityLabel={label} style={{ width: '100%', alignItems: 'center', justifyContent: 'center', height: 54 }}>
      {selected || unread ? (
        <View style={{ position: 'absolute', left: 0, width: 4, height: selected ? 38 : 9, borderTopRightRadius: 4, borderBottomRightRadius: 4, backgroundColor: C.ink }} />
      ) : null}
      <View style={{ width: 50, height: 50, borderRadius: selected ? 16 : 25, overflow: 'hidden', backgroundColor: selected ? '#221F33' : CARD, borderWidth: 2, borderColor: selected ? C.brand : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
        <Image source={crestSrc(crest)} style={{ width: 42, height: 42 }} contentFit="contain" />
      </View>
      {unread > 0 ? (
        <View style={{ position: 'absolute', right: 6, bottom: 3, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: C.opp, borderWidth: 2.5, borderColor: C.bg, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' }}>
          <Txt v="small" color="#fff" style={{ fontSize: 13, ...FONT.bold, lineHeight: 12 }}>{unread > 9 ? '9+' : unread}</Txt>
        </View>
      ) : null}
    </Pressable>
  );
}

/** A round rail button (discover ✦, create +). */
export function RailButton({ glyph, label, onPress, color = C.up }: { glyph: string; label: string; onPress: () => void; color?: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => ({ width: 48, height: 48, borderRadius: pressed ? 16 : 24, backgroundColor: pressed ? color : CARD, alignItems: 'center', justifyContent: 'center', marginVertical: 3 })}>
      {({ pressed }) => <Txt v="label" color={pressed ? '#000' : color} style={{ fontSize: glyph === '+' ? 26 : 19, lineHeight: 28, marginTop: glyph === '+' ? -2 : 0 }}>{glyph}</Txt>}
    </Pressable>
  );
}

/** Level star, the bar to the next level, and how far along it is (clanLevel: wars won, members, chest). */
export function LevelBar({ level, xp, floor, next }: { level: number; xp: number; floor: number; next: number }) {
  const pct = Math.max(3, Math.min(100, ((xp - floor) / Math.max(1, next - floor)) * 100));
  return (
    <Row accessible accessibilityLabel={`Level ${level}, ${xp - floor} of ${next - floor} XP`} style={{ gap: 10 }}>
      <Image source={ART.levelStar} style={{ width: 30, height: 30 }} contentFit="contain" />
      <Txt v="label" color={GOLD}>Level {level}</Txt>
      <View style={{ flex: 1, height: 12, borderRadius: 6, backgroundColor: '#1C1C22', overflow: 'hidden' }}>
        <View style={{ width: `${pct}%`, height: 12, borderRadius: 6, backgroundColor: GOLD }} />
      </View>
    </Row>
  );
}

/** A group's heading. */
export const Group = ({ title, right }: { title: string; right?: ReactNode }) => (
  <Row style={{ marginTop: 26, marginBottom: 4, gap: 6 }}>
    <Txt v="h2" style={{ flex: 1 }}>{title}</Txt>
    {right}
  </Row>
);

export const Badge = ({ text, color = C.brand, fg = color === C.opp ? '#fff' : color === GOLD ? '#1A1206' : C.onBrand }: { text: string; color?: string; fg?: string }) => (
  <View style={{ backgroundColor: color, borderRadius: 13, paddingHorizontal: 10, height: 26, justifyContent: 'center' }}>
    <Txt v="small" color={fg} style={{ ...FONT.bold }}>{text}</Txt>
  </View>
);

/** A channel: "#" + name, a one-line preview, badges on the right. Unread channels read bright with a pill on the edge. */
export function Channel({ name, glyph = '#', sub, badge, badgeColor, live, unread, count, onPress }: {
  name: string; glyph?: string | ((color: string) => ReactNode); sub?: string; badge?: string; badgeColor?: string; live?: boolean; unread?: boolean; count?: number; onPress?: () => void;
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, opacity: pressed ? 0.7 : 1 })}>
      <View style={{ width: 46, height: 46, borderRadius: 16, backgroundColor: unread ? C.brand : C.s1, alignItems: 'center', justifyContent: 'center' }}>
        {typeof glyph === 'string' ? <Txt v="h2" color={unread ? C.onBrand : C.ink}>{glyph}</Txt> : glyph(unread ? C.onBrand : C.ink)}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt v="label" lines={1} style={unread ? FONT.bold : FONT.semi}>{name}</Txt>
        {sub ? <Txt v="small" lines={1} color={unread ? C.ink : C.muted}>{sub}</Txt> : null}
      </View>
      {live ? <Badge text="Live" color={C.opp} /> : null}
      {badge ? <Badge text={badge} color={badgeColor} fg={badgeColor === GOLD ? '#1A1206' : '#fff'} /> : null}
      {count !== undefined && count > 0 ? <Txt v="small" style={{ fontVariant: ['tabular-nums'] }}>{count}</Txt> : null}
    </Pressable>
  );
}

/** Overlapping member avatars with a "+N". */
export function MemberStack({ profiles, total, size = 30, max = 5 }: { profiles: (Profile | undefined)[]; total: number; size?: number; max?: number }) {
  const shown = profiles.slice(0, max);
  return (
    <Row>
      {shown.map((p, i) => (
        <View key={i} style={{ marginLeft: i ? -size * 0.32 : 0, borderRadius: size, borderWidth: 2.5, borderColor: CARD }}>
          <ProfileAvatar p={p} size={size} />
        </View>
      ))}
      {total > shown.length ? (
        <View style={{ marginLeft: -size * 0.32, width: size + 5, height: size + 5, borderRadius: size, backgroundColor: '#24242C', borderWidth: 2.5, borderColor: CARD, alignItems: 'center', justifyContent: 'center' }}>
          <Txt v="small" color={C.ink} style={{ fontSize: 13, ...FONT.bold }}>+{total - shown.length}</Txt>
        </View>
      ) : null}
    </Row>
  );
}

/** Quick action tile (Chest / Cup / Invite): one object and its name. */
export function Tile({ art, label, onPress }: { art: number; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => ({ flex: 1, height: 116, backgroundColor: C.s1, borderRadius: 24, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.96 : 1 }] })}>
      <Image source={art} style={{ width: 62, height: 62 }} contentFit="contain" />
      <Txt v="label" style={{ marginTop: 4 }}>{label}</Txt>
    </Pressable>
  );
}

/** Two or three plain numbers side by side: a quiet label, a big value. */
export function Facts({ items, size = 28 }: { items: { k: string; v: string; color?: string }[]; size?: number }) {
  return (
    <Row style={{ gap: 12 }}>
      {items.map((x) => (
        <View key={x.k} style={{ flex: 1, minWidth: 0 }}>
          <Txt v="label" color={C.muted}>{x.k}</Txt>
          <Text numberOfLines={1} adjustsFontSizeToFit style={{ ...FONT.bold, fontSize: size, letterSpacing: -size * 0.038, color: x.color ?? C.ink, fontVariant: ['tabular-nums'] }}>{x.v}</Text>
        </View>
      ))}
    </Row>
  );
}
