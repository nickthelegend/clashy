# Where each game trade goes: real Solana venues (researched Nov 29, 2026)

Every game round's call is a real position against Clashy's house desk (Solana program + MagicBlock rollup, see
[GAME-TRADES.md](GAME-TRADES.md)). The **hedger** (`chain/scripts/phoenix-hedger.ts`) then puts that position on the best real
Solana venue, chosen by `chain/scripts/venues/route.ts`, so the round's P&L is made on a real market. Solana only: no
Hyperliquid.

## Routing
| Game call | Venue | Size | Why |
|---|---|---|---|
| Perp long/short on a market Phoenix lists (30 of the desk's 36: majors, alts, NVDA/TSLA/AAPL, SPY, GOOGL, kBONK/kPEPE/kSHIB, FARTCOIN…) | **Phoenix perps** (order book, `EtrnLzgb…`) | stake × leverage | 3.5 bps taker, 110 markets, atomic fills |
| Perp **long** on a meme Phoenix doesn't list (WIF, TRUMP, PENGU, USELESS) | **Jupiter spot** (buy the token, sell at the bell) | stake × leverage, as spot | Spot can mirror a long exactly; Jupiter `/swap/v2/build` routes Raydium, Orca, Meteora, Phoenix spot, Manifest… |
| "BTC/ETH ends above its start" yes/no, 5 or 15 minutes, started on the round's clock window | **Jupiter Prediction** (Polymarket / Jupiter Forecast "Up or Down") | shares = the call's payout | The same bet on a real prediction market; it settles on Chainlink at the window open, so the game round must start with it |
| Any other "above X" yes/no | **Phoenix perps**, delta hedge | payout × φ(d)/σ, at most 10× payout | No Solana venue lists 60-second binaries |
| Perp **short** on a spot-only meme, "inside the band" calls, gold and silver | **Paper** (the house keeps the risk, fully covered) | – | No Solana venue shorts those memes or lists band markets; Phoenix's gold and silver are isolated-margin only |

34 of the 36 desk markets reach a real venue for a long perp (`tests/venues-route.test.ts`).

## Venues looked at and not used (yet)
| Venue | Status (Nov 29) | Why not now |
|---|---|---|
| Pacifica | Live perps, 81 markets incl. stocks and memes; REST + Python SDK | Off-chain matching (settles on Solana); a good fallback for Phoenix-unlisted shorts once its access rules are confirmed |
| Velocity (ex-Drift, relaunched after the Apr 2026 exploit) | 5 perps, SDK 0.27.0 | Few markets, 2–4 s fills |
| Jupiter Perps | Live; keeper co-signs every trade | Not forkable; Phoenix covers the same markets cheaper |
| Titan, JTX | Titan needs a token; JTX (Jito) has no public API | – |
| DFlow (Kalshi) | Prediction markets gone from its docs index today | – |
| Flash Trade, Adrena, Zeta | Winding down / maintenance / shut | – |

## How it's proven without money
| Venue | Proof | Result |
|---|---|---|
| Phoenix | Register, deposit, seven real game-trade hedges opened and closed, withdraw, all through `simulateTransaction` on mainnet ([proof/phoenix-sim.json](proof/phoenix-sim.json)) | 10/10 |
| Jupiter spot + Prediction | WIF, TRUMP, PENGU, USELESS hedges bought and sold back in one transaction each, and a 5 USDC "Up" order in the live BTC round ([proof/venues-sim.json](proof/venues-sim.json)) | 5/5 |
| All routes, end to end | Real game trades on Solana devnet + MagicBlock's TEE rollup while the hedger routes each one ([proof/venues-e2e-devnet.json](proof/venues-e2e-devnet.json)) | see TESTING.md |

Phoenix doesn't run on a local fork ("Global configuration must be active"), so it is proven by mainnet simulation.
Jupiter's build path returns raw instructions sent through our own RPC, so it can also run on a forked mainnet.

## Sources
Phoenix: docs.phoenix.trade/llms.txt, perp-api.phoenix.trade. Jupiter: developers.jup.ag/docs (swap/build,
prediction/*). Pacifica: docs.pacifica.fi, api.pacifica.fi/api/v1/info. Velocity: docs.velocity.exchange. JTX: The
Block, Jul 2026. Flash Trade / Adrena / Hedgehog: Solana Compass. Token mints: Jupiter's verified list
(`chain/venues.json`).
