/** The pools games roll from: every symbol here trades on Phoenix or Pacifica. The trending lineup is discovered at runtime from CoinGecko. */
export const POOLS = {
  trending: [],
  majors: ['SOL', 'BTC', 'ETH'],
  alts: ['HYPE', 'SUI', 'XRP', 'DOGE', 'BNB', 'AVAX', 'LINK', 'NEAR', 'TAO', 'ZEC', 'JUP', 'ENA', 'LTC', 'ADA', 'AAVE', 'UNI', 'RENDER', 'ONDO'],
  memes: ['FARTCOIN', 'kBONK', 'kPEPE', 'kSHIB', 'PUMP', 'WIF', 'PENGU', 'TRUMP', 'PIPPIN', 'USELESS', 'DOGE'],
  stocks: ['NVDA', 'TSLA', 'AAPL', 'MSFT', 'AMZN', 'META', 'GOOGL', 'NFLX', 'AMD', 'COIN', 'MSTR', 'PLTR', 'HOOD', 'AVGO', 'TSM', 'ORCL', 'MU', 'INTC'],
  indexes: ['SPY', 'QQQ'],
  commodities: ['GOLD', 'SILVER', 'WTIOIL', 'COPPER'],
  fx: ['EURUSD', 'GBPUSD', 'USDJPY'],
} as const;
export type PoolKey = keyof typeof POOLS;
/** The symbols of a game's pool: pool names, exact symbols, or a mix. */
export const poolOf = (k: PoolKey | readonly string[]): string[] => (typeof k === 'string' ? [...POOLS[k]] : [...new Set(k.flatMap((x) => (x in POOLS ? [...POOLS[x as PoolKey]] : [x])))]);

/** A sensible volatility (per √second) before a market has ten minutes of ticks: majors calmest, memecoins wildest. */
export function fallbackSigma(sym: string) {
  const inP = (k: PoolKey) => (POOLS[k] as readonly string[]).includes(sym);
  if (inP('memes')) return 3e-4;
  if (inP('alts')) return 1.6e-4;
  if (inP('stocks') || inP('indexes')) return 1e-4;
  if (inP('commodities')) return 6e-5;
  if (inP('fx')) return 3e-5;
  return 9e-5;
}
