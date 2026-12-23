// The big pieces a Clashy screen is built from: a clay scene from edge to edge, one segmented control, and a bottom bar
// that keeps the one action under the thumb. The round and the result on the arena are here too, so a practice round,
// a real clash and a perps clash all look like the same fight.
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import type React from 'react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { SpriteName } from '@/ui/sprite';
import { ArenaStage, type Plate } from './arena-stage';
import { ClayLoop, type ClayName } from './clay';
import { useFight, type Fight } from './fight';
import { SoundBtn } from '@/fight/sound-btn';
import { useSfx } from '@/fight/use-sfx';
import { Row, Txt } from './kit';
import { useDeskColumn, useLayout } from './layout';
import { TourTarget } from '@/tour';
import { C, FONT, S, fmtUsd } from './tokens';

const num = { fontVariant: ['tabular-nums'] as 'tabular-nums'[] };

/** Desktop scenes stop growing here; past it they stay centred. */
const SCENE_MAX = 1120;
/** Runs a scene past the page's column and draws it at its measured width: to both edges of a phone, and on a desktop to
 *  the edges of the pane it is in (up to SCENE_MAX), fading out at the sides so the picture never ends in a hard cut. */
export function Wide({ style, children }: { style?: StyleProp<ViewStyle>; children: (w: number) => ReactNode }) {
  const { width } = useWindowDimensions();
  const { desk } = useLayout();
  const el = useRef<React.ComponentRef<typeof View>>(null);
  const [box, setBox] = useState<{ w: number; dx: number }>({ w: desk ? 0 : width, dx: 0 });
  const measure = (own: number) => {
    if (!desk) { setBox({ w: Math.round(own), dx: 0 }); return; }
    const node = el.current as unknown as HTMLElement | null;
    let pane = node?.parentElement ?? null;
    while (pane && !/(auto|scroll)/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
    if (!node || !pane) { setBox({ w: Math.round(own), dx: 0 }); return; }
    const w = Math.max(own, Math.min(SCENE_MAX, pane.clientWidth));
    setBox({ w: Math.round(w), dx: Math.round((own - w) / 2) });
  };
  useEffect(() => { const own = (el.current as unknown as HTMLElement | null)?.offsetWidth; if (desk && own) measure(own); }, [width, desk]); // eslint-disable-line react-hooks/exhaustive-deps
  const fade = Math.round(box.w * 0.13);
  return (
    <View ref={el} onLayout={(e) => measure(e.nativeEvent.layout.width)} style={[desk ? null : { marginHorizontal: -S.gutter }, style]}>
      {box.w > 0 ? (
        <View style={{ width: box.w, marginLeft: box.dx }}>
          {children(box.w)}
          {/* each fade is solid black before it reaches the picture's edge and runs past it, or a hairline of picture shows there */}
          {desk ? <LinearGradient colors={['#000', 'rgba(0,0,0,0)']} locations={[0.04, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: 'absolute', left: -2, top: -2, bottom: -2, width: fade + 2 }} pointerEvents="none" /> : null}
          {desk ? <LinearGradient colors={['rgba(0,0,0,0)', '#000']} locations={[0, 0.96]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: 'absolute', right: -2, top: -2, bottom: -2, width: fade + 2 }} pointerEvents="none" /> : null}
        </View>
      ) : null}
    </View>
  );
}
/** How tall a scene is when `rest` px of the window go to everything else on the screen. */
export function useSceneH(rest: number, most = 600) {
  const { height } = useWindowDimensions();
  const { desk } = useLayout();
  return Math.min(most, Math.max(desk ? 400 : 290, height - rest));
}

