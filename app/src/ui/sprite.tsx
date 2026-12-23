// Clashy's clay sprite animations: the mascot (bo) and the rival LASER, cut from ChatGPT sheets by
// scripts/make-sprites.py into one row of frames per animation (assets/sprites/<name>.webp, frame data in sprites.json).
// <Sprite> steps through the frames; every animation of a character shares one scale and one feet line, so switching
// between them (idle -> punch -> win) never makes the character jump or change size. Works on web and on phones.
// Reduced motion shows one still frame: the first of a loop, the last of a one-shot.
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, View, type StyleProp, type ViewStyle } from 'react-native';
import META from '../../assets/sprites/sprites.json';

export const SPRITES = {
  'bo-idle': require('../../assets/sprites/bo-idle.webp'),
  'bo-punch': require('../../assets/sprites/bo-punch.webp'),
  'bo-hit': require('../../assets/sprites/bo-hit.webp'),
  'bo-ko': require('../../assets/sprites/bo-ko.webp'),
  'bo-win': require('../../assets/sprites/bo-win.webp'),
  'bo-lose': require('../../assets/sprites/bo-lose.webp'),
  'laser-idle': require('../../assets/sprites/laser-idle.webp'),
  'laser-attack': require('../../assets/sprites/laser-attack.webp'),
  'laser-hit': require('../../assets/sprites/laser-hit.webp'),
  'laser-ko': require('../../assets/sprites/laser-ko.webp'),
  'laser-win': require('../../assets/sprites/laser-win.webp'),
  'laser-lose': require('../../assets/sprites/laser-lose.webp'),
  // game moments (Nov 26)
  'bo-think': require('../../assets/sprites/bo-think.webp'),
  'bo-long': require('../../assets/sprites/bo-long.webp'),
  'bo-short': require('../../assets/sprites/bo-short.webp'),
  'bo-rocket': require('../../assets/sprites/bo-rocket.webp'),
  'bo-cashout': require('../../assets/sprites/bo-cashout.webp'),
  'bo-flip': require('../../assets/sprites/bo-flip.webp'),
  'bo-dice': require('../../assets/sprites/bo-dice.webp'),
  'bo-streak': require('../../assets/sprites/bo-streak.webp'),
  'bo-oops': require('../../assets/sprites/bo-oops.webp'),
  'bo-shrug': require('../../assets/sprites/bo-shrug.webp'),
  'bo-trophy': require('../../assets/sprites/bo-trophy.webp'),
  'bo-wave': require('../../assets/sprites/bo-wave.webp'),
  'laser-faceoff': require('../../assets/sprites/laser-faceoff.webp'),
  'laser-bored': require('../../assets/sprites/laser-bored.webp'),
  'laser-panic': require('../../assets/sprites/laser-panic.webp'),
  'laser-taunt': require('../../assets/sprites/laser-taunt.webp'),
  'laser-melt': require('../../assets/sprites/laser-melt.webp'),
  'laser-rage': require('../../assets/sprites/laser-rage.webp'),
};
export type SpriteName = keyof typeof SPRITES;
type Meta = { frames: number; size: number; fps: number; mode: 'loop' | 'pingpong' | 'once'; head: number };
export const spriteMeta = META as Record<SpriteName, Meta>;
/** Top of the character over the whole animation, in `size`s above the box's bottom edge (for a name plate). */
export const headOf = (name: SpriteName) => spriteMeta[name].head;
/** Each character's idle stance frame size: its other animations are bigger frames at the same scale. */
const baseOf = (name: SpriteName) => spriteMeta[`${name.split('-')[0]}-idle` as SpriteName].size;

function order(m: Meta): number[] {
  const f = [...Array(m.frames).keys()];
  return m.mode === 'pingpong' ? [...f, ...f.slice(1, -1).reverse()] : f;
}

function useStill() {
  const [still, setStill] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((r) => alive && setStill(r)).catch(() => {});
    return () => { alive = false; };
  }, []);
  return still;
}

