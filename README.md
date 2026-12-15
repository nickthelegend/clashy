# Clashy

## Long Tail edition for CoinGecko

**Open Games: six games on CoinGecko data.** Back a trending coin against Clashy Bot for one minute (Trending War), call the next one-minute candle on a Solana meme pool that launched today (Fresh Pool), or pick which of the three busiest new pools pumps most in the next minute (Pick the Pump). Since 12 Dec: back a whole narrative, a CoinGecko category traded as a market-cap-weighted basket of its biggest coins, against Clashy Bot's for five minutes (**Category War**); call whether a pool launched today **holds or breaks** a floor over ten minutes, at odds measured from CoinGecko's own candles (**Survive Ten**); or **follow or fade** a $1,000+ trade that just hit a trending Solana pool (**Whale Call**). Every fresh pool carries a **rug check** (green, amber or red) before you pick it. Fresh Pool and Pick the Pump calls are committed on Solana devnet before their minute and ranked on a **daily leaderboard** that Clashy scores itself on CoinGecko candles. All six play on the device’s practice balance, so a newcomer needs no funded wallet. When a round ends, your wallet writes a receipt of the CoinGecko numbers that decided it to Solana devnet, and the result card links it on Solana Explorer. Direct routes are `/games`, `/games/trending-war`, `/games/fresh-pool`, `/games/pick-the-pump`, `/games/category-war`, `/games/survive-ten` and `/games/whale-call`. **Seeker Mobile Apps track:** a native Android app (Expo / React Native) that connects and signs through Mobile Wallet Adapter.

<p>
<img src="docs/screens/longtail-games.jpg" width="200" alt="Games at 375 px: today's featured clash coins from CoinGecko trending, the three edition games and today's leaderboard">
<img src="docs/screens/longtail-trending-war.jpg" width="200" alt="Trending War: two CoinGecko-trending coins with their logos and live prices; Clashy Bot backs the other one">
<img src="docs/screens/longtail-fresh-pool-call.jpg" width="200" alt="Fresh Pool: a Solana pool launched today, its rug check, and its closed one-minute candles from GeckoTerminal">
<img src="docs/screens/longtail-pick-result.jpg" width="200" alt="Pick the Pump result: settled on the next full minute's candles, with the data credit">
</p>

*Production web build at 375 px, 10 Dec 2026, keyless CoinGecko. That build has no Privy app id, so the result card names the setup gap instead of a receipt; the devnet receipts below come from the same code path on 7 Dec.*

### Install the Android app (Seeker, any Android phone or the emulator)

