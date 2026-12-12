# ClashyBot (Telegram)

Clashy's Telegram bot. Every number it posts is read from the Clashy program on chain (the same reads as the app);
when the chain can't be read it says so.

| Command | What it does |
|---|---|
| `/start`, `/play` | Welcome, "Play free" and white-paper buttons, the no-token warning |
| `/top` | Top 10 players by rank points, from the on-chain `Player` accounts |
| `/kos` | Latest finished duels (💥 = knockout) |
| `/live` | Open duels and Royales, squads, players right now |
| `/price [SYM]` | Prices from the crank's on-chain base feeds, with a warning if a feed is over 60 s old |
| `/clash @friend` | A call-out with an "Accept the clash" button to the duel lobby |
| `/status` | Price crank freshness, relay and venue hedger health |
| `/whitepaper`, `/rules`, `/help` | |

In groups it also:
- welcomes new members (with the no-token warning);
- answers scam-looking messages (airdrop, presale, seed phrase, "DM me", "contact support") with a public warning. It
  never deletes or bans.

With `CLASHY_TG_FEED_CHAT` set (a channel `@name` or a group id, with the bot added as admin), it posts:
- every finished duel, with an explorer link to the on-chain receipt;
- the top 10 every day at `CLASHY_TG_LEADERBOARD_HOUR` UTC (default 18).

## Run
```bash
cd bot && npm install && CLASHY_TELEGRAM_TOKEN=… npm start
```

| Env | Default |
|---|---|
| `CLASHY_TELEGRAM_TOKEN` | **required**, from @BotFather (never printed; the bot exits with "Setup required" without it) |
| `CLASHY_TG_FEED_CHAT` | off |
| `CLASHY_BASE` | `https://rpc.magicblock.app/devnet` |
| `CLASHY_RELAY`, `CLASHY_PHOENIX` | the hosted devnet relay and hedger |
| `CLASHY_NET_LABEL`, `CLASHY_EXPLORER_CLUSTER` | `Solana devnet · test USDC`, `devnet` (set `''` on mainnet) |
| `CLASHY_APP_URL`, `CLASHY_SITE_URL` | `https://play.clashy.fun`, `https://clashy.fun` |

Docker: `docker build -f bot/Dockerfile -t clashy-bot .` from the repo root. On the hosted stack it is the `bot` service
(compose profile `bot`), started with
`docker compose -f deploy/compose.vps.yml --profile bot up -d bot` once the token is in `/opt/hk/clashy/env/telegram.env`.

## Tests
`npm test` runs against the real program on Solana devnet:
1. the leaderboard is read and sorted;
2. settled duels come with a receipt link;
3. every crank feed is present and fresh;
4. live counts;
5. replies, escaping and the scam filter.

A sixth test calls Telegram's `getMe` and `setMyCommands` and runs only when `CLASHY_TELEGRAM_TOKEN` is set.

## Watchdog (`src/watch.ts`)
Every minute it checks:
- the price crank: every feed written in the last 60 s;
- stuck rounds: duels or game trades more than 5 min past their bell;
- hot-wallet SOL: `CLASHY_WATCH_WALLETS`, alerts below `CLASHY_WATCH_MIN_SOL`;
- the app, site, relay, social server and hedger.

It sends one alert when a check fails and one when it recovers, to `CLASHY_TG_OPS_CHAT` (the founders' private group),
through an alert-only bot whose token is `CLASHY_ALERT_TELEGRAM_TOKEN`, never ClashyBot's public `CLASHY_TELEGRAM_TOKEN`
(on the VPS the two live in separate env files, `env/alerts.env` and `env/telegram.env`, so the watch and the
internet-facing relay never hold the public bot's token). It logs only until both are set, and writes the latest results to `/data/watch.json`. It is
read-only and signs nothing. On the hosted stack it is the `watch` service: `node src/watch.ts`.
