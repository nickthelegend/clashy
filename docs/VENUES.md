# Where each game trade goes: real Solana venues (researched Nov 29, 2026)

Every game round's call is a real position against Clashy's house desk (Solana program + MagicBlock rollup, see
[GAME-TRADES.md](GAME-TRADES.md)). The **hedger** (`chain/scripts/phoenix-hedger.ts`) then puts that position on the best real
Solana venue, chosen by `chain/scripts/venues/route.ts`, so the round's P&L is made on a real market. Solana only: no
Hyperliquid.

## Routing
| Game call | Venue | Size | Why |
|---|---|---|---|
| Perp long/short on a market Phoenix lists as cross-margin (30 of the desk's 36: majors, alts, NVDA/TSLA/AAPL, SPY, GOOGL, kBONK/kPEPE/kSHIB, FARTCOIN…) | **Phoenix perps** (order book, `EtrnLzgb…`) | stake × leverage | 3.5 bps taker, 110 markets, atomic fills |
| Perp **long** on a meme Phoenix doesn't list (WIF, TRUMP, PENGU, USELESS) | **Jupiter spot** (buy the token, sell at the bell) | stake × leverage, as spot | Spot mirrors a long exactly; Jupiter `/swap/v2/build` routes Raydium, Orca, Meteora, Phoenix spot, Manifest… |
| Perp **short** on those memes, and gold / silver either way | **Pacifica perps** (Solana; off-chain book, settled on Solana) | stake × leverage (10 USD minimum, else paper) | Pacifica lists all six; Phoenix's gold and silver are isolated-margin only |
| "BTC/ETH ends above its start" yes/no, 5 or 15 minutes, started on the round's clock window | **Jupiter Prediction** (Polymarket / Jupiter Forecast "Up or Down") | shares = the call's payout | The same bet on a real prediction market; it settles on Chainlink at the window open, so the game round must start with it |
| Any other "above X" yes/no | **Phoenix perps**, delta hedge at entry (Pacifica for the six above) | payout × φ(d)/σ, at most 10× payout | No Solana venue lists 60-second binaries |
| "Inside the band" yes/no | **Phoenix perps, dynamic delta hedge**: about 0 at entry, rebalanced as the price moves toward an edge, flattened at the bell | payout × (φ(d_lo) − φ(d_hi))/σ, at most 10× payout | No venue lists band markets, so the call is replicated |

Every one of the desk's 36 markets reaches a real venue for a 5x perp, long and short (`tests/venues-route.test.ts`).
Paper remains only for sizes under a venue's minimum, and is always labelled with the reason.

## How Clashy earns on routed flow (builder codes)
`chain/scripts/phoenix/venue.ts` routes any Phoenix order through **Flight** with `marketOrder({ …, flight: { builderAuthority } })`.
Flight is Phoenix's builder-code proxy (`F1ightu9…`). The builder fee (bps, set once with `registerBuilder(authority, feeBps)`)
is added on top of Phoenix's taker fee and paid straight into the builder's own Phoenix trader account, in the same
transaction as a market-order fill. Proven on the mainnet fork: 5 bps on a $49.61 order = $0.0248, on the open and again
on the close. Pacifica (builder codes, the user approves a maximum fee) and Jupiter (referral fee) are the next to wire in.

## Venues looked at and not used (yet)
| Venue | Status (Nov 29) | Why not now |
|---|---|---|
| Velocity (ex-Drift, relaunched after the Apr 2026 exploit) | 5 perps, SDK 0.27.0 | Few markets, 2–4 s fills |
| Jupiter Perps | Live; keeper co-signs every trade | Not forkable; Phoenix covers the same markets cheaper |
| Titan, JTX | Titan needs a token; JTX (Jito) has no public API | – |
| DFlow (Kalshi) | Prediction markets gone from its docs index today | – |
| Flash Trade, Adrena, Zeta | Winding down / maintenance / shut | – |

## How it's proven without money
| Venue | Proof | Result |
|---|---|---|
| Phoenix | Register, deposit, seven real game-trade hedges opened and closed, withdraw, all through `simulateTransaction` on mainnet ([proof/phoenix-sim.json](proof/phoenix-sim.json)) | 10/10 |
| Jupiter spot + Prediction, Pacifica | WIF, TRUMP, PENGU, USELESS hedges bought and sold back in one transaction each; a 5 USDC "Up" order in the live BTC round; Pacifica's live book pricing the meme shorts and gold/silver; Pacifica's testnet accepting our signed order (stopped only at "first deposit") and refusing a tampered one ([proof/venues-sim.json](proof/venues-sim.json)) | 12/12 |
| Phoenix on a local mainnet fork | Register, deposit, the hedge of a 10x SOL game trade bought and closed reduce-only; then Clashy registered as a Flight builder and a player's order routed through Flight, paying Clashy 5 bps on each fill. Real transactions on a validator loaded with mainnet's accounts ([proof/phoenix-fork.json](proof/phoenix-fork.json); `chain/scripts/phoenix-fork/run.sh`) | 9/9 |
| All routes, end to end | Real game trades on Solana devnet + MagicBlock's TEE rollup while the hedger routes each one ([proof/venues-e2e-devnet.json](proof/venues-e2e-devnet.json)) | see TESTING.md |

Phoenix runs on a local mainnet fork after two documented patches (its global config's acknowledged restart slot, which
must match the local validator's LastRestartSlot sysvar, and a Permission account for our own onboarder key). Jupiter's
build path returns raw instructions sent through our own RPC, so it can run on a forked mainnet too. Pacifica matches
off-chain, so its dry run prices each order on the live book and its live leg needs a funded Pacifica wallet.

## Sources
Phoenix: docs.phoenix.trade/llms.txt, perp-api.phoenix.trade. Jupiter: developers.jup.ag/docs (swap/build,
prediction/*). Pacifica: docs.pacifica.fi, api.pacifica.fi/api/v1/info. Velocity: docs.velocity.exchange. JTX: The
Block, Jul 2026. Flash Trade / Adrena / Hedgehog: Solana Compass. Token mints: Jupiter's verified list
(`chain/venues.json`).
