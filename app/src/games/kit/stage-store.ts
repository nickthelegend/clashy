// What a round tells the arena above it. An engine calls useStage(g, …) while it plays; the arena (./arena.tsx) reads it. It
// goes through a small store of its own, so a clock ticking five times a second redraws the arena and not the whole screen.
import { useEffect, type ReactNode } from 'react';

export type StageShow = {
  /** Seconds to the bell (or to the next call). Leave it out in a game with no clock. */ left?: number | null;
  /** The big number, when it isn't the clock: a pot, a multiplier, hearts. */ big?: string; bigColor?: string;
  /** One short line under the big number. */ note?: string; noteColor?: string;
  /** How far ahead you are, in percentage points of price (0.01 = 0.01%). When it swings, somebody lands a blow. */ lead?: number;
  /** Right and wrong answers so far, for games won by answers: each new one is a blow. */ good?: number; bad?: number;
  /** Your call and the rival's, in a word or two: they sit over the fighters' heads. */ you?: string; rival?: string;
  /** The market whose price runs across the sky, and the price it started at. Leave it out when the board has the chart. */
  sym?: string | null; entry?: number | null; from?: number | null;
  /** Something is about to go wrong (a liquidation, the last heart): LASER takes aim. */ danger?: boolean;
  /** You were knocked out (liquidated, blown up), not just outscored. */ ko?: boolean;
  /** You knocked the bot out. */ beat?: boolean;
  /** How long the board's own reveal takes (ms): the result waits for it. */ hold?: number;
  /** The board needs the room: a short arena with the number between the fighters. */ strip?: boolean;
  /** There is no board: the arena takes the whole screen. */ full?: boolean;
};
export type StageStore = { get(): StageShow; set(s: StageShow): void; sub(f: () => void): () => void };
export function makeStage(): StageStore {
  let now: StageShow = {}; const ears = new Set<() => void>();
  const keys = (a: StageShow, b: StageShow) => new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof StageShow>;
  return {
    get: () => now,
    set(s) { if (s === now || [...keys(now, s)].every((k) => Object.is(now[k], s[k]))) return; now = s; for (const f of ears) f(); },
    sub(f) { ears.add(f); return () => { ears.delete(f); }; },
  };
}
/** Call it on every render of an engine, whatever the phase. */
export function useStage(g: { stage: StageStore }, show: StageShow) { useEffect(() => { g.stage.set(show); }); }

/** What sits in the bar under the player's thumb: the stake and Go before a round, the move to make during it. */
export type DockStore = { get(): ReactNode; set(n: ReactNode): void; sub(f: () => void): () => void };
export function makeDock(): DockStore {
  let now: ReactNode = null; const ears = new Set<() => void>();
  return { get: () => now, set(n) { if (n === now) return; now = n; for (const f of ears) f(); }, sub(f) { ears.add(f); return () => { ears.delete(f); }; } };
}
/** Puts `node` in the bottom bar (null: no bar). Call it on every render of an engine, whatever the phase; the result's
 *  own buttons take the bar over when the round ends. */
export function useDock(g: { dock: DockStore }, node: ReactNode) {
  useEffect(() => { g.dock.set(node); });
  useEffect(() => { const d = g.dock; return () => d.set(null); }, [g.dock]);
}
