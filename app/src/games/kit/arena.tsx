// The arena over every game round (Dec 23): the same ring, fighters and blows as a real clash. The engine says how the round
// is going (./stage-store.ts); Bo lands a blow when you gain, LASER fires when you slip, and the result lands where the clock was.
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Text, View } from 'react-native';
import Animated, { FadeOut, ZoomIn } from 'react-native-reanimated';
import { ArenaStage } from '@/ui/arena-stage';
import { useFight } from '@/ui/fight';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLayout } from '@/ui/layout';
import { Dock, Wide, fmtScorePct, useSceneH } from '@/ui/stage';
import { C, FONT, S } from '@/ui/tokens';
import { tickerOf } from '../feed';
import type { GameApi, Outcome } from './api';
import { fmtPx } from './format';
import { usePlay } from './sound';
import type { DockStore, StageShow } from './stage-store';

const num = { fontVariant: ['tabular-nums'] as 'tabular-nums'[] };
const clock = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : `${Math.max(0, Math.ceil(s))}`);
/** One right or wrong answer weighs as much as the hardest swing of a price. */
export const ANSWER = 0.05;
/** At most this many points: a longer line isn't clearer at phone width. */
const POINTS = 70;

function skyLine(g: GameApi, s: StageShow): number[] {
  if (!s.sym) return [];
  const t = g.feed.since(s.sym, (s.from ?? Date.now()) - 90_000), m = g.feed.mark(s.sym), k = Math.max(1, Math.ceil(t.length / POINTS));
  const out = t.filter((_, i) => i % k === 0).map((x) => x.p);
  if (m) out.push(m.p);
  return out;
}

