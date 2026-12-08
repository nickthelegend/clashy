# Clashy: what to add to make money from what we already do

Research date: Dec 8, 2026. Every outside number below has its source in the table at the end. Numbers marked
*assumption* are ours, for sizing only.

## What Clashy earns today
- **Rake: 3% on duel pots.** Enforced by the program; devnet only, so $0 real so far.
- **Phoenix builder fee: 5 bps through Flight.** Proven on a mainnet fork; not earning yet.
- **Jupiter and Pacifica fees.** Planned, not wired.
- **Cosmetics and sponsored cups.** Ideas only.

## The one lesson from the market
Trading bots lost 85–95% of their revenue from 2025 to 2026. The two that held up, **GMGN** and **Fomo**, both have a
social layer. Fomo, a social trading app, made **$95.9M in 2026 so far with about 1.5M monthly users** and paid
creators $30M. Its revenue is a fee on trades its social feed causes. Clashy's games, squads and chat copy-trades
are trade generators too, so **the money is in the trade flow, not in the game.**

## Ranked: what to add

| # | Add | Rate | Why (evidence) | Effort |
|---|---|---|---|---|
| 1 | **Swap fee on every coin trade** (games, copy trades, squad chest) through Jupiter's integrator fee | 0.8% (Jupiter keeps 20%) | Phantom charges 0.85%; Fomo about 0.5%; bots 0.9–1% | Config + one route |
| 2 | **Perps builder fee on Phoenix and Pacifica** | 5 → 7 bps | Phantom earned about $150 a user at 5 bps; MetaMask charges 10 bps; pvp.trade 3.8 bps | Phoenix done on fork; Pacifica to wire |
| 3 | **Copy-trade loop:** the caller earns a share of the fees on trades copied from them | caller gets 30% of our fee on copies | Fomo's creator payouts kept its revenue up while bots collapsed; Binance pays lead traders 10–30% | Being built (chat trade cards) |
| 4 | **Bonded calls fee** | 10% of the caller fee on wins + 5% of forfeited bonds | No direct benchmark (new); it monetises the feature no one else has | Being built (local chain) |
| 5 | **Rake to market rate** | duels 3% → 5%; Royale, cups and wars 8–10% | Poker about 5%; Underdog 10–15%; Skillz $61.7 per paying user a month | One constant + docs |
| 6 | **Sponsored meme wars and cups** | flat listing fee + the token team funds the pot | Binance Alpha ran a $600k token-funded competition; what projects pay is unverified | Sales, little code |
| 7 | **Clash Pass** (season pass, cosmetic only): KO card frames, entrance animations, sticker packs, pfp frames, squad logo upgrades | $4.99 a season | Pass Royale is a big part of Clash Royale's $3B+ (share unverified); non-gambling, so it's allowed everywhere | Art pipeline exists |
| 8 | **Clashy Pro:** 1 point lower rake, private squad rooms, trade analytics, more Royale tables | $9.99 a month | Robinhood Gold has 5.2M subscribers | Medium |
| — | Yield on idle chest and escrow USDC | about 3.5% | Low per user; custody and money-transmission risk; users expect to get it back | **Skip** |

## What one active player could be worth (assumption)
Assume a weekly active player does $2,000 of perps notional, $200 of coin swaps and $50 of duel pots a week:

| Line | Per week |
|---|---|
| Perps 7 bps × $2,000 | $1.40 |
| Swaps 0.8% × 80% kept × $200 | $1.28 |
| Duel rake 5% × $50 | $2.50 |
| **Total** | **about $5.20 a week, about $270 a year** |

For scale: Fomo is about $64 per monthly user per year; Underdog about $44 per user a month. Copy trades and squad
chests multiply the swap and perps lines, because one call makes many trades.

## Order to ship
1. Jupiter fee on game, copy and chest swaps; Pacifica builder code; Phoenix fee to 7 bps (config, days).
2. Caller fee share in the chat copy-trade cards (ships with the feature).
3. Rake 5% / 8–10% (one constant; announce it in Help).
4. Bonded calls on devnet after Nick approves the program upgrade.
5. Clash Pass season 1 with the new pfp and squad-logo art style.
6. Sponsored meme wars: a one-page offer for token teams.

## Rules and risks (not legal advice)
- Cash duels on price direction look like gambling or unregistered event contracts in the US; a cut of copy-trade
  profits can look like investment advice. **Geofence the US** for duels, Royale, wars and copy-trade fees
  (LAUNCH-PLAN.md already plans country geofencing).
- Skill-game bans by state: Skillz excludes AR, CT, DE, LA, SD; South Carolina bans entry-fee skill games.
- Cosmetics and the Clash Pass carry no gambling risk; they are the safe line everywhere.
- Rewards stay cosmetic, never money or free bets (GAME-DESIGN.md).

## Sources
| Figure | Source |
|---|---|
| Hyperliquid builders: Phantom $20.63M / 137,496 users at 5 bps; MetaMask 10 bps; pvp.trade 3.8 bps; Axiom 1 bp (May 2026) | https://www.coingecko.com/research/publications/top-hyperliquid-builders |
| Builder-code caps (0.1% perps, 1% spot) | https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes |
| Phoenix fees and Flight builder codes | https://docs.phoenix.trade/phoenix/matching-engine/fees.md , https://docs.phoenix.trade/builder-codes.md |
| Pacifica builder program (payout terms unpublished) | https://pacifica.gitbook.io/docs/programs/builder-program |
| Jupiter integrator fee 50–255 bps, Jupiter keeps 20% | https://developers.jup.ag/docs/ultra/add-fees-to-ultra |
| Fomo revenue (DefiLlama), 1.5M MAU and $30M to creators (Nov 17, 2026) | https://defillama.com/protocol/fomo , https://theblock.co/news/business/2026-11-17-fomo-pays-creators-30-million-sharing-lions-share-revenue-park-says-442332 |
| Axiom, GMGN, Photon, Trojan, BONKbot, Phantom revenue | https://defillama.com/protocol/axiom (and /gmgn, /photon, /trojan, /bonkbot, /phantom) |
| Binance copy-trading profit share 10–30% | https://www.binance.com/en/support/faq/3160c961b2734d1cbb5342d1e86c6cdb |
| Underdog $441.2M 2025, 835.7k MAU | https://sacra.com/c/underdog-fantasy/ |
| Skillz ARPPU $61.7 a month (2025) | https://www.stocktitan.net/news/SKLZ/skillz-reports-2025-fourth-quarter-and-full-year-2025-v2lx88g6jdg1.html |
| Clash Royale $3B+ lifetime | https://sensortower.com/blog/clash-royale-revenue-three-billion |
| Robinhood Gold 5.2M subscribers (Q3 2026) | https://finviz.com/news/409270/robinhood-reports-third-quarter-2026-results |
| Binance Alpha $600k competition | https://onekey.so/blog/ecosystem/binance-alpha-launches-a-bnb-smart-chain-trading-competition-trade-fight-bsu-and-merl-to-share-600000-in-rewards-20260203193119 |
| Skill-game state exclusions | https://www.itechguides.com/skillz-games-review-2026-is-skillz-legal-to-play/ |