/** A flat bright card: one clay object and a name (the games, the modes). */
export function Poster({ title, art, node, bg, fg = '#150A1E', w, h, chip, onPress, label, size = 0.74 }: { title: string; art?: number; node?: ReactNode; bg: string; fg?: string; w: number; h?: number; chip?: string; onPress: () => void; label?: string; /** The art's share of the card's width. */ size?: number }) {
  const H = h ?? Math.round(w * 1.12), S_ = Math.min(w * size, H - 62);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label ?? (chip ? `${title}, ${chip}` : title)}
      style={({ pressed }) => ({ width: w, height: H, borderRadius: 28, overflow: 'hidden', backgroundColor: bg, transform: [{ scale: pressed ? 0.97 : 1 }] })}>
      <View style={{ position: 'absolute', top: 10, left: 0, right: 0, height: H - 66, alignItems: 'center', justifyContent: 'center' }} pointerEvents="none">
        {node ?? <Image source={art} style={{ width: S_, height: S_ }} contentFit="contain" />}
      </View>
      <View style={{ position: 'absolute', left: 16, right: 14, bottom: 14 }}>
        <Text numberOfLines={1} adjustsFontSizeToFit style={{ ...FONT.bold, fontSize: w > 200 ? 25 : w < 150 ? 18 : 21, letterSpacing: -0.8, color: fg }}>{title}</Text>
        {chip ? <Text numberOfLines={1} style={{ ...FONT.semi, fontSize: 14, letterSpacing: -0.15, color: fg, opacity: 0.78 }}>{chip}</Text> : null}
      </View>
    </Pressable>
  );
}
/** Lays cards out in equal columns with a 10 px gap; `fill` widens the last card over any empty places beside it. */
export function Grid<T>({ items, cols, gap = 10, fill, children }: { items: readonly T[]; cols: number; gap?: number; fill?: boolean; children: (x: T, w: number, col: number) => ReactNode }) {
  const [w, setW] = useState(0);
  const cw = Math.floor((w - gap * (cols - 1)) / cols);
  const spare = fill ? (cols - (items.length % cols)) % cols : 0;
  return <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>{w > 0 ? items.map((x, i) => children(x, i === items.length - 1 ? cw + spare * (cw + gap) : cw, cw)) : null}</View>;
}

/** A clay scene that fills the width and runs out into black under it. */
export function Scene({ loop, art, h, children, focus, soft }: { loop?: ClayName; art?: number; h: number; children?: ReactNode; /** Where the picture is anchored when cropped. */ focus?: 'top' | 'center' | 'bottom'; /** Fade the picture's own cut edges: the share of the width, from each side. */ soft?: number }) {
  return (
    <Wide>
      {(w) => (
        <View style={{ width: w, height: h, overflow: 'hidden', backgroundColor: '#000' }}>
          {loop ? <ClayLoop name={loop} width={w} height={h} cover /> : art ? <Image source={art} style={{ width: w, height: h }} contentFit="cover" contentPosition={focus ?? 'center'} /> : null}
          {soft ? <LinearGradient colors={['#000', '#000', 'rgba(0,0,0,0)']} locations={[0, 0.5, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: w * soft }} pointerEvents="none" /> : null}
          {soft ? <LinearGradient colors={['rgba(0,0,0,0)', '#000', '#000']} locations={[0, 0.5, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: w * soft }} pointerEvents="none" /> : null}
          <LinearGradient colors={['rgba(0,0,0,0)', '#000']} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: h * 0.28 }} pointerEvents="none" />
          {children}
        </View>
      )}
    </Wide>
  );
}

/** The big line of a screen. */
export const Big = ({ children, size, color = C.ink, center, style }: { children: ReactNode; size?: number; color?: string; center?: boolean; style?: object }) => {
  const { desk } = useLayout();
  const fs = size ?? (desk ? 60 : 42);
  return <Text style={{ ...FONT.bold, fontSize: fs, lineHeight: fs * 1.04, letterSpacing: -fs * 0.04, color, ...(center ? { textAlign: 'center' as const } : {}), ...style }}>{children}</Text>;
};

