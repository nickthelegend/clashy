// Stable CoinGecko IDs avoid ticker collisions. Stock games quote the xStock token in USD.
export const coinIds: Record<string, string> = {
  SOL: 'solana', BTC: 'bitcoin', ETH: 'ethereum', HYPE: 'hyperliquid', SUI: 'sui', XRP: 'ripple',
  DOGE: 'dogecoin', BNB: 'binancecoin', AVAX: 'avalanche-2', LINK: 'chainlink', NEAR: 'near',
  TAO: 'bittensor', ZEC: 'zcash', JUP: 'jupiter-exchange-solana', ENA: 'ethena', LTC: 'litecoin',
  ADA: 'cardano', AAVE: 'aave', UNI: 'uniswap', RENDER: 'render-token', ONDO: 'ondo-finance',
  FARTCOIN: 'fartcoin', kBONK: 'bonk', kPEPE: 'pepe', kSHIB: 'shiba-inu', PUMP: 'pump-fun',
  WIF: 'dogwifcoin', PENGU: 'pudgy-penguins', TRUMP: 'official-trump', PIPPIN: 'pippin', USELESS: 'useless-3',
  NVDA: 'nvidia-xstock', TSLA: 'tesla-xstock', AAPL: 'apple-xstock', MSFT: 'microsoft-xstock',
  AMZN: 'amazon-xstock', META: 'meta-xstock', GOOGL: 'alphabet-xstock', NFLX: 'netflix-xstock',
  AMD: 'amd-xstock', COIN: 'coinbase-xstock', MSTR: 'microstrategy-xstock', PLTR: 'palantir-xstock',
  HOOD: 'robinhood-xstock', AVGO: 'broadcom-xstock', TSM: 'tsmc-xstock', ORCL: 'oracle-xstock',
  MU: 'micron-technology-xstock', INTC: 'intel-xstock', SPY: 'sp500-xstock', QQQ: 'nasdaq-xstock',
};
