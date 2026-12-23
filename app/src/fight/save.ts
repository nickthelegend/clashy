// What a fighter keeps on this device: the level LASER is at, wins and the longest combo.
import AsyncStorage from '@react-native-async-storage/async-storage';

export type FightSave = { level: number; wins: number; losses: number; best: number };
export const NEW_SAVE: FightSave = { level: 1, wins: 0, losses: 0, best: 0 };
const KEY = 'clashy:fight:v1';
const whole = (x: unknown, min: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(min, Math.floor(x)) : min);
export const readSave = (raw: string | null): FightSave => {
  try { const v = JSON.parse(raw ?? 'null') as Partial<FightSave> | null; return v ? { level: whole(v.level, 1), wins: whole(v.wins, 0), losses: whole(v.losses, 0), best: whole(v.best, 0) } : NEW_SAVE; } catch { return NEW_SAVE; }
};
export const loadFight = () => AsyncStorage.getItem(KEY).then(readSave, () => NEW_SAVE);
export const storeFight = (s: FightSave) => AsyncStorage.setItem(KEY, JSON.stringify(s)).catch(() => { /* storage blocked: the fight still plays */ });
/** After a fight: win and LASER comes back a level tougher; lose and he stays. */
export const after = (s: FightSave, f: { win: boolean; best: number }): FightSave => ({ ...s, level: s.level + (f.win ? 1 : 0), wins: s.wins + (f.win ? 1 : 0), losses: s.losses + (f.win ? 0 : 1), best: Math.max(s.best, f.best) });