/** One row of choices: a flat track, the picked one white. */
export function Segs<T extends string | number>({ items, value, onChange, label, h = 52, off, name }: { items: readonly T[]; value: T; onChange: (v: T) => void; label: (v: T) => ReactNode; h?: number; off?: (v: T) => boolean; /** What is being picked, for screen readers. */ name?: string }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={name} style={{ flexDirection: 'row', backgroundColor: '#141418', borderRadius: h / 2, padding: 4, gap: 2 }}>
      {items.map((x) => {
        const on = x === value, no = off?.(x) ?? false, l = label(x);
        return (
          <Pressable key={String(x)} disabled={no} onPress={() => { Haptics.selectionAsync(); onChange(x); }} accessibilityRole="radio" accessibilityState={{ checked: on, disabled: no }}
            style={({ pressed }) => ({ flex: 1, height: h - 8, borderRadius: (h - 8) / 2, backgroundColor: on ? C.ink : 'transparent', alignItems: 'center', justifyContent: 'center', opacity: no ? 0.35 : 1, transform: [{ scale: pressed ? 0.95 : 1 }] })}>
            {typeof l === 'string' ? <Text numberOfLines={1} style={{ ...FONT.semi, fontSize: 16, letterSpacing: -0.2, color: on ? '#000' : C.ink }}>{l}</Text> : l}
          </Pressable>
        );
      })}
    </View>
  );
}

/** The one action of a screen, kept at the bottom of the window on a phone and in the page on a desktop.
 *  Give the scroll view `dockSpace` of bottom padding so nothing hides under it. */
export const dockSpace = 116;
export function Dock({ children, max = 720 }: { children: ReactNode; max?: number }) {
  const insets = useSafeAreaInsets();
  const col = useDeskColumn(max);
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
      <LinearGradient colors={['rgba(0,0,0,0)', '#000']} style={{ height: 28 }} pointerEvents="none" />
      <View style={{ backgroundColor: '#000', paddingBottom: Math.max(insets.bottom, 14), paddingTop: 2 }}>
        <View style={[col, { paddingHorizontal: S.gutter }]}>{children}</View>
      </View>
    </View>
  );
}

/** A big flat button. */
export function BigBtn({ title, onPress, bg = C.brand, fg = C.onBrand, h = 60, disabled, flex = true, hint }: { title: string; onPress: () => void; bg?: string; fg?: string; h?: number; disabled?: boolean; flex?: boolean; hint?: string }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={hint ? `${title}, ${hint}` : title}
      style={({ pressed }) => ({ ...(flex ? { flex: 1 } : {}), height: h, borderRadius: 20, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, opacity: disabled ? 0.45 : 1, transform: [{ scale: pressed ? 0.97 : 1 }] })}>
      <Text numberOfLines={1} style={{ ...FONT.bold, fontSize: h >= 56 ? 19 : 17, letterSpacing: -0.35, color: fg, ...num }}>{title}</Text>
    </Pressable>
  );
}

/** Small scores keep three decimals: a 60-second clash moves hundredths of a percent. */
export const fmtScorePct = (p: number) => `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p).toFixed(Math.abs(p) < 10 ? 3 : 2)}%`;
const tone = (p: number) => (p > 0 ? C.up : p < 0 ? C.down : C.ink);
const clock = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : `${Math.ceil(s)}`);

export type SideInfo = { name: string; /** 1 = up or long, 2 = down or short. */ call: number; lev?: number; score: number; out?: boolean; /** One quiet line under the score. */ note?: string };
const callText = (s: SideInfo) => (s.lev && s.lev > 1 ? `${s.call === 2 ? 'Short' : 'Long'} ${s.lev}×` : s.call === 2 ? '▼ Lower' : '▲ Higher');

