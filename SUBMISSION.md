# Superteam Earn submission

**Track** Consumer Apps

**Listing** [Long Tail on Superteam Earn](https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data/)

### Project name and one-line pitch

Clashy Long Tail — Back a trending coin against Clashy Bot, or call the next minute on a Solana meme pool born today. Every round is decided by CoinGecko data and leaves a receipt on Solana devnet.

### Live app or demo

NICK — paste the public URL of the deployed edition, ending in `/games`. Before that, deploy the `coingecko` branch’s server (proxy with `COINGECKO_API_KEY` + `COINGECKO_PLAN`) and restart the devnet sponsor relay from this branch so it accepts round-receipt memos; the hosted relay refuses them until then. Check it in a signed-out browser.

### Public GitHub repository

NICK — paste the public repository URL for the submitted revision. Link directly to the edition branch or commit if the default branch shows the original Clashy.

### Demo video

NICK — paste the link-viewable YouTube, Loom or X recording after Claude films it. Maximum length is three minutes.

### What role does CoinGecko API play in your project?

CoinGecko data decides every round. Search trends (`/search/trending`) choose the featured coins. In Trending War you back one of two trending coins and Clashy Bot backs the other; each side’s percentage move from its entry quote to the first quote at or after the bell wins, using `/simple/price` prices and CoinGecko’s own `last_updated_at` times. The same batched price read covers 51 game coins, xStocks and ETF tokens in the Games catalog.

Fresh Pool uses the Solana `new_pools` and `pools` lists to find pools launched in the last 24 hours. You call up or down before the next full UTC minute, and that minute’s closed, traded one-minute candle (`/ohlcv/minute`) scores it. Each result names the pool, minute, open, close and volume, and the receipt carries the same numbers.

The server proxy runs on Analyst/Pro, Demo or keyless. Keyless, prices and trending come from CoinGecko’s public API and Solana pools from the public GeckoTerminal API (CoinGecko’s own product), credited as “GeckoTerminal by CoinGecko”. It caches, coalesces and rides out rate limits without altering any timestamp.

### How does your project use Solana?

After every Trending War and Fresh Pool round the player’s wallet signs an SPL Memo transaction on Solana devnet holding the round: the CoinGecko coin IDs or the pool address, the observation times and prices, the call and the result. Clashy’s sponsor relay pays the fee, so the wallet needs no SOL; it only accepts a Clashy receipt signed by the player alone and never runs on mainnet. The result card links the transaction on Solana Explorer, or says what setup is missing. Example receipts from 7 December: https://explorer.solana.com/tx/4JHKSSJoCbKzyEdQRPDwFZjJozTyV5PkN7RVqE1CXEbDnMH9E4GVhV9zvgVUWx36ZuGVFcQC3PSsoPRun8G9tTwH?cluster=devnet (Trending War) and https://explorer.solana.com/tx/4sPZWEE5nz8Bh9JXuM4pTKvVH45s75fN3huTkNm4iNtQVJfbjYw15qJGczBTroMFGBoAX7a4wykmJL9f6Rr2Vo16?cluster=devnet (Fresh Pool, played in the web app).

Fresh Pool rounds are Solana DEX pools read through CoinGecko’s onchain data, pinned by pool address for the whole round. Practice stakes stay on the device, so a newcomer can play without funding a wallet.

### What was built during the hackathon?

Clashy already had its Expo app, clay artwork, practice ledger, game engines, Solana PvP program and MagicBlock integration. Everything in the edition was built from 1 December 2026 on the `coingecko` branch: the CoinGecko proxy with Pro, Demo and keyless plans; CoinGecko prices for Games and practice clashes; featured coins; Trending War; Fresh Pool; round receipts on Solana devnet and the relay rule that pays for them; and CoinGecko attribution. The README lists every commit with its UTC date under “What was built from 1 December 2026”.

### Team members’ X handles

NICK — paste each participating team member’s handle.

### Any feedback on building with CoinGecko API? (optional)

NICK — leave blank or use your own words. Notes from building it (7 Dec), if useful: keyless `api.coingecko.com` refuses the `/onchain` routes (HTTP 401) while the public GeckoTerminal API serves the same pool data; keyless `/simple/price` started returning 429 with `retry-after: 58` after a handful of calls a minute; `last_updated_at` on `/simple/price` made it possible to settle rounds on CoinGecko’s own observation times.
