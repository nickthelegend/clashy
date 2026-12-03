# Game perp coverage

2026-12-03T14:03:51.123Z · 151 games · live desk slot 529047879.

A market qualifies when at least one playable call passes the desk quote and routes to a perp. The audit uses the initial $10 stake, the engine’s cold-start width and the configured $250 hedge cap. Choices, odds, available cover and order-book depth can change during play. The JSON includes sizes, rejected quotes and conditional no-trade choices. Spot and prediction shares do not count. A band starts with zero exposure and may finish without a fill.

[Market lists, per-market calls and routing rules](proof/game-perps.json)

| Game | Engine | Quoted shape | Venue | Coverage | Eligible markets | Excluded markets |
|---|---|---|---|---|---|---|
| Meme Sprint | race | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Cap King | race | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Meme Beef | race | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Rug Radar | cashout | perp | phoenix-perp, pacifica-perp | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Diamond Duel | cashout | perp | phoenix-perp, pacifica-perp | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Peak Tap | snipe | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Dip Sniper | snipe | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Meme Mix | draft | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Meme Podium | podium | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Vol Volley | range | inside | phoenix-delta | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, DOGE | PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS |
| Cap Clash | compare | no matching call | — | no-perp | — | neet, CLAUDIA, CATE, mihao, PUMPCADE, baton, jobcoin, CBUCKS, ANSEM, CRIME, Cupsey, MARS, FIONA, Pois, Fartcoin, DCTY, LaBRADOR, goldcoin, Anza, Jellykit, RWA, swarms, PQC, QST, JOB, q/acc, ishoespeed, 2027, OPEQ, DREGG, HODL, RKC, BlackBear, Solve, VAULT, KNOT, QI, WOJAK, BALUN, LEVER, PRUNCE, BNKR, PQB, PAYDAY, 1DEV, XERIS, FUNNY, VEXLORE, KING, Singularity, duh, KINS, TOYS, QUBIT |
| Liquidity Lock | compare | no matching call | — | no-perp | — | neet, CLAUDIA, CATE, mihao, PUMPCADE, baton, jobcoin, CBUCKS, ANSEM, CRIME, Cupsey, MARS, FIONA, Pois, Fartcoin, DCTY, LaBRADOR, goldcoin, Anza, Jellykit, RWA, swarms, PQC, QST, JOB, q/acc, ishoespeed, 2027, OPEQ, DREGG, HODL, RKC, BlackBear, Solve, VAULT, KNOT, QI, WOJAK, BALUN, LEVER, PRUNCE, BNKR, PQB, PAYDAY, 1DEV, XERIS, FUNNY, VEXLORE, KING, Singularity, duh, KINS, TOYS, QUBIT |
| Holder High | compare | no matching call | — | no-perp | — | neet, CLAUDIA, CATE, mihao, PUMPCADE, baton, jobcoin, CBUCKS, ANSEM, CRIME, Cupsey, MARS, FIONA, Pois, Fartcoin, DCTY, LaBRADOR, goldcoin, Anza, Jellykit, RWA, swarms, PQC, QST, JOB, q/acc, ishoespeed, 2027, OPEQ, DREGG, HODL, RKC, BlackBear, Solve, VAULT, KNOT, QI, WOJAK, BALUN, LEVER, PRUNCE, BNKR, PQB, PAYDAY, 1DEV, XERIS, FUNNY, VEXLORE, KING, Singularity, duh, KINS, TOYS, QUBIT |
| Cap or No Cap | capguess | no matching call | — | no-perp | — | neet, CLAUDIA, CATE, mihao, PUMPCADE, baton, jobcoin, CBUCKS, ANSEM, CRIME, Cupsey, MARS, FIONA, Pois, Fartcoin, DCTY, LaBRADOR, goldcoin, Anza, Jellykit, RWA, swarms, PQC, QST, JOB, q/acc, ishoespeed, 2027, OPEQ, DREGG, HODL, RKC, BlackBear, Solve, VAULT, KNOT, QI, WOJAK, BALUN, LEVER, PRUNCE, BNKR, PQB, PAYDAY, 1DEV, XERIS, FUNNY, VEXLORE, KING, Singularity, duh, KINS, TOYS, QUBIT |
| Holder Hunch | capguess | no matching call | — | no-perp | — | neet, CLAUDIA, CATE, mihao, PUMPCADE, baton, jobcoin, CBUCKS, ANSEM, CRIME, Cupsey, MARS, FIONA, Pois, Fartcoin, DCTY, LaBRADOR, goldcoin, Anza, Jellykit, RWA, swarms, PQC, QST, JOB, q/acc, ishoespeed, 2027, OPEQ, DREGG, HODL, RKC, BlackBear, Solve, VAULT, KNOT, QI, WOJAK, BALUN, LEVER, PRUNCE, BNKR, PQB, PAYDAY, 1DEV, XERIS, FUNNY, VEXLORE, KING, Singularity, duh, KINS, TOYS, QUBIT |
| Pump or Dump | updown | above | phoenix-perp (delta), pacifica-perp (delta) | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Mystery Meme | updown | above | phoenix-perp (delta), pacifica-perp (delta) | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Moon Touch | touch | above | phoenix-perp (delta), pacifica-perp (delta) | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Dump Dodge | survive | above | phoenix-perp (delta), pacifica-perp (delta) | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Meme Madness | bracket | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Last Meme Standing | elim | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Curve Kiss | guess | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Liq Line | cashout | perp | phoenix-perp | perp | SOL, BTC, ETH | — |
| Knockout | ko | above | phoenix-perp (delta) | perp | SOL, BTC, ETH | — |
| Pyramid | addonce | perp | phoenix-perp | perp | SOL, BTC, ETH | — |
| Flip | flip | perp | phoenix-perp | perp | SOL, BTC, ETH | — |
| Leverage Ladder | cashout | perp | phoenix-perp | perp | SOL, BTC, ETH | — |
| Safe Zone | survive | inside | phoenix-delta | perp | SOL, BTC, ETH | — |
| Target Tap | touch | above | phoenix-perp (delta) | perp | SOL, BTC, ETH | — |
| Range Break | range | above | phoenix-perp (delta) | perp | SOL, BTC, ETH | — |
| Double Down | addonce | perp | phoenix-perp | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Wick Dodger | survive | above | phoenix-perp (delta) | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Micro Scalp | updown | above | phoenix-perp (delta) | perp | SOL, BTC, ETH | — |
| Liq Hunt | ko | above | phoenix-perp (delta) | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Side Switch | flip | perp | phoenix-perp | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Max Pain | survive | above | phoenix-perp (delta) | perp | SOL, BTC, ETH | — |
| Rocket | cashout | perp | phoenix-perp | perp | SOL, BTC, ETH | — |
| Gold Rush | cashout | perp | pacifica-perp | perp-partial | GOLD, SILVER | WTIOIL, COPPER |
| Tightrope | range | inside | phoenix-delta | perp | SOL, BTC, ETH | — |
| Breakout | range | inside | phoenix-delta | perp-partial | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | JUP |
| Alt Season | race | no matching call | — | no-perp | — | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| FX Duel | updown | above | — | no-perp | — | EURUSD, GBPUSD, USDJPY |
| Oil Knockout | ko | above | — | no-perp | — | GOLD, SILVER, WTIOIL, COPPER |
| Pair Pick | race | no matching call | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Mag 7 Mix | draft | no matching call | — | no-perp | — | AAPL, MSFT, AMZN, META, GOOGL, NVDA, TSLA |
| Sector Draft | draft | no matching call | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Index Edge | race | no matching call | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC, SPY, QQQ |
| Slow Grind | race | no matching call | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Relative Rank | podium | no matching call | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Range Ride | range | inside | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Beta Bet | range | inside | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Low Vol | race | no matching call | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Leader Lag | leader | no matching call | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Close Auction | guess | above | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Stock Call | updown | above | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Strike Price | touch | above | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Stock Bracket | bracket | no matching call | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Chip War | race | no matching call | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Red Day | race | no matching call | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Ticker Tape | streak | above | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Blind Ticker | updown | above | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Wall Street Cut | elim | no matching call | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Big Tech Royale | royale | no matching call | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Coin Call | updown | above | phoenix-perp (delta) | perp | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Coin Derby | race | no matching call | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Coin Clash | race | no matching call | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Hot Streak | streak | above | phoenix-perp (delta) | perp | SOL, BTC, ETH | — |
| Chain Gang | streak | above | phoenix-perp (delta) | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Gauntlet | streak | above | phoenix-perp (delta) | perp | SOL, BTC, ETH | — |
| Relay Race | streak | above | phoenix-perp (delta) | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Close Enough | guess | above | phoenix-perp (delta) | perp | SOL, BTC, ETH | — |
| Peak Predict | guess | no matching call | — | no-perp | — | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Sniper | snipe | no matching call | — | no-perp | — | SOL, BTC, ETH |
| Top Shot | snipe | no matching call | — | no-perp | — | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Better Day | compare | no matching call | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO, FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Podium | podium | no matching call | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Puzzle Path | podium | no matching call | — | no-perp | — | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Grand Slam | podium | no matching call | — | no-perp | — | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Team Draft | draft | no matching call | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Coin Cut | elim | no matching call | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Chase or Fade | leader | no matching call | — | no-perp | — | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Moonshot | touch | above | phoenix-perp (delta) | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Bot Royale | royale | no matching call | — | no-perp | — | SOL, BTC, ETH |
| Speed Royale | royale | no matching call | — | no-perp | — | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Meme Royale | royale | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Price Bingo | bingo | no matching call | — | no-perp | — | SOL, BTC, ETH |
| Bingo Blitz | bingo | no matching call | — | no-perp | — | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Meme Bingo | bingo | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Card Clash | bingo | no matching call | — | no-perp | — | SOL, BTC, ETH, FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE, NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Bracket Run | bracket | no matching call | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Macro Madness | bracket | no matching call | — | no-perp | — | GOLD, SILVER, WTIOIL, COPPER, EURUSD, GBPUSD, USDJPY, SPY, QQQ |
| Survivor | elim | no matching call | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO, FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS |
| Draft Duel | draft | no matching call | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO, FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS |
| Pair Party | race | no matching call | — | no-perp | — | GOLD, SILVER, WTIOIL, COPPER, EURUSD, GBPUSD, USDJPY, SPY, QQQ |
| Fast Fingers | snipe | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Hot Potato | flip | perp | phoenix-perp, pacifica-perp | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Streak Ladder | streak | above | phoenix-perp (delta), pacifica-perp (delta) | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Double or Nothing | streak | above | phoenix-perp (delta) | perp | SOL, BTC, ETH | — |
| Wildcard | updown | above | phoenix-perp (delta), pacifica-perp (delta) | perp-partial | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO, FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS | PUMP, PIPPIN, NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC, GOLD, SILVER, WTIOIL, COPPER, EURUSD, GBPUSD, USDJPY |
| Mystery Box | updown | above | phoenix-perp (delta), pacifica-perp (delta) | perp-partial | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO, FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS | PUMP, PIPPIN, NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC, GOLD, SILVER, WTIOIL, COPPER, EURUSD, GBPUSD, USDJPY |
| Draw the Line | drawline | no matching call | — | no-perp | — | SOL, BTC, ETH |
| Tap Grid | tapgrid | no matching call | — | no-perp | — | SOL, BTC, ETH |
| Meme Grid | tapgrid | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Grid Rush | tapgrid | no matching call | — | no-perp | — | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Stock Grid | tapgrid | no matching call | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Perp Grid | tapgrid | no matching call | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| More or Less | picks | no matching call | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Meme Picks | picks | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Stock Picks | picks | no matching call | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Macro Picks | picks | no matching call | — | no-perp | — | GOLD, SILVER, WTIOIL, COPPER, EURUSD, GBPUSD, USDJPY, SPY, QQQ |
| Power Play | picks | no matching call | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO, FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC, GOLD, SILVER, WTIOIL, COPPER, EURUSD, GBPUSD, USDJPY |
| Price Tower | tower | above, inside | phoenix-perp (delta), phoenix-delta | perp | SOL, BTC, ETH | — |
| Meme Tower | tower | above, inside | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Stock Tower | tower | above, inside | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Perp Tower | tower | above, inside | phoenix-perp (delta), phoenix-delta | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Sky Tower | tower | above, inside | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Red Mines | mines | no matching call | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Meme Mines | mines | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Stock Mines | mines | no matching call | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC, SPY, QQQ |
| Blind Mines | mines | no matching call | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO, FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC, GOLD, SILVER, WTIOIL, COPPER, EURUSD, GBPUSD, USDJPY |
| Move Roulette | roulette | above, inside | phoenix-perp (delta), phoenix-delta | perp | SOL, BTC, ETH | — |
| Meme Roulette | roulette | above, inside | phoenix-perp (delta), phoenix-delta, pacifica-perp (delta) | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Stock Roulette | roulette | above, inside | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Gold Wheel | roulette | above, inside | — | no-perp | — | GOLD, SILVER, WTIOIL, COPPER |
| Quick Spin | roulette | above, inside | phoenix-perp (delta), phoenix-delta | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Rewind | rewind | no matching call | — | no-perp | — | SOL, BTC, ETH |
| Meme Rewind | rewind | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Tape Rewind | rewind | no matching call | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Perp Rewind | rewind | no matching call | — | no-perp | — | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Call the Close | rewind | no matching call | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Who's That Chart | whochart | no matching call | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Meme Lineup | whochart | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Ticker Detective | whochart | no matching call | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Chart Detective | whochart | no matching call | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO, FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC, GOLD, SILVER, WTIOIL, COPPER, EURUSD, GBPUSD, USDJPY |
| Candle Call | candle | no matching call | — | no-perp | — | SOL, BTC, ETH |
| Wick Duel | candle | no matching call | — | no-perp | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Strong Close | candle | no matching call | — | no-perp | — | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Body or Wick | candle | no matching call | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Bigger Candle | candle | no matching call | — | no-perp | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO, FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS |
| Path Pick | path | above | phoenix-perp (delta) | perp | SOL, BTC, ETH | — |
| Triple Path | path | above | phoenix-perp (delta) | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Meme Path | path | above | phoenix-perp (delta), pacifica-perp (delta) | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Stock Path | path | above | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| In Sync | sync | no matching call | — | no-perp | — | SOL, ETH, BTC, SUI, HYPE, XRP, ADA, LINK, AAVE, NEAR |
| Meme Twins | sync | no matching call | — | no-perp | — | kBONK, WIF, kPEPE, kSHIB, FARTCOIN, PUMP, PENGU, PIPPIN, TRUMP, DOGE, USELESS |
| Chip Sync | sync | no matching call | — | no-perp | — | NVDA, AMD, TSM, INTC, MU, AVGO |
| Macro Sync | sync | no matching call | — | no-perp | — | GOLD, SILVER, SPY, QQQ, BTC, WTIOIL, EURUSD, GBPUSD, COPPER |
| Exit Plan | timer | perp | phoenix-perp | perp | SOL, BTC, ETH | — |
| Meme Timer | timer | perp | phoenix-perp, pacifica-perp | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Stock Timer | timer | perp | phoenix-perp | perp-partial | NVDA, TSLA, AAPL, GOOGL | MSFT, AMZN, META, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Time Bomb | timer | perp | phoenix-perp | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