1. Download **`clashy-longtail.apk`** from the [Long Tail release](https://github.com/nickthelegend/clashy-longtail/releases/tag/longtail-seeker) (arm64-v8a, release-signed; the sha256 is in the release notes) and install it (`adb install clashy-longtail.apk`, or open it on the phone).
2. Have a Mobile Wallet Adapter wallet on the device: Seed Vault on a Seeker, Phantom or Solflare, or Solana Mobile's **Fake Wallet** on an emulator.
3. Open Clashy → **Games**. The six CoinGecko games play at once on practice money; no wallet is needed to play.
4. Tap **Connect wallet**. The wallet sheet opens through MWA: approve the connection, then sign the Sign-In-With-Solana message. From then on every round's receipt is a devnet transaction your wallet signs in the wallet sheet; Clashy's relay pays the fee, so the wallet needs no SOL.

The APK talks to Clashy's own hosted backend (CoinGecko proxy and leaderboard at `clashy-cg-social`, receipt relay at `clashy-cg-relay`, both on Clashy's VPS). **No API key is in the APK**: the CoinGecko key lives only on that server. The same build also runs as a web app at [clashy-longtail.vercel.app](https://clashy-longtail.vercel.app/games).

### How Solana Mobile is used

- **Mobile Wallet Adapter for connect and sign** ([app/src/chain/wallet.tsx](app/src/chain/wallet.tsx)). `transact()` from `@solana-mobile/mobile-wallet-adapter-protocol-web3js` opens the phone's wallet. Clashy authorizes once per cluster (the auth token is kept in SecureStore and reused), signs a Sign-In-With-Solana message for the relay, and asks the wallet to sign each round receipt and each committed call with `signTransactions`. Clashy never holds a key.
- **Phone-only touches:** haptics on every pick and stake, native share sheet for a round card, and the practice balance kept on the device.
- **Seeker:** Seed Vault is an MWA wallet, so a Seeker signs with its built-in Seed Vault and no extra app.

### How CoinGecko API is used

CoinGecko data decides every round of the six edition games. Nothing is scored on any other source.

| Game input | Endpoint | What it decides |
| --- | --- | --- |
| Featured clash coins | `/search/trending` | The Games page lists today’s trending coins. Trending War draws two of them that have a fresh price. |
| Live USD prices | `/simple/price` with `include_last_updated_at` and 24-hour change | One batched read covers the 51 game coins, xStocks and ETF tokens plus the trending lineup. Trending War scores each side’s percentage move from its entry quote to the first CoinGecko quote at or after the bell, using CoinGecko’s own `last_updated_at` times. A quote older than 90 s can’t start or settle a round. |
| Fresh Solana meme pools | `/onchain/networks/solana/new_pools` and `/onchain/networks/solana/pools` | Pools under 24 hours old on pump.fun (or with a base mint ending in `pump`) become Fresh Pool rounds. The leading Solana pool is shown for comparison. |
| Pool outcome | `/onchain/networks/solana/pools/{address}/ohlcv/minute` | You call the next whole UTC minute before it starts. That minute’s closed candle with traded volume decides up or down. A flat candle pushes; no traded candle within 90 s refunds. In Pick the Pump, the three pools’ candles for the same minute decide which gained most (3× practice; a tie at the top pushes; an untraded pool counts as 0%; none traded refunds). |
| Pick the Pump lineup | the pool rows’ `transactions.h1` | The three fresh pools with the most trades in the last hour. |
| Rug check | `/onchain/networks/solana/tokens/{mint}/info`, plus the pool row’s `reserve_in_usd`, `volume_usd.h1` and `transactions.h1` | Top-10 holder share, developer holding, honeypot flag and launchpad state; liquidity, pool age, buyers and sellers, and 1-hour volume ÷ liquidity. Mint and freeze authority are read from the token’s SPL mint account on Solana mainnet (CoinGecko’s token info if Solana can’t be reached). Any red signal grades the pool red; a caution or an unreported value grades it amber. Every signal names its source ([server/src/coingecko.ts](server/src/coingecko.ts) `gradePool`). |
| Category War lineup (12 Dec) | `/coins/categories` and `/coins/markets?category=…` | Seven narratives (AI agents, Solana memes, DePIN, Gaming, DeFi, Layer 1s, pump.fun). Each basket is the category's 8 biggest coins by market cap, weighted by market cap, with stablecoins (USD or EUR) and wrapped, staked or bridged copies left out (`basketOf`). The card shows the category's own 24 h market-cap change. |
| Category War outcome | `/simple/price` with `include_last_updated_at` for every basket coin in one read | Each coin's entry quote (at most 2 min old) and its first CoinGecko quote at or after the five-minute bell. The basket's weighted move decides it; a coin still unquoted 150 s after the bell drops out and the rest are re-weighted; under half the basket quoted refunds. |
| Survive Ten (12 Dec) | the fresh pools, their one-minute OHLCV, the rug check, and `/onchain/networks/solana/tokens/{mint}/holders_chart` | You pick a floor (−5, −10 or −20% under the first open of the next ten minutes) and call HOLDS or BREAKS. Any closed traded minute at or under the floor breaks it. Payouts are fair odds from CoinGecko's candles: of 1,325 ten-minute windows on 141 busy pump.fun pools launched within a day (12 Dec 05:15 UTC), 25.7%, 15.8% and 7.2% broke the three floors, so BREAKS pays 3.8×, 6.3× or 13.8× and HOLDS 1.34×, 1.18× or 1.07×. The holder count and its change come from the holders chart. |
| Whale Call (12 Dec) | `/onchain/networks/solana/trending_pools?duration=5m`, then `/onchain/networks/solana/pools/{address}/trades?trade_volume_in_usd_greater_than=1000` | Buys and sells of $1,000 or more in the last ten minutes on the six busiest trending pools (anomalous trades left out). You FOLLOW or FADE one from the last five minutes; the next whole minute's closed candle on that pool decides it. The whale's own Solana transaction links to Solscan and goes on the receipt. |
| Daily leaderboard | the same OHLCV, read by the server | A committed call is scored by the server from CoinGecko’s candles, never from the player’s own claim ([server/src/leaderboard.ts](server/src/leaderboard.ts)). |

**Plans.** The server proxy ([server/src/coingecko.ts](server/src/coingecko.ts)) picks the API from its environment:

| `COINGECKO_API_KEY` | `COINGECKO_PLAN` | Prices and trending | Solana pools and candles | Cache (prices / candles) |
| --- | --- | --- | --- | --- |
| set | `pro` (default with a key) | `pro-api.coingecko.com`, `x-cg-pro-api-key` | CoinGecko onchain on the same host | 10 s / 10 s |
| set | `demo` | `api.coingecko.com`, `x-cg-demo-api-key` | CoinGecko onchain on the same host | 30 s / 20 s |
| empty | empty | `api.coingecko.com`, keyless | public GeckoTerminal API (`api.geckoterminal.com/api/v2`), because `api.coingecko.com` refuses its onchain routes without a key (checked 7 Dec: HTTP 401) | 45 s / 20 s |

**Sharing and streaks.** Every CoinGecko round’s result card has *Share this round*: the result, the “Data: CoinGecko” credit and the devnet receipt link (system share sheet, or a post on X). The Games page shows your daily streak (consecutive UTC days with a finished CoinGecko round, from this device’s history) and today’s leaderboard.

The proxy coalesces concurrent reads, caches each one, tracks rate limits per upstream host and, while a host is cooling down, serves its last answer from the past five minutes unchanged, timestamps included, so the games still refuse anything too old. `GET /v1/coingecko/status` reports the plan and the upstream, cached and rate-limited call counts. The app credits “Data: CoinGecko” wherever its data shows (Games lineup, every game screen, result receipts) and “Data: GeckoTerminal by CoinGecko” under pools, candles and pool receipts when GeckoTerminal served them. [App client](app/src/data/coingecko.ts)

### How Solana is used

- **Round receipts on Solana devnet.** At the end of every edition round the player’s wallet (Privy, or the device test wallet) signs an SPL Memo transaction (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`). The memo holds the round: mode, the CoinGecko coin IDs with entry and bell prices and their CoinGecko timestamps, or the pool address with the called minute, open, close and volume, plus the call and the result. Clashy’s sponsor relay pays the fee, so the wallet needs no SOL. It accepts only a Clashy receipt (JSON, at most 400 bytes) signed by the player alone, never on mainnet, at most 300 a day per player ([chain/scripts/sponsor.ts](chain/scripts/sponsor.ts)). The result card links the transaction on Solana Explorer. Without a wallet, a devnet build or a reachable relay it says “Setup required” or shows the relay’s error and a retry, and never shows a made-up signature. Code: [encode](app/src/chain/round-receipt.ts) · [send](app/src/chain/receipt-send.ts).
- **Calls committed before the minute, for the daily leaderboard.** When you lock a Fresh Pool or Pick the Pump call, your wallet writes it to devnet as a memo (`{"k":"call","m":"fp","pool":…,"call":"up","min":…}`) at least 8 s before the minute it covers. After the round the app sends only the transaction signature to `POST /v1/leaderboard/rounds`. The server reads the transaction from devnet and checks that the call is a single Clashy memo signed by the player, that it landed before its minute began (and at most 3 minutes before), and, from the wallet’s own devnet history, that it is the wallet’s only call for that game and minute. It then scores the call from CoinGecko candles and stores it once. A receipt written after the result, or two opposite calls for the same minute, can’t rank. `GET /v1/leaderboard/today` ranks wallets by wins, then win rate. A wallet is a wallet: someone running several still gets one row per wallet.
- **Solana market data.** Fresh Pool rounds are Solana DEX pools read through CoinGecko’s onchain data. The pool address stays pinned through the round and links to GeckoTerminal.
- Real receipts from the app’s code path, 7 Dec 2026 (relay fee payer `AjdLmw9h…P4Hz`): Trending War [`4JHKSSJo…`](https://explorer.solana.com/tx/4JHKSSJoCbKzyEdQRPDwFZjJozTyV5PkN7RVqE1CXEbDnMH9E4GVhV9zvgVUWx36ZuGVFcQC3PSsoPRun8G9tTwH?cluster=devnet), Fresh Pool [`axeBPa4M…`](https://explorer.solana.com/tx/axeBPa4MAXozFb3PCrK5dU457Xo4CbsUm7pKKu6uTwry7YWtn24Dv6VpbGwiTxr5WWU8psXQanLVBZd1AyorPmj?cluster=devnet) ([log](chain/evidence/round-receipts-devnet-dec07.log)), and one from a Fresh Pool round played in the web app [`4sPZWEE5…`](https://explorer.solana.com/tx/4sPZWEE5nz8Bh9JXuM4pTKvVH45s75fN3huTkNm4iNtQVJfbjYw15qJGczBTroMFGBoAX7a4wykmJL9f6Rr2Vo16?cluster=devnet).

- **Mint accounts.** The rug check reads each fresh token’s SPL mint account on Solana mainnet (`getAccountInfo`, read-only) for its mint and freeze authority.

The receipts and calls need no change to the deployed Clashy program. Funded PvP clashes, squads and MagicBlock rollups are the original Clashy and are described below.

### What was built from 1 December 2026

Clashy already had the clay UI, 150+ practice games, paper ledger, wallets, the Solana PvP program and MagicBlock rollups. The edition is separate, new work on the `coingecko` branch: the CoinGecko proxy and its plans, CoinGecko prices for Games and practice clashes, featured coins, Trending War, Fresh Pool, round receipts on devnet and the relay rule that pays for them. Then, on 7 Dec: the rug check, Pick the Pump, round sharing with a daily streak, and the devnet-committed daily leaderboard. On 12 Dec: Category War, Survive Ten and Whale Call, with the proxy routes behind them (CoinGecko categories and markets, trending pools and their trades, token holder charts). Funded PvP keeps its onchain oracles; historical venue-replay games keep their original candles. Commits (UTC):

| Commit | Date | Change |
| --- | --- | --- |
| `8134b2a` | Dec 03 04:43 | Serve cached CoinGecko quotes, trending coins and Solana pool candles |
| `8bf8496` | Dec 03 04:48 | Load the server environment and exercise the game proxy with live API checks |
| `6a6736f` | Dec 03 04:48 | Price Games with CoinGecko and add Trending War and Fresh Pool rounds |
| `e81cc53` | Dec 03 04:54 | Settle new practice clashes on timestamped CoinGecko quotes |
| `be324a3` | Dec 03 04:54 | Honor price freshness, expose retry timing and open edition deep links directly |
| `83c24f8` | Dec 03 04:58 | Verify catalog coverage, candle settlement boundaries and Expo proxy errors |
| `5685d91` | Dec 03 04:58 | Document the Long Tail edition, form answers and recording plan |
| `6ad74b3` | Dec 03 04:59 | Keep distinct provider observations and gate new entries on available quotes |
| `add4bfa` | Dec 07 09:56 | Merge main (UI simplification, NFT profile pictures, desktop layout) into the edition |
| `e7ff90c` | Dec 07 09:59 | Choose the CoinGecko plan from the environment and run keyless |
| `5b6cb25` | Dec 07 10:05 | Sponsor the fee of Clashy round-receipt memos on devnet |
| `e5af8c7` | Dec 07 10:05 | Label CoinGecko data and name GeckoTerminal when it served the pools |
| `fba25f9` | Dec 07 10:05 | Write each Trending War and Fresh Pool round to Solana devnet as a memo |
| `018884a` | Dec 07 10:20 | Serve the last CoinGecko answer through a rate-limit cooldown |
| `b728e78` | Dec 07 10:20 | Retry a round receipt that never reached the relay, and offer a retry |
| `4151ed0` | Dec 07 13:20 | Rug-check each fresh Solana pool from its mint account and CoinGecko token info |
| `bce0be6` | Dec 07 13:25 | Show a rug check on the Fresh Pool before the call |
| `e5eea5e` | Dec 07 13:25 | Add Pick the Pump: call which of three fresh Solana pools gains most next minute |
| `215a45b` | Dec 07 13:26 | Share a CoinGecko round and keep a daily streak |
| `299991c` | Dec 07 13:37 | Rank committed Fresh Pool and Pick the Pump calls on a daily leaderboard |
| `0c60972` | Dec 07 13:37 | Commit each Fresh Pool and Pick the Pump call on devnet before its minute |
| `86c2a28` | Dec 07 13:37 | Prove the leaderboard rules on devnet with live CoinGecko candles |
| `56660db` | Dec 07 14:16 | Show the committed call while the round runs, and format pool counts |
| `a8ee923` | Dec 07 14:27 | Trending War: wait for a bell price that is stamped in time but arrives late |
| `3c377f5` | Dec 09 22:16 | Open the Games tour on the CoinGecko card, so a newcomer starts at the three edition games |
| `bf1108f` | Dec 09 22:17 | Leave pools and trending coins whose names carry a slur out of the games, with a test |
| `4d064f1` | Dec 09 22:18 | Show trending coins with their CoinGecko logo instead of a letter |
| `c3b5c18` | Dec 09 22:18 | Say CoinGecko data decides the round on the three edition games |
| `e0b7dd1` | Dec 09 22:20 | Grade a token CoinGecko hasn't indexed yet from its mint account and pool row |
| `980cb10` | Dec 09 22:38 | Hide the venue trade card on the three CoinGecko games |
| `52def34` | Dec 09 22:38 | Open Fresh Pool on the busiest new pool, and point to Next fresh pool when one stops trading |
| `f339af8` | Dec 10 05:05 | Tell a signed-out player to sign in, with a button, instead of naming a developer env var |
| `6f77f9f` | Dec 10 05:25 | Give Pick the Pump its own clay art (the chest) instead of Fresh Pool's candle |
| `c5db1be` | Dec 10 05:27 | Keep the last good CoinGecko answer when a body arrives unreadable, and say when the upstream timed out |
| `3bd1135` | Dec 10 05:27 | Fresh Pool tour: point to the rug check and the Next fresh pool button |
| `ad9f43e` | Dec 12 05:28 | Proxy: serve CoinGecko narratives, whale trades and token holder counts |
| `7df4a48` | Dec 12 05:28 | Score Category War baskets, Survive Ten floors and Whale Call minutes, and encode their receipts |
| `3a3b3d3` | Dec 12 05:28 | Add Category War, Survive Ten and Whale Call to the CoinGecko games |
| `53d0aa7` | Dec 12 05:28 | Play-through script: play Category War, Whale Call and Survive Ten too |
| `1e1b00c` | Dec 12 06:14 | Survive Ten: skip a pool that stopped trading and say which one was skipped |
| `5357fb2` | Dec 12 06:14 | Play-through script: start Category War from its start button, not the first matching card |

Between `01be32e` and `621430a` (Dec 07 14:57–15:00) the same bell-window rule went into 26 of the shared game engines; that's a fix to the existing app made during the edition, not part of the edition itself.

The full list: `TZ=UTC git log --format='%h %ad %s' --date=format-local:'%b %d %H:%M' main..coingecko`.

### Run it

Node 24 or newer and npm. Three terminals from the repository root.

**1. The CoinGecko proxy.** Keyless works with no account. CoinGecko’s public limits are low and shared per IP, so for a steady session create a free Demo key at coingecko.com and use the Demo plan.

```sh
cd server
npm ci
cp -n .env.example .env      # gitignored; leave both values empty to run keyless
# Demo key:   COINGECKO_API_KEY=<your key>  COINGECKO_PLAN=demo
# Analyst/Pro: COINGECKO_API_KEY=<your key> COINGECKO_PLAN=pro
npm start                    # :8791
curl -s http://127.0.0.1:8791/v1/coingecko/status
```

**2. The sponsor relay on devnet** (for round receipts; skip it and the result card says the relay is offline). It needs a devnet keypair with a little SOL to pay fees, for example `solana-keygen new -o ~/clashy-devnet-sponsor.json` funded at faucet.solana.com. `CLASHY_RELAY_DEV_OPEN=1` lets device test wallets use it without Privy; it only starts on loopback and never on mainnet.

```sh
cd chain
npm ci
mkdir -p target/idl && cp ../app/src/chain/idl.json target/idl/clashy.json   # the relay reads the deployed program's IDL
CLASHY_BASE=https://api.devnet.solana.com CLASHY_ER=https://devnet.magicblock.app \
CLASHY_ER_VALIDATOR=MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo CLASHY_ROLE=relay CLASHY_RELAY_DEV_OPEN=1 \
CLASHY_SPONSOR=$HOME/clashy-devnet-sponsor.json CLASHY_SPONSOR_PORT=8795 npx tsx scripts/sponsor.ts
```

**3. The app** (web; on a phone use the machine’s LAN address instead of 127.0.0.1):

```sh
cd app
npm ci --legacy-peer-deps
EXPO_PUBLIC_CLASHY_SOCIAL=http://127.0.0.1:8791 \
EXPO_PUBLIC_CLASHY_NET=devnet EXPO_PUBLIC_CLASHY_BASE=https://rpc.magicblock.app/devnet \
EXPO_PUBLIC_CLASHY_SPONSOR=http://127.0.0.1:8795 EXPO_PUBLIC_CLASHY_DEV_WALLET=1 \
npx expo start --web
```

Open `/games`, then any of the six edition games. Only `EXPO_PUBLIC_CLASHY_SOCIAL` is needed to play; the other four turn on devnet receipts with a device test wallet. A hosted build needs a reachable HTTPS proxy and relay, and its web origin in the server’s `CLASHY_APP_ORIGIN`.

### Tests

| Suite | Command | What it checks | Result |
| --- | --- | --- | --- |
| App rules | `cd app && node --test tests/*.test.ts` | catalog coin IDs, candle minute boundaries, Fresh Pool and Pick the Pump payouts, Category War baskets, Survive Ten floors and payouts, Whale Call sides, receipt and call encoding (calls parse exactly as the server reads them), the daily streak, trade-call math, the bell window (a price stamped within 90 s settles even when it arrives late) | 22/22 (12 Dec) |
| Types | `cd app && npx tsc --noEmit` | the whole app | 0 errors (10 Dec) |
| Server | `cd server && npm test` | social API; the missing-key HTTP response with `COINGECKO_PLAN=demo` and no key; plan selection; **live** prices, trending, pools and one-minute candles on the plan the environment selects, and that repeat reads in the cache window cost no upstream call; the rug-check grading rules, a real Solana mint account (USDC) and a live fresh pool graded end to end; leaderboard call parsing, scoring and budget, and the HTTP route refusing a real devnet result receipt as a call; NFT pictures on devnet; the name filter that keeps slurs out of the games (and lets Raccoon or Niger Delta Oil through); narrative baskets (no stablecoins or wrapped copies) and whale-trade filtering, plus **live** narratives with fresh basket quotes and whale trades on trending pools | 30/30 on the Analyst (Pro) plan (12 Dec); 26/26 keyless (10 Dec); 24/24 on the Demo plan before the name filter (7 Dec). The keyless live checks fail loudly when CoinGecko rate-limits the machine’s IP; rerun after a minute or use a Demo key |
| Newcomer play-through | web build running, then `cd app && npm i --no-save playwright@1.63.0 && node scripts/longtail-play.mjs <web url>` | a 375 px browser with no wallet and the tours skipped plays one live round of each edition game until the result card, and fails on any page error (`ONLY=whale-call,…` picks games) | 3/3 settled, 0 page errors (10 Dec, production web build, keyless: Trending War, Fresh Pool, Pick the Pump); the three new games settled one by one on 12 Dec on a local web export with the Analyst plan: Category War lost, Whale Call won, Survive Ten won (it skipped a pool that had just rugged) |
| Relay receipts | `cd chain && npx tsx --test tests/sponsor-receipt.test.ts` | the relay pays for a Clashy receipt signed by the player, and refuses other memos, the sponsor as signer, extra signers, the rollup, oversize, a SOL transfer riding along, and any receipt on a mainnet relay | 3/3 (7 Dec) |
| Daily leaderboard on devnet | `cd chain && CLASHY_SPONSOR=<devnet fee payer> COINGECKO_API_KEY=… COINGECKO_PLAN=demo npx tsx scripts/leaderboard-devnet.ts` | three fresh wallets commit real call memos on devnet; the server's own code scores the honest Fresh Pool and Pick the Pump calls on CoinGecko candles and refuses a wallet's two opposite calls for one minute and a call sent after its minute began | 5/5, 7 Dec ([log](chain/evidence/leaderboard-devnet-dec07.log)) |
| Devnet receipts | relay from step 2, then `cd app && EXPO_PUBLIC_CLASHY_NET=devnet EXPO_PUBLIC_CLASHY_BASE=https://api.devnet.solana.com EXPO_PUBLIC_CLASHY_SPONSOR=http://127.0.0.1:8795 npx tsx --tsconfig tsconfig.json scripts/round-receipt-devnet.mts` | plays one Trending War and one Fresh Pool round on live data and writes both receipts through the app’s own send path | 2 receipts, 7 Dec ([log](chain/evidence/round-receipts-devnet-dec07.log)) |

The resources the app reads are at `/v1/coingecko/quotes`, `/featured`, `/pools`, `/candles/{address}`, `/check/{address}`, `/narratives`, `/whales`, `/holders/{pool}` and `/status` on the proxy, and `/v1/leaderboard/today` and `POST /v1/leaderboard/rounds` on the same server.

[Submission answers](SUBMISSION.md) · [Recording brief](FILM-BRIEF.md) · [Consumer Apps track](https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data/)


**Clash 1v1. Squad up. Play 150+ games.** Clashy is a mobile-first PvP trading game on Solana that does three things: 1v1 clashes (and
perps clashes and Royales) on one coin; squads that pool one chest, vote every call and go to war with rival squads; and
151 practice games on live prices. The live part of an on-chain clash (sealed picks, scoring every second, Royale rounds)
runs on a MagicBlock Ephemeral Rollup; escrow and settlement are on Solana. The 151 practice games run off chain with
paper money on live prices. Domain: clashy.fun (not hosted yet). Entry for MagicBlock's Solana Blitz v10 (Entertainment
Finance).
**Clashy is a PvP trading game on Solana: 1v1 clashes on one coin, squads that trade one shared chest by vote, and
165 short games on live prices.** Play it now at **[play.clashy.fun](https://play.clashy.fun)** (Solana devnet, test
USDC).

[![CI](https://github.com/KristenAB/clashy/actions/workflows/ci.yml/badge.svg)](https://github.com/KristenAB/clashy/actions/workflows/ci.yml)
[![Live checks](https://github.com/KristenAB/clashy/actions/workflows/live.yml/badge.svg)](https://github.com/KristenAB/clashy/actions/workflows/live.yml)

## Status (checked Dec 10, 2026)

| | Status |
|---|---|
| **Play** | Live: [play.clashy.fun](https://play.clashy.fun) (the Expo web app on Vercel). Landing: [clashy.fun](https://clashy.fun) |
| **Network** | **Solana devnet beta with test USDC** (mint `8Jb66Cfu…`, no value) and MagicBlock's devnet TEE rollup. **Mainnet is not deployed**; no real money moves anywhere |
| **Program** | **Devnet upgraded to the round-5 build `11e83ec` (SBPF v3, tag `<!-- n:devnet-tag -->v2.4.0-devnet<!-- /n -->`) at slot <!-- n:devnet-slot -->531,542,835<!-- /n --> (Dec 10 12:29 UTC, [upgrade tx](https://explorer.solana.com/tx/5WXJJ6dnYbWaHsd3QvS7yKfpi7iyzRVYSr2i4NEKtpz6jRuSeptpVBgg6nDkdXQcbwmyEPLmc3hocVTTnQNgSZX3?cluster=devnet))**: the round-5 contracts fixes are live on chain (a war trade enters at a price the crank pushes after it fires, never in the last minute, one direction and one full-size trade per side; two members to trade a side; the bell marked in slices; captaincy frozen from the declaration; squad records closable, the 40 older ones migrated; [docs/AUDIT.md](docs/AUDIT.md)); `chain/scripts/verify-build.sh` matches the deployed bytes and the devnet live check passes 22/22 ([TESTING.md](TESTING.md#december-10-round-5-contracts-fixes-read-these-first)). The hosted relay, crank, indexer, hedger, router and watch (VPS, commit `<!-- n:vps-commit -->8fac588<!-- /n -->`) and play.clashy.fun (`<!-- n:play-commit -->9d124a0<!-- /n -->`) run the round-5 war flow since Dec 10 12:38 UTC (the VPS redeployed at 13:02 UTC for the alert-only Telegram bot; play redeployed at 13:41 UTC with the public war page `/war`, and on Dec 12 06:42 UTC with Mainnet Lite at `/lite`, served by the key-less `lite` service at [clashy-lite.201-18-198-162.sslip.io](https://clashy-lite.201-18-198-162.sslip.io/lite/health)): the crank prices each war trade's entry and marks the bell. `scripts/check-live-commits.mjs` compares these two commits with the live relay `/health` and play's `/version.json` after every deploy (and Live checks warns when they drift). Before that: the round-4 build `5a4d50f` (tag `v2.3.0-devnet`) at slot 531,498,255 (Dec 10 09:30 UTC, [upgrade tx](https://explorer.solana.com/tx/5P9hRKoS4XCHtEv38GzVR4fzJ1dFqajxB1iMtE5YNcY6WndTwtxt4wBURJD4b85UPU8vrgt5sBppp4BkzmR2o6Rd?cluster=devnet)): the round-4 contracts fixes (a squad war is traded only by its enlisted members, weighted by their tickets, with a majority needed; captaincy frozen mid-war; open war positions marked by the crank at the bell; void only after the bell window; [docs/AUDIT.md](docs/AUDIT.md)); `chain/scripts/verify-build.sh` matches the deployed bytes and the devnet live check passes 22/22. The hosted relay, crank, indexer and hedger and play.clashy.fun run the round-4 commit `2fb312d` since Dec 10 10:00 UTC, and a Sign In With Solana player's game trades and 1v1 clash complete through that relay with its R4-4 guard on ([TESTING.md](TESTING.md#december-10-round-4-contracts-fixes)). Before that: the round-3 build `b0660eb` at slot 531,454,631 (Dec 10 06:36 UTC). Looser price bands for SOL, BTC and ETH are queued behind the 2-day admin timelock (Dec 12). The hosted relay, crank, indexer, hedger and router run the commit their relay `/health` names (`commit`; every image also carries it as its `org.opencontainers.image.revision` label), the social server's `/health` names its own, and play.clashy.fun serves the commit in its [`/version.json`](https://play.clashy.fun/version.json) ([chain/UPGRADE.md](chain/UPGRADE.md), "Round 3 upgrade"). Before that: the Dec 10 SBPF v3 upgrade of `eeeb42b` at slot 531,310,138 |
| **Backend** | Sponsor relay, price crank, social server and Phoenix hedger in Docker on one VPS (`*.201-18-198-162.sslip.io`); the devnet live check passes 22/22 (`chain/scripts/devnet-livecheck.ts`). The hosted relay answers `/health` (sponsor 6.58 SOL on Dec 10) and Sign In With Solana for wallet apps (a SIWS player's game trades and private clashes complete through it since relay fix `2355a41`, Dec 10, [TESTING.md](TESTING.md#december-10-devnet-end-to-end-after-the-round-3-upgrade)), and since Dec 10 its per-IP limits key on the real client address behind the proxy ([evidence](chain/evidence/2026-12-10-relay-trust-proxy.md)). The Live checks workflow probes all of it from outside on every push and on demand, and is scheduled every 6 hours, but GitHub had not fired a scheduled run on either mirror as of Dec 10 08:40 UTC; the VPS's own watch checks every minute and logs failures, but its Telegram alerts and an external pinger aren't set up yet ([docs/NICK.md](docs/NICK.md)) |
| **What is real** | On-chain clashes, Royales, squads and squad wars on devnet: escrow, MagicBlock VRF, sealed picks in the TEE, a crank scoring every second, Magic Action payouts ([proof table](#magicblock-proof)) |
| **What is simulated** | The perp legs behind the games. The hosted Phoenix hedger runs in **simulate mode** (`/status`: `"mode":"simulate","trader":null`): each eligible round is sized and routed as a Phoenix order and simulated against the live mainnet book, not filled. Real fills have only happened on a local mainnet fork ([below](#solana-perps--prediction-markets-dec-2026-a-perp-leg-behind-every-eligible-game)) |
| **Practice games** | 165 games on 33 engines, practice money, live Phoenix / Pacifica / Jupiter prices, off chain |
| **Android** | Release-signed devnet APK, version <!-- n:apk-version -->2.3.0<!-- /n --> (versionCode <!-- n:apk-version-code -->4<!-- /n -->), built Dec 10 from `cd39f20` (stamped in its manifest as `fun.clashy.commit` by `scripts/build-android.sh`) for the round-5 devnet program (`v2.4.0-devnet`, 121 instructions): squad wars as the program runs them, the public war page, perps clash fixes, faster load. It comes with a real phone wallet: **Mobile Wallet Adapter** (Seed Vault on Seeker, Phantom, Solflare). Store kit in [`app/store/`](app/store/), gameplay screenshots and the pre-submission list in [`docs/store/`](docs/store/README.md). `clashy.fun/download` serves this APK from the [`android-v2.3.0` release](https://github.com/nickthelegend/clashy/releases/tag/android-v2.3.0) (sha256 `<!-- n:apk-sha256 -->fa06e052<!-- /n -->…`, signer `daff0f2c…`). It still reaches the backend on the `*.201-18-198-162.sslip.io` names (the clashy.fun DNS records are pending). Not yet run on a physical phone against devnet. The previous 2.2.0 ([`android-v2.2.0`](https://github.com/nickthelegend/clashy/releases/tag/android-v2.2.0)) predates the round-5 program: its squad-war votes and war trades are refused on chain (`NoQuorum`, `WarPositionsList`/`NeedTwoVoters`), the rest works; the older 2.1.0 beta can't start 1v1 clashes, Royales or squad wars. Nothing is submitted to any store |
| **iOS** | Play in Safari at play.clashy.fun (Mobile Wallet Adapter is Android-only; no iOS build is shipped) |
| **Tests** | CI on every push ([ci.yml](.github/workflows/ci.yml)): <!-- n:rust-tests -->47<!-- /n --> program unit tests, the social-server tests (<!-- n:server-tests -->12<!-- /n -->, of which <!-- n:server-live-tests -->2<!-- /n --> devnet reads run in live.yml), the app typecheck and <!-- n:app-tests -->66<!-- /n --> app tests, the bot's offline replies, a production npm audit with an allowlist, a Docker image build and a check that the numbers in these docs match the repo. On every push, on demand and on a 6-hour schedule that GitHub had not yet fired as of Dec 10 ([live.yml](.github/workflows/live.yml)): ClashyBot against devnet (5 + 1 skipped without a Telegram token), the venue router against live Phoenix and Pacifica (13) and the NFT profile-picture reads. On program changes ([onchain.yml](.github/workflows/onchain.yml)): clippy, the relay guards, and the attack and game suites on a fresh local MagicBlock stack. **First all-green runs, Dec 10 at `ad793d0`:** [CI](https://github.com/KristenAB/clashy/actions/runs/48478843258), [Live checks](https://github.com/KristenAB/clashy/actions/runs/48478843295) and [On-chain](https://github.com/KristenAB/clashy/actions/runs/48478843327) (50 on-chain tests, 49 pass, 1 skipped); the same on the nickthelegend mirror ([CI](https://github.com/nickthelegend/clashy/actions/runs/48478853761), [On-chain](https://github.com/nickthelegend/clashy/actions/runs/48478853818)). Details: [TESTING.md](TESTING.md) |

**60-second path for a judge:** open [play.clashy.fun](https://play.clashy.fun) → sign in (email or Google, Privy) →
take the 100 test USDC → open a 1v1 clash (or play any game on the Play tab) → when it settles, open the settle
transaction on Solana Explorer from the result screen. Or read one finished clash end to end:
[one private duel, start to finish](#devnet-deployment).

**History note.** Clashy lives in two GitHub repos with **the same file tree at every push**:
[`KristenAB/clashy`](https://github.com/KristenAB/clashy) (re-authored on Dec 8, 2026: author dates are the original
ones, committer dates are not) and [`nickthelegend/clashy`](https://github.com/nickthelegend/clashy), whose commits
carry the same messages and dates under different hashes. **Every hash cited in these docs is a commit on
`KristenAB/clashy`'s `main`**; on the nickthelegend mirror, find the commit with the same message (or compare trees
with `git rev-parse <commit>^{tree}`). A third public repo,
[`nickthelegend/clashyfun-solana-hackathon`](https://github.com/nickthelegend/clashyfun-solana-hackathon), is the
Dev3pack submission snapshot: its `main` is still `b095b4b` (committed Nov 29, 2026 19:35 UTC).

## Solana Perps & Prediction Markets (Dec 2026): a perp leg behind every eligible game

Since Dec 3, 2026 (during the hackathon), every game whose call can be one honest position is sized and routed as a
**perp leg on Phoenix**, Solana's on-chain perps order book, managed while the round runs and closed reduce-only at the
bell. **Proven on a local fork of Solana mainnet and simulated against the live mainnet book; real fills need the
mainnet deploy and a funded Phoenix trader.** On the hosted devnet beta the hedger runs in simulate mode, so no
live-demo round opens a real position.

| Proof | Result | Where |
|---|---|---|
| Every eligible game on a local fork of Solana mainnet | 91 game receipts (recounted Dec 9 from `docs/proof/games/*.json`): 86 games closed every leg, 4 band rounds opened no position (as the app says), 1 failed (Pacifica's Gold Rush: Pacifica matches off chain, so there was no Solana order to execute). 147 legs: 142 opened, were marked (entry, mark, P&L) and closed flat with realised P&L, 87 of them against a labelled fork-only maker because mainnet makers don't refresh quotes on a fork, the rest against the copied mainnet book | [docs/GAME-PERPS.md](docs/GAME-PERPS.md), [docs/proof/games/](docs/proof/games/) |
| Every proven open against the live mainnet book | 142 of 142 simulate OK (unsigned; a flat public Phoenix trader as the stand-in signer; nothing sent) | `mainnetSimulation` in each receipt |
| App end to end on devnet on the round-3 program (Dec 10) | 12 of 13 game trades played in the app settled on chain at their bell by the scheduled tick's Magic Action, with the app showing the same payout and no `check_trade` from anyone (e.g. range-break [`5U2Xv5nx…`](https://explorer.solana.com/tx/5U2Xv5nxZvRrDK1qmEQDTmq8HrAYnNyY9W139wwa69yQWQbgoXRG5GPSwFKRvA3mML98FNVAc7m4V2U9gWceq5Td?cluster=devnet)); target-tap stayed practice (4.8% odds, outside the fair-odds window). A 1v1 clash whose bell was scored by MagicBlock's scheduled tick ([`3WbMaPb3…`](https://explorer.solana.com/tx/3WbMaPb3Z4aKyAuAsTmZqQiZYTC7Gc7mC2X2hWtb7aSGGK4ZisyVGsXF9b9T2jGCg1xsAFEDsm1gkiLTqGmkWiDM?cluster=devnet)). A squad war declared with enlisted tickets only: a member who didn't enlist withdrew from the chest mid-declare, and an early accept was refused (`WarNotice`); accept, fight and claims wait for the 1-day notice (Dec 11 07:04 UTC). These ran on a loopback relay. Through the hosted relay with a Sign In With Solana player (after relay fix `2355a41`), 3 of 3 game trades, a 100x liq-line perp among them, and a 1v1 clash settled at their bell by the scheduled tick ([`4tUnHWam…`](https://explorer.solana.com/tx/4tUnHWamShpYujnCj21ir4hLXAXkznpYVp6eMNkWD6YsosvtLWcxvUasr6Wm3dmjW1QvohEDutSSZagGTMguwWbp?cluster=devnet)). On the round-4 program and relay `2fb312d` (R4-4 live), 4 of 4 hosted-relay game trades (liq-line 100x, hot-streak, micro-scalp, path-pick) and a clash settled the same way, every relay call 200 ([`2HmsVpcz…`](https://explorer.solana.com/tx/2HmsVpczLNWNc4jy1adc2xy46aXpRkkKYbvHdPobaQGeEvQAac2ZbcnJeWMiUBFEXMbAyQxXpoXXWTZ5u5ukPVoE?cluster=devnet), [`2NystoNo…`](https://explorer.solana.com/tx/2NystoNoGyKK9RrmJ4GdXBmnTXjoE2CJNbnCuytF79fDYxk6V5fxyS9yPbY4BMiu9axWqtsmWUvqR8TRe2b343vn?cluster=devnet)), while a second signed-in wallet was refused a sponsor-only step on the first player's trade (403) and a compute-unit price of 145,000 (400) | [TESTING.md](TESTING.md#december-10-devnet-end-to-end-after-the-round-3-upgrade), [chain/evidence/e2e-game-trades-dec10-r3-run2.log](chain/evidence/e2e-game-trades-dec10-r3-run2.log), [chain/evidence/e2e-war-dec10-r3.log](chain/evidence/e2e-war-dec10-r3.log), [chain/evidence/hosted-relay-dec10-r3-trails.txt](chain/evidence/hosted-relay-dec10-r3-trails.txt), [chain/evidence/hosted-relay-dec10-r4-trails.txt](chain/evidence/hosted-relay-dec10-r4-trails.txt), [chain/evidence/relay-guard-dec10-r4-hosted.log](chain/evidence/relay-guard-dec10-r4-hosted.log) |
| App end to end on devnet after the v3 upgrade of `eeeb42b` (Dec 10, before round 3) | A 1v1 clash between two app players settled by Magic Action ([`3XCkudZw…`](https://explorer.solana.com/tx/3XCkudZw8pWPmoGtUSchceryt1ZCV17tCSeHb2zr4YwdYU5wC9LFPGf3UPmwdKabeRXjFNEkr9pXvAE5t18MoFWp?cluster=devnet)); 12 game trades played in the app settled on chain by the scheduled tick on MagicBlock's hosted rollup, 7 of them with the app showing the same payout; the rest are listed with their failures (an app-side race at the bell, two dropped relay sends refunded by the crank, a house-size refusal). After the fixes (`488a0cc` app, `2cede5a` relay) and a house top-up, a rerun of those games plus path-pick and move-roulette passed 7/7, each settled on chain with the app showing the same payout (e.g. price-tower [`2oRZrf5w…`](https://explorer.solana.com/tx/2oRZrf5w5fSnSUagXA5kiL3FTfaruxpJUMXGPqCh9jyWC4kv8kCn4Qe5JyPZFWFA6XmsHW9PjvsK2dXmcAKvQdmS?cluster=devnet)) | [TESTING.md](TESTING.md#december-10-devnet-after-the-sbpf-v3-upgrade), [chain/evidence/e2e-game-trades-devnet-dec10.log](chain/evidence/e2e-game-trades-devnet-dec10.log) |
| Game trades on devnet, live program | 6/6 (Dec 5): a perp, an "ends above" call and a band call settled by Magic Action; refusals; the cancel guard; the admin withdraw | [chain/evidence/trades-devnet-dec05.log](chain/evidence/trades-devnet-dec05.log) |
| Venue routing on devnet | 5/5 (Dec 5): SOL perp → Phoenix, WIF long and short → Pacifica perps, a BTC band → a dynamic Phoenix delta hedge, a BTC "ends above" → a Phoenix position sized to its delta; venue orders simulated on mainnet | [chain/evidence/venues-e2e-devnet-dec05.log](chain/evidence/venues-e2e-devnet-dec05.log) |
| Every game, judged | 151 rows (the games up to Nov 27), each with a still, its proof and a score | [docs/judge/JUDGE-TABLE.md](docs/judge/JUDGE-TABLE.md) |

**Real money** needs a stake at which every leg is at least one Phoenix lot (the app reads lot sizes live, so Draft
Duel starts at $33). A game whose round can't be one position (quizzes, towers, wheels) sits on the Quiz shelf as
"Practice. No market position." Mainnet is not deployed; real-money fills are signed by the founder only
([docs/MAINNET-RUN.md](docs/MAINNET-RUN.md)). What was built before the event is listed in
[HACKATHON_SUBMISSION_FORM-perps-pm.md](HACKATHON_SUBMISSION_FORM-perps-pm.md).

**Everything below runs on Solana devnet with test USDC. No real money moves anywhere.**

[![Clashy demo film v9: the story of two friends, Ana and Ben, who settle who reads the market better in a private 1v1 clash on Solana, then team up for a squad war, trash-talk in squad chat, and play the arena's games (5:27)](docs/media/clashy-demo-poster.jpg)](docs/media/clashy-demo.mp4)

**[Watch the demo film (5:27, 1080p)](docs/media/clashy-demo.mp4).** It is told as one story: two friends, Ana and Ben,
each think they read the market better, so they settle it on Clashy. App shots are iOS Simulator recordings (iPhone 17,
17 Pro and 17 Pro Max, real status bar, a ring on every tap) of the Clashy web app added to the home screen, running
live on Solana devnet and MagicBlock's TEE rollup on Nov 27, 2026, by fresh device test wallets. In order: the title;
onboarding in about six seconds (a name, and they're in); Ana opens a 5 USDC clash and Ben takes it, MagicBlock VRF
rolls SOL, both phones show the coin's chart and the tie rule before the sealed calls (Ana up, Ben down), 60 s scored
on the rollup, and Ben is paid 9.70 USDC (net +4.70 on a 5 USDC stake); the two team up as a squad with a shared chest
and fight a squad war where both squads call SOL down and the better return takes the pot; the live leaderboards, read from Solana (players by points from on-chain clashes, where Ben is 1st
with 75 points, and squads by real P&L); their squad's #general on
the rollup with MagicBlock stickers, both phones in step as Ben's reply arrives on Ana's; then, with no one to fight, the arena: all 151 games playing at once in one grid
that zooms out from a single game (each game recorded live for about 10 s in a desktop browser at phone size, its
buttons pressed by a script, `marketing/clashy-x/demo/allgames-rec.mjs` in the grokbot folder), then a few favourites: Tap Grid full screen and
Draw the Line on Bitcoin, and two walls of six practice games recorded live in a desktop browser at phone size; the web app on desktop;
the same clash's and war's transactions on Solana Explorer; an end card with no narration: the tagline and
store badges with their logos (App Store, Google Play, Seeker dApp Store and an Android APK download: all "coming soon"
at filming on Nov 27, when no Android build existed; Web: play in your browser). Trails:
[`chain/evidence/devnet-proof-nov27-ios-duel2.txt`](chain/evidence/devnet-proof-nov27-ios-duel2.txt),
[`chain/evidence/devnet-proof-nov27-ios-squad-rematch.txt`](chain/evidence/devnet-proof-nov27-ios-squad-rematch.txt),
[`chain/evidence/devnet-proof-nov27-ios-squad-war.txt`](chain/evidence/devnet-proof-nov27-ios-squad-war.txt). Off camera:
a scripted third wallet played the rival squad, and after each war's bell the open rival trade was closed with
`chain/scripts/close-war-trades.ts` (anyone may close after the window). The narration is the builder's own voice, cloned
(ElevenLabs, and a local Chatterbox model for the newer lines).

The loop: two players stake, MagicBlock VRF rolls one coin for both, each locks up or down privately inside MagicBlock's
TEE rollup, a crank scores the clash every second for 60 s, and a Magic Action pays the winner on Solana.
[Docs hub](docs/README.md) · [Features and proof](docs/FEATURES.md) · [Tests](TESTING.md) ·
[Submission form](HACKATHON_SUBMISSION_FORM.md) · [MagicBlock design](docs/MAGICBLOCK.md) ·
[Devnet record](docs/DEVNET.md) · [Security audit](docs/AUDIT.md)


## What Clashy does

Every staked mode below is an on-chain game on Solana devnet (test USDC, no real money); the live part runs on
MagicBlock. Instruction names are in the program, [`chain/programs/clashy/src/lib.rs`](chain/programs/clashy/src/lib.rs).
Where each feature lives and how it is proven: [docs/FEATURES.md](docs/FEATURES.md).

| Mode | How it plays | On chain, and the MagicBlock piece |
|---|---|---|
| **1v1 Clash** | Two players stake from $5 in the app (the program's minimum is 1 USDC). One coin is rolled for both; the pick screen shows that coin's price chart, then each calls up or down in secret; 60 s live (or a stock over an hour); the better call takes the pot minus the rake. Equal P&L is a tie and both stakes come back minus the same rake (`finish_duel` sets winner 3; since the Dec 9 audit fix M-4, `settle_duel` takes the rake on a tie too, so two wallets of one player can't farm free draws); a void refunds both in full. **The devnet rake is 0 since the Dec 9 upgrade** (landed at slot 531,310,138), so on devnet wins, ties and voids cost nothing; a build with a non-zero rake takes it on ties too. | Escrow `open_duel` / `join_duel` on Solana · **VRF** coin roll (`request_coin_roll`, `coin_roll_callback`) · picks sealed in the **Private ER (TEE)** with a **session key** (`lock_pick_session`) · **crank** scores every second (`tick_duel`) · **Magic Action** pays out on Solana |
| **USDC duel** (devnet showcase; called "perps clash" before Dec 10) | Long or short with leverage (up to 50× in the app, 100× in the program) for 60 s, stake against stake; liquidated means out. | The same duel pipeline; each crank tick checks liquidation |
| **Perps clash** (practice today; the business with mainnet) | Each player opens their own perps order on the same Phoenix market for 60 s; nothing passes between them and the best return on size (net P&L ÷ position size) wins, so leverage can't buy it. Against Clashy Bot, or a friend by link (async: the link carries the sharer's trade and score). Fills simulated on Phoenix's live book; no order sent. | None yet: practice runs on the device. With mainnet, each order is the player's own Phoenix order and Clashy earns a builder fee |
| **Royale** | Up to 16 players, $2 in. A call every round, with the round's price line drawn from its start price; a wrong call costs a heart; the players with the most hearts left split the pot. | **VRF** coin · round calls signed with **session keys** on the rollup (`call_round_session`) · **crank** resolves rounds (`tick_round`) · **Magic Action** pays the survivors on Solana (`settle_tournament`, sent by MagicBlock's TEE validator) |
| **Squads** | Any number of members pool USDC in one shared chest; a deposit buys chest shares. A member with chest shares proposes a call (coin, up or down, leverage up to 20×, size); members vote, weighted by their shares; the captain places it, and later closes it, at Clashy's crank-pushed Solana price feed (Coinbase prices), not MagicBlock's oracle. | On Solana, no MagicBlock piece: program-owned chest token account · `create_clan`, `join_clan`, `deposit_chest`, `propose`, `vote`, `execute_proposal`, `close_position` |
| **Squad war** | A captain stakes part of the chest against a rival squad; the rival accepts with the same stake; both squads trade by vote during the window; the better return takes both stakes into its chest. | `declare_war`, `accept_war`, `settle_war` on Solana, scored from the squads' trades at Clashy's crank-pushed Solana price feed (`solana_price`), not MagicBlock's oracle |
| **Weekly Cup** | Clash winnings settled this week plus Stash stock profit (the stock part is not limited to the week: holdings keep no buy dates); resets Monday. | Read from program accounts, nothing entered by hand |
| **Squad chat and the calls feed** | Each squad has `#general` and `#trades` channels (members only) with stickers, and there is a public feed of calls. | Channels and boards delegated to the rollup (`open_channel`, `post_message`, `post`) |
| **Stash** | Save USDC, set spending limits and breaks; buy tokenized stocks (not on devnet, which has no xStock pool; the buy passes on the local stack against a mainnet snapshot of the five xStock Orca Whirlpool pools). | `stash_save`, `set_limits`, `take_break`, `stash_invest` |
| **165 practice games** | Memes, perps, stocks, crypto and party games on live prices with practice money, on 33 engines (`app/src/games/catalog.ts`). Tap Grid plays full screen; Draw the Line (added Nov 27) has you draw the next 30 s against Clashy Bot. | Off chain, on purpose: free and instant |

### MagicBlock proof

One row per MagicBlock feature: where it is in the program and one devnet transaction that shows it (each one read
back with `getTransaction`). Code links are pinned to commit `8978241`, the program source devnet ran until Dec 10 (the Dec 9 audit fixes in `0473f65`
changed `lib.rs` after it; line numbers regenerated Dec 9 with `grep -n 'fn <name>'`). Solana links open on devnet; rollup links open MagicBlock's TEE rollup
through Explorer's custom-RPC setting. Devnet runs `eeeb42b` since the Dec 10 upgrade; the last three rows are from
after it, on MagicBlock's hosted `devnet-tee` 2.1.1 ([TESTING.md](TESTING.md#december-10-devnet-after-the-sbpf-v3-upgrade)).

| Feature | Code | Devnet transaction |
|---|---|---|
| Delegation to the TEE rollup | `delegate_private_duel` ([lib.rs:2418](https://github.com/KristenAB/clashy/blob/8978241/chain/programs/clashy/src/lib.rs#L2418)) | [`WdtSjg2a…`](https://explorer.solana.com/tx/WdtSjg2a61LVRNT4i6g8mbFMCZMkvLb1DkKzf8SgQYY1jUV9TJCoGFjuhFLaFHM61FoBXvDiF82MbnqPWyoKHyn?cluster=devnet) DelegatePrivateDuel (Solana) |
| VRF coin roll | `request_coin_roll` / `coin_roll_callback` ([lib.rs:1159](https://github.com/KristenAB/clashy/blob/8978241/chain/programs/clashy/src/lib.rs#L1159), [:1187](https://github.com/KristenAB/clashy/blob/8978241/chain/programs/clashy/src/lib.rs#L1187)) | [`2Zw2y1eK…`](https://explorer.solana.com/tx/2Zw2y1eKtUcCwezCpjLyhn5JJwTBTTaf9d1yKAdpAR7a4dd4xUEBG19TTk2BbsM4VkjzjD75QZDFpNHpkTXe2v71?cluster=devnet) CoinRollCallback, signed by MagicBlock's VRF oracle `vrfkfM4u…` (Solana) |
| Private ER (TEE) pick | `lock_pick_inner` ([lib.rs:406](https://github.com/KristenAB/clashy/blob/8978241/chain/programs/clashy/src/lib.rs#L406)), `lock_pick` ([:2434](https://github.com/KristenAB/clashy/blob/8978241/chain/programs/clashy/src/lib.rs#L2434)) | [`5XprAGcb…`](https://explorer.solana.com/tx/5XprAGcb1V3TPCXuPhsKAnhNbyru2jHbvwoeobFHdhjS6fbu9dgNqC4fgjcApU37z7SnVUmzPUcCPMdMuJQ4axL7?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app) LockPick (rollup) |
| Session keys | `check_session` ([lib.rs:460](https://github.com/KristenAB/clashy/blob/8978241/chain/programs/clashy/src/lib.rs#L460)), `lock_pick_session` / `call_round_session` ([:2442](https://github.com/KristenAB/clashy/blob/8978241/chain/programs/clashy/src/lib.rs#L2442), [:2450](https://github.com/KristenAB/clashy/blob/8978241/chain/programs/clashy/src/lib.rs#L2450)) | [`39c58MZ8…`](https://explorer.solana.com/tx/39c58MZ8THhCZHWRewCmX3mBxSq5FrbVXR27MSdZgLrZTY5RQPErDWgWac5tizxNsovtXJeLm8hYUicVqymgojTT?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app) CallRoundSession, signed by the relay and the player's session key (rollup, Nov 26) |
| Crank scheduled (ScheduleTask) | `schedule_ticks` ([lib.rs:2570](https://github.com/KristenAB/clashy/blob/8978241/chain/programs/clashy/src/lib.rs#L2570)), called by `start_private_duel` ([:2459](https://github.com/KristenAB/clashy/blob/8978241/chain/programs/clashy/src/lib.rs#L2459)) | [`45DauMxT…`](https://explorer.solana.com/tx/45DauMxTGoQnq3frKWPY48KR8b7pXAjsyTrBFKgfzuR7NrpaAFY56rvUcqEmDi8CL7EtMhfput8vkWz2Uh2NJ7r2?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app) StartPrivateDuel, logs `Scheduled task request with ID …` (rollup) |
| Crank tick + oracle price | `tick_duel` ([lib.rs:2307](https://github.com/KristenAB/clashy/blob/8978241/chain/programs/clashy/src/lib.rs#L2307)); `read_price` accepts MagicBlock's oracle owner `PriCems5…` ([price.rs:41](https://github.com/KristenAB/clashy/blob/8978241/chain/programs/clashy/src/price.rs#L41)) | [`4NHsJ6eh…`](https://explorer.solana.com/tx/4NHsJ6ehn78NCT9j285LXHCP7zduBmNkbLp75R4BucrAsaENDMD7YETCX8BBVVfw9gQ2eLynoNHBNM4cNuEuUL26?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app) TickDuel, signed by the TEE validator `MTEWGuqx…`, reads the ETH oracle account `5vaYr1hp…` (rollup) |
| Crank cancelled (CancelTask) | `cancel_ticks` ([lib.rs:2558](https://github.com/KristenAB/clashy/blob/8978241/chain/programs/clashy/src/lib.rs#L2558)) | [`5XckXUfd…`](https://explorer.solana.com/tx/5XckXUfdGfgS3iNWzBR5oa9Uw6SKFLTJ4xwbykXPtA3dUxsPtx2ZCzKRbLoP7ZQaitVN45CY14ebCHwUaS411abN?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app) the finishing TickDuel, logs `Successfully added cancel request for task …` (rollup) |
| Magic Action: duel payout | `settle_duel_action` ([lib.rs:307](https://github.com/KristenAB/clashy/blob/8978241/chain/programs/clashy/src/lib.rs#L307)), attached after commit and undelegate in `tick_duel` ([:2334](https://github.com/KristenAB/clashy/blob/8978241/chain/programs/clashy/src/lib.rs#L2334)) | [`3TRqj5wU…`](https://explorer.solana.com/tx/3TRqj5wUv7Euxm2kSfToEiKrrMvjnzgCzF3UQDQLQGkL4LcTNQ37nfwwvhJrbgABAwRA7SdcNHLuSgrvL9vfCMC5?cluster=devnet) ProcessUndelegation + SettleDuel, signed by the TEE validator `MTEWGuqx…` (Solana) |
| Magic Action: Royale payout | `settle_tournament_action` ([lib.rs:334](https://github.com/KristenAB/clashy/blob/8978241/chain/programs/clashy/src/lib.rs#L334)), attached in `tick_round` ([:2374](https://github.com/KristenAB/clashy/blob/8978241/chain/programs/clashy/src/lib.rs#L2374)) | [`KauWRCg6…`](https://explorer.solana.com/tx/KauWRCg6xyYhYCB4zuWN75UxYVQfVfGWBBgg9iqnhKDh1B4a177is8b3Z4e9h2aMh3KDmjRVXT5F5w5jNWACi87?cluster=devnet) ProcessUndelegation + SettleTournament, signed by the TEE validator `MTEWGuqx…` (Solana, Nov 26) |
| Scheduled tick on hosted 2.1.1 (Dec 10) | `tick_trade` + `scheduled_by_keeper` (N-3) | [`4zPpbhku…`](https://explorer.solana.com/tx/4zPpbhkumKxfGJ7f1eCGQdBiUyL6aKDjPYGfdP5dYGGiSxbAb3J2XP55tqZEeBKw8MDK5nEBRapnMq7bmXY8yQSQ?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app) (rollup), fired by MagicBlock's hosted cranker for a game trade played in the app |
| Magic Action: game-trade payout at the bell (Dec 10) | `settle_trade` after the scheduled tick's commit | [`5fBwM3HP…`](https://explorer.solana.com/tx/5fBwM3HPBh8rcAc3diM9txAquP12rQGNbSmWpiuMpQpVU7dnkoeZc9pAx3FEaeAboATekRpaFQCQZre1rHbYJKPo?cluster=devnet) (`ProcessUndelegation + SettleTrade`, sent by the validator) |
| Magic Action: 1v1 duel payout (Dec 10) | `settle_duel_action` | [`3XCkudZw…`](https://explorer.solana.com/tx/3XCkudZw8pWPmoGtUSchceryt1ZCV17tCSeHb2zr4YwdYU5wC9LFPGf3UPmwdKabeRXjFNEkr9pXvAE5t18MoFWp?cluster=devnet) (two app players, rake 0; [trail](chain/evidence/devnet-proof-dec10-duel.txt)) |

The two settles are version-1 transactions. Full trails: [`chain/evidence/devnet-proof.txt`](chain/evidence/devnet-proof.txt)
(Nov 25 duel), [`devnet-proof3.txt`](chain/evidence/devnet-proof3.txt) (the crank cancel),
[`devnet-proof-nov26.md`](chain/evidence/devnet-proof-nov26.md) (Nov 26 duel, Royale and squad war) and the Nov 27 trails
([`devnet-proof-nov27-ios-duel2.txt`](chain/evidence/devnet-proof-nov27-ios-duel2.txt), the film's SOL clash;
[`devnet-proof-nov27-ios-squad-rematch.txt`](chain/evidence/devnet-proof-nov27-ios-squad-rematch.txt), the film's squad
war and rematch; [`devnet-proof-nov27-ios-squad-war.txt`](chain/evidence/devnet-proof-nov27-ios-squad-war.txt);
[`devnet-proof-nov27-ios-duel.txt`](chain/evidence/devnet-proof-nov27-ios-duel.txt), an earlier iOS Simulator BTC duel
not in the current film;
[`devnet-proof-nov27-duel.txt`](chain/evidence/devnet-proof-nov27-duel.txt),
[`devnet-proof-nov27-royale.txt`](chain/evidence/devnet-proof-nov27-royale.txt), the last with 21 `CallRoundSession`
transactions). Every evidence file is listed in [docs/README.md](docs/README.md#evidence).

## Platforms

| Platform | Status |
|---|---|
| Web app | Live at [play.clashy.fun](https://play.clashy.fun) (Vercel; deployed with `scripts/deploy-web.sh`): the same Expo app exported for web, with a desktop layout on wide screens. Sign-in with Privy (email or Google) |
| Android | Release-signed APK (<!-- n:apk-version -->2.3.0<!-- /n -->, versionCode <!-- n:apk-version-code -->4<!-- /n -->, arm64-v8a, R8 + resource shrinking), built with `bash scripts/build-android.sh devnet`; signed through the config plugin [`app/plugins/with-release-signing.js`](app/plugins/with-release-signing.js), which refuses to package a release without the release key. The wallet is **Mobile Wallet Adapter** ([`app/src/chain/wallet.tsx`](app/src/chain/wallet.tsx)): Seed Vault, Phantom or Solflare sign in their own sheet, on `solana:devnet` for a devnet build and `solana:mainnet` for a mainnet build. The device test key is only for automated local/devnet runs (`EXPO_PUBLIC_CLASHY_DEV_WALLET=1`) |
| iOS | Same Expo codebase, not shipped: Mobile Wallet Adapter does not exist on iOS, so the native iOS build says "Setup required" and points to play.clashy.fun. The demo film's Nov 27 clash and squad war were played in the web app added to the iOS home screen, in iOS Simulators, with device test wallets |
| Solana dApp Store, Google Play, App Store | Not submitted. The dApp Store kit (512 px icon, 1200 × 600 banner, listing text, reviewer notes) is in [`app/store/`](app/store/) |

## After the Dec 8 deadline (Dec 12, 2026): Mainnet Lite

Live on Solana devnet with test USDC. Every perps clash prices off Phoenix's live mainnet book. Real-money legs are
proven on a mainnet fork and simulate cleanly against the live book. Mainnet Lite: your own wallet, your own position,
nothing held by us.

- **What it is.** Mainnet play with no Clashy program deploy and no house capital. A clash leg is the player's own
  SOL-PERP order on Phoenix, signed in their own wallet (Privy on the web, Mobile Wallet Adapter on Android); the
  Mainnet Lite server reads both players' fills from the chain and the better % return wins. **No pot on mainnet yet:
  you keep your own position; the win is Elo and trophies.** A passed squad vote becomes one order per member, each
  signed by that member; there is no pooled chest on mainnet. An optional SPL Memo receipt, paid by the player, links
  the venue transactions. In the app: Settings → Money → Mainnet Lite.
- **Proven on a local mainnet fork** (Dec 12, 25/25 checks, [log](chain/evidence/mainnet-lite-fork-dec12.log)): two
  throwaway players opened and closed real SOL-PERP legs, the server scored the clash from fork state (each score
  equal to that player's margin change to the quote lot), refused a leg outside the window, on the wrong side or
  market, not signed by the seat's wallet, replayed, or from another cluster, and a squad call fanned out to
  per-member signed orders plus a memo receipt. The 17 recorded transactions are replayed in CI
  ([TESTING.md](TESTING.md#december-12-mainnet-lite-after-the-dec-8-deadline)).
- **Squad copy in the app** (Dec 12, later). Squad members vote from their own wallets, one at a time. A passed squad
  call gets "Copy on mainnet (Mainnet Lite)", and each member signs their own order, closes it and can save a receipt;
  there is no pooled chest. The fork proof grew to 31/31 checks
  ([log](chain/evidence/mainnet-lite-fork-dec12-squad-vote.log)), and the same flow was clicked through in a browser
  at 375 and 1440 px.
- **Jupiter Perps legs (mainnet only).** A clash can trade on Jupiter Perps instead of Phoenix. The server reads the
  fill from the chain: the instant order itself, or the keeper's transaction that executed the player's request. Its
  score is checked against real mainnet round trips, where it equals what each position's collateral gained or lost.
- **Phoenix registration needs no invite.** Read-only on mainnet: Phoenix's no-referral onboarding registers a wallet
  that isn't whitelisted, leaves a trader that can deposit, and costs the player 0.0042536 SOL
  ([result](chain/evidence/phoenix-register-check-dec12.json)).
- **Hosting ready.** The `lite` service in `deploy/compose.vps.yml` (port 8794, `clashy-lite.201-18-198-162.sslip.io`).
- **Not yet on mainnet.** Nothing has been sent to mainnet. One real open and close needs Nick's go and his own wallet
  (about 0.02 SOL and 5–10 USDC); the steps are in [docs/MAINNET-LITE.md](docs/MAINNET-LITE.md).

## Status: live on Solana devnet with MagicBlock's Private Ephemeral Rollup, VRF, cranks and Magic Actions (deployed Nov 22, upgraded Nov 25, 2026)

> **Built before and after kickoff.** Solana Blitz v10 kicked off on Nov 20, 2026 at 14:00 UTC. The first version of
> the app, the website and the on-chain program was written before then. All of the MagicBlock work beyond delegation
> and VRF (cranks, the keeper, Magic Action payouts, private picks on the TEE rollup, oracle prices, session keys) was
> written after kickoff, on Nov 24-25 (from Nov 24 20:29 UTC). The commit ranges are in [Before and after kickoff](#before-and-after-kickoff).
> Check the event rules before submitting.

### Game trades: live on Solana devnet since Nov 29, 2026 (upgrade at slot 527528893)
Every mini-game round can now open an on-chain position matching the player's call (test USDC on devnet). The program side is a perp or a yes/no
prediction against a fully covered house desk. It is scored on the MagicBlock rollup against MagicBlock's oracle and
settled on Solana by a Magic Action. See [docs/GAME-TRADES.md](docs/GAME-TRADES.md).

| | |
|---|---|
| Program instructions | `init_desk`, `set_desk`, `open_trade`, `delegate_trade`, `start_trade`, `check_trade`, `void_trade`, `settle_trade`, `cancel_trade`, `set_market` (local commits from `08eae34`) |
| Devnet | **Deployed Nov 29** (program extended to 1,805,240 bytes and upgraded, [upgrade tx](https://explorer.solana.com/tx/4CC8FbvdehadXHnK9uin7EgSQtFKz5J198nDeJ8kAdW3XASCGoSDh8UEBBY3yTEcpRdn1YyhDqj7Hn8WDueyQqh6?cluster=devnet)); desk `9KMvJYYv…` with 36 markets and a 2,000 test-USDC house. The change is additive: two new account types, no existing account changed, and the devnet live check passes after it. Desk transactions: [docs/proof/devnet-trades-nov29.json](docs/proof/devnet-trades-nov29.json) |
| Games that trade | Of the 151 games up to Nov 27 (the 14 Dec 9 games are practice only): 36 on every round, 34 on some rounds, across 36 markets (34 MagicBlock oracle feeds plus 2 Clashy feeds). In 80, no single position matches the game's call; those say so on screen. |
| Tests | The program unit tests and the app pricing tests passed (19 and 5 then; <!-- n:rust-tests -->47<!-- /n --> and <!-- n:app-tests -->66<!-- /n --> app tests in <!-- n:app-test-files -->12<!-- /n --> files now). The 6 on-chain trade tests pass **on devnet** against MagicBlock's TEE rollup and oracle, settled by Magic Actions (Nov 29, e.g. a 10x SOL long +0.68% paid 5.033 USDC on 5), and on the local MagicBlock stack ([TESTING.md](TESTING.md)) |
| **Real Solana venues (Nov 29)** | Every live game trade is routed to a real Solana venue's market, all 36 markets long and short (on the hosted devnet beta the orders are simulated on mainnet, not sent): **Phoenix perps**, **Jupiter spot** (meme longs Phoenix doesn't list), **Pacifica perps** (their shorts, gold, silver), **Jupiter Prediction** (5/15-minute BTC/ETH Up/Down rounds) and a **dynamic Phoenix delta hedge** for band calls ([docs/VENUES.md](docs/VENUES.md)). Proven: every route end to end on devnet ([proof](docs/proof/venues-e2e-devnet.json)); Phoenix as real transactions on a local mainnet fork, 4/4 ([proof](docs/proof/phoenix-fork.json)); the venues' dry run 12/12 ([proof](docs/proof/venues-sim.json)) |
| **Real order book (Nov 29)** | Every live game trade is sized as a **Phoenix perps** order (Solana mainnet's on-chain order book) by the house hedger, which runs in simulate mode until a funded Phoenix trader exists: stake × leverage for a perp, the delta for a yes/no call, closed reduce-only at the bell. Each round's strip shows the Phoenix order. Mainnet dry run: register, deposit, seven real game-trade hedges (SOL, BTC, ETH, NVDA, FARTCOIN, kBONK, a yes/no call) and withdraw, **10/10 simulated OK on mainnet** with nothing sent ([docs/proof/phoenix-sim.json](docs/proof/phoenix-sim.json)). Live mode waits on a funded Phoenix trader: "Setup required" until then ([docs/SYSTEM-DESIGN.md §7](docs/SYSTEM-DESIGN.md)) |

### Mainnet: ready, not deployed (Nick's step)
Clashy is ready for Solana mainnet on MagicBlock's mainnet Private Ephemeral Rollup (`mainnet-tee.magicblock.app`,
validator `MTEWGuqx…`, the same identity as devnet-tee). A read-only check on Nov 29 confirmed every piece it needs is
live on mainnet: the delegation, VRF and session-key programs, the VRF base queue, the rollup identities, and all 34
oracle markets updating ([docs/proof/mainnet-checks.json](docs/proof/mainnet-checks.json)).
- **Deploy:** one command, after funding one address: `CLASHY_MAINNET_GO=yes bash chain/scripts/mainnet-deploy.sh --real-money`.
- **Rehearsal:** the same command ran on a local fork of mainnet ([docs/proof/mainnet-dryrun.json](docs/proof/mainnet-dryrun.json)).
- **Budget:** [docs/MAINNET.md](docs/MAINNET.md).

Real money stays off in the app until Nick switches it on. Every stake on every network first asks for a one-time 18+
confirmation. Money features are switched off by location, from one list that is pending lawyer review, and the mainnet
relay enforces that list itself ([docs/MAINNET.md](docs/MAINNET.md#geofence-and-18-gate-g6)).

<!-- mainnet:start -->
Not deployed to mainnet yet. `chain/scripts/mainnet-record.ts --readme` fills this table from the chain after the deploy.
<!-- mainnet:end -->

### Devnet deployment

| Piece | Address | Notes |
|---|---|---|
| Program `clashy` | [`FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS`](https://explorer.solana.com/address/FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS?cluster=devnet) | Anchor. [Initialized](https://explorer.solana.com/tx/4p3J8MfGMNSBjhiyjTLpA9T1CcnC1ewXb6bjgVBvawMuokZJCyQeF2jjJY4AxyY568CWYxKthMLPkiBvMJdsfD7o?cluster=devnet) Nov 22 02:27 UTC. Upgraded four times on Nov 25: [cranks, keeper, Magic Actions, private picks, oracle](https://explorer.solana.com/tx/4VJAbxj2mqY962jYCXSRhdrf86p3bGuyAkuGuhVFh8adfPC4XW32iNm7Tme8aWWdHyPXuJABskug16qnKQhGbwZw?cluster=devnet), [session keys](https://explorer.solana.com/tx/2bfRV8kMn2X3PWXwz7fxRamt1Akd1MhSQjWTviTvc6B3ydiyXh5Z6mLbgsgXVdoNQU8CpgHCv1sYnHbXbheydEJZ?cluster=devnet), [VRF callback fix and 0.5% Stash fee](https://explorer.solana.com/tx/jKQqVjuN48xpkFaKwkAwkwui86jg3nnKEx6L6CYYPLReu8zBEwQ4WVmfJMVVREFFz9vGfhaVNriYSHo6axhqSnt?cluster=devnet), [crank cancelled by the finishing tick](https://explorer.solana.com/tx/3LJSPdfkpULiu9HnWVaJxHh3rhLTew6rpRPwvS1NVwDZvHsnKejPYj5Fv8dMDEycfNH6sVrXZV3SXyfymyU944k6?cluster=devnet). Extended and upgraded Nov 29 at slot 527528893 (game trades). Program space: 1,805,240 bytes (the program data account is 1,805,285 bytes with its 45-byte header). Its first 1,767,536 bytes are the Nov 29 build (sha256 `51d42597…73b8df63`) and the rest is zero padding (checked Dec 9 with `solana program dump`). **Devnet upgraded to the SBPF v3 build of `eeeb42b` at slot 531,310,138 (Dec 10; Dec 9 20:55 UTC, [upgrade tx](https://explorer.solana.com/tx/4PsEVAQcnmmQYrbY1cYTuXuEfWNQcLa6zZSeZ5wzsMveLNT6YUhGRVeJajk4Xk9k6iickXHGBsUfu1uLzXCU4Yu?cluster=devnet))**, on-chain sha256 `c507d432…`, the same bytes as `chain/target/deploy-v3/clashy.so`. Devnet now only takes SBPF v3 builds: the upgrade used `chain/scripts/build-v3.sh` (1,706,256 bytes, smaller than the program space, so no extend) and was rehearsed locally on devnet's feature set first ([chain/UPGRADE.md](chain/UPGRADE.md), [runbook](docs/DEPLOY-RUNBOOK.md)). Upgrade authority: one deployer key, `6XdpT4…nYbe`. |
| Test USDC (stake currency) | [`8Jb66CfujsctN5VuoqJWBjhQcz2G7MZAtszgAziJEXiN`](https://explorer.solana.com/address/8Jb66CfujsctN5VuoqJWBjhQcz2G7MZAtszgAziJEXiN?cluster=devnet) | SPL token, 6 decimals. It has no value and exists only on devnet. |
| Ephemeral Rollup | `https://devnet-tee.magicblock.app` | MagicBlock's Private Ephemeral Rollup (TEE), validator `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo` (version: core 2.1.1 in the Dec 10 live check). Transactions need an auth token (valid 30 days); public reads need none. The Nov 22 runs used `devnet-as.magicblock.app` (validator `MAS1Dt9…`); feeds, boards and the squad channel were moved home from there with `admin_undelegate` and re-delegated to the TEE on Nov 25 (`chain/evidence/devnet-migrate.log`, `devnet-migrate2.log`). |
| Prices | SOL `ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu`, BTC `71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr`, ETH `5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG` | SOL, BTC and ETH read MagicBlock's oracle accounts. The five stocks (NVDA, TSLA, AAPL, SPY, GOOGL) keep Clashy's own crank-pushed feeds. |
| Keeper | `TRpZrvYjB4nBqpq36kEzoghkG7RMipuMZirFbXBwyPK` | A PDA delegated to the rollup. It signs the crank's commits. Its escrow `FxRMULTCDTT4xXbiwdacGDPtn5J9cM9jK2hqq8Jj13nE` is the account MagicBlock can charge for Magic Actions; its balance did not change during the Nov 25 MagicBlock runs (0.05065024 SOL at the start of `devnet-mb-test.log` and of the later `devnet-mb-cancel.log`). |
| VRF | queue [`Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh`](https://explorer.solana.com/address/Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh?cluster=devnet) | MagicBlock VRF program `Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz`. The callbacks are signed by their oracle `vrfkfM4uoisXZQPrFiS2brY4oMkU9EWjyvmvqaFd5AS`. `vrf_required = true`, so the commit-reveal fallback is refused. |
| Fee sponsor (relay) | Hosted relay (play.clashy.fun): [`6bhtfRbU979jnRLy7TipuNbqaqi8FmUfKUveRu3A7X2M`](https://explorer.solana.com/address/6bhtfRbU979jnRLy7TipuNbqaqi8FmUfKUveRu3A7X2M?cluster=devnet) (0.58 SOL on Dec 9, topped up to 6.58 SOL by Dec 10). Test runs from the Mac: [`AjdLmw9hedd9o1ATPRRQgxQKUDRop2Lmz79krZLEP4Hz`](https://explorer.solana.com/address/AjdLmw9hedd9o1ATPRRQgxQKUDRop2Lmz79krZLEP4Hz?cluster=devnet) (1.34 SOL) | Pays every Solana fee and rent for players, who hold 0 SOL. The hosted relay's `/info` names its sponsor. Magic Actions are sent by MagicBlock's TEE validator. |
| Base RPC | `https://rpc.magicblock.app/devnet` | The rake was 3% (300 bps) on the Nov 29 build; devnet's is 0 since the Dec 9 upgrade (the live check reads it from the config). The admin can change it (up to 10%) with `update_config`, behind the Dec 9 timelock. |

**One private duel through the app, start to finish** (Nov 25, 11:33–11:35 UTC, duel `3iqsLN25cTK2SMMHqLyvvQhDLKPDBfHPBEUWBjhx8PW4`,
two device-wallet players with 0 SOL; full trail of 100 transactions, 88 on the rollup, in
[`chain/evidence/devnet-proof.txt`](chain/evidence/devnet-proof.txt)):
[open](https://explorer.solana.com/tx/4eQDRFpkCtejM51giwd8MRPcoEgeKHmQLdRHhw7ThyNo8VpPGdNWnEu5NgcEARGqdCNnxp364hZQVySLQWMw2F6k?cluster=devnet) →
[join](https://explorer.solana.com/tx/2zh5WqipZtcJ3ciuQoLhLXtasJc8fVZkxA3RuyyG2GB7GHRiKHj7RYQMvzBrMqjyPyvF4B1Nd9WimThBDYnfY8gd?cluster=devnet) →
[VRF request](https://explorer.solana.com/tx/4iyNPdpSNGCtNocH52ouFeWPZWQbApD2ptWPvRKrzDm2TZeM7uwmFFzurqJJhfuhnw9Gh8XcaxJeVNkKJSgghaom?cluster=devnet) →
[VRF callback (ETH)](https://explorer.solana.com/tx/2Zw2y1eKtUcCwezCpjLyhn5JJwTBTTaf9d1yKAdpAR7a4dd4xUEBG19TTk2BbsM4VkjzjD75QZDFpNHpkTXe2v71?cluster=devnet) →
[open private picks](https://explorer.solana.com/tx/2sbsAPkPeLggFuJaKqZv63F4v52f6TcmnPGycHLzZoMcRHWFcvL9cU7EFgegoKcugh4HjfWnYQPM5dYfv7BdGfHq?cluster=devnet) →
[delegate to the TEE](https://explorer.solana.com/tx/WdtSjg2a61LVRNT4i6g8mbFMCZMkvLb1DkKzf8SgQYY1jUV9TJCoGFjuhFLaFHM61FoBXvDiF82MbnqPWyoKHyn?cluster=devnet) →
[lock pick A](https://explorer.solana.com/tx/5XprAGcb1V3TPCXuPhsKAnhNbyru2jHbvwoeobFHdhjS6fbu9dgNqC4fgjcApU37z7SnVUmzPUcCPMdMuJQ4axL7?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app) and
[lock pick B](https://explorer.solana.com/tx/3Z8DxDcXYhd68CFC2p95CNQbaTfzJo7TfbMTQvMa5jG1CxyaVM1zGSpGzcvdTmpCJf1AeJP8nC9RdVPHMAM4FKQm?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app) on the rollup →
[start](https://explorer.solana.com/tx/45DauMxTGoQnq3frKWPY48KR8b7pXAjsyTrBFKgfzuR7NrpaAFY56rvUcqEmDi8CL7EtMhfput8vkWz2Uh2NJ7r2?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app) →
one crank `TickDuel` per second for 60 s ([first](https://explorer.solana.com/tx/4NHsJ6ehn78NCT9j285LXHCP7zduBmNkbLp75R4BucrAsaENDMD7YETCX8BBVVfw9gQ2eLynoNHBNM4cNuEuUL26?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app), [last](https://explorer.solana.com/tx/49EUfL6UUTnqgGAKbaobDE9w3M8gpGkazXJVkTehaDiZkGaW5NoGTp8o6cvQpvCGNW8m6ABN9G7iWvVytY17XNu3?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app)) →
the Magic Action at 11:35:04: the duel is undelegated and `settle_duel` pays out in one Solana transaction signed by MagicBlock's TEE validator `MTEWGuqx…` ([ProcessUndelegation + SettleDuel](https://explorer.solana.com/tx/3TRqj5wUv7Euxm2kSfToEiKrrMvjnzgCzF3UQDQLQGkL4LcTNQ37nfwwvhJrbgABAwRA7SdcNHLuSgrvL9vfCMC5?cluster=devnet), [rollup side](https://explorer.solana.com/tx/mWYjHRgP7gacpxzJmHT9o1UP1qmfB5nptMisS1MeDt8qupje4KaCLMxKY3x2yM7FM8Ss6MrvsJKQgkLDpj9Te2B?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app)).
ETH went 1,639.80 → 1,638.63; player B called down and was paid 9.70 USDC (net +4.70 on a 5 USDC stake), player A
lost 5 USDC. After the duel went home, MagicBlock's scheduler tried the remaining ticks 11 more times; they failed because the duel had left the rollup,
and then the task was dropped. Since the devnet upgrade that evening, the finishing tick cancels its crank. 8 or 9 runs
the scheduler had already queued can still land in the next 3 s; each stops at the scheduler's own check
(`InvalidAccountOwner`, fee 0) before Clashy's program runs (`chain/evidence/devnet-proof-nov26.md`). Four failed VRF-oracle transactions also appear in the trail before the callback landed.

**One duel on the first deployment** (Nov 22, 04:43–04:45 UTC, on `devnet-as`, duel account `H6GpASV8…DG8t`; self-reported, no stored trail):
[open](https://explorer.solana.com/tx/QX8XN8N8sYrNF4DQw12SyDzfP82eJwVLpTxeahJqahdXiMcmja7R7rBoHXURgr6J2LDJRrw4DwLGfG5Xq4oc8X2?cluster=devnet) →
[join](https://explorer.solana.com/tx/oGzZJJrcEfiFJ6idseA34Ydwp8goXfF8ek8Way44BzpBrTwAkRHPNUzUu2WaZizWoe3EUY3qEdrrdgfiYNPKqWb?cluster=devnet) →
[VRF request](https://explorer.solana.com/tx/2x4UDrwcsgKjE9GfHD72hGqc9sP7nVowSUA7KeMuiQm8nhGwBejhxKNYx3xL4gxqvmtyVrSnYMKqASmVpLx876ZD?cluster=devnet) →
[VRF callback](https://explorer.solana.com/tx/35ej9Xz7f4PuoPZ5icHEJB2uronYG1MQiQxmHTHThfEmMf3vfS8pKv9tnRmNxRjhacxFRs5zPmqctTy8UFqP4VAs?cluster=devnet) →
[delegate to the rollup](https://explorer.solana.com/tx/3xGKFBWJDF61Tn6aemkYgDDTLBYtiimCxzyfjHgnVR2BPprzVXMXP8zPKduZiijjfZi1bg22t5ijCvF4XwGYr27Q?cluster=devnet) →
[start on the rollup](https://explorer.solana.com/tx/47CE3R16VZXTvc3XhCwQhGgtBF31ubZGvbKGWSuTtXPqAfLApVnuWcBd175TSncB7vgTVJtFW8xMeHrvA45NJmPk?cluster=custom&customUrl=https%3A%2F%2Fdevnet-as.magicblock.app) →
47 scoring checks on the rollup →
[settle on Solana](https://explorer.solana.com/tx/63Naj6C7Wttt8f666pJGhrWvuzHwJTLRSS9BVwLVynjW1yMuGjrU4ajSALcvCGT57HVrDW4VMry8h9fGKpJNiB7g?cluster=devnet).
The rollup links read devnet-as, which is no longer the configured rollup; it still served this history on Nov 25.
More, including a Royale, are in [HACKATHON_SUBMISSION_FORM.md](HACKATHON_SUBMISSION_FORM.md).

### What was tested on devnet

**Nov 25, on the TEE rollup:** all four tests in `chain/tests/magicblock.test.ts` passed in one run after the last
upgrade, `3LJSPdfk…` (`chain/evidence/devnet-mb-cancel.log`). Earlier that day they passed over two runs
(`devnet-mb-test.log`, `devnet-private.log`: the private duel first failed on a devnet mint timeout while funding a test
player).
- **Cranked duel:** VRF rolled BTC; keeper ticks 306 → 337; settled by a Magic Action 31.6 s after the start, with no
  transaction sent after the start; the finishing tick cancelled the crank.
- **Cranked Royale:** TSLA, 3 rounds; the survivor was paid 5.82 USDC; nobody resolved or settled by hand. The test
  asserts that player 1 made every round call through a MagicBlock session key (the log does not print the calls; the
  Nov 26 in-app Royale trail shows 12 `CallRoundSession` transactions).
- **Private duel:** picks locked inside the TEE. Player A's authenticated connection reads A's pick; player B's reads
  nothing. The clash then settled itself.
- **Keeper abuse:** an outsider cannot create or delegate the keeper.
- **Through the web app:** the private ETH duel above, played by two device-wallet players with 0 SOL. On Nov 26 a
  private duel, a 3-player Royale and a squad war were played the same way ([`chain/evidence/devnet-proof-nov26.md`](chain/evidence/devnet-proof-nov26.md)).
- **Nov 27:** a private SOL duel (101 txs, 89 on the rollup) and a 3-player Royale (112 txs, 100 on the rollup, 21
  session-key calls) in the app, then on iOS Simulators by fresh device test wallets: an earlier private BTC duel (94
  txs, 82 on the rollup; not in the current film), a squad war (19 Solana txs) and, in the web app on the iOS home
  screen, the demo film's private SOL duel (96 txs, 86 on the rollup, 61 crank ticks, 2 `LockPickSession`; Ben was paid 9.70 USDC, net +4.70 on a 5 USDC
  stake) and the film's squad war and rematch (27 Solana txs: the first war (13) and the rematch (14, 10:38:01–10:41:03
  UTC)) (`chain/evidence/devnet-proof-nov27-*.txt`).

**Nov 22, on devnet-as** (logs `chain/evidence/devnet-test-all.log`, `devnet-test-2.log`, `devnet-test-3.log`,
`devnet-test-4.log`, `devnet-test-clashy.log`). No single run was all green: each test below passed in at least one
run, several only after reruns.
- **Knockout duel:** open, join, VRF coin roll, sealed picks, live scoring on the rollup, then settlement with rake and
  Elo.
- **VRF:** VRF is required; the commit-reveal roll and a forged callback are both refused.
- **Royale:** USDC entries, a VRF coin, calls and rounds on the rollup, and survivors split the pot.
- **Perps:** a 25× vs 25× clash settles at the bell, a 50× long is liquidated by a 2.5% drop (price staged with the
  crank key), and leverage above 100× is refused.
- **Safety:** a live duel nobody finishes is voided and refunds both stakes.
- **Social:** clans (chest shares, votes, a trade closed at the Solana price, clan war), squads, names, safety limits,
  the calls feed and clan chat on the rollup.
- **Relay:** the sponsor relay refuses bad requests and a forged Privy token. The zero-SOL sponsored-player test failed
  on devnet (it needs a real Privy sign-in); it passed on the local stack on Nov 26 (`suite-sponsor-nov26.log`).
- **Through the web app:** two players reported a crypto clash, a leveraged duel (now "USDC duel") and an on-chain Royale. No transaction
  links were kept for those runs, so the Nov 25 duel above is the in-app proof.

### Not on devnet

- **Stash stock buys.** Buying a tokenized stock (for example NVIDIA) goes through an Orca xStock pool, and devnet has
  no such pool. The buy passes on the local stack against a mainnet snapshot of the five xStock Whirlpool pools (Nov 26,
  `suite-brief-nov26.log`). Stash savings do work on devnet.
- **Nothing is on mainnet.** The program is not deployed there, and no real money moves anywhere. The open Medium
  findings and the follow-ups to the three mitigated Highs in [docs/AUDIT.md](docs/AUDIT.md) gate mainnet. The Nov 25
  MagicBlock code has not been audited yet.
- **Hosting is one shared VPS.** play.clashy.fun and clashy.fun are on Vercel; the relay, crank, social server and
  hedger run in Docker on one VPS behind `sslip.io` hostnames, with no CDN. Monitoring: the Live checks workflow probes
  the hosted services from outside on every push and on demand (its 6-hour schedule had not fired as of Dec 10), and the VPS's `watch` service checks 9 things a minute but only logs
  them, because its Telegram alerts and an external pinger still need Nick's accounts ([docs/NICK.md](docs/NICK.md)). The devnet runs before Nov 29 used a Mac.
- **No store submission.** Nothing is submitted to the App Store, Google Play or the Solana dApp Store. The Android APK
  is a devnet beta.
- **Phone wallets on the hosted relay.** The Android app signs with Mobile Wallet Adapter and sends the relay a Sign In
  With Solana proof instead of a Privy token ([`app/src/chain/walletSiws.ts`](app/src/chain/walletSiws.ts)). The
  hosted relay has accepted that proof since Dec 10 (`/info` names the SIWS domain `play.clashy.fun`), but no session
  from a real phone wallet against it is recorded yet.

### Who can change the program

Players cannot change a game's coin, prices or payout. The Clashy admin still can change the rules: the program is
upgradeable by one deployer key (`6XdpT4…nYbe`), and `update_config` lets the admin change the rake (up to 10%), the
treasury and `vrf_required`. The crank key sets the five stock prices. Moving the upgrade and admin keys to a Squads
multisig is the mainnet plan; it is not done.

### Before and after kickoff

Solana Blitz v10 ran from Nov 20, 2026 14:00 UTC to Nov 27, 2026 14:00 UTC (MagicBlock's events list). All times
below are author times in UTC (`TZ=UTC git log --format=%ad`); the Dec 8 re-author kept author dates and rewrote
committer dates, so the hashes below are the ones on `main`.

| Range | Commits | When (UTC) | What |
|---|---|---|---|
| `3eefa64..2c64ea6` | 154 | Nov 15 09:43 to Nov 20 07:13 (before kickoff) | The website, art and app; the first Anchor program (duels, commit-reveal picks, Ephemeral Rollup delegation, VRF coin rolls, Royale, clans and wars, perps, rake and Elo; `lib.rs` was 2,618 lines); the sponsor relay; the security audit and its fixes; the local MagicBlock stack and tests; chat, stickers and the first tour |
| `1a12467..7d15a21` | 15 | Nov 20 14:49 to Nov 22 04:47 (after kickoff) | The white tour card, the practice games and the game kit (the first three commits landed at 14:49 UTC, 49 minutes after kickoff, so part of that work was written before it); the beta legal pages; `close_duel` (45 program lines); the devnet test USDC and faucet; the first devnet deploy and test run; the Royale stock-coin fix; the faucet limits; the devnet record |
| `2ca3149..957a22d` | 10 | Nov 24 20:29 to Nov 25 11:37 (after kickoff) | README and submission form; **MagicBlock cranks, the keeper PDA, Magic Action payouts, private picks on the TEE rollup, MagicBlock oracle prices** (program, app and tests); the app's MagicBlock track and Live on MagicBlock screen; session keys (`lock_pick_session`, `call_round_session`); the VRF callback fix; the 0.5% Stash trading fee; TEE authentication; the three devnet upgrades and the TEE test runs; result Lottie animations; the sealed-in-TEE duel card; `scripts/devnet-proof.ts` |
| `9ebc2e1..a6a7fa9` | 9 | Nov 25 11:54 to 17:56 (after kickoff) | Session keys in the app (private picks signed on the device); the claims audit of docs and site copy; the finishing crank tick cancels its MagicBlock task (the fourth devnet upgrade, `3LJSPdfk…`); Lottie on phones; the clay sprite animations in live clashes; two duel-screen fixes found while filming |
| `ebfc4e9..b98d855` | 15 | Nov 26 04:39 to 22:52 (after kickoff) | Docs and evidence: the cited test logs, the Nov 26 test re-run (TESTING.md), the read-only devnet live check, the proof scripts and the Nov 26 trails, this README. App UI: sprite animations, live-clash polish, the Play tab, the squad leverage vote (62 app files, +376/−112 from `a6a7fa9` to `b98d855`). Landing: the Squads rename. The program, tests, server and `web/` are unchanged |
| `4e88151..2af04e8`, then doc commits | 17 to `2af04e8` | Nov 26 23:09 to Nov 27 10:29, then Nov 27 (after kickoff) | Docs, form and the demo films v4 to v6; the Nov 27 devnet trails. App (17 files, +405/−27 from `b98d855`): the coin's price chart before the call (clash and Royale), the tie line, the Clash again fix, Tap Grid full screen, Draw the Line (151 games), its tour, the Web Crypto polyfill for phones. The new tagline in the app, `landing/` and `web/` (7 lines in `web/`). `chain/scripts`: `close-war-trades.ts` and the Royale and squad proof scripts. The program, tests and server are unchanged |

During the Blitz the program grew by 1,039 lines and lost 74 (`git diff --shortstat 2c64ea6 2af04e8 -- chain/programs`);
the Nov 27-29 game trades added 826 more (`2af04e8..8978241`), and the Dec 9 audit fixes more after that. `lib.rs` is
now <!-- n:lib-rs-lines -->6,507<!-- /n --> lines and the program source <!-- n:program-lines -->8,413<!-- /n --> (`node scripts/doc-numbers.mjs --print`).

### Details

- **On-chain:** the Anchor program runs end to end on a local MagicBlock stack (Solana validator + Ephemeral Rollup)
  and on devnet: escrowed knockout duels, sealed picks (commit-reveal or private TEE picks), live scoring on the
  rollup, settlement with rake and Elo, clans with vote-run chest trades, clan wars and Royale tournaments. **Money is
  USDC only**: players never hold SOL, a sponsor relay pays every fee and rent. Latest local run (Nov 26, MagicBlock
  validator 1.1.1 over Agave 4.5.0-beta.0): magicblock 4/4, clashy 5/5, perps 3/3, brief 9/9, void 1/1, sponsor relay
  5/5, practice clash 5/5, live order books 7/7, 13/13 Rust unit tests and the social server 4/4 (those two suites are
  <!-- n:rust-tests -->47<!-- /n --> and <!-- n:server-tests -->12<!-- /n --> tests now), every test player at 0 SOL ([TESTING.md](TESTING.md), logs in `chain/evidence/*-nov26.log`). See [chain/README.md](chain/README.md), [chain/TESTING.md](chain/TESTING.md) and
  [docs/DEVNET.md](docs/DEVNET.md).
- **MagicBlock VRF rolls the coin of every on-chain duel and Royale:** proven locally with MagicBlock's own
  `vrf-oracle`, and on devnet with their hosted oracle. Practice games roll their coin in the app.
- **MagicBlock end to end:** cranks score every live clash each second, the keeper commits the result, a Magic Action
  pays it out on Solana, picks can be locked privately in the TEE, and SOL/BTC/ETH read MagicBlock's oracle. See
  [docs/MAGICBLOCK.md](docs/MAGICBLOCK.md).
- **v2 (Nov 19, 2026):**
  - **Trades:** tap any trade for its own page: profit and ROI, real candles with Open and Close pins, details, and
    Copy trade.
  - **Charts:** every chart has a crosshair (hover or drag).
  - **Desktop:** an order-book trading terminal on wide screens.
  - **Social:** Instagram-style Chats with DMs, notifications and follow requests; Follow and Message on profiles;
    Edit profile.
  - **Stickers:** a Telegram-style emoji + sticker keyboard in every DM and squad chat, with 10 clay sticker packs
    (Clashy, Perps, Solana, Solana DeFi, Solana Apps, MagicBlock, BONK, dogwifhat, Meme Zoo, Supercycle). It has
    search, recents, favourites, a long-press preview and sticker suggestions as you type. Emoji-only messages show big.
    Live taunts in a clash go to your rival in real time.
  - **Chat:** WhatsApp-style threads in DMs and squad channels. Bubbles have tails, with the time and read ticks
    inside. A faint Clashy doodle wallpaper sits behind them. Swipe a message to reply. Long-press it over a
    blurred chat for six quick reactions (or any emoji), Reply, Copy and the author's profile. A scroll-to-bottom
    button counts new messages. The composer has an emoji key, 📎 shortcuts (Clash, Stickers, Emoji, Profile or
    the squad page), a field that grows as you type, and a round send button that is a quick 🔥 when empty.
    Replies and reactions are ordinary messages underneath, so squad ones are on chain too.
  - **Guided tour:** on first run, a spotlight walkthrough shows a new player every item on Home and every tab: each
    tab button, the Play tab's game tiles one by one, the squad chest and challenges, and the stats, rank and history on
    You. The screen dims, the item is cut out with a lavender ring, and a white card (XORR's walkthrough style) gives a
    short title, one line on what to do, a step counter, Back, Next and Skip. It switches tabs and scrolls by itself,
    and skips anything that isn't on screen. 25 inner screens and every game get their own short tour on the first
    visit. Replay it from Settings → Take the tour again. Code: [app/src/tour/](app/src/tour/).
  - **Games:** 165 games on live prices ([docs/GAMES.md](docs/GAMES.md)): memecoins, perps, US stocks, crypto and party
    games. Some examples:
    - tap trading on a price grid (Tap Grid, which plays full screen, and Meme Grid), drawing the next 30 seconds on the
      chart (Draw the Line, Nov 27), More or Less lines (More or Less, Power Play), a tower climb,
      Mines on the day's red markets, roulette on the move;
    - replays of real candles (Rewind, Call the Close, Who's That Chart), one live candle (Candle Call, Wick Duel),
      whole-path calls (Path Pick), same-or-split pairs (In Sync), and a pre-set exit (Exit Plan);
    - races (Meme Sprint, Pair Pick, Chip War);
    - cash-outs (Rocket, Rug Radar, Leverage Ladder);
    - liquidation games (Knockout, Safe Zone);
    - quick calls in a streak (Hot Streak, Gauntlet);
    - instant quizzes (Cap or No Cap, Better Day);
    - brackets, bingo, drafts, and a royale against seven bots.

    They run on 33 engines, all driven by one shared stream of Phoenix and Pacifica mark prices (every market the two
    venues list; about 110 on Nov 20), plus Jupiter data for pump.fun coins. Fixed payouts are priced from each
    market's live volatility. All games use practice money, solo or against Clashy Bot. In up/down games the bot always
    takes the other side; in some engines (race, guess, snipe, royale) it picks at random. Each round ends on a receipt
    of real prices. Ideas came from two Grok sessions and research on what ships today (tap trading, PrizePicks,
    chart-replay quizzes), and the game icons are new clay art. Code: [app/src/games/](app/src/games/) and [app/src/app/games/](app/src/app/games/).
  - **Game kit:** every piece the games are built from, in one import (`@/games/kit`): style tokens, the round API,
    bell and market helpers, real past candles, the price and candle charts, the controls, and the screen pieces (game
    cards, hero, result card). [docs/GAME-KIT.md](docs/GAME-KIT.md) lists them and how to add a game or an engine;
    /games/kit shows them all live.
  - **Squads:** a squad podium, and squad search in the search drawer.
  - **Art:** Lottie onboarding and a squad war scene; vector Lottie results (win, lose, liquidated, dead heat) since
    Nov 25.
  - **Backend:** the social server ([server/](server/)) and the whole backend in Docker
    ([docker/README.md](docker/README.md)).
  - **Security audit:** [docs/AUDIT.md](docs/AUDIT.md), an internal review against Trail of Bits' Solana and
    insecure-defaults checklists, in three separate read-only review passes. All 4 Criticals are fixed; the relay ones
    have tests, and P1 was checked by code review only. The audit predates the Nov 25 MagicBlock code.
  - **Archive and database:** every call and squad message is archived by `chain/scripts/indexer.ts`. Storage is
    SQLite on testnet and Supabase Postgres on mainnet (`CLASHY_DATABASE_URL`).
  - **Deploying:** `bash deploy/up.sh testnet|mainnet` (settings in `deploy/*.env.example`), followed by a read-only
    preflight. The devnet backend has run on the VPS this way since Nov 29; the mainnet hosts are not set up.
  - **System design and costs:** [docs/SYSTEM-DESIGN.md](docs/SYSTEM-DESIGN.md). It plans for 100 players (load-test
    script `server/test/load.ts`; no run output is stored in the repo) and an exact-size mainnet deploy (5.22 SOL rent for
    the 2,026,112-byte build of `eeeb42b` at mainnet's Dec 10 rent rate; fund 6.7 SOL, [docs/MAINNET.md](docs/MAINNET.md)).
- **App:** the practice games run on live prices with no money. Three screens play the real program on the local
  stack or on devnet: **On-chain duel** (commit-reveal or private TEE picks), **On-chain Royale** and **On-chain clan**
  (chest, votes, wars), plus a **Live on MagicBlock** screen that reads the config, keeper and oracle accounts. On web
  you sign in with **Privy** (email or Google); Privy makes a Solana wallet that holds USDC, signs silently inside the
  game, and lets you send USDC out or export the key. The devnet relay hands out 100 test USDC. On Android the wallet
  app on the phone signs through Mobile Wallet Adapter (`app/src/chain/wallet.tsx`); automated runs use device test
  keys. In-game moves (the private pick lock and Royale calls) are signed by a MagicBlock session key the
  app keeps on the device for 6 hours.

## Layout

| Path | What |
|---|---|
| `app/` | Expo app (web at play.clashy.fun; Android release APK; store kit in `app/store/`): on-chain duels, Royale and clans, 165 practice games on 33 engines, ranks, chat, squads and the tour |
| `bot/` | ClashyBot, the Telegram bot: live on-chain leaderboard, knockout feed, prices (reads the program on devnet) |
| `chain/` | Anchor program `clashy`, local MagicBlock stack launcher (with the local USDC mint), price crank, sponsor relay, mainnet-fork Phoenix trade, tests |
| `server/` | Social server: DMs, follows, follow requests, notifications, bios (Node, built-in SQLite, wallet sign-in) |
| `docker/`, `docker-compose.yml` | The backend in containers: relay, crank, social, web, the local chain, Caddy |
| `landing/` | The landing page at [clashy.fun](https://clashy.fun) (Vite + React): clay animation clips, the Arena demo, the waitlist, `/download` |
| `assets/` | Brand, 3D/clay art and clay animation clips (`assets/SOURCES.md` says how each was made) |
| `docs/` | Start at [docs/README.md](docs/README.md). MagicBlock, devnet, features, audit and system design; game design, mini-games, launch and the real-trades plan are planning documents, not built |

## Architecture

```text
 Player (Expo app: web, Android)             holds test USDC only, 0 SOL; Privy wallet on web, Mobile Wallet Adapter on Android
   │  signs moves                                   │ in-game moves (pick lock, Royale calls) by a 6-hour MagicBlock session key
   ▼                                                ▼
 Sponsor relay (chain/scripts/sponsor.ts)  ── pays every Solana fee and rent, co-signs only Clashy player instructions
   │
   ├─► Solana devnet: program `clashy` (Anchor)
   │      open / join duel (USDC into an escrow PDA) · request_coin_roll ─► MagicBlock VRF ─► coin_roll_callback
   │      delegate the duel and the private pick accounts to the rollup
   │      settle_duel (pot minus 3% rake, Elo) ◄── Magic Action after commit and undelegate
   │
   └─► MagicBlock Private Ephemeral Rollup (devnet-tee, TEE validator MTEW…)
          lock_pick: each pick is a private account the rival cannot read until the start (the relay co-signs the lock)
          start ─► schedules a crank: tick_duel / tick_round every 1,000 ms, no player online
          prices: MagicBlock oracle accounts (SOL, BTC, ETH); Clashy crank feeds for five stocks
          finishing tick ─► keeper PDA commits and undelegates, cancels its crank, Magic Action settles on Solana

 Social server (server/): DMs, follows, notifications · indexer: archives calls and squad messages
 Practice games: 165 games in the app on live Phoenix / Pacifica / Jupiter prices, practice money, off chain
```

The step-by-step flow, with the MagicBlock feature behind each step, is in [docs/MAGICBLOCK.md](docs/MAGICBLOCK.md);
capacity and costs are in [docs/SYSTEM-DESIGN.md](docs/SYSTEM-DESIGN.md).

## How to run

Tools: Node 24 (CI uses 24), Rust with Anchor 0.32.1, the Solana CLI, and MagicBlock's validator CLI
(`npm i -g @magicblock-labs/ephemeral-validator@1.1.1`).

**Check the devnet deployment (read-only, no keys):**

```bash
cd chain && npm install
npx tsx scripts/devnet-livecheck.ts
```

**Local MagicBlock stack and every test:**

```bash
cd chain && npm install && anchor build
CLASHY_RESET=1 bash scripts/localnet.sh       # base :8999, MagicBlock rollup :7799, vrf-oracle; deploys the program
cargo test -p clashy --lib
for t in magicblock clashy perps brief void sponsor; do npx tsx --test --test-concurrency=1 tests/$t.test.ts; done
npx tsx scripts/crank.ts &                     # prices, for practice-clash.test.ts and the app
npx tsx scripts/sponsor.ts &                   # the relay on :8790, for markets.test.ts and the app
npx tsx --test tests/practice-clash.test.ts tests/markets.test.ts
(cd ../server && npm install && npm test)
```

**The app against the local stack:** with the stack, crank and relay running,
`cd app && npm install && EXPO_PUBLIC_CLASHY_DEV_WALLET=1 npx expo start --web --port 8098` gives each browser tab its
own device test wallet, so two tabs can clash each other. Without that variable the web app signs in with Privy.

**Against devnet:** `source chain/.devnet.env` (gitignored; endpoints and key paths), then run the crank and relay as
in [docs/DEVNET.md](docs/DEVNET.md#running-the-backend-against-devnet-from-chain). The whole backend in Docker:
[docker/README.md](docker/README.md); a server deploy: [docs/DEPLOY-RUNBOOK.md](docs/DEPLOY-RUNBOOK.md).

## Website

The landing page is [`landing/`](landing/) (Vite + React), live at [clashy.fun](https://clashy.fun):

```bash
cd landing
npm install
npm run dev
npm run build
```

It has the hero with the clay mascot, the Arena widget (`landing/src/components/arena/`), the leaderboard strip, store
badges, the waitlist (it posts emails to the social server) and `/download`. The older `web/` landing was never
deployed and was removed on Dec 9.

**Android APK:** `bash scripts/build-android.sh devnet` (release-signed; needs the release keystore's properties file,
see the script).

## Credits

3D art generated with ChatGPT. MIT License, Copyright (c) 2026 Nivesh Gajengi.
