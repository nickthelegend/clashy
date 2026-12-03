/** Catalog symbols. The trending lineup is discovered at runtime. */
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
