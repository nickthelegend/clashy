# Clashy Long Tail · recording brief for Claude

**Target length 2:40, hard limit 3:00.** Open on the live product (no title cards): the running Games page with the featured coins visible. Use practice money and real rounds only. Record a full Trending War and a full Fresh Pool round before editing, each through to its devnet round receipt. Match the same pool address, UTC minute and transaction signature across every cut; captions mark any time jump. Use whatever result the take gives (win, loss, push or refund).

**Setup for the take.** Server proxy on a Demo or Analyst key (keyless works, but CoinGecko’s public limits can stall a session). Sponsor relay on devnet from this branch (README “Run it”, step 2), or the hosted relay once Nick has redeployed it. App with the devnet receipt settings and a device test wallet or Privy sign-in. Mute browser audio. Keep `.env` files, keys, API dashboards and request headers out of frame.

| Time | Picture and action | Voice |
| --- | --- | --- |
| 0:00–0:12 | Live Games page: today’s featured clash coins and the “Data: CoinGecko” credit. Tap Trending War. | “A coin is trending. Will it beat the next one over the next minute? Clashy turns that into a one-minute game.” |
| 0:12–0:30 | The two trending coins with their CoinGecko prices. Back one; Clashy Bot backs the other; the clock starts. | “CoinGecko’s trending list picks the lineup. I back one coin, Clashy Bot takes the other.” |
| 0:30–0:55 | Cut forward (caption the jump) to the result card. Open “See the round”: entry and bell prices with their CoinGecko UTC times. Then the receipt line under the card. | “Each side is scored from its own CoinGecko quote at entry to the first quote after the bell, on CoinGecko’s own timestamps.” |
| 0:55–1:15 | Tap “View on Solana Explorer”: the devnet transaction, the Memo program, the memo text with the same coin IDs and prices, the player as signer and the relay as fee payer. | “And the numbers that decided it are now on Solana. My wallet signed this receipt; Clashy paid the fee.” |
| 1:15–1:40 | Fresh Pool: pool name, DEX, creation time under 24 hours, liquidity, the candle chart and its “GeckoTerminal by CoinGecko” or “CoinGecko” credit. Open the pool on GeckoTerminal, match the address, come back. | “This Solana pool launched today. These are its closed one-minute candles.” |
| 1:40–2:00 | Call up or down while the next minute is still ahead. Show the scored window. Cut forward through the wait with the call on screen. | “I’m calling the next whole minute. The pool has to trade in it for the call to count.” |
| 2:00–2:25 | Result card, the minute’s open, close and volume, then the receipt on Solana Explorer showing the same pool address and minute. | “Open and close decide it. A flat candle pushes, no trades refunds. The receipt carries the same minute.” |
| 2:25–2:40 | `/v1/coingecko/status` (plan and upstream vs cached counts) or the test summary, then back to the Games page. | “It runs on CoinGecko’s Analyst, Demo or keyless plans, and everything here is reproducible from the README.” |

**Proof to capture separately.** The proxy responses for `/quotes`, `/featured`, `/pools`, `/candles/{address}` and `/status` (crop to paths and bodies). The two Explorer pages. Two to four product stills for the README (the current ones are in `docs/screens/longtail-*.jpg`). If the fresh-pool list is empty, record that state and come back when a pool trades. Never text-edit program output; redact with a visible box if needed.
