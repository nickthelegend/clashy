// The squad chest and squad war, as they look: the chest hero, squad calls (trade votes) with a share-weighted bar,
// position cards, the squad-vs-squad face-off, the member row and the propose / rival pickers. Pure presentation:
// every number comes in as props from app/onchain-clan.tsx, which owns the chain calls.
import { Image } from 'expo-image';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import type { Profile } from '@/chain/social';
import { CoinToken, coinName } from '@/ui/clash';
import { ProfileAvatar } from '@/ui/feed';
import { ART, Row, Txt } from '@/ui/kit';
import { crestSrc } from '@/ui/squads/parts';
import { Segs } from '@/ui/stage';
import { C, FONT, fmtUsd } from '@/ui/tokens';

/** "42s", "3:05", "1h 20m", "2d 4h". */
export const fmtLeft = (s: number) => {
  const t = Math.max(0, Math.ceil(s));
  if (t >= 86_400) return `${Math.floor(t / 86_400)}d ${Math.floor((t % 86_400) / 3600)}h`;
  if (t >= 3600) return `${Math.floor(t / 3600)}h ${Math.floor((t % 3600) / 60)}m`;
  if (t >= 60) return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  return `${t}s`;
};
/** Dollars with a sign: "+$1.20", "−$0.40", "$0.00". */
export const fmtSigned = (usd: number) => `${usd > 0.004 ? '+' : usd < -0.004 ? '−' : ''}${fmtUsd(Math.abs(usd))}`;
const tone = (n: number) => (n > 0.004 ? C.up : n < -0.004 ? C.down : C.ink);

/** Section header, with an optional action on the right. */
export function SectionHead({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <Row style={{ marginTop: 34, marginBottom: 8, gap: 10, minHeight: 48 }}>
      <Text style={{ ...FONT.bold, fontSize: 26, color: C.ink, letterSpacing: -0.95, flex: 1 }} numberOfLines={1}>{title}</Text>
      {right}
    </Row>
  );
}

/** The action of a section ("Make a call"). */
export function HeadAction({ label, onPress, disabled, color = C.ink }: { label: string; onPress: () => void; disabled?: boolean; color?: string }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" style={({ pressed }) => ({ height: 46, paddingHorizontal: 18, borderRadius: 23, backgroundColor: pressed ? '#2A2A33' : C.s2, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.45 : 1 })}>
      <Txt v="label" color={color}>{label}</Txt>
    </Pressable>
  );
}

/** Yes from the left, no from the right, each as a share of ALL chest shares; the tick marks the 50% early pass. */
export function VoteBar({ yes, no }: { yes: number; no: number }) {
  const y = Math.max(0, Math.min(1, yes)), n = Math.max(0, Math.min(1 - y, no));
  return (
    <View style={{ height: 14, borderRadius: 7, backgroundColor: '#24242C', overflow: 'hidden', flexDirection: 'row' }}>
      <View style={{ width: `${y * 100}%`, backgroundColor: C.up }} />
      <View style={{ flex: 1 }} />
      <View style={{ width: `${n * 100}%`, backgroundColor: C.down }} />
      <View style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 2, marginLeft: -1, backgroundColor: 'rgba(255,255,255,0.55)' }} />
    </View>
  );
}

const Chip = ({ text, color = C.muted, bg = C.s2 }: { text: string; color?: string; bg?: string }) => (
  <View style={{ borderRadius: 9, paddingHorizontal: 8, height: 24, justifyContent: 'center', backgroundColor: bg }}>
    <Txt v="small" color={color} style={{ ...FONT.bold, fontSize: 13, letterSpacing: 0.3, fontVariant: ['tabular-nums'] }}>{text}</Txt>
  </View>
);

