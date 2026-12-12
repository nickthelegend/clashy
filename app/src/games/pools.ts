/** The pools games roll from: every symbol here trades on Phoenix or Pacifica (checked against both venues' live market
 *  lists on Dec 9, 2026). */
export const POOLS = {
  trending: [],
  majors: ['SOL', 'BTC', 'ETH'],
  alts: ['HYPE', 'SUI', 'XRP', 'DOGE', 'BNB', 'AVAX', 'LINK', 'NEAR', 'TAO', 'ZEC', 'JUP', 'ENA', 'LTC', 'ADA', 'AAVE', 'UNI', 'RENDER', 'ONDO',
    'TRX', 'XLM', 'BCH', 'XMR', 'ICP', 'FIL', 'ARB', 'WLD', 'FET', 'CRV', 'LDO', 'MORPHO', 'ZRO', 'JTO', 'RAY', 'VIRTUAL', 'STRK', 'ZK', 'MON', 'XPL', 'ASTER'],
  memes: ['FARTCOIN', 'kBONK', 'kPEPE', 'kSHIB', 'PUMP', 'WIF', 'PENGU', 'TRUMP', 'PIPPIN', 'USELESS', 'DOGE'],
  stocks: ['NVDA', 'TSLA', 'AAPL', 'MSFT', 'AMZN', 'META', 'GOOGL', 'NFLX', 'AMD', 'COIN', 'MSTR', 'PLTR', 'HOOD', 'AVGO', 'TSM', 'ORCL', 'MU', 'INTC',
    'ASML', 'ARM', 'QCOM', 'AMAT', 'MRVL', 'KLAC', 'TXN', 'CSCO', 'IBM', 'CRM', 'SNOW', 'PANW', 'CRWD', 'NET', 'DELL', 'LLY', 'MRNA', 'BABA', 'CRCL', 'NBIS', 'CRWV', 'IREN'],
  indexes: ['SPY', 'QQQ', 'SOXL', 'TLT'],
  commodities: ['GOLD', 'SILVER', 'WTIOIL', 'COPPER', 'NATGAS', 'PLATINUM'],
  fx: ['EURUSD', 'GBPUSD', 'USDJPY'],
  /* themed shelves: each symbol also sits in one of the pools above */
  ai: ['TAO', 'FET', 'RENDER', 'VIRTUAL', 'WLD'],
  solana: ['SOL', 'JUP', 'JTO', 'RAY', 'PUMP', 'kBONK', 'WIF', 'PENGU', 'FARTCOIN', 'USELESS'],
  layer1: ['SOL', 'ETH', 'SUI', 'NEAR', 'AVAX', 'ADA', 'TRX', 'XLM', 'ICP', 'HYPE', 'MON', 'BNB'],
  defi: ['AAVE', 'UNI', 'CRV', 'LDO', 'MORPHO', 'ENA', 'JUP', 'HYPE', 'ONDO', 'ASTER'],
  chips: ['NVDA', 'AMD', 'TSM', 'INTC', 'MU', 'AVGO', 'ASML', 'ARM', 'QCOM', 'AMAT', 'MRVL', 'KLAC', 'TXN'],
  oldschool: ['BTC', 'LTC', 'BCH', 'XRP', 'XLM', 'XMR', 'ZEC', 'DOGE', 'TRX'],
} as const;
export type PoolKey = keyof typeof POOLS;
/** The symbols of a game's pool: pool names, exact symbols, or a mix. */
export const poolOf = (k: PoolKey | readonly string[]): string[] => (typeof k === 'string' ? [...POOLS[k]] : [...new Set(k.flatMap((x) => (x in POOLS ? [...POOLS[x as PoolKey]] : [x])))]);

/** A sensible volatility (per √second) before a market has ten minutes of ticks: majors calmest, memecoins wildest. */
export function fallbackSigma(sym: string) {
  const inP = (k: PoolKey) => (POOLS[k] as readonly string[]).includes(sym);
  if (inP('majors')) return 9e-5;
  if (inP('memes')) return 3e-4;
  if (inP('alts')) return 1.6e-4;
  if (inP('stocks') || inP('indexes')) return 1e-4;
  if (inP('commodities')) return 6e-5;
  if (inP('fx')) return 3e-5;
  return 9e-5;
}
