# Mainnet Lite (Dec 12, 2026)

Real-money play on Solana mainnet **with no Clashy program deploy and no house capital**. Your own wallet, your own
position, nothing held by us.

Clashy's full mainnet (escrowed pots, squad chests, the house desk) needs about 10.3 SOL of rent plus house and hedge
capital, which nobody has funded. Mainnet Lite is the part that needs none of it:

- **A clash leg is the player's own order** on Phoenix perps (SOL-PERP), in their own wallet. The Mainnet Lite server
  builds it unsigned; the player's wallet signs it; the venue fills it. Clashy never holds a key or a cent.
- **The clash is scored from the chain, not escrowed.** Both players open over the same window (one long, one short);
  the server reads both fills and both closes from the chain and the better % return wins. Equal returns tie.
- **No pot on mainnet yet: you keep your own position; the win is Elo and trophies.** The escrowed pot stays on devnet
  until the program is funded.
- **Squad copy:** a passed squad vote becomes one order per member, each built for and signed by that member's wallet.
  No pooled chest on mainnet.
- **Receipt:** an optional SPL Memo, paid by the player, that links the venue transactions of the result.

## The flow

```
player wallet ──signs──▶ its own Phoenix order (+ a Memo "clashy-lite:clash:<id>" signed in the same tx)
       ▲                                  │
       │ unsigned tx                      ▼ Solana (mainnet; or the local fork for the proof)
Mainnet Lite server ◀──getTransaction── fills: signer, market account, memo, Phoenix's returned fill
       │
       └─ scores the clash · Elo and trophies · memo receipt (unsigned, the player signs and pays)
```

1. **Wallet.** Web: Privy (the embedded Solana wallet the web app already uses). Android: Mobile Wallet Adapter (Seed
   Vault, Phantom, Solflare; `app/src/chain/wallet.tsx`). The device test key refuses mainnet: `loadWallet()` throws on a
   mainnet build, and the Mainnet Lite screen refuses it whenever the server trades mainnet
   (`deviceKeyAllowed`, `liteStep` in `app/src/chain/mainnet-lite.ts`, tested in `app/tests/mainnet-lite.test.ts`).
2. **Register once.** "Register your Phoenix trader (≈0.0042 SOL rent, paid by you)": Phoenix's own onboarding
   (`build-register-ixs`, then Phoenix co-signs as onboarder on `send-register-ixs`). The trader account is 1,520
   bytes. The server states the rent from its own cluster's live rate (`getMinimumBalanceForRentExemption`), never a
   remembered number: on mainnet that is 0.0042436 SOL (Rent sysvar read Dec 12, 2026: 2,575 lamports per byte-year,
   threshold 1). The fork's local validator charges its default rate, 0.011470 SOL, and the fork run checks that the
   server's copy matches what the account really holds. The spec's earlier "≈0.0084 SOL" matches what many existing
   mainnet Phoenix trader accounts hold (8,371,840 lamports, sampled read-only); a new account at today's rate costs
   about half that. The app shows the server's live figure.
3. **Margin.** The player moves USDC from their wallet into their own Phoenix margin (`/lite/deposit`, unsigned).
4. **Clash.** `POST /lite/clash` (side, window 1/2/5/15 min, size up to 250 USD) → a code; the rival
   `POST /lite/clash/<id>/join` takes the other side and the window starts. Each player asks for
   `GET /lite/clash/<id>/leg-tx?action=open`, signs, sends (directly or via `/lite/send`), and submits the signature to
   `POST /lite/clash/<id>/leg`. At the bell, the same for `action=close` (reduce-only, the whole open).
5. **Score.** Once both closes are recorded (or the window plus 120 s grace has passed), the server scores: P&L per
   seat = quote received − quote paid over the open and the close; % return = P&L / the open's quote. Exact integer
   comparison; equal is a tie. A seat that never closed loses to one that did; neither closed is void. Elo (K 32,
   start 1000) and trophies (+30 win, +10 tie, −15 loss, floor 0).
