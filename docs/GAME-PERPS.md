# Game perp coverage

2026-12-03T15:51:51.146Z · 151 games · live desk slot 529074855.

For a desk-backed game, a market qualifies when a playable call passes the desk quote and routes to a perp. For a player-signed Phoenix game, the full selection must fit an eligible lineup of active cross-margin markets. The audit uses the initial $10 stake, the engine’s cold-start width and the configured $250 desk hedge cap. Choices, odds, available cover and order-book depth can change during play. The JSON includes sizes, rejected quotes and conditional no-trade choices. Spot and prediction shares do not count. A band starts with zero exposure and may finish without a fill.

For pairs and baskets, exact describes the sign of the relative return before fees and lot rounding. Race variants scored by drop or absolute move, elimination, and snipe timing are approximate. Real-mode slips deal directional price lines. The signed wallet opens each Phoenix leg and closes its confirmed lots reduce-only. Realised P&L uses the isolated change in collateral across each confirmed order.

## Recorded proof

Per-game receipts cover 85 of 89 eligible games. Signed local stills cover 40 of 89. [Receipts and stills](judge/JUDGE-TABLE.md)

| Scope | Receipt legs | Closed on the cloned book | Closed against fork maker liquidity | No position | Failed | Skipped |
|---|---:|---:|---:|---:|---:|---:|
| All currently eligible games | 141 | 51 | 84 | 4 | 2 | 0 |
| Planned legs within that total | 94 | 28 | 64 | 0 | 2 | 0 |

A closed leg has a confirmed open, a marked position, a confirmed flat close and realised P&L. Mainnet makers do not refresh their quotes on a fork, so a cloned book can be empty when an order arrives; the receipt then keeps the real first rejection and a fork-only maker rests the opposite side at the cloned mark. Those legs are counted as closed against fork maker liquidity, never as cloned-book fills. A band round whose hedge never reaches one lot has no position. [Historical retries and failure reasons](../TESTING.md)

## Routing inventory

[Market lists, per-market calls and routing rules](proof/game-perps.json)