/** What a round sounds and feels like: the blows, the last five seconds, the bell. The scores are the chain's; this only plays them. */
function useRoundSound(f: { meKey: string; me: SpriteName; big: number }, over: boolean, left: number | null, you: SideInfo, them: SideInfo) {
  const sfx = useSfx(true), n = useRef(0), live = useRef(!over);
  useEffect(() => {
    if (f.me !== 'bo-punch' && f.me !== 'bo-hit') return;
    if (f.me === 'bo-punch') sfx.current?.play((['punch1', 'punch2', 'punch3'] as const)[n.current++ % 3]!, { vol: 0.45 + 0.45 * f.big });
    else sfx.current?.play('burn', { vol: 0.35 + 0.4 * f.big });
    void Haptics.impactAsync(f.big > 0.6 ? Haptics.ImpactFeedbackStyle.Heavy : Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, [f.meKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const secs = left === null || over ? 0 : Math.ceil(left);
  useEffect(() => { if (secs >= 1 && secs <= 5) sfx.current?.play('count', { vol: 0.5, rate: 1.2 }); }, [secs, sfx]);
  useEffect(() => {
    if (!over) { live.current = true; return; }
    if (!live.current) return;                       // opened after the bell: nothing just happened
    live.current = false;
    sfx.current?.play(you.out || them.out ? 'ko' : 'bell');
    const won = them.out && !you.out ? true : you.out && !them.out ? false : you.score === them.score ? null : you.score > them.score;
    if (won === null) return;
    const h = setTimeout(() => sfx.current?.play(won ? 'win' : 'lose', { vol: 0.8 }), 700);
    return () => clearTimeout(h);
  }, [over]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** A live round: the clock, the price line, the fighters acting out the score, and who is ahead. */
export function RoundStage({ you, them, line, entry, price, sym, left, over }: { you: SideInfo; them: SideInfo; line: number[]; entry: number; price: number | null; sym: string; left: number | null; over: boolean }) {
  const h = useSceneH(322);
  const { desk } = useLayout();
  const acting: Fight = { myPnl: you.score, theirPnl: them.score, over, myKo: you.out, theirKo: them.out };
  const f = useFight(acting);
  useRoundSound(f, over, left, you, them);
  const big = desk ? 128 : 96;
  const move = price && entry ? ((price - entry) / entry) * 100 : 0;
  const lead = Math.max(-1, Math.min(1, (you.score - them.score) * 40));
  const side = (s: SideInfo, right?: boolean) => (
    <View style={{ flex: 1, minWidth: 0, alignItems: right ? 'flex-end' : 'flex-start' }}>
      <Text numberOfLines={1} adjustsFontSizeToFit style={{ ...FONT.bold, fontSize: desk ? 44 : 34, letterSpacing: -1.4, color: s.out ? C.down : tone(s.score), ...num }}>{s.out ? 'Liquidated' : fmtScorePct(s.score)}</Text>
      {s.note ? <Text numberOfLines={1} style={{ ...FONT.regular, fontSize: 14, color: C.muted, ...num }}>{s.note}</Text> : null}
    </View>
  );
  return (
    <View>
      <Wide>
        {(w) => (
          <ArenaStage w={w} h={h} sky={desk ? 186 : 146} line={line} entry={entry}
            me={f.me} them={f.them} big={f.big} meKey={f.meKey} themKey={f.themKey} onMeDone={f.onMeDone}
            mePlate={{ text: you.name, chip: callText(you) }} themPlate={{ text: them.name, chip: callText(them) }}>
            <View style={{ position: 'absolute', top: 6, right: S.gutter, zIndex: 1 }}><SoundBtn /></View>
            <View style={{ position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center' }}>
              <Text accessibilityLabel={left === null ? 'Settling' : `${Math.ceil(left)} seconds left`} style={{ ...FONT.bold, fontSize: over ? big * 0.6 : big, lineHeight: big * 1.06, letterSpacing: -big * 0.05, color: C.ink, ...num }}>{over ? 'Bell!' : left === null ? '…' : clock(left)}</Text>
              <Text style={{ ...FONT.semi, fontSize: desk ? 21 : 18, letterSpacing: -0.35, color: C.ink, ...num }}>
                {sym} {price ? fmtUsd(price) : '…'} <Text style={{ color: tone(move) }}>{fmtScorePct(move)}</Text>
              </Text>
            </View>
          </ArenaStage>
        )}
      </Wide>
      <View accessibilityLabel={lead === 0 ? 'Level' : lead > 0 ? 'You are ahead' : `${them.name} is ahead`} style={{ height: 14, borderRadius: 7, backgroundColor: C.opp, overflow: 'hidden', marginTop: 14 }}>
        <View style={{ width: `${50 + lead * 45}%`, height: 14, backgroundColor: '#5B6CFF' }} />
        <View style={{ position: 'absolute', left: '50%', marginLeft: -1.5, top: 0, bottom: 0, width: 3, backgroundColor: '#fff' }} />
      </View>
      <View style={{ flexDirection: 'row', gap: 12, marginTop: 8 }}>{side(you)}{side(them, true)}</View>
    </View>
  );
}

/** A finished round on the same arena: the amount where the clock was, one fighter up and one down. */
export function ResultStage({ title, amount, amountColor, end, line, entry, you, them, sub }: {
  title: string; amount?: string; amountColor?: string;
  end: 'won' | 'lost' | 'tie'; line?: number[]; entry?: number; you: Plate; them: Plate; sub?: string;
}) {
  const h = useSceneH(326);
  const { desk } = useLayout();
  const me: SpriteName = end === 'won' ? 'bo-win' : end === 'lost' ? 'bo-lose' : 'bo-shrug';
  const rival: SpriteName = end === 'won' ? 'laser-ko' : end === 'lost' ? 'laser-win' : 'laser-bored';
  const big = desk ? 96 : amount && amount.length > 11 ? 48 : 66;
  return (
    <Wide>
      {(w) => (
        <ArenaStage w={w} h={h} sky={desk ? 186 : 146} line={line ?? []} entry={entry} me={me} them={rival} mePlate={you} themPlate={them}>
          <Animated.View entering={ZoomIn.springify().damping(13)} style={{ position: 'absolute', top: 4, left: 12, right: 12, alignItems: 'center' }}>
            <Text style={{ ...FONT.semi, fontSize: desk ? 26 : 21, letterSpacing: -0.5, color: C.ink, textAlign: 'center' }}>{title}</Text>
            {amount ? <Text numberOfLines={1} adjustsFontSizeToFit style={{ ...FONT.bold, fontSize: big, lineHeight: big * 1.12, letterSpacing: -big * 0.045, color: amountColor ?? (end === 'won' ? C.up : end === 'lost' ? C.down : C.ink), ...num }}>{amount}</Text> : null}
            {sub ? <Text style={{ ...FONT.semi, fontSize: desk ? 18 : 16, letterSpacing: -0.25, color: C.ink, textAlign: 'center', ...num }}>{sub}</Text> : null}
          </Animated.View>
        </ArenaStage>
      )}
    </Wide>
  );
}

/** A page that needs a sign-in (or has nothing yet): the clay scene from edge to edge, one line, one button under the
 *  thumb. `reserve` is what the page itself takes above and below (header, tab bar). */
export function SignInStage({ loop, title, action = 'Sign in', onPress, reserve = 330, note, children, target }: { loop: ClayName; title: string; action?: string; onPress?: () => void; reserve?: number; note?: string; children?: ReactNode; target?: string }) {
  const { height } = useWindowDimensions();
  const { desk } = useLayout();
  const button = children ?? (onPress ? <Row><BigBtn title={action} onPress={onPress} /></Row> : null);
  return (
    <View style={{ alignItems: 'center' }}>
      <View style={{ alignSelf: 'stretch', marginHorizontal: desk ? 0 : -S.gutter }}>
        <Scene loop={loop} h={Math.max(240, Math.min(600, height - reserve))} soft={desk ? 0.16 : undefined} />
      </View>
      <Big center size={desk ? 60 : 46} style={{ marginTop: 10 }}>{title}</Big>
      {note ? <Txt v="body" color={C.muted} style={{ textAlign: 'center', marginTop: 6 }}>{note}</Txt> : null}
      <View style={{ alignSelf: 'stretch', maxWidth: 460, width: '100%', marginHorizontal: 'auto', marginTop: 20 }}>
        {target ? <TourTarget id={target}>{button}</TourTarget> : button}
      </View>
    </View>
  );
}
