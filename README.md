# Clashy

## Long Tail edition for CoinGecko

**Open Games: six games on CoinGecko data.** Back a trending coin against Clashy Bot for one minute (Trending War), call the next one-minute candle on a Solana meme pool that launched today (Fresh Pool), or pick which of the three busiest new pools pumps most in the next minute (Pick the Pump). Since 12 Dec: back a whole narrative, a CoinGecko category traded as a market-cap-weighted basket of its biggest coins, against Clashy Bot's for five minutes (**Category War**); call whether a pool launched today **holds or breaks** a floor over ten minutes, at odds measured from CoinGecko's own candles (**Survive Ten**); or **follow or fade** a $1,000+ trade that just hit a trending Solana pool (**Whale Call**). Every fresh pool carries a **rug check** (green, amber or red) before you pick it. Fresh Pool and Pick the Pump calls are committed on Solana devnet before their minute and ranked on a **daily leaderboard** that Clashy scores itself on CoinGecko candles. All six play on the device’s practice balance, so a newcomer needs no funded wallet. When a round ends, your wallet writes a receipt of the CoinGecko numbers that decided it to Solana devnet, and the result card links it on Solana Explorer. Direct routes are `/games`, `/games/trending-war`, `/games/fresh-pool`, `/games/pick-the-pump`, `/games/category-war`, `/games/survive-ten` and `/games/whale-call`. Consumer Apps track.

<p>
<img src="docs/screens/longtail-games.jpg" width="200" alt="Games at 375 px: today's featured clash coins from CoinGecko trending, the three edition games and today's leaderboard">
<img src="docs/screens/longtail-trending-war.jpg" width="200" alt="Trending War: two CoinGecko-trending coins with their logos and live prices; Clashy Bot backs the other one">
<img src="docs/screens/longtail-fresh-pool-call.jpg" width="200" alt="Fresh Pool: a Solana pool launched today, its rug check, and its closed one-minute candles from GeckoTerminal">
<img src="docs/screens/longtail-pick-result.jpg" width="200" alt="Pick the Pump result: settled on the next full minute's candles, with the data credit">
</p>

*Production web build at 375 px, 10 Dec 2026, keyless CoinGecko. That build has no Privy app id, so the result card names the setup gap instead of a receipt; the devnet receipts below come from the same code path on 7 Dec.*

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

## Solana Perps & Prediction Markets (Dec 2026): a real perp behind every game

Every call you make in a Clashy game is a real position. Since Dec 3, 2026 (during the hackathon), every game whose
call can be one honest position opens it as a **perp leg on Phoenix**, Solana's on-chain perps order book. The leg is
managed while the round runs and closed reduce-only at the bell.