/** The sounds and the buzz of a round: the start, each blow, the last five seconds, the end. */
function useRoundNoise(f: { me: string; meKey: string; big: number }, left: number | null, out: Outcome | null, ko: boolean) {
  const play = usePlay(), n = useRef(0), secs = left === null || out ? 0 : Math.ceil(left);
  useEffect(() => { play('go', { vol: 0.7 }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (out || (f.me !== 'bo-punch' && f.me !== 'bo-hit')) return;
    if (f.me === 'bo-punch') play((['punch1', 'punch2', 'punch3'] as const)[n.current++ % 3]!, { vol: 0.45 + 0.45 * f.big });
    else play('burn', { vol: 0.35 + 0.4 * f.big });
    void Haptics.impactAsync(f.big > 0.6 ? Haptics.ImpactFeedbackStyle.Heavy : Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, [f.meKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (secs < 1 || secs > 5) return;
    play('count', { vol: 0.5, rate: 1.2 });
    void Haptics.impactAsync(secs <= 2 ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, [secs]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!out) return;
    play(out.big || ko ? 'ko' : 'bell');
    if (out.end === 'tie') return;
    const h = setTimeout(() => play(out.end === 'won' ? 'win' : 'lose', { vol: 0.8 }), 600);
    return () => clearTimeout(h);
  }, [out?.end]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** "Go!" for a moment as a round starts. */
function GoPop({ size }: { size: number }) {
  const [on, setOn] = useState(true);
  useEffect(() => { const h = setTimeout(() => setOn(false), 750); return () => clearTimeout(h); }, []);
  return on ? <Animated.Text entering={ZoomIn.springify().mass(1).damping(11).stiffness(240)} exiting={FadeOut.duration(140)} style={{ ...FONT.bold, fontSize: size, lineHeight: size * 1.1, letterSpacing: -size * 0.05, color: '#FFC94A', textAlign: 'center' }}>Go!</Animated.Text> : null;
}

export function GameArena({ g, out, room = 0 }: { g: GameApi; out: Outcome | null; /** The height the board and the bar leave free: a short board gets a bigger ring. */ room?: number }) {
  const s = useSyncExternalStore(g.stage.sub, g.stage.get, g.stage.get);
  const { desk } = useLayout(), pad = useSafeAreaInsets();
  const tall = useSceneH(desk ? 380 : 396), whole = useSceneH(desk ? 200 : 178 + pad.top + pad.bottom, desk ? 620 : 700), h = s.strip ? Math.max(desk ? 300 : 214, Math.min(room, desk ? 420 : 340)) : s.full ? whole : tall;
  const lead = (s.lead ?? 0) + ANSWER * ((s.good ?? 0) - (s.bad ?? 0));
  const ends = out?.end === 'won' ? 1 : out?.end === 'lost' ? -1 : 0;
  const f = useFight({ myPnl: out ? ends : lead, theirPnl: 0, over: !!out, myKo: !!s.ko && ends < 0, theirKo: !!(out?.big || s.beat) && ends > 0 });
  const left = s.left ?? null;
  useRoundNoise(f, left, out, !!(s.ko || s.beat));
  const hot = left !== null && left > 0 && left <= 5 && s.big === undefined;
  const main = s.big ?? (left === null ? '' : clock(left));
  const full = desk ? 112 : 88, size = s.strip ? (main.length > 6 ? 26 : main.length > 4 ? 34 : main.length > 3 ? 42 : 58) : main.length > 6 ? full * 0.66 : full;
  const m = s.sym ? g.feed.mark(s.sym) : undefined, mv = m && s.entry ? (m.p / s.entry - 1) * 100 : null;
  const tint = out?.end === 'won' ? C.up : out?.end === 'lost' ? C.down : C.ink, amount = desk ? 84 : s.strip ? 46 : 64;
  const share = Math.max(-1, Math.min(1, lead * 14)), solo = g.def.vs === 'solo';
  // LASER takes aim when things are about to go wrong
  const them = !out && s.danger && f.them !== 'laser-hit' && f.them !== 'laser-attack' ? 'laser-rage' as const : f.them;
  return (
    <View>
      <Wide>
        {(w) => (
          <ArenaStage w={w} h={h} live edge={s.strip && w < 600} sky={s.strip ? 40 : desk ? 176 : 142} line={skyLine(g, s)} entry={s.entry ?? undefined} big={f.big}
            me={f.me} them={them} meKey={f.meKey} themKey={`${f.themKey}-${them}`} onMeDone={f.onMeDone}
            mePlate={out ? undefined : { text: 'You', chip: s.you }} themPlate={out || (solo && !s.rival) ? undefined : { text: solo ? s.rival! : g.def.vs === 'bots' ? 'Bots' : 'Bot', chip: solo ? undefined : s.rival }}>
            {out ? (
              <Animated.View entering={ZoomIn.springify().mass(1).damping(12).stiffness(210)} style={{ position: 'absolute', top: s.strip ? 0 : 6, left: 12, right: 12, alignItems: 'center' }}>
                <Text accessibilityLiveRegion="polite" numberOfLines={1} adjustsFontSizeToFit style={{ ...FONT.bold, fontSize: amount, lineHeight: amount * 1.12, letterSpacing: -amount * 0.045, color: tint, ...num }}>{out.amount}</Text>
                {s.strip ? null : <Text style={{ ...FONT.semi, fontSize: desk ? 19 : 17, lineHeight: 22, letterSpacing: -0.25, color: C.ink, textAlign: 'center', ...num }}>{out.says}</Text>}
              </Animated.View>
            ) : (
              <View pointerEvents="none" style={{ position: 'absolute', top: s.strip ? 6 : 0, left: s.strip ? (desk ? '36%' : '34%') : 60, right: s.strip ? (desk ? '36%' : '30%') : 60, alignItems: 'center' }}>
                <Animated.Text key={hot ? `hot-${main}` : 'n'} entering={hot ? ZoomIn.springify().mass(1).damping(9).stiffness(260) : undefined} numberOfLines={1} accessibilityLabel={s.big ?? (left === null ? undefined : `${Math.ceil(left)} seconds left`)}
                  style={{ ...FONT.bold, fontSize: size, lineHeight: size * 1.08, letterSpacing: -size * 0.05, color: hot ? C.down : s.bigColor ?? C.ink, ...num }}>{main}</Animated.Text>
                {s.note !== undefined
                  ? <Text numberOfLines={s.strip ? 2 : 1} style={{ ...FONT.semi, fontSize: s.strip ? 14 : 18, letterSpacing: -0.25, color: s.noteColor ?? C.ink, textAlign: 'center', ...num }}>{s.note}</Text>
                  : s.sym && m ? <Text numberOfLines={1} style={{ ...FONT.semi, fontSize: s.strip ? 14 : 18, letterSpacing: -0.25, color: C.ink, ...num }}>{s.strip ? '' : `${tickerOf(s.sym)} ${fmtPx(m.p)} `}{mv === null ? null : <Text style={{ color: mv > 0 ? C.up : mv < 0 ? C.down : C.ink }}>{fmtScorePct(mv)}</Text>}</Text> : null}
              </View>
            )}
            {out ? null : <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: s.strip ? 86 : 118, alignItems: 'center' }}><GoPop size={s.strip ? 40 : 60} /></View>}
          </ArenaStage>
        )}
      </Wide>
      {out && s.strip ? <Text style={{ ...FONT.semi, fontSize: 17, lineHeight: 22, letterSpacing: -0.25, color: C.ink, textAlign: 'center', marginTop: 10, paddingHorizontal: S.gutter, ...num }}>{out.says}</Text> : null}
      {!out && s.lead !== undefined ? (
        <View accessibilityLabel={share === 0 ? 'Level' : share > 0 ? 'You are ahead' : 'You are behind'} style={{ height: 12, borderRadius: 6, backgroundColor: C.opp, overflow: 'hidden', marginTop: 12 }}>
          <View style={{ width: `${50 + share * 45}%`, height: 12, backgroundColor: '#5B6CFF' }} />
          <View style={{ position: 'absolute', left: '50%', marginLeft: -1.5, top: 0, bottom: 0, width: 3, backgroundColor: '#fff' }} />
        </View>
      ) : null}
    </View>
  );
}

/** The bar under the thumb, drawn by the game screen from what the engine put there. */
export function GameDock({ store, onHeight }: { store: DockStore; onHeight: (h: number) => void }) {
  const node = useSyncExternalStore(store.sub, store.get, store.get);
  useEffect(() => { if (!node) onHeight(0); }, [!node, onHeight]); // eslint-disable-line react-hooks/exhaustive-deps
  return node ? <Dock><View testID="game-bar" onLayout={(e) => onHeight(Math.ceil(e.nativeEvent.layout.height) + 44)} style={{ gap: 12 }}>{node}</View></Dock> : null;
}