6. **Receipt.** `GET /lite/clash/<id>/receipt-tx` → an SPL Memo `clashy-lite:receipt:<id>:<outcome>:<4 signatures>`
   signed and paid by the player (5,000 lamports on the fork); `POST .../receipt` checks it on chain.
7. **Squad call.** `POST /lite/squad-call` with every member's vote, each an ed25519 signature of the exact call text
   (no transaction, no fee). More than half of all members voting yes passes; the server returns one unsigned order per
   member, each needing only that member's signature (a member who can't trade yet gets the reason). Each copy is read
   back from the chain like a clash leg, bound by `clashy-lite:squad:<id>`.

## What the server accepts, and what it refuses

A leg counts only from the chain's own record (`getTransaction`), never from client-reported prices or P&L
(`chain/scripts/mainnet-lite/legs.ts`, `clash.ts`):

| Refusal (`code`) | Rule |
|---|---|
| `genesis` | the client's claimed cluster, the clash's recorded genesis and the server's RPC must be the same chain |
| `replay` | a signature counts once, across all clashes, squad calls and receipts |
| `signer` | the registered wallet signed the transaction, and the order is on that wallet's own Phoenix trader account |
| `program` | only Compute Budget, Phoenix or Flight (exactly one order), and Memo at the top level |
| `market` | the order touches the clash market's account, read from the chain (global configuration → perp asset map), and no other market's |
| `binding` | the transaction carries this clash's (or squad call's) Memo, signed by the wallet |
| `no-fill` | exactly one Phoenix fill in Phoenix's runtime return data |
| `side` | a long opens by buying and closes by selling; a short the reverse |
| `window` | the open lands inside the window (3 s of block-time slack at the start); the close after the open and before the bell + 120 s |
| `size` | the close flattens the whole open |

**The fill.** Phoenix's place-market-order returns 64 bytes (the runtime logs them as `Program return: EtrnLz…`).
Read as eight little-endian u64s, slots 2–5 are quote lots paid, base lots sold, quote lots received and base lots
received, net of Phoenix's fee. Phoenix doesn't document this layout; it was measured on the fork, where the fills
matched each trader account's collateral change to the quote lot once the Flight builder fee is subtracted (next
section).

## Fees (only what the venue offers)

- **Phoenix's taker fee** is in the fill; Clashy states no number for it (the app reads Phoenix's own fee rates live).
- **Flight builder code.** Phoenix's Flight program lets a registered builder add a fee on top of Phoenix's
  (`CLASHY_FLIGHT_BUILDER`, set in `real/orders.ts` and passed to the leg builder). The rate is Clashy's own
  registration setting (5 bps on the fork). Flight charges it outside Phoenix's fill return: it has Phoenix move the
  fee with a separate Transfer Collateral call and logs `Found trade amount <q>, collected fee: <f>`. The server
  reads that line only while Flight is the executing program and subtracts it from the player's P&L, so the score is
  what really left the player's margin. On the fork each ≈9.9 USD leg paid 4,940–4,959 quote lots (≈$0.005).
  Without `CLASHY_FLIGHT_BUILDER` orders carry no builder code and no builder fee.
- **Jupiter Perps** referral/fees: not used by Mainnet Lite yet (see below).

## Files

| File | What |
|---|---|
| `chain/scripts/mainnet-lite/legs.ts` | reads a leg from the chain: signer, programs, market account, memo binding, Phoenix's returned fill |
| `chain/scripts/mainnet-lite/clash.ts` | pure: clash state, the window/side/size rules, scoring, Elo and trophies, squad votes |
| `chain/scripts/mainnet-lite/server.ts` | the HTTP service (`/lite/*`); never signs; refuses a non-mainnet RPC unless `CLASHY_LITE_ALLOW_FORK=1` on 127.0.0.1 |
| `chain/scripts/mainnet-lite/fork-build.ts`, `fork-run.ts`, `fork-proof.sh` | the local mainnet fork proof |
| `chain/tests/mainnet-lite.test.ts` + `chain/tests/fixtures/mainnet-lite-fork.json` | the rules replayed on the fork's real transactions |
| `app/src/chain/mainnet-lite.ts`, `app/src/app/lite.tsx` | the app's Mainnet Lite screen (Settings → Money → Mainnet Lite) |
| `app/tests/mainnet-lite.test.ts` | device key refusal, the screen's steps and copy |