/** A squad call: the trade in big type, the clock, and the back / fade tug of war. */
export function TradeCard({ sym, side, lev = 1, sizePct, notional, proposer, proposerKey, proposerName, yes, no, left, children }: {
  sym: string; side: number; lev?: number; sizePct: number; notional: number; proposer?: Profile; proposerKey?: string; proposerName: string;
  /** Fractions of all chest shares. */ yes: number; no: number; left: number; children?: ReactNode;
}) {
  const up = side === 1;
  return (
    <Animated.View entering={FadeInDown.springify()} style={{ backgroundColor: C.s1, borderRadius: 28, padding: 18, marginBottom: 12 }}>
      <Row style={{ gap: 14 }}>
        <CoinToken sym={sym} size={64} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ ...FONT.bold, fontSize: 28, letterSpacing: -1, color: up ? C.up : C.down }} numberOfLines={1} adjustsFontSizeToFit>{up ? '▲' : '▼'} {sym} {lev}×</Text>
          <Txt v="small" lines={1} style={{ fontVariant: ['tabular-nums'] }}>{fmtUsd(notional)} · {sizePct}% of the chest</Txt>
        </View>
        <Text style={{ ...FONT.bold, fontSize: 26, letterSpacing: -0.9, color: left > 0 ? C.ink : C.muted, fontVariant: ['tabular-nums'] }}>{left > 0 ? fmtLeft(left) : 'Over'}</Text>
      </Row>
      <Row style={{ gap: 8, marginTop: 14 }}>
        <ProfileAvatar p={proposer} wallet={proposerKey} size={28} />
        <Txt v="small" lines={1} style={{ flex: 1 }}>{proposerName}’s call</Txt>
        <Txt v="label" color={C.up} style={{ fontVariant: ['tabular-nums'] }}>{Math.round(yes * 100)}%</Txt>
        <Txt v="label" color={C.down} style={{ fontVariant: ['tabular-nums'] }}>{Math.round(no * 100)}%</Txt>
      </Row>
      <View accessibilityLabel={`${Math.round(yes * 100)}% back it, ${Math.round(no * 100)}% fade it`} style={{ marginTop: 10 }}><VoteBar yes={yes} no={no} /></View>
      {children ? <View style={{ marginTop: 14, gap: 10 }}>{children}</View> : null}
    </Animated.View>
  );
}

/** A trade the squad is in (or was). */
export function PositionCard({ sym, side, lev = 1, notional, entry, now, open, pnl, action }: {
  sym: string; side: number; lev?: number; notional: number; entry: number; now: number | null; open: boolean; /** USD */ pnl: number; action?: ReactNode;
}) {
  const up = side === 1;
  // a war trade has no entry until the crank prices it from the next push (round 5): pending, with no P&L yet
  const pending = open && entry <= 0;
  return (
    <View>
      <Row style={{ gap: 12, minHeight: 72, opacity: open ? 1 : 0.7 }}>
        <CoinToken sym={sym} size={48} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt v="label" lines={1}>{up ? 'Long' : 'Short'} {sym} {lev}×</Txt>
          <Txt v="small" lines={1} style={{ fontVariant: ['tabular-nums'] }}>{pending ? 'Fills at the next price' : `${fmtUsd(entry)} → ${now !== null ? fmtUsd(now) : '…'}`}</Txt>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={{ ...FONT.bold, fontSize: 20, letterSpacing: -0.6, color: pending ? C.muted : tone(pnl), fontVariant: ['tabular-nums'] }}>{pending ? '…' : fmtSigned(pnl)}</Text>
          <Txt v="small">{open ? fmtUsd(notional) : 'Closed'}</Txt>
        </View>
      </Row>
      {action ? <View style={{ marginBottom: 10 }}>{action}</View> : null}
    </View>
  );
}

/** Squad vs squad, face to face: two crests, their names and their scores. */
export function SquadVersus({ us, them, usName, themName, usScore, themScore }: {
  us: number | null; them: number | null; usName: string; themName: string; usScore?: string; themScore?: string;
}) {
  const side = (crest: number | null, name: string, score?: string, delay = 0) => (
    <Animated.View entering={FadeInDown.delay(delay).springify()} style={{ flex: 1, minWidth: 0, alignItems: 'center' }}>
      {crest === null ? <View style={{ width: 104, height: 104, borderRadius: 28, backgroundColor: C.s2, alignItems: 'center', justifyContent: 'center' }}><Text style={{ ...FONT.bold, fontSize: 48, color: C.muted }}>?</Text></View>
        : <Image source={crestSrc(crest)} style={{ width: 104, height: 104, borderRadius: 28 }} contentFit="cover" />}
      <Txt v="label" lines={1} style={{ marginTop: 10, maxWidth: '100%' }}>{name}</Txt>
      {score ? <Text style={{ ...FONT.bold, fontSize: 30, letterSpacing: -1.2, color: score.startsWith('−') ? C.down : score.startsWith('+') ? C.up : C.ink, fontVariant: ['tabular-nums'] }}>{score}</Text> : null}
    </Animated.View>
  );
  return (
    <Row style={{ alignItems: 'flex-start', gap: 6 }}>
      {side(us, usName, usScore)}
      <Image source={ART.vs} accessibilityLabel="versus" style={{ width: 60, height: 60, marginTop: 22 }} contentFit="contain" />
      {side(them, themName, themScore, 120)}
    </Row>
  );
}

