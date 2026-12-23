// The fight's sound on a phone: expo-audio players made once and rewound for each blow (two each for the ones that can
// overlap). It mixes with the player's own music and respects the silent switch.
//
// One set of players serves every screen. Android allows an app 100 of them and only `release()` gives one back (`remove()`
// just forgets it), so a set per game screen left the app silent after a few games.
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { MUSIC_VOL, SOUNDS, type Sfx, type Sound } from './sounds';

const TWICE: readonly Sound[] = ['punch1', 'punch2', 'punch3', 'hurt', 'combo'];
/** The set is kept this long after the last screen closes: the next game usually opens within seconds. */
const KEEP_MS = 30_000;
const pool = new Map<Sound, AudioPlayer[]>(), turn = new Map<Sound, number>();
let screens = 0, later: ReturnType<typeof setTimeout> | undefined;

const quietly = (f: () => void) => { try { f(); } catch (e) { console.warn(`fight sound: ${e instanceof Error ? e.message : e}`); } };
const each = (f: (p: AudioPlayer) => void) => { for (const ps of pool.values()) for (const p of ps) quietly(() => f(p)); };
function open() {
  screens++; clearTimeout(later);
  if (pool.size) return;
  setAudioModeAsync({ playsInSilentMode: false, interruptionMode: 'mixWithOthers' }).catch(() => {});
  for (const s of Object.keys(SOUNDS) as Sound[]) quietly(() => pool.set(s, Array.from({ length: TWICE.includes(s) ? 2 : 1 }, () => { const p = createAudioPlayer(SOUNDS[s]); p.shouldCorrectPitch = false; return p; })));
}
function shut() {
  if (--screens > 0) return;
  later = setTimeout(() => { each((p) => { p.pause(); p.remove(); p.release(); }); pool.clear(); }, KEEP_MS);
}

export function makeSfx(startMuted: boolean): Sfx {
  let muted = startMuted, on = false, wanted: number | null = null;
  const beat = () => { const p = pool.get('beat')?.[0]; if (!p) return; if (wanted === null || muted) { p.pause(); return; } p.loop = true; p.volume = MUSIC_VOL; p.setPlaybackRate(wanted); p.play(); };
  return {
    unlock() { if (on) return; on = true; open(); quietly(beat); },
    play(s, o = {}) {
      if (muted || !on) return;
      const ps = pool.get(s); if (!ps) return;
      const i = (turn.get(s) ?? 0) % ps.length; turn.set(s, i + 1);
      const p = ps[i]!; quietly(() => { p.volume = o.vol ?? 1; p.setPlaybackRate(o.rate ?? 1); void p.seekTo(0).then(() => p.play(), () => {}); });
    },
    stop(s) { for (const p of pool.get(s) ?? []) quietly(() => p.pause()); },
    music(rate) { wanted = rate; quietly(beat); },
    setMuted(m) { muted = m; if (on) quietly(beat); if (m) each((p) => p.pause()); },
    close() { if (!on) return; on = false; wanted = null; quietly(beat); shut(); },
  };
}