Reused, not duplicated: `chain/scripts/phoenix/game-leg.ts` (`buildGameLeg`, `legPosition`) builds the unsigned
player-owned orders; `chain/scripts/real/orders.ts` builds registration and deposits on mainnet.

## What is proven where

| Claim | Where | Evidence |
|---|---|---|
| Two players' real SOL-PERP open and close from their own keys, scored by the server from the chain | local mainnet fork (Phoenix, Ember and Flight programs and accounts read from mainnet at slot 480,488,248) | `chain/evidence/mainnet-lite-fork-dec12.log` |
| Every refusal above, each with a real transaction | the same fork | the log, and `chain/tests/mainnet-lite.test.ts` replaying the recorded transactions |
| A passed squad vote → one order per member, each signed only by that member; memo receipts | the same fork | the log |
| Each player's score = their real margin change (fills less builder fees), to the quote lot | the same fork | the log, and the chain test |
| The trader-rent figure (≈0.0042 SOL on mainnet) | mainnet, read-only | the log |
| A real mainnet open and close through the app | **not done** | BLOCKED below |

The fork proof: `cd chain && CLASHY_PHOENIX_RPC=<read-only mainnet RPC> bash scripts/mainnet-lite/fork-proof.sh`
(about 2.5 minutes; it reads mainnet only, runs everything on a throwaway local validator on ports 18990–19021 and
deletes the ledger afterwards). Dec 12 run: **25/25 checks**, 17 fork transactions recorded to
`chain/tests/fixtures/mainnet-lite-fork.json`; `npx tsx --test tests/mainnet-lite.test.ts` replays them (14 tests,
CI on every push).

## BLOCKED: what still needs Nick

1. **One real mainnet proof run (Nick's yes + Nick's wallet).** About **0.02 SOL** (≈0.0042 SOL trader rent + fees +
   an optional receipt, with room to spare) and **5–10 USDC** of margin in Nick's own wallet. Nothing in this repo has sent anything to
   mainnet. Steps, with Nick's wallet in Phantom:
   ```bash
   cd chain
   export CLASHY_LITE_RPC="$CLASHY_PHOENIX_RPC"            # a mainnet RPC
   export CLASHY_FLIGHT_BUILDER=<Clashy's registered builder pubkey, or leave unset for no builder code>
   CLASHY_LITE_PORT=8794 npx tsx scripts/mainnet-lite/server.ts
   # app: EXPO_PUBLIC_CLASHY_LITE=http://127.0.0.1:8794 npx expo start --web, open Settings → Money → Mainnet Lite
   ```
   Register (Phoenix co-signs), add 10 USDC margin, start a 2-minute clash from one wallet and join it from a second
   wallet (or ask a friend), open, close at the bell, save the receipt. That gives a real mainnet transaction to show;
   until then the footage badge is `MAINNET FORK`.
2. **Host the Mainnet Lite server** (VPS, like the hedger) and set `EXPO_PUBLIC_CLASHY_LITE` in the web build.
3. **Flight builder registration on mainnet** (`phoenix-trader.ts builder 5`, from the house trading wallet) if Clashy
   should earn a builder fee; the rate is Clashy's choice, and Phoenix's terms should be re-read first.

## Not in v1

- **Jupiter Perps legs.** Jupiter's position requests are filled by its keepers in a separate transaction, so a leg
  can't be read from one signed transaction the way a Phoenix fill can. The server refuses non-Phoenix legs
  (`program`) rather than guessing.
- **Squad-call screen in the app.** The server, the vote signatures and the fork proof are done; the app's squad
  screens still run the devnet chest.
- **Funding** is not counted in a clash's return (minutes-long windows); the fills and Phoenix's fee are.
