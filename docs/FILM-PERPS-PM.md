# Film plan: Clashy for Solana Perps & Prediction Markets (pitch video, at most 3:00)

Event: submissions close Tuesday Dec 8, 2026, 4:00 pm ET (21:00 UTC). The pitch video limit is 3 minutes.

## Rules this film follows
- **Story first, then the product.** Act 1 is the clay story from launch film v2 (no subtitles), and the app starts at the drop.
- **Premium restraint.** Near-black, small Inter type with one accent word, grain and vignette, and a scored bed: filtered under the story, opening at the drop.
- **Live, not staged.** Every app shot is a real run, recorded for this film:
  - on Solana devnet and MagicBlock's TEE rollup (the hosted program `FQKy8f…`);
  - or the signed app on a local fork of Solana mainnet for the Phoenix positions.
- **No overlays.** No caption bands and no "LIVE ·" chips. The honesty note appears once, on the closing card.
- **Measured zooms.** z ≤ 1.35, with a still of each one checked.
- **Full-width app screens.**
- **Voice:** Nick's cloned voice (ElevenLabs), as on every earlier Clashy film, unless Nick picks another. Every take is checked with Scribe.

## Beats (target 2:50)
| Time | Picture | Voice |
|---|---|---|
| 0:00–0:17 | **Story** (launch film v2, act 1): 3:07 AM, the group chat buzzing; LASER's "this one goes to the moon"; the chart falls; our fighter ties his headband | "Every group chat has this guy… So tonight, we settle it." |
| 0:17–0:30 | **Drop.** The arena: 150 games on live prices. A game's call button | "Clashy is a PvP trading game. And every call you make in a game is a real trade." |
| 0:30–1:05 | **One live round on devnet.** Up or Down on SOL: tap UP, then the trade strip: "Yes: SOL ends up · live on the MagicBlock rollup", plus the Phoenix order the round routes to. The bell, then the payout | "The stake and the house's maximum win go into a vault on Solana. The round is scored on MagicBlock's rollup at the oracle price, and a Magic Action pays out on Solana the second it ends." |
| 1:05–1:20 | **Explorer:** the `open_trade` on Solana, `start_trade` on the rollup, `settle_trade` by Magic Action | "Every step is a transaction." |
| 1:20–1:55 | **A real perp behind every game** (signed app, mainnet fork): Draft Duel deals six coins; each leg opens on Phoenix with entry, mark and P&L, then closes flat at the bell | "Behind the game is a real perp. Draft six coins and that's six Phoenix positions: entry, mark, P&L, closed at the bell." |
| 1:55–2:15 | **Proof:** the proof table (89 games, 145 legs, 141 closed) and the unsigned mainnet simulations (142 of 142 OK on the live book) | "We proved every game this way on a fork of Solana mainnet, and every open simulates cleanly against the live mainnet order book." |
| 2:15–2:35 | **Honest edges:** "Real money from $33: every leg is one venue lot", and a practice game saying it has no market position | "And when a game can't be one honest position, it says so. It never fakes a fill." |
| 2:35–2:50 | **End card:** Clashy · play.clashy.fun · "Solana devnet + MagicBlock · Phoenix positions proven on a mainnet fork · no real money yet" | music only |

## How it is made
- **Story act:** `grokbot/marketing/clashy-x/film/v2` (stills, takes and score already made).
- **Devnet footage:**
  1. Build the devnet web export with device test wallets (docs/NICK.md).
  2. Run the loopback relay.
  3. Record a phone-size screencast with `grokbot/marketing/clashy-x/demo/mono-rec.mjs`-style scripts.
- **Fork footage:** `chain/scripts/phoenix-fork/game-rounds.sh --capture` with the local MagicBlock stack (TESTING.md).
- **Cut:** a new `cut-perps.py` in `grokbot/marketing/clashy-x/film/perps/`, rendered in 12 s slices (memory watchdog).