/** Steps through one animation from `from`, again whenever `run` changes. A one-shot stops on its last frame and says so. */
function useFrames(name: SpriteName, run: string, from: number, onDone?: () => void) {
  const m = spriteMeta[name], still = useStill(), key = `${name}|${run}`;
  const [at, setAt] = useState({ key, i: from });
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  useEffect(() => {
    const n = order(m).length;
    if (still) { if (m.mode === 'once') done.current?.(); return; }
    let k = from;
    const h = setInterval(() => {
      k += 1;
      if (m.mode === 'once' && k >= n) { clearInterval(h); done.current?.(); return; }
      setAt({ key, i: k % n });
    }, 1000 / m.fps);
    return () => clearInterval(h);
  }, [key, still]); // eslint-disable-line react-hooks/exhaustive-deps
  const seq = order(m), i = still ? (m.mode === 'once' ? seq.length - 1 : 0) : at.key === key ? at.i : from;
  return seq[Math.min(i, seq.length - 1)]!;
}

/** One animation's strip of frames, showing one of them, standing on the box's bottom edge. */
function Strip({ name, size, frame, flip = false, hidden = false, onReady }: { name: SpriteName; size: number; frame: number; flip?: boolean; hidden?: boolean; onReady?: () => void }) {
  const m = spriteMeta[name], d = (size * m.size) / baseOf(name);           // this animation's frame on screen
  return (
    <View style={{ position: 'absolute', width: d, height: d, left: (size - d) / 2, bottom: 0, overflow: 'hidden', opacity: hidden ? 0 : 1, transform: flip ? [{ scaleX: -1 }] : undefined }}>
      <Image source={SPRITES[name]} onLoad={onReady} onError={onReady} style={{ width: d * m.frames, height: d, transform: [{ translateX: -frame * d }] }} contentFit="fill" cachePolicy="memory" />
    </View>
  );
}

/**
 * Plays one sprite animation. `size` is the on-screen size of a standing frame; the character stands on the bottom
 * edge of that box, centred. A one-shot animation (punch, hit, ko, lose) holds its last frame and calls onDone.
 * Changing `name` restarts the new animation from its first frame.
 */
export function Sprite({ name, size = 120, flip = false, onDone, style }: { name: SpriteName; size?: number; flip?: boolean; onDone?: () => void; style?: StyleProp<ViewStyle> }) {
  const frame = useFrames(name, '', 0, onDone);
  return <View pointerEvents="none" style={[{ width: size, height: size, overflow: 'visible' }, style]}><Strip name={name} size={size} frame={frame} flip={flip} /></View>;
}

/** Every pose a round can call for, loaded ahead so a blow is on screen the moment it lands. */
export const POSES = {
  bo: ['bo-idle', 'bo-punch', 'bo-hit', 'bo-win', 'bo-lose', 'bo-ko'],
  laser: ['laser-idle', 'laser-attack', 'laser-hit', 'laser-taunt', 'laser-panic', 'laser-rage', 'laser-win', 'laser-lose', 'laser-ko', 'laser-melt'],
} as const satisfies Record<string, readonly SpriteName[]>;
/**
 * A fighter who changes pose in the middle of a round. A new pose's picture takes a few frames to load; until it is there the
 * old one stays, so nobody blinks out as the blow lands. Poses stay loaded, and `live` loads the whole set ahead. `run`
 * replays the same pose; `from` is its first frame (a blow opens on the punch, not the wind-up).
 */
export function Fighter({ name, run = '', from = 0, size, live = false, onDone }: { name: SpriteName; run?: string; from?: number; size: number; live?: boolean; onDone?: () => void }) {
  const [act, setAct] = useState({ name, run, from });
  const [ready, setReady] = useState<SpriteName[]>([]);
  const [kept, setKept] = useState<SpriteName[]>([name]);
  const ahead = live ? POSES[name.startsWith('bo-') ? 'bo' : 'laser'] : null;
  const need = [name, ...(ahead ?? [])].filter((n) => !kept.includes(n));
  if (need.length) setKept([...kept, ...need]);
  if ((act.name !== name || act.run !== run) && (ready.includes(name) || !ready.includes(act.name))) setAct({ name, run, from });
  const now = act.name === name && act.run === run;
  const frame = useFrames(act.name, act.run, act.from, () => { if (now) onDone?.(); });
  return (
    <View pointerEvents="none" style={{ width: size, height: size, overflow: 'visible' }}>
      {kept.map((n) => <Strip key={n} name={n} size={size} frame={n === act.name ? frame : 0} hidden={n !== act.name} onReady={() => setReady((r) => (r.includes(n) ? r : [...r, n]))} />)}
    </View>
  );
}
