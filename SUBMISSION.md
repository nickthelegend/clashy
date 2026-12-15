# Superteam Earn submission

**Track** Consumer Apps

**Listing** [Long Tail on Superteam Earn](https://superteam.fun/earn/listing/long-tail-seeker-mobile-apps-with-coingecko-data/)

### Project name and one-line pitch

Clashy Long Tail — Six short games on CoinGecko data: back a trending coin or a whole narrative (a CoinGecko category) against Clashy Bot, call the next candle on a Solana meme pool born today, pick which of three new pools pumps most, call whether a new pool survives a floor for ten minutes, or follow or fade a whale that just hit a trending pool. Every pool carries a rug check, every round leaves a receipt on Solana devnet, and committed calls rank on a daily leaderboard.

### Link to your submission

https://github.com/nickthelegend/clashy-longtail/tree/coingecko (the native Android app, its source and the install steps). The same edition also runs in the browser at https://clashy-longtail.vercel.app/games.

### Public GitHub repository

https://github.com/nickthelegend/clashy-longtail/tree/coingecko (an exact copy of the Clashy repo; the Long Tail edition is the `coingecko` branch)

### Installable APK

https://github.com/nickthelegend/clashy-longtail/releases/tag/longtail-seeker (`clashy-longtail.apk`, release build signed for `fun.clashy.app`; its SHA-256 is in the release notes).

### Demo video

The YouTube link to `clashy-longtail-v6.mp4` (3:00): the Android app signs in with Sign in with Solana and signs every transaction through Mobile Wallet Adapter, then the six games run on CoinGecko data.

### Screenshots

Four 375 px stills from the production web build, 10 Dec 2026 (upload these files, or paste the links):
1. Games with today's CoinGecko featured coins and the three edition games: https://raw.githubusercontent.com/nickthelegend/clashy/coingecko/docs/screens/longtail-games.jpg
2. Trending War, two trending coins with their CoinGecko logos: https://raw.githubusercontent.com/nickthelegend/clashy/coingecko/docs/screens/longtail-trending-war.jpg
3. Fresh Pool, a pool launched today with its rug check and one-minute candles: https://raw.githubusercontent.com/nickthelegend/clashy/coingecko/docs/screens/longtail-fresh-pool-call.jpg
4. A Pick the Pump result settled on candles: https://raw.githubusercontent.com/nickthelegend/clashy/coingecko/docs/screens/longtail-pick-result.jpg

### What role does CoinGecko API play in your project?

CoinGecko data decides every round. Search trends (`/search/trending`) choose the featured coins. In Trending War you back one of two trending coins and Clashy Bot backs the other; each side’s percentage move from its entry quote to the first quote at or after the bell wins, using `/simple/price` prices and CoinGecko’s own `last_updated_at` times. The same batched price read covers 51 game coins, xStocks and ETF tokens in the Games catalog.

Fresh Pool uses the Solana `new_pools` and `pools` lists to find pools launched in the last 24 hours. You call up or down before the next full UTC minute, and that minute’s closed, traded one-minute candle (`/ohlcv/minute`) scores it. Each result names the pool, minute, open, close and volume, and the receipt carries the same numbers. Pick the Pump takes the three busiest of those pools (by trades in the last hour) and pays 3× if your pool gains most in the next full minute, scored on the same candles.

Category War (added 12 Dec) races two CoinGecko categories, such as AI agents against Solana memes. `/coins/categories` and `/coins/markets?category=…` give each narrative a basket of its 8 biggest coins weighted by market cap (stablecoins and wrapped copies left out), and one `/simple/price` read with `last_updated_at` scores both baskets from entry to the first quote after a five-minute bell. Survive Ten (12 Dec) asks whether a pool launched today holds a floor for ten minutes, settled on the same one-minute candles, with the token's holder count from `/onchain/networks/solana/tokens/{mint}/holders_chart`. Its payouts are fair odds measured from CoinGecko's own candles (1,325 ten-minute windows on 141 busy pools launched within a day). Whale Call (12 Dec) reads `/onchain/networks/solana/trending_pools` and each pool's `/trades` over $1,000; you follow or fade a whale's buy or sell, and the next closed minute settles it.

Before any call, each pool gets a rug check: its token's CoinGecko onchain info (`/onchain/networks/solana/tokens/{mint}/info`) plus the mint account read from Solana (mint and freeze authority), pool liquidity and age, graded low risk, caution or high risk with the reasons one tap away. A token CoinGecko hasn't indexed yet is graded from the mint account and pool row, and says so.

The daily leaderboard ranks Fresh Pool and Pick the Pump calls. Clashy's server scores each call itself from CoinGecko's closed one-minute candles, never from the player's own claim, and refuses a call sent after its minute began or a wallet's two opposite calls for one minute.

The server proxy runs on Analyst/Pro, Demo or keyless. Keyless, prices and trending come from CoinGecko’s public API and Solana pools from the public GeckoTerminal API (CoinGecko’s own product), credited as “GeckoTerminal by CoinGecko”. It caches, coalesces and rides out rate limits without altering any timestamp.

### How does your app use Solana (Mobile Wallet Adapter or Seeker Connect)?

Clashy is a native Android app (Expo / React Native) that talks to the phone's wallet through Mobile Wallet Adapter: Seed Vault on a Seeker, or Phantom and Solflare on any Android phone. Sign-in is Sign in with Solana over MWA for the domain play.clashy.fun, and the app's signing certificate is published at play.clashy.fun/.well-known/assetlinks.json so wallets can verify the app. After sign-in every on-chain step is a transaction the wallet signs over MWA (`signTransactions`): creating the player, the profile and the Stash on devnet, each committed call before its minute, and each round's receipt memo. Clashy's sponsor relay adds the fee payer's signature and pays the fee, so the wallet needs no SOL. The app also uses the phone's haptics and share sheet.

### Receipts and committed calls on Solana (detail)

After every round of the six edition games the player’s wallet signs an SPL Memo transaction on Solana devnet holding the round: the CoinGecko coin IDs, category IDs or pool address, the observation times and prices, the whale's own Solana transaction for Whale Call, the call and the result. Clashy’s sponsor relay pays the fee, so the wallet needs no SOL; it only accepts a Clashy receipt signed by the player alone and never runs on mainnet. The result card links the transaction on Solana Explorer, or says what setup is missing. Example receipts from 7 December: https://explorer.solana.com/tx/4JHKSSJoCbKzyEdQRPDwFZjJozTyV5PkN7RVqE1CXEbDnMH9E4GVhV9zvgVUWx36ZuGVFcQC3PSsoPRun8G9tTwH?cluster=devnet (Trending War) and https://explorer.solana.com/tx/4sPZWEE5nz8Bh9JXuM4pTKvVH45s75fN3huTkNm4iNtQVJfbjYw15qJGczBTroMFGBoAX7a4wykmJL9f6Rr2Vo16?cluster=devnet (Fresh Pool, played in the web app).

For the leaderboard, a Fresh Pool or Pick the Pump call is also signed into a devnet memo before its minute starts; the server reads that transaction back from devnet and checks its block time before scoring it, so a call can't be written after the fact.

Fresh Pool and Pick the Pump rounds are Solana DEX pools read through CoinGecko’s onchain data, pinned by pool address for the whole round, and the rug check reads each token's mint account from Solana. Practice stakes stay on the device, so a newcomer can play without funding a wallet; signed out, the result card asks them to sign in for a receipt.

### What was built during the hackathon?

Clashy already had its Expo app, clay artwork, practice ledger, game engines, Solana PvP program and MagicBlock integration. Everything in the edition was built from 1 December 2026 on the `coingecko` branch: the CoinGecko proxy with Pro, Demo and keyless plans; CoinGecko prices for Games and practice clashes; featured coins with their CoinGecko logos; Trending War; Fresh Pool; Pick the Pump; the rug check; round receipts on Solana devnet and the relay rule that pays for them; call commits and the daily leaderboard; streaks and round sharing; on 12 Dec, Category War, Survive Ten (with the holder count) and Whale Call; a name filter that keeps slurs out of the games; a Games tour that starts newcomers on the edition; and CoinGecko attribution. The README lists every commit with its UTC date under “What was built from 1 December 2026”.

### Team members’ X handles

@nickthelegend88

### Any feedback on building with CoinGecko API? (optional)

NICK — leave blank or use your own words. Notes from building it (7 Dec), if useful: keyless `api.coingecko.com` refuses the `/onchain` routes (HTTP 401) while the public GeckoTerminal API serves the same pool data; keyless `/simple/price` started returning 429 with `retry-after: 58` after a handful of calls a minute; `last_updated_at` on `/simple/price` made it possible to settle rounds on CoinGecko’s own observation times.
