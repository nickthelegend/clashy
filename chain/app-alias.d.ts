// The game catalog types that scripts/game-perps.ts imports from the app reach app/src/games/feed.ts, which imports
// the app's live venue client through the app's `@/` alias (React hooks, the app's network config). The chain
// typecheck doesn't resolve the app's alias or its React world; the app's own `tsc -p app` checks that module. The
// signatures feed.ts uses are repeated here from app/src/chain/venues.ts.
declare module '@/chain/venues' {
  export type VenueMarket = any;
  export type VenueQuote = { mark: number; bid?: number; ask?: number; mid?: number; change24h?: number; fundingPctHr?: number; oi?: number; vol24h?: number };
  export function loadPhoenix(): Promise<VenueMarket[]>;
  export function loadPacifica(): Promise<VenueMarket[]>;
  export function phoenixQuotes(): Promise<Record<string, VenueQuote>>;
  export function pacificaQuotes(): Promise<Record<string, VenueQuote>>;
}
/** And its poll loop, app/src/chain/within.ts. */
declare module '@/chain/within' {
  export function whileWatched(read: () => Promise<void>, ms: number, limit: number): () => () => void;
}