| Proof | Result | Where |
|---|---|---|
| Every eligible game on a local fork of Solana mainnet | 89 of 89 games, 145 legs: 141 opened, were marked (entry, mark, P&L) and closed flat with realised P&L (54 against the copied mainnet book, 87 against a labelled fork-only maker because mainnet makers don't refresh quotes on a fork); 4 band rounds opened no position, as the app says | [docs/GAME-PERPS.md](docs/GAME-PERPS.md), [docs/proof/games/](docs/proof/games/) |
| Every proven open against the live mainnet book | 142 of 142 simulate OK (unsigned; a flat public Phoenix trader as the stand-in signer; nothing sent) | `mainnetSimulation` in each receipt |
| Game trades on devnet, live program | 6/6 (Dec 5): a perp, an "ends above" call and a band call settled by Magic Action; refusals; the cancel guard; the admin withdraw | [chain/evidence/trades-devnet-dec05.log](chain/evidence/trades-devnet-dec05.log) |
| Venue routing on devnet | 5/5 (Dec 5): SOL perp → Phoenix, WIF long and short → Pacifica perps, a BTC band → a dynamic Phoenix delta hedge, a BTC "ends above" → a Phoenix position sized to its delta; venue orders simulated on mainnet | [chain/evidence/venues-e2e-devnet-dec05.log](chain/evidence/venues-e2e-devnet-dec05.log) |
| Every game, judged | 151 rows, each with a still, its proof and a score | [docs/judge/JUDGE-TABLE.md](docs/judge/JUDGE-TABLE.md) |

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
store badges with their logos (App Store, Google Play, Seeker dApp Store and an Android APK download: all coming soon,
no build exists yet; Web: play in your browser). Trails:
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
| **1v1 Clash** | Two players stake from $5 in the app (the program's minimum is 1 USDC). One coin is rolled for both; the pick screen shows that coin's price chart, then each calls up or down in secret; 60 s live (or a stock over an hour); the better call takes the pot minus a 3% rake. Equal P&L is a tie: both stakes come back, no fee (`finish_duel` sets winner 3; `settle_duel` splits the pot with no rake), and the pick screen says so. | Escrow `open_duel` / `join_duel` on Solana · **VRF** coin roll (`request_coin_roll`, `coin_roll_callback`) · picks sealed in the **Private ER (TEE)** with a **session key** (`lock_pick_session`) · **crank** scores every second (`tick_duel`) · **Magic Action** pays out on Solana |
| **Perps clash** | Long or short with leverage (up to 50× in the app, 100× in the program) for 60 s; liquidated means out. | The same duel pipeline; each crank tick checks liquidation |
| **Royale** | Up to 16 players, $2 in. A call every round, with the round's price line drawn from its start price; a wrong call costs a heart; the players with the most hearts left split the pot. | **VRF** coin · round calls signed with **session keys** on the rollup (`call_round_session`) · **crank** resolves rounds (`tick_round`) · **Magic Action** pays the survivors on Solana (`settle_tournament`, sent by MagicBlock's TEE validator) |
| **Squads** | Any number of members pool USDC in one shared chest; a deposit buys chest shares. A member with chest shares proposes a call (coin, up or down, leverage up to 20×, size); members vote, weighted by their shares; the captain places it, and later closes it, at Clashy's crank-pushed Solana price feed (Coinbase prices), not MagicBlock's oracle. | On Solana, no MagicBlock piece: program-owned chest token account · `create_clan`, `join_clan`, `deposit_chest`, `propose`, `vote`, `execute_proposal`, `close_position` |
| **Squad war** | A captain stakes part of the chest against a rival squad; the rival accepts with the same stake; both squads trade by vote during the window; the better return takes both stakes into its chest. | `declare_war`, `accept_war`, `settle_war` on Solana, scored from the squads' trades at Clashy's crank-pushed Solana price feed (`solana_price`), not MagicBlock's oracle |
| **Weekly Cup** | Clash winnings settled this week plus Stash stock profit (the stock part is not limited to the week: holdings keep no buy dates); resets Monday. | Read from program accounts, nothing entered by hand |
| **Squad chat and the calls feed** | Each squad has `#general` and `#trades` channels (members only) with stickers, and there is a public feed of calls. | Channels and boards delegated to the rollup (`open_channel`, `post_message`, `post`) |
| **Stash** | Save USDC, set spending limits and breaks; buy tokenized stocks (not on devnet, which has no xStock pool; the buy passes on the local stack against a mainnet snapshot of the five xStock Orca Whirlpool pools). | `stash_save`, `set_limits`, `take_break`, `stash_invest` |
| **151 practice games** | Memes, perps, stocks, crypto and party games on live prices with practice money, on 33 engines (`app/src/games/catalog.ts`). Tap Grid plays full screen; Draw the Line (added Nov 27) has you draw the next 30 s against Clashy Bot. | Off chain, on purpose: free and instant |

### MagicBlock proof

One row per MagicBlock feature: where it is in the program and one devnet transaction that shows it (each one read
back with `getTransaction`). Solana links open on devnet; rollup links open MagicBlock's TEE rollup
through Explorer's custom-RPC setting.

| Feature | Code | Devnet transaction |
|---|---|---|
| Delegation to the TEE rollup | `delegate_private_duel` ([lib.rs:2075](chain/programs/clashy/src/lib.rs#L2075)) | [`WdtSjg2a…`](https://explorer.solana.com/tx/WdtSjg2a61LVRNT4i6g8mbFMCZMkvLb1DkKzf8SgQYY1jUV9TJCoGFjuhFLaFHM61FoBXvDiF82MbnqPWyoKHyn?cluster=devnet) DelegatePrivateDuel (Solana) |
| VRF coin roll | `request_coin_roll` / `coin_roll_callback` ([lib.rs:1067](chain/programs/clashy/src/lib.rs#L1067), [:1095](chain/programs/clashy/src/lib.rs#L1095)) | [`2Zw2y1eK…`](https://explorer.solana.com/tx/2Zw2y1eKtUcCwezCpjLyhn5JJwTBTTaf9d1yKAdpAR7a4dd4xUEBG19TTk2BbsM4VkjzjD75QZDFpNHpkTXe2v71?cluster=devnet) CoinRollCallback, signed by MagicBlock's VRF oracle `vrfkfM4u…` (Solana) |
| Private ER (TEE) pick | `lock_pick_inner` ([lib.rs:314](chain/programs/clashy/src/lib.rs#L314)), `lock_pick` ([:2091](chain/programs/clashy/src/lib.rs#L2091)) | [`5XprAGcb…`](https://explorer.solana.com/tx/5XprAGcb1V3TPCXuPhsKAnhNbyru2jHbvwoeobFHdhjS6fbu9dgNqC4fgjcApU37z7SnVUmzPUcCPMdMuJQ4axL7?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app) LockPick (rollup) |
| Session keys | `check_session` ([lib.rs:368](chain/programs/clashy/src/lib.rs#L368)), `lock_pick_session` / `call_round_session` ([:2099](chain/programs/clashy/src/lib.rs#L2099), [:2107](chain/programs/clashy/src/lib.rs#L2107)) | [`39c58MZ8…`](https://explorer.solana.com/tx/39c58MZ8THhCZHWRewCmX3mBxSq5FrbVXR27MSdZgLrZTY5RQPErDWgWac5tizxNsovtXJeLm8hYUicVqymgojTT?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app) CallRoundSession, signed by the relay and the player's session key (rollup, Nov 26) |
| Crank scheduled (ScheduleTask) | `schedule_ticks` ([lib.rs:2227](chain/programs/clashy/src/lib.rs#L2227)), called by `start_private_duel` ([:2116](chain/programs/clashy/src/lib.rs#L2116)) | [`45DauMxT…`](https://explorer.solana.com/tx/45DauMxTGoQnq3frKWPY48KR8b7pXAjsyTrBFKgfzuR7NrpaAFY56rvUcqEmDi8CL7EtMhfput8vkWz2Uh2NJ7r2?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app) StartPrivateDuel, logs `Scheduled task request with ID …` (rollup) |
| Crank tick + oracle price | `tick_duel` ([lib.rs:1964](chain/programs/clashy/src/lib.rs#L1964)); `read_price` accepts MagicBlock's oracle owner `PriCems5…` ([price.rs:41](chain/programs/clashy/src/price.rs#L41)) | [`4NHsJ6eh…`](https://explorer.solana.com/tx/4NHsJ6ehn78NCT9j285LXHCP7zduBmNkbLp75R4BucrAsaENDMD7YETCX8BBVVfw9gQ2eLynoNHBNM4cNuEuUL26?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app) TickDuel, signed by the TEE validator `MTEWGuqx…`, reads the ETH oracle account `5vaYr1hp…` (rollup) |
| Crank cancelled (CancelTask) | `cancel_ticks` ([lib.rs:2215](chain/programs/clashy/src/lib.rs#L2215)) | [`5XckXUfd…`](https://explorer.solana.com/tx/5XckXUfdGfgS3iNWzBR5oa9Uw6SKFLTJ4xwbykXPtA3dUxsPtx2ZCzKRbLoP7ZQaitVN45CY14ebCHwUaS411abN?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app) the finishing TickDuel, logs `Successfully added cancel request for task …` (rollup) |
| Magic Action: duel payout | `settle_duel_action` ([lib.rs:215](chain/programs/clashy/src/lib.rs#L215)), attached after commit and undelegate in `tick_duel` ([:1998](chain/programs/clashy/src/lib.rs#L1998)) | [`3TRqj5wU…`](https://explorer.solana.com/tx/3TRqj5wUv7Euxm2kSfToEiKrrMvjnzgCzF3UQDQLQGkL4LcTNQ37nfwwvhJrbgABAwRA7SdcNHLuSgrvL9vfCMC5?cluster=devnet) ProcessUndelegation + SettleDuel, signed by the TEE validator `MTEWGuqx…` (Solana) |
| Magic Action: Royale payout | `settle_tournament_action` ([lib.rs:242](chain/programs/clashy/src/lib.rs#L242)), attached in `tick_round` ([:2038](chain/programs/clashy/src/lib.rs#L2038)) | [`KauWRCg6…`](https://explorer.solana.com/tx/KauWRCg6xyYhYCB4zuWN75UxYVQfVfGWBBgg9iqnhKDh1B4a177is8b3Z4e9h2aMh3KDmjRVXT5F5w5jNWACi87?cluster=devnet) ProcessUndelegation + SettleTournament, signed by the TEE validator `MTEWGuqx…` (Solana, Nov 26) |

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
| Web app | Runs in any browser: the same Expo app exported for web, with a desktop layout on wide screens. Sign-in with Privy (email or Google). Not hosted yet |
| iOS | Same Expo codebase. The native iOS project is generated locally with `npx expo run:ios` and is gitignored, so it is not in the repo. A native Release build ran once on an iOS Simulator (it needed the Web Crypto polyfill, `app/src/polyfill.ts`). The demo film does not use it: its Nov 27 clash and squad war were played in the Clashy web app (devnet build) added to the iOS home screen in iOS Simulators, with device test wallets; Privy is web only |
| Android | Same Expo codebase (`app/app.json` names the package). No Android build has been made or run yet |
| App Store, Google Play, Solana dApp Store | Coming soon. Nothing has been submitted to any store, and there is no APK or IPA in the repo |

## Status: live on Solana devnet with MagicBlock's Private Ephemeral Rollup, VRF, cranks and Magic Actions (deployed Nov 22, upgraded Nov 25, 2026)

> **Built before and after kickoff.** Solana Blitz v10 kicked off on Nov 20, 2026 at 14:00 UTC. The first version of
> the app, the website and the on-chain program was written before then. All of the MagicBlock work beyond delegation
> and VRF (cranks, the keeper, Magic Action payouts, private picks on the TEE rollup, oracle prices, session keys) was
> written after kickoff, on Nov 24-25 (from Nov 24 20:29 UTC). The commit ranges are in [Before and after kickoff](#before-and-after-kickoff).
> Check the event rules before submitting.

### Game trades: live on Solana devnet since Nov 29, 2026 (upgrade at slot 527528893)
Every mini-game round can now open a real position matching the player's call. The program side is a perp or a yes/no
prediction against a fully covered house desk. It is scored on the MagicBlock rollup against MagicBlock's oracle and
settled on Solana by a Magic Action. See [docs/GAME-TRADES.md](docs/GAME-TRADES.md).

| | |
|---|---|
| Program instructions | `init_desk`, `set_desk`, `open_trade`, `delegate_trade`, `start_trade`, `check_trade`, `void_trade`, `settle_trade`, `cancel_trade`, `set_market` (local commits from `4d9a7ff`) |
| Devnet | **Deployed Nov 29** (program extended to 1,805,240 bytes and upgraded, [upgrade tx](https://explorer.solana.com/tx/4CC8FbvdehadXHnK9uin7EgSQtFKz5J198nDeJ8kAdW3XASCGoSDh8UEBBY3yTEcpRdn1YyhDqj7Hn8WDueyQqh6?cluster=devnet)); desk `9KMvJYYv…` with 36 markets and a 2,000 test-USDC house. The change is additive: two new account types, no existing account changed, and the devnet live check passes after it. Desk transactions: [docs/proof/devnet-trades-nov29.json](docs/proof/devnet-trades-nov29.json) |
| Games that trade | 36 of 151 on every round, 34 on some rounds, across 36 markets (34 MagicBlock oracle feeds plus 2 Clashy feeds). In 80, no single position matches the game's call; those say so on screen. |
| Tests | 19/19 program unit tests and 5/5 app pricing tests pass. The 6 on-chain trade tests pass **on devnet** against MagicBlock's TEE rollup and oracle, settled by Magic Actions (Nov 29, e.g. a 10x SOL long +0.68% paid 5.033 USDC on 5), and on the local MagicBlock stack ([TESTING.md](TESTING.md)) |
| **Real Solana venues (Nov 29)** | Every live game trade goes to a real Solana venue, all 36 markets long and short: **Phoenix perps**, **Jupiter spot** (meme longs Phoenix doesn't list), **Pacifica perps** (their shorts, gold, silver), **Jupiter Prediction** (5/15-minute BTC/ETH Up/Down rounds) and a **dynamic Phoenix delta hedge** for band calls ([docs/VENUES.md](docs/VENUES.md)). Proven: every route end to end on devnet ([proof](docs/proof/venues-e2e-devnet.json)); Phoenix as real transactions on a local mainnet fork, 4/4 ([proof](docs/proof/phoenix-fork.json)); the venues' dry run 12/12 ([proof](docs/proof/venues-sim.json)) |
| **Real order book (Nov 29)** | Every live game trade is mirrored on **Phoenix perps** (Solana mainnet's on-chain order book) by the house hedger: stake × leverage for a perp, the delta for a yes/no call, closed reduce-only at the bell. Each round's strip shows the Phoenix order. Mainnet dry run: register, deposit, seven real game-trade hedges (SOL, BTC, ETH, NVDA, FARTCOIN, kBONK, a yes/no call) and withdraw, **10/10 simulated OK on mainnet** with nothing sent ([docs/proof/phoenix-sim.json](docs/proof/phoenix-sim.json)). Live mode waits on a funded Phoenix trader: "Setup required" until then ([docs/SYSTEM-DESIGN.md §7](docs/SYSTEM-DESIGN.md)) |

### Mainnet: ready, not deployed (Nick's step)
Clashy is ready for Solana mainnet on MagicBlock's mainnet Private Ephemeral Rollup (`mainnet-tee.magicblock.app`,
validator `MTEWGuqx…`, the same identity as devnet-tee). A read-only check on Nov 29 confirmed every piece it needs is
live on mainnet: the delegation, VRF and session-key programs, the VRF base queue, the rollup identities, and all 34
oracle markets updating ([docs/proof/mainnet-checks.json](docs/proof/mainnet-checks.json)).
- **Deploy:** one command, after funding one address: `CLASHY_MAINNET_GO=yes bash chain/scripts/mainnet-deploy.sh --real-money`.
- **Rehearsal:** the same command ran on a local fork of mainnet ([docs/proof/mainnet-dryrun.json](docs/proof/mainnet-dryrun.json)).
- **Budget:** [docs/MAINNET.md](docs/MAINNET.md).

Real money stays off in the app until Nick switches it on.

<!-- mainnet:start -->
Not deployed to mainnet yet. `chain/scripts/mainnet-record.ts --readme` fills this table from the chain after the deploy.
<!-- mainnet:end -->

### Devnet deployment

| Piece | Address | Notes |
|---|---|---|
| Program `clashy` | [`FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS`](https://explorer.solana.com/address/FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS?cluster=devnet) | Anchor. [Initialized](https://explorer.solana.com/tx/4p3J8MfGMNSBjhiyjTLpA9T1CcnC1ewXb6bjgVBvawMuokZJCyQeF2jjJY4AxyY568CWYxKthMLPkiBvMJdsfD7o?cluster=devnet) Nov 22 02:27 UTC. Upgraded four times on Nov 25: [cranks, keeper, Magic Actions, private picks, oracle](https://explorer.solana.com/tx/4VJAbxj2mqY962jYCXSRhdrf86p3bGuyAkuGuhVFh8adfPC4XW32iNm7Tme8aWWdHyPXuJABskug16qnKQhGbwZw?cluster=devnet), [session keys](https://explorer.solana.com/tx/2bfRV8kMn2X3PWXwz7fxRamt1Akd1MhSQjWTviTvc6B3ydiyXh5Z6mLbgsgXVdoNQU8CpgHCv1sYnHbXbheydEJZ?cluster=devnet), [VRF callback fix and 0.5% Stash fee](https://explorer.solana.com/tx/jKQqVjuN48xpkFaKwkAwkwui86jg3nnKEx6L6CYYPLReu8zBEwQ4WVmfJMVVREFFz9vGfhaVNriYSHo6axhqSnt?cluster=devnet), [crank cancelled by the finishing tick](https://explorer.solana.com/tx/3LJSPdfkpULiu9HnWVaJxHh3rhLTew6rpRPwvS1NVwDZvHsnKejPYj5Fv8dMDEycfNH6sVrXZV3SXyfymyU944k6?cluster=devnet). Program space: 1,605,240 bytes (the program data account is 1,605,285 bytes with its 45-byte header). Its first 1,583,160 bytes match `chain/target/deploy/clashy.so` (sha256 `707e9cb8…2dc9b7`) and the rest is zero padding (checked Nov 25 with `solana program dump`). Upgrade authority: one deployer key, `6XdpT4…nYbe`. |
| Test USDC (stake currency) | [`8Jb66CfujsctN5VuoqJWBjhQcz2G7MZAtszgAziJEXiN`](https://explorer.solana.com/address/8Jb66CfujsctN5VuoqJWBjhQcz2G7MZAtszgAziJEXiN?cluster=devnet) | SPL token, 6 decimals. It has no value and exists only on devnet. |
| Ephemeral Rollup | `https://devnet-tee.magicblock.app` | MagicBlock's Private Ephemeral Rollup (TEE), validator `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo`, validator version 1.1.1. Transactions need an auth token (valid 30 days); public reads need none. The Nov 22 runs used `devnet-as.magicblock.app` (validator `MAS1Dt9…`); feeds, boards and the squad channel were moved home from there with `admin_undelegate` and re-delegated to the TEE on Nov 25 (`chain/evidence/devnet-migrate.log`, `devnet-migrate2.log`). |
| Prices | SOL `ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu`, BTC `71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr`, ETH `5vaYr1hpv8yrSpu8w3K95x22byYxUJCCNCSYJtqVWPvG` | SOL, BTC and ETH read MagicBlock's oracle accounts. The five stocks (NVDA, TSLA, AAPL, SPY, GOOGL) keep Clashy's own crank-pushed feeds. |
| Keeper | `TRpZrvYjB4nBqpq36kEzoghkG7RMipuMZirFbXBwyPK` | A PDA delegated to the rollup. It signs the crank's commits. Its escrow `FxRMULTCDTT4xXbiwdacGDPtn5J9cM9jK2hqq8Jj13nE` is the account MagicBlock can charge for Magic Actions; its balance did not change during the Nov 25 MagicBlock runs (0.05065024 SOL at the start of `devnet-mb-test.log` and of the later `devnet-mb-cancel.log`). |
| VRF | queue [`Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh`](https://explorer.solana.com/address/Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh?cluster=devnet) | MagicBlock VRF program `Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz`. The callbacks are signed by their oracle `vrfkfM4uoisXZQPrFiS2brY4oMkU9EWjyvmvqaFd5AS`. `vrf_required = true`, so the commit-reveal fallback is refused. |
| Fee sponsor (relay) | [`AjdLmw9hedd9o1ATPRRQgxQKUDRop2Lmz79krZLEP4Hz`](https://explorer.solana.com/address/AjdLmw9hedd9o1ATPRRQgxQKUDRop2Lmz79krZLEP4Hz?cluster=devnet) | Pays every Solana fee and rent for players, who hold 0 SOL. Magic Actions are sent by MagicBlock's TEE validator. |
| Base RPC | `https://rpc.magicblock.app/devnet` | The rake is 3% (300 bps). The admin can change it (up to 10%) with `update_config`. |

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
- **Through the web app:** two players reported a crypto clash, a perps clash and an on-chain Royale. No transaction
  links were kept for those runs, so the Nov 25 duel above is the in-app proof.

### Not on devnet

- **Stash stock buys.** Buying a tokenized stock (for example NVIDIA) goes through an Orca xStock pool, and devnet has
  no such pool. The buy passes on the local stack against a mainnet snapshot of the five xStock Whirlpool pools (Nov 26,
  `suite-brief-nov26.log`). Stash savings do work on devnet.
- **Nothing is on mainnet.** The program is not deployed there, and no real money moves anywhere. The open Medium
  findings and the follow-ups to the three mitigated Highs in [docs/AUDIT.md](docs/AUDIT.md) gate mainnet. The Nov 25
  MagicBlock code has not been audited yet.
- **Not hosted yet.** `clashy.fun` is still a parked Hostinger page, and `play.clashy.fun` has no DNS record (both
  checked Nov 27, 2026). The relay, crank and app ran on a Mac for the devnet tests.
- **No store builds.** Nothing is submitted to the App Store, Google Play or the Solana dApp Store, and no Android
  build has been made.

### Who can change the program

Players cannot change a game's coin, prices or payout. The Clashy admin still can change the rules: the program is
upgradeable by one deployer key (`6XdpT4…nYbe`), and `update_config` lets the admin change the rake (up to 10%), the
treasury and `vrf_required`. The crank key sets the five stock prices. Moving the upgrade and admin keys to a Squads
multisig is the mainnet plan; it is not done.

### Before and after kickoff

Solana Blitz v10 ran from Nov 20, 2026 14:00 UTC to Nov 27, 2026 14:00 UTC (MagicBlock's events list). All times
below are commit times in UTC (`TZ=UTC git log`).

| Range | Commits | When (UTC) | What |
|---|---|---|---|
| `375d706..6431028` | 154 | Nov 15 09:43 to Nov 20 07:13 (before kickoff) | The website, art and app; the first Anchor program (duels, commit-reveal picks, Ephemeral Rollup delegation, VRF coin rolls, Royale, clans and wars, perps, rake and Elo; `lib.rs` was 2,618 lines); the sponsor relay; the security audit and its fixes; the local MagicBlock stack and tests; chat, stickers and the first tour |
| `93fa845..e833c62` | 15 | Nov 20 14:49 to Nov 22 04:47 (after kickoff) | The white tour card, the practice games and the game kit (the first three commits landed at 14:49 UTC, 49 minutes after kickoff, so part of that work was written before it); the beta legal pages; `close_duel` (45 program lines); the devnet test USDC and faucet; the first devnet deploy and test run; the Royale stock-coin fix; the faucet limits; the devnet record |
| `ddfa4da..e14e80f` | 10 | Nov 24 20:29 to Nov 25 11:37 (after kickoff) | README and submission form; **MagicBlock cranks, the keeper PDA, Magic Action payouts, private picks on the TEE rollup, MagicBlock oracle prices** (program, app and tests); the app's MagicBlock track and Live on MagicBlock screen; session keys (`lock_pick_session`, `call_round_session`); the VRF callback fix; the 0.5% Stash trading fee; TEE authentication; the three devnet upgrades and the TEE test runs; result Lottie animations; the sealed-in-TEE duel card; `scripts/devnet-proof.ts` |
| `a72149c..9e0a58e` | 9 | Nov 25 11:54 to 17:56 (after kickoff) | Session keys in the app (private picks signed on the device); the claims audit of docs and site copy; the finishing crank tick cancels its MagicBlock task (the fourth devnet upgrade, `3LJSPdfk…`); Lottie on phones; the clay sprite animations in live clashes; two duel-screen fixes found while filming |
| `e50830c..ba4d09d` | 15 | Nov 26 04:39 to 22:52 (after kickoff) | Docs and evidence: the cited test logs, the Nov 26 test re-run (TESTING.md), the read-only devnet live check, the proof scripts and the Nov 26 trails, this README. App UI: sprite animations, live-clash polish, the Play tab, the squad leverage vote (62 app files, +376/−112 from `9e0a58e` to `ba4d09d`). Landing: the Squads rename. The program, tests, server and `web/` are unchanged |
| `c3f3b90..bd8e4c2`, then doc commits | 17 to `bd8e4c2` | Nov 26 23:09 to Nov 27 10:29, then Nov 27 (after kickoff) | Docs, form and the demo films v4 to v6; the Nov 27 devnet trails. App (17 files, +405/−27 from `ba4d09d`): the coin's price chart before the call (clash and Royale), the tie line, the Clash again fix, Tap Grid full screen, Draw the Line (151 games), its tour, the Web Crypto polyfill for phones. The new tagline in the app, `landing/` and `web/` (7 lines in `web/`). `chain/scripts`: `close-war-trades.ts` and the Royale and squad proof scripts. The program, tests and server are unchanged |

After kickoff the program grew by 1,039 lines and lost 74 (`git diff --shortstat 6431028 HEAD -- chain/programs`);
`lib.rs` is now 3,485 lines and the program source 4,564.

### Details

- **On-chain:** the Anchor program runs end to end on a local MagicBlock stack (Solana validator + Ephemeral Rollup)
  and on devnet: escrowed knockout duels, sealed picks (commit-reveal or private TEE picks), live scoring on the
  rollup, settlement with rake and Elo, clans with vote-run chest trades, clan wars and Royale tournaments. **Money is
  USDC only**: players never hold SOL, a sponsor relay pays every fee and rent. Latest local run (Nov 26, MagicBlock
  validator 1.1.1 over Agave 4.5.0-beta.0): magicblock 4/4, clashy 5/5, perps 3/3, brief 9/9, void 1/1, sponsor relay
  5/5, practice clash 5/5, live order books 7/7, 13/13 Rust unit tests and the social server 4/4, every test player at
  0 SOL ([TESTING.md](TESTING.md), logs in `chain/evidence/*-nov26.log`). See [chain/README.md](chain/README.md), [chain/TESTING.md](chain/TESTING.md) and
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
  - **Games:** 151 games on live prices ([docs/GAMES.md](docs/GAMES.md)): memecoins, perps, US stocks, crypto and party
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
    preflight. Not yet run against a server.
  - **System design and costs:** [docs/SYSTEM-DESIGN.md](docs/SYSTEM-DESIGN.md). It plans for 100 players (load-test
    script `server/test/load.ts`; no run output is stored in the repo) and an exact-size mainnet deploy (8.155 SOL rent for 1,605,240 bytes).
- **App:** the practice games run on live prices with no money. Three screens play the real program on the local
  stack or on devnet: **On-chain duel** (commit-reveal or private TEE picks), **On-chain Royale** and **On-chain clan**
  (chest, votes, wars), plus a **Live on MagicBlock** screen that reads the config, keeper and oracle accounts. On web
  you sign in with **Privy** (email or Google); Privy makes a Solana wallet that holds USDC, signs silently inside the
  game, and lets you send USDC out or export the key. Locally the relay hands out 100 test USDC. Automated runs and the
  native phone build use device test keys (Privy is web only; `app/src/chain/wallet.tsx`). In-game moves (the private pick lock and Royale calls) are signed by a MagicBlock session key the
  app keeps on the device for 6 hours.

## Layout

| Path | What |
|---|---|
| `app/` | Expo app (web and iOS builds; Android configured, not built): on-chain duels, Royale and clans, 151 practice games on 33 engines, ranks, chat, squads and the tour |
| `chain/` | Anchor program `clashy`, local MagicBlock stack launcher (with the local USDC mint), price crank, sponsor relay, mainnet-fork Phoenix trade, tests |
| `server/` | Social server: DMs, follows, follow requests, notifications, bios (Node, built-in SQLite, wallet sign-in) |
| `docker/`, `docker-compose.yml` | The backend in containers: relay, crank, social, web, the local chain, Caddy |
| `web/` | Landing page (Vite + React + motion), one file: `web/src/App.tsx`. Not hosted yet |
| `landing/` | Second landing page variant with the clay animation clips and the Arena demo; `docs/DEPLOY-RUNBOOK.md` builds this one. Not hosted yet |
| `assets/` | Brand, 3D/clay art and clay animation clips (`assets/SOURCES.md` says how each was made) |
| `docs/` | Start at [docs/README.md](docs/README.md). MagicBlock, devnet, features, audit and system design; game design, mini-games, launch and the real-trades plan are planning documents, not built |

## Architecture

```text
 Player (Expo app: web, iOS)                 holds test USDC only, 0 SOL; Privy wallet on web, device test key on phones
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
 Practice games: 151 games in the app on live Phoenix / Pacifica / Jupiter prices, practice money, off chain
```

The step-by-step flow, with the MagicBlock feature behind each step, is in [docs/MAGICBLOCK.md](docs/MAGICBLOCK.md);
capacity and costs are in [docs/SYSTEM-DESIGN.md](docs/SYSTEM-DESIGN.md).

## How to run

Tools: Node 22+, Rust with Anchor 0.32.1, the Solana CLI, and MagicBlock's validator CLI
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

```bash
cd web
npm install
npm run dev      # http://localhost:5173
npm run build && npm run lint
```

`web/src/App.tsx` has these sections, in order:
1. Hero: the headline, two CTAs, a clay loop and a live price card (Coinbase).
2. Ticker: live prices from Coinbase and DexScreener; an error is shown if a feed fails.
3. Gameplay: three clips recorded from the app.
4. How a duel works: four pinned steps.
5. Games rail: one card per game mode, marked playable now or planned.
6. Real fights: how an on-chain clash runs and settles.
7. Ranks: the ten ranks.
8. Live race: race two coins for 60 s on Coinbase prices, in the browser, with no money.
9. Statement, then the MagicBlock tech cards and the footer.

Prices come from `web/src/lib/markets.ts`. The Arena widget (`landing/src/components/arena/`), `LeaderboardStrip` and
`StoreBadges` live in `landing/`, not in `web/`.

Theme (`web/src/styles.css`): pure black `#000`, surfaces `#0f0f12`/`#18181c`/`#232329`, Inter, indigo `#5b6cff`
(you), pink `#f0468c` (your rival), green `#30d158` / red `#ff453a` for long and short.

## Credits

3D art generated with ChatGPT. MIT License, Copyright (c) 2026 Nivesh Gajengi.
