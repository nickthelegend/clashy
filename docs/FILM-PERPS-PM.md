# Film draft: Clashy for Perps & Prediction Markets (script only, nothing rendered)

Target: 2:30, at most 3:00. Rules from earlier films:
- open on the live product within the first 15 s;
- plain-language problem;
- proof beats on real explorer pages;
- no screenshot mock-ups: everything recorded live on devnet;
- narration in Chatterbox (voice `nick_clashy`);
- its own music bed, not v9's.

**Record only after the devnet upgrade, when `tests/trades.test.ts` passes there.**

| Time | Picture | Narration (draft) |
|---|---|---|
| 0:00–0:12 | Phone, Up or Down on SOL: tap UP, the round starts. The real-trade strip under it reads "Yes: SOL ends up from the entry · live on the MagicBlock rollup" | "This is a 60-second game. And that tap just opened a real position." |
| 0:12–0:30 | Plain cards over the game: "Games are fun. Trading is real. Usually you pick one." | "Prediction apps feel like homework. Perps feel like a cockpit. Clashy turns the call you already make in a game into the trade." |
| 0:30–1:00 | The round plays out. The strip shows entry (oracle), strike, then "settling on Solana…", then exit, payout and net | "The stake and the house's maximum win go into a vault on Solana. The trade moves to MagicBlock's rollup, starts at the oracle price, and settles back on Solana when the bell rings." |
| 1:00–1:25 | Explorer: open_trade on Solana, start_trade on the rollup (custom RPC), and the settle_trade Magic Action on Solana | "Every step is a transaction. Here's the open. The start on the rollup. And the payout, sent by a Magic Action the moment the trade comes home." |
| 1:25–1:55 | Three more games, a few seconds each: KO (a 25x long perp), Tower floor 1 (a band prediction), Guess (yes/no on the midpoint with the bot) | "Different games, different instruments. A knockout is a leveraged perp. A tower floor is a band prediction. A guess is a yes or no on the midpoint." |
| 1:55–2:10 | A ranking game (Race) whose strip says "Picking the market that moves most is a ranking, not one direction" | "And when a game's call isn't one position, Clashy says so. It never fakes a fill." |
| 2:10–2:30 | The odds card: a far strike refused at 3%, a fair one priced at 1.94x | "Predictions are priced on chain from each coin's volatility: fair odds, less a 3% edge. If the odds aren't fair, the trade is refused." |
| 2:30–2:45 | End card: Clashy logo, "Live on Solana devnet · MagicBlock rollup · test USDC" | (music only, no narration over the end card) |

Open questions for Nick:
- Lead with one game (Up or Down), or a quick three-game montage?
- Keep the 80 no-trade games visible (honest), or show only the trading ones?