/** Members as a swipeable avatar row: crown on the captain, "You" under your own. */
export function MemberRow({ members }: { members: { key: string; p?: Profile; name: string; captain: boolean; me: boolean }[] }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 14, paddingRight: 4, paddingTop: 10 }}>
      {members.map((m) => (
        <View key={m.key} style={{ width: 76, alignItems: 'center' }}>
          <ProfileAvatar p={m.p} size={68} />
          {m.captain ? <Image source={ART.crown} accessibilityLabel="Captain" style={{ position: 'absolute', top: -14, width: 28, height: 28 }} contentFit="contain" /> : null}
          <Txt v="small" lines={1} color={m.me ? C.brandSoft : C.ink} style={{ ...FONT.semi, marginTop: 6, maxWidth: 76 }}>{m.me ? 'You' : m.name}</Txt>
        </View>
      ))}
    </ScrollView>
  );
}

/** A coin to trade, in the propose drawer. */
export function CoinTile({ sym, price, on, onPress }: { sym: string; price: number | null; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={coinName(sym)} style={({ pressed }) => ({ flex: 1, minWidth: 0, alignItems: 'center', opacity: on ? 1 : 0.4, transform: [{ scale: pressed ? 0.95 : 1 }] })}>
      <CoinToken sym={sym} size={72} />
      <Txt v="label" lines={1} style={{ marginTop: 8, fontVariant: ['tabular-nums'] }}>{price ? fmtUsd(price) : '…'}</Txt>
    </Pressable>
  );
}

/** Long / Short choice in the propose drawer. */
export function DirPick({ dir, onChange }: { dir: 1 | 2; onChange: (d: 1 | 2) => void }) {
  const b = (d: 1 | 2, label: string, color: string, ink: string) => {
    const on = dir === d;
    return (
      <Pressable onPress={() => onChange(d)} accessibilityRole="radio" accessibilityState={{ checked: on }} style={({ pressed }) => ({ flex: 1, height: 76, borderRadius: 24, backgroundColor: on ? color : '#1F1F26', alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.96 : 1 }] })}>
        <Text style={{ ...FONT.bold, fontSize: 22, letterSpacing: -0.6, color: on ? ink : C.ink }}>{label}</Text>
      </Pressable>
    );
  };
  return <Row style={{ gap: 10 }}>{b(1, '▲ Long', C.up, '#04120A')}{b(2, '▼ Short', C.down, '#1F0402')}</Row>;
}

/** Choices in a row (size of the chest, war length): a flat track, the picked one white. */
export function Pills<K extends string>({ items, value, onChange }: { items: { key: K; label: string }[]; value: K; onChange: (k: K) => void }) {
  return <Segs items={items.map((i) => i.key)} value={value} onChange={onChange} label={(k) => items.find((i) => i.key === k)?.label ?? k} />;
}

/** The big call-to-action used in the drawers. */
export function BigGo({ title, onPress, disabled, color = C.brand, fg = C.onBrand }: { title: string; onPress: () => void; disabled?: boolean; color?: string; fg?: string }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" style={({ pressed }) => ({ height: 60, borderRadius: 20, backgroundColor: color, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.45 : 1, transform: [{ scale: pressed ? 0.97 : 1 }] })}>
      <Text style={{ ...FONT.bold, fontSize: 19, letterSpacing: -0.35, color: fg, paddingHorizontal: 16 }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{title}</Text>
    </Pressable>
  );
}

/** A rival squad in the challenge drawer. */
export function RivalRow({ crest, name, line, on, onPress }: { crest: number; name: string; line: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ checked: on }} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 72, paddingHorizontal: 10, borderRadius: 22, backgroundColor: on ? '#26262E' : 'transparent', opacity: pressed ? 0.7 : 1 })}>
      <Image source={crestSrc(crest)} style={{ width: 52, height: 52, borderRadius: 15 }} contentFit="cover" />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt v="label" lines={1}>{name}</Txt>
        <Txt v="small" lines={1}>{line}</Txt>
      </View>
      <View style={{ width: 28, height: 28, borderRadius: 14, borderWidth: on ? 9 : 2, borderColor: on ? C.brand : '#3A3A44' }} />
    </Pressable>
  );
}

/** A finished war, one line. */
export function PastWar({ result, rival, us, them }: { result: 'won' | 'lost' | 'tied'; rival: string; us: string; them: string }) {
  return (
    <Row style={{ gap: 10, minHeight: 56 }}>
      <Txt v="label" lines={1} style={{ flex: 1 }}>{result === 'won' ? 'Beat' : result === 'lost' ? 'Lost to' : 'Tied with'} {rival}</Txt>
      <Txt v="label" color={result === 'won' ? C.up : result === 'lost' ? C.down : C.muted} style={{ fontVariant: ['tabular-nums'] }}>{us}</Txt>
      <Txt v="small" style={{ fontVariant: ['tabular-nums'] }}>{them}</Txt>
    </Row>
  );
}
