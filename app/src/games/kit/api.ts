// The round API the game screen hands each engine (Nov 20). See docs/GAMES.md for the contract.
import type { ReactNode } from 'react';
import type { Feed, Info } from '../feed';
import type { GameDef } from '../types';
import type { PerpPlan } from './perp-plan';
import type { DockStore, StageStore } from './stage-store';
import type { NoTrade, TradeCall } from './trade-call';

/** One receipt line: label, value. */
export type Line = [string, string];
export type Phase = 'setup' | 'live' | 'done';
/** A wallet round starts when its trade does: the game takes the trade's own entry price and bell. */
export type Started = { entry: number; endsAt: number };
/** How a round ended, as the arena shows it. */
export type Outcome = { end: 'won' | 'lost' | 'tie'; amount: string; says: string; /** Paid three times the stake or more: LASER melts. */ big?: boolean };
export type GameApi = {
  def: GameDef;
  feed: Feed;
  info: Map<string, Info> | null;
  stake: number;
  balance: number;
  phase: Phase;
  busy: boolean;
  /** Takes the stake and starts the round. False (with the reason shown) when it can't. `call` is the player's call as a
   *  real position (perp or prediction, see ./trade-call.ts), opened on chain in the background and settled at the
   *  round's end; a NoTrade says why this round has none. */
  begin: (endsAt?: number, call?: TradeCall | NoTrade | PerpPlan) => Promise<boolean | Started>;
  /** What the wallet's trade pays on a win for this call, as a multiple of the stake ("2.44×"); null on practice money, where
   *  the game's own payout holds. */
  pays?: (call: TradeCall) => string | null;
  openLegs?: (plan: PerpPlan, endsAt: number, window?: number) => void;
  /** Ends the round: pays stake × mult (0 lost, 1 push, 2 a win against Clashy Bot…) with a verdict and receipt. */
  end: (mult: number, verdict: string, lines: Line[], /** ms the board still needs to show why (a number counting up, a card turning): the result waits for it */ reveal?: number) => void;
  /** No fair way to settle (the feed went quiet): the stake comes back. */
  abandon: (why: string) => void;
  /** Shows a problem under the game (undefined clears it). */
  fail: (msg?: string) => void;
  /** Bumps on every new round: engines key their round state on it. */
  round: number;
  /** The stake chips, for the engine to place above its start buttons. */
  stakeRow: ReactNode;
  /** The column width (for charts). */
  width: number;
  /** The arena over the round: tell it how things are going with useStage (./stage-store.ts). */
  stage: StageStore;
  /** The bar under the player's thumb: fill it with useDock (./stage-store.ts). */
  dock: DockStore;
};
