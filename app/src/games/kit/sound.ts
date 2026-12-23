// The games' sounds: the game screen opens them once and every kit button, clock and arena plays through this.
import { createContext, useContext, type RefObject } from 'react';
import type { Sfx, Sound } from '@/fight/sounds';

const Ears = createContext<RefObject<Sfx | null> | null>(null);
export const GameSound = Ears.Provider;
/** Plays a sound, or nothing outside a game screen. */
export function usePlay() {
  const ears = useContext(Ears);
  return (s: Sound, o?: { vol?: number; rate?: number }) => { ears?.current?.play(s, o); };
}
