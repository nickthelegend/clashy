// Every sound of the fight, made by scripts/make-fight-sounds.py.
export const SOUNDS = {
  punch1: require('../../assets/sfx/punch1.wav'), punch2: require('../../assets/sfx/punch2.wav'), punch3: require('../../assets/sfx/punch3.wav'),
  hurt: require('../../assets/sfx/hurt.wav'), charge: require('../../assets/sfx/charge.wav'), burn: require('../../assets/sfx/burn.wav'),
  block: require('../../assets/sfx/block.wav'), perfect: require('../../assets/sfx/perfect.wav'), full: require('../../assets/sfx/full.wav'),
  power: require('../../assets/sfx/power.wav'), combo: require('../../assets/sfx/combo.wav'), count: require('../../assets/sfx/count.wav'),
  go: require('../../assets/sfx/go.wav'), bell: require('../../assets/sfx/bell.wav'), ko: require('../../assets/sfx/ko.wav'),
  win: require('../../assets/sfx/win.wav'), lose: require('../../assets/sfx/lose.wav'), tap: require('../../assets/sfx/tap.wav'),
  beat: require('../../assets/sfx/beat.wav'),
} as const;
export type Sound = keyof typeof SOUNDS;
export type Sfx = {
  /** Call it from a tap: browsers only let sound start there. */ unlock(): void;
  play(s: Sound, o?: { vol?: number; rate?: number }): void;
  stop(s: Sound): void;
  /** The beat under the fight: 1 is its own speed, null stops it. */ music(rate: number | null): void;
  setMuted(m: boolean): void;
  /** Lets go of the audio when the screen closes. */ close(): void;
};
export const MUSIC_VOL = 0.34;