| Game | Engine | Quoted shape | Venue | Leg replication | Coverage | Eligible markets | Excluded markets |
|---|---|---|---|---|---|---|---|
| Meme Sprint | race | long player / short bot | phoenix-perp | exact | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, DOGE | WIF, PENGU, TRUMP, PIPPIN, USELESS |
| Cap King | race | long player / short bot | phoenix-perp | exact | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, DOGE | WIF, PENGU, TRUMP, PIPPIN, USELESS |
| Meme Beef | race | long player / short bot | phoenix-perp | exact | perp-partial | kPEPE, kSHIB, FARTCOIN, PUMP, DOGE | kBONK, WIF, PENGU, PIPPIN, TRUMP, USELESS |
| Rug Radar | cashout | perp | phoenix-perp, pacifica-perp | approximate | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Diamond Duel | cashout | perp | phoenix-perp, pacifica-perp | approximate | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Peak Tap | snipe | buy/sell tap to bell | phoenix-perp | approximate | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, DOGE | WIF, PENGU, TRUMP, PIPPIN, USELESS |
| Dip Sniper | snipe | buy/sell tap to bell | phoenix-perp | approximate | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, DOGE | WIF, PENGU, TRUMP, PIPPIN, USELESS |
| Meme Mix | draft | long player basket / short bot basket | phoenix-perp | exact | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, DOGE | WIF, PENGU, TRUMP, PIPPIN, USELESS |
| Meme Podium | podium | Practice. No market position. | — | — | quiz | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Vol Volley | range | inside | phoenix-delta | approximate | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, DOGE | PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS |
| Cap Clash | compare | Practice. No market position. | — | — | quiz | — | neet, PUMPCADE, PQC, QI, CATE, mihao, dreams, CLAUDIA, RAGEGUY, JOB, Impeach, FIONA, 9LIVES, MoonBoy, ALPHA, OGDOGE, Huss, BARSIK, Cupsey, Buttcoin, q/acc, CRIME, swarms, QUACKD, VAULT, MARS, QST, LMEOW, ACT, 2027, ishoespeed, pwease, DREGG, BlackBear, OPEQ, BALUN, HODL, TIME, Solve, GROKAMI, KNOT, Soratan, LEVER, BNKR, BOBO, fone, PAYDAY, TOYS, murph, XERIS, OTC |
| Liquidity Lock | compare | Practice. No market position. | — | — | quiz | — | neet, PUMPCADE, PQC, QI, CATE, mihao, dreams, CLAUDIA, RAGEGUY, JOB, Impeach, FIONA, 9LIVES, MoonBoy, ALPHA, OGDOGE, Huss, BARSIK, Cupsey, Buttcoin, q/acc, CRIME, swarms, QUACKD, VAULT, MARS, QST, LMEOW, ACT, 2027, ishoespeed, pwease, DREGG, BlackBear, OPEQ, BALUN, HODL, TIME, Solve, GROKAMI, KNOT, Soratan, LEVER, BNKR, BOBO, fone, PAYDAY, TOYS, murph, XERIS, OTC |
| Holder High | compare | Practice. No market position. | — | — | quiz | — | neet, PUMPCADE, PQC, QI, CATE, mihao, dreams, CLAUDIA, RAGEGUY, JOB, Impeach, FIONA, 9LIVES, MoonBoy, ALPHA, OGDOGE, Huss, BARSIK, Cupsey, Buttcoin, q/acc, CRIME, swarms, QUACKD, VAULT, MARS, QST, LMEOW, ACT, 2027, ishoespeed, pwease, DREGG, BlackBear, OPEQ, BALUN, HODL, TIME, Solve, GROKAMI, KNOT, Soratan, LEVER, BNKR, BOBO, fone, PAYDAY, TOYS, murph, XERIS, OTC |
| Cap or No Cap | capguess | Practice. No market position. | — | — | quiz | — | neet, PUMPCADE, PQC, QI, CATE, mihao, dreams, CLAUDIA, RAGEGUY, JOB, Impeach, FIONA, 9LIVES, MoonBoy, ALPHA, OGDOGE, Huss, BARSIK, Cupsey, Buttcoin, q/acc, CRIME, swarms, QUACKD, VAULT, MARS, QST, LMEOW, ACT, 2027, ishoespeed, pwease, DREGG, BlackBear, OPEQ, BALUN, HODL, TIME, Solve, GROKAMI, KNOT, Soratan, LEVER, BNKR, BOBO, fone, PAYDAY, TOYS, murph, XERIS, OTC |
| Holder Hunch | capguess | Practice. No market position. | — | — | quiz | — | neet, PUMPCADE, PQC, QI, CATE, mihao, dreams, CLAUDIA, RAGEGUY, JOB, Impeach, FIONA, 9LIVES, MoonBoy, ALPHA, OGDOGE, Huss, BARSIK, Cupsey, Buttcoin, q/acc, CRIME, swarms, QUACKD, VAULT, MARS, QST, LMEOW, ACT, 2027, ishoespeed, pwease, DREGG, BlackBear, OPEQ, BALUN, HODL, TIME, Solve, GROKAMI, KNOT, Soratan, LEVER, BNKR, BOBO, fone, PAYDAY, TOYS, murph, XERIS, OTC |
| Pump or Dump | updown | above | phoenix-perp (delta), phoenix-perp (direct leg), pacifica-perp (delta) | approximate | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, USELESS, DOGE | PIPPIN |
| Mystery Meme | updown | above | phoenix-perp (delta), phoenix-perp (direct leg), pacifica-perp (delta) | approximate | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, USELESS, DOGE | PIPPIN |
| Moon Touch | touch | above | phoenix-perp (delta), phoenix-perp (direct leg), pacifica-perp (delta) | approximate | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, USELESS, DOGE | PIPPIN |
| Dump Dodge | survive | above | phoenix-perp (delta), pacifica-perp (delta) | approximate | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Meme Madness | bracket | Practice. No market position. | — | — | quiz | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Last Meme Standing | elim | long pick / short bot until first cut | phoenix-perp | approximate | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, DOGE | WIF, PENGU, TRUMP, PIPPIN, USELESS |
| Curve Kiss | guess | Practice. No market position. | — | — | quiz | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Liq Line | cashout | perp | phoenix-perp | approximate | perp | SOL, BTC, ETH | — |
| Knockout | ko | above | phoenix-perp (delta) | approximate | perp | SOL, BTC, ETH | — |
| Pyramid | addonce | perp | phoenix-perp | approximate | perp | SOL, BTC, ETH | — |
| Flip | flip | perp | phoenix-perp | approximate | perp | SOL, BTC, ETH | — |
| Leverage Ladder | cashout | perp | phoenix-perp | approximate | perp | SOL, BTC, ETH | — |
| Safe Zone | survive | inside | phoenix-delta | approximate | perp | SOL, BTC, ETH | — |
| Target Tap | touch | above | phoenix-perp (delta) | approximate | perp | SOL, BTC, ETH | — |
| Range Break | range | above | phoenix-perp (delta) | approximate | perp | SOL, BTC, ETH | — |
| Double Down | addonce | perp | phoenix-perp | approximate | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Wick Dodger | survive | above | phoenix-perp (delta) | approximate | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Micro Scalp | updown | above | phoenix-perp (delta) | approximate | perp | SOL, BTC, ETH | — |
| Liq Hunt | ko | above | phoenix-perp (delta) | approximate | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Side Switch | flip | perp | phoenix-perp | approximate | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Max Pain | survive | above | phoenix-perp (delta) | approximate | perp | SOL, BTC, ETH | — |
| Rocket | cashout | perp | phoenix-perp | approximate | perp | SOL, BTC, ETH | — |
| Gold Rush | cashout | Practice. No market position. | — | — | quiz | — | GOLD, SILVER, WTIOIL, COPPER |
| Tightrope | range | inside | phoenix-delta | approximate | perp | SOL, BTC, ETH | — |
| Breakout | range | inside | phoenix-delta | approximate | perp-partial | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | JUP |
| Alt Season | race | long player / short bot | phoenix-perp | exact | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| FX Duel | updown | above | phoenix-perp (direct leg) | approximate | perp | EURUSD, GBPUSD, USDJPY | — |
| Oil Knockout | ko | above | — | — | no-perp | — | GOLD, SILVER, WTIOIL, COPPER |
| Pair Pick | race | long player / short bot | phoenix-perp | exact | perp | NVDA, AMD, AAPL, MSFT, META, GOOGL, AMZN, COIN, MSTR, HOOD, TSLA, PLTR, ORCL, NFLX | — |
| Mag 7 Mix | draft | long player basket / short bot basket | phoenix-perp | exact | perp | AAPL, MSFT, AMZN, META, GOOGL, NVDA, TSLA | — |
| Sector Draft | draft | long player basket / short bot basket | phoenix-perp | exact | perp | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC | — |
| Index Edge | race | long player / short bot | phoenix-perp | exact | perp | SPY, NVDA, QQQ, TSLA, AAPL, META, MSFT, AMZN | — |
| Slow Grind | race | long player / short bot | phoenix-perp | exact | perp | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC | — |
| Relative Rank | podium | Practice. No market position. | — | — | quiz | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Range Ride | range | inside | — | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Beta Bet | range | inside | — | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Low Vol | race | long player / short bot | phoenix-perp | approximate | perp | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC | — |
| Leader Lag | leader | chase: long leader / short laggard; reverse for Fade | phoenix-perp | exact | perp | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC | — |
| Close Auction | guess | Practice. No market position. | — | — | quiz | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Stock Call | updown | above | phoenix-perp (direct leg) | approximate | perp | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC | — |
| Strike Price | touch | above | phoenix-perp (direct leg) | approximate | perp | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC | — |
| Stock Bracket | bracket | Practice. No market position. | — | — | quiz | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Chip War | race | long player / short bot | phoenix-perp | exact | perp | NVDA, AMD, TSM, INTC, MU, AVGO | — |
| Red Day | race | long player / short bot | phoenix-perp | approximate | perp | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC | — |
| Ticker Tape | streak | above | — | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Blind Ticker | updown | above | phoenix-perp (direct leg) | approximate | perp | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC | — |
| Wall Street Cut | elim | long pick / short bot until first cut | phoenix-perp | approximate | perp | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC | — |
| Big Tech Royale | royale | one independent direction per measured window | phoenix-perp | exact | perp | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC | — |
| Coin Call | updown | above | phoenix-perp (delta) | approximate | perp | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Coin Derby | race | long player / short bot | phoenix-perp | exact | perp | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Coin Clash | race | long player / short bot | phoenix-perp | exact | perp | SOL, ETH, BTC, SUI, HYPE, XRP, ADA, LINK, AAVE, NEAR | — |
| Hot Streak | streak | above | phoenix-perp (delta) | approximate | perp | SOL, BTC, ETH | — |
| Chain Gang | streak | above | phoenix-perp (delta) | approximate | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Gauntlet | streak | above | phoenix-perp (delta) | approximate | perp | SOL, BTC, ETH | — |
| Relay Race | streak | above | phoenix-perp (delta) | approximate | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Close Enough | guess | Practice. No market position. | — | — | quiz | — | SOL, BTC, ETH |
| Peak Predict | guess | Practice. No market position. | — | — | quiz | — | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Sniper | snipe | buy/sell tap to bell | phoenix-perp | approximate | perp | SOL, BTC, ETH | — |
| Top Shot | snipe | buy/sell tap to bell | phoenix-perp | approximate | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Better Day | compare | Practice. No market position. | — | — | quiz | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO, FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Podium | podium | Practice. No market position. | — | — | quiz | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Puzzle Path | podium | Practice. No market position. | — | — | quiz | — | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Grand Slam | podium | Practice. No market position. | — | — | quiz | — | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Team Draft | draft | long player basket / short bot basket | phoenix-perp | exact | perp | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Coin Cut | elim | long pick / short bot until first cut | phoenix-perp | approximate | perp | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Chase or Fade | leader | chase: long leader / short laggard; reverse for Fade | phoenix-perp | exact | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Moonshot | touch | above | phoenix-perp (delta) | approximate | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Bot Royale | royale | one independent direction per measured window | phoenix-perp | exact | perp | SOL, BTC, ETH | — |
| Speed Royale | royale | one independent direction per measured window | phoenix-perp | exact | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Meme Royale | royale | one independent direction per measured window | phoenix-perp | exact | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, DOGE | WIF, PENGU, TRUMP, PIPPIN, USELESS |
| Price Bingo | bingo | Practice. No market position. | — | — | quiz | — | SOL, BTC, ETH |
| Bingo Blitz | bingo | Practice. No market position. | — | — | quiz | — | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Meme Bingo | bingo | Practice. No market position. | — | — | quiz | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Card Clash | bingo | Practice. No market position. | — | — | quiz | — | SOL, BTC, ETH, FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE, NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Bracket Run | bracket | Practice. No market position. | — | — | quiz | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Macro Madness | bracket | Practice. No market position. | — | — | quiz | — | GOLD, SILVER, WTIOIL, COPPER, EURUSD, GBPUSD, USDJPY, SPY, QQQ |
| Survivor | elim | long pick / short bot until first cut | phoenix-perp | approximate | perp-partial | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO, FARTCOIN, kBONK, kPEPE, kSHIB, PUMP | WIF, PENGU, TRUMP, PIPPIN, USELESS |
| Draft Duel | draft | long player basket / short bot basket | phoenix-perp | exact | perp-partial | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO, FARTCOIN, kBONK, kPEPE, kSHIB, PUMP | WIF, PENGU, TRUMP, PIPPIN, USELESS |
| Pair Party | race | long player / short bot | phoenix-perp | exact | perp-partial | SPY, QQQ, EURUSD, GBPUSD | GOLD, SILVER, BTC, WTIOIL, COPPER |
| Fast Fingers | snipe | buy/sell tap to bell | phoenix-perp | approximate | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, DOGE | WIF, PENGU, TRUMP, PIPPIN, USELESS |
| Hot Potato | flip | perp | phoenix-perp, pacifica-perp | approximate | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Streak Ladder | streak | above | phoenix-perp (delta), pacifica-perp (delta) | approximate | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Double or Nothing | streak | above | phoenix-perp (delta) | approximate | perp | SOL, BTC, ETH | — |
| Wildcard | updown | above | phoenix-perp (delta), phoenix-perp (direct leg), pacifica-perp (delta) | approximate | perp-partial | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO, FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, USELESS, NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC, EURUSD, GBPUSD, USDJPY | PIPPIN, GOLD, SILVER, WTIOIL, COPPER |
| Mystery Box | updown | above | phoenix-perp (delta), phoenix-perp (direct leg), pacifica-perp (delta) | approximate | perp-partial | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO, FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, USELESS, NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC, EURUSD, GBPUSD, USDJPY | PIPPIN, GOLD, SILVER, WTIOIL, COPPER |
| Draw the Line | drawline | Practice. No market position. | — | — | quiz | — | SOL, BTC, ETH |
| Tap Grid | tapgrid | Practice. No market position. | — | — | quiz | — | SOL, BTC, ETH |
| Meme Grid | tapgrid | Practice. No market position. | — | — | quiz | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Grid Rush | tapgrid | Practice. No market position. | — | — | quiz | — | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Stock Grid | tapgrid | Practice. No market position. | — | — | quiz | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Perp Grid | tapgrid | Practice. No market position. | — | — | quiz | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| More or Less | picks | direction per selected price line | phoenix-perp | exact | perp | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Meme Picks | picks | direction per selected price line | phoenix-perp | exact | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, DOGE | WIF, PENGU, TRUMP, PIPPIN, USELESS |
| Stock Picks | picks | direction per selected price line | phoenix-perp | exact | perp | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC | — |
| Macro Picks | picks | direction per selected price line | phoenix-perp | exact | perp-partial | EURUSD, GBPUSD, USDJPY, SPY, QQQ | GOLD, SILVER, WTIOIL, COPPER |
| Power Play | picks | direction per selected price line | phoenix-perp | exact | perp-partial | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO, FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC, EURUSD, GBPUSD, USDJPY | WIF, PENGU, TRUMP, PIPPIN, USELESS, GOLD, SILVER, WTIOIL, COPPER |
| Price Tower | tower | above, inside | phoenix-perp (delta), phoenix-delta | approximate | perp | SOL, BTC, ETH | — |
| Meme Tower | tower | Practice. No market position. | — | — | quiz | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Stock Tower | tower | Practice. No market position. | — | — | quiz | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Perp Tower | tower | above, inside | phoenix-perp (delta), phoenix-delta | approximate | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Sky Tower | tower | Practice. No market position. | — | — | quiz | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Red Mines | mines | Practice. No market position. | — | — | quiz | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Meme Mines | mines | Practice. No market position. | — | — | quiz | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Stock Mines | mines | Practice. No market position. | — | — | quiz | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC, SPY, QQQ |
| Blind Mines | mines | Practice. No market position. | — | — | quiz | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO, FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC, GOLD, SILVER, WTIOIL, COPPER, EURUSD, GBPUSD, USDJPY |
| Move Roulette | roulette | above, inside | phoenix-perp (delta), phoenix-delta | approximate | perp | SOL, BTC, ETH | — |
| Meme Roulette | roulette | above, inside | phoenix-perp (delta), phoenix-delta, pacifica-perp (delta) | approximate | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Stock Roulette | roulette | Practice. No market position. | — | — | quiz | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Gold Wheel | roulette | Practice. No market position. | — | — | quiz | — | GOLD, SILVER, WTIOIL, COPPER |
| Quick Spin | roulette | above, inside | phoenix-perp (delta), phoenix-delta | approximate | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Rewind | rewind | Practice. No market position. | — | — | quiz | — | SOL, BTC, ETH |
| Meme Rewind | rewind | Practice. No market position. | — | — | quiz | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Tape Rewind | rewind | Practice. No market position. | — | — | quiz | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Perp Rewind | rewind | Practice. No market position. | — | — | quiz | — | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Call the Close | rewind | Practice. No market position. | — | — | quiz | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Who's That Chart | whochart | Practice. No market position. | — | — | quiz | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Meme Lineup | whochart | Practice. No market position. | — | — | quiz | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Ticker Detective | whochart | Practice. No market position. | — | — | quiz | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Chart Detective | whochart | Practice. No market position. | — | — | quiz | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO, FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC, GOLD, SILVER, WTIOIL, COPPER, EURUSD, GBPUSD, USDJPY |
| Candle Call | candle | Practice. No market position. | — | — | quiz | — | SOL, BTC, ETH |
| Wick Duel | candle | Practice. No market position. | — | — | quiz | — | FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS, DOGE |
| Strong Close | candle | Practice. No market position. | — | — | quiz | — | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO |
| Body or Wick | candle | Practice. No market position. | — | — | quiz | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Bigger Candle | candle | Practice. No market position. | — | — | quiz | — | SOL, BTC, ETH, HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO, FARTCOIN, kBONK, kPEPE, kSHIB, PUMP, WIF, PENGU, TRUMP, PIPPIN, USELESS |
| Path Pick | path | above | phoenix-perp (delta) | approximate | perp | SOL, BTC, ETH | — |
| Triple Path | path | above | phoenix-perp (delta) | approximate | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
| Meme Path | path | above | phoenix-perp (delta), pacifica-perp (delta) | approximate | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Stock Path | path | above | — | — | no-perp | — | NVDA, TSLA, AAPL, MSFT, AMZN, META, GOOGL, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| In Sync | sync | Practice. No market position. | — | — | quiz | — | SOL, ETH, BTC, SUI, HYPE, XRP, ADA, LINK, AAVE, NEAR |
| Meme Twins | sync | Practice. No market position. | — | — | quiz | — | kBONK, WIF, kPEPE, kSHIB, FARTCOIN, PUMP, PENGU, PIPPIN, TRUMP, DOGE, USELESS |
| Chip Sync | sync | Practice. No market position. | — | — | quiz | — | NVDA, AMD, TSM, INTC, MU, AVGO |
| Macro Sync | sync | Practice. No market position. | — | — | quiz | — | GOLD, SILVER, SPY, QQQ, BTC, WTIOIL, EURUSD, GBPUSD, COPPER |
| Exit Plan | timer | perp | phoenix-perp | approximate | perp | SOL, BTC, ETH | — |
| Meme Timer | timer | perp | phoenix-perp, pacifica-perp | approximate | perp-partial | FARTCOIN, kBONK, kPEPE, kSHIB, WIF, PENGU, TRUMP, USELESS, DOGE | PUMP, PIPPIN |
| Stock Timer | timer | perp | phoenix-perp | approximate | perp-partial | NVDA, TSLA, AAPL, GOOGL | MSFT, AMZN, META, NFLX, AMD, COIN, MSTR, PLTR, HOOD, AVGO, TSM, ORCL, MU, INTC |
| Time Bomb | timer | perp | phoenix-perp | approximate | perp | HYPE, SUI, XRP, DOGE, BNB, AVAX, LINK, NEAR, TAO, ZEC, JUP, ENA, LTC, ADA, AAVE, UNI, RENDER, ONDO | — |
