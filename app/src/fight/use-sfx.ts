// Sound for a screen: made when it opens, let go when it closes, silent when the player says so. The switch is one for the
// whole app (the fight's speaker button, Settings) and stays on this device.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { makeSfx } from './sfx';
import type { Sfx } from './sounds';

const KEY = 'clashy:muted';
let muted = false, asked = false;
const ears = new Set<() => void>();
const tell = () => { for (const f of ears) f(); };
const hear = (f: () => void) => {
  ears.add(f);
  if (!asked) { asked = true; AsyncStorage.getItem(KEY).then((v) => { if (v === '1') { muted = true; tell(); } }, () => { /* storage blocked: sound stays on */ }); }
  return () => { ears.delete(f); };
};
export const useMuted = () => useSyncExternalStore(hear, () => muted, () => false);
export function setMuted(m: boolean) { muted = m; tell(); AsyncStorage.setItem(KEY, m ? '1' : '0').catch(() => { /* it holds until the app closes */ }); }

/** `now` starts loading the sounds at once: for a screen that opens after the player has already tapped something. */
export function useSfx(now: boolean) {
  const box = useRef<Sfx | null>(null), quiet = useMuted();
  useEffect(() => {
    const s = makeSfx(muted); box.current = s;
    const wake = () => s.unlock();
    if (now) wake();
    // browsers let sound start only from a tap, so any tap on the page will do
    if (Platform.OS === 'web') { window.addEventListener('pointerdown', wake); window.addEventListener('keydown', wake); }
    return () => { if (Platform.OS === 'web') { window.removeEventListener('pointerdown', wake); window.removeEventListener('keydown', wake); } box.current = null; s.close(); };
  }, [now]);
  useEffect(() => { box.current?.setMuted(quiet); }, [quiet]);
  return box;
}
