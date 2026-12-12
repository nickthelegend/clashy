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
- **Squad copy:** members vote one at a time from their own wallets; a passed vote lets each member sign their own
  order, built for that member's wallet. No pooled chest on mainnet: each member's own position. In the app it is
  "Copy on mainnet (Mainnet Lite)" on a passed squad call, and the squad's copies are listed on the squad screen and
  on `/lite`.
- **Two venues:** Phoenix SOL-PERP (default, proven on a mainnet fork) or Jupiter Perps SOL (mainnet only, read from
  real mainnet transactions; see below). One venue per clash.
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
7. **Squad call.** A member proposes with `POST /lite/squad-call/propose` (the call plus their own yes vote); each
   other member votes with `POST /lite/squad-call/<id>/vote`. A vote is an ed25519 signature of the exact call text
   (`voteMessage` in `clash.ts`, mirrored byte for byte in the app and tested against it; no transaction, no fee).
   More than half of all members voting yes passes it and opens a 5-minute copy window; when a majority can no longer
   be reached it fails. Until it passes, `leg-tx` and `leg` refuse with `vote`. Then each member asks for their own
   unsigned order (`GET /lite/squad-call/<id>/leg-tx`), which needs only that member's signature, and submits it like a
   clash leg, bound by `clashy-lite:squad:<id>`. `GET /lite/squad-calls?squad=` (or `?wallet=`) lists recent calls
   with who voted how, never the signatures. `POST /lite/squad-call` with every vote at once still works.

## What the server accepts, and what it refuses

A leg counts only from the chain's own record (`getTransaction`), never from client-reported prices or P&L
(`chain/scripts/mainnet-lite/legs.ts`, `clash.ts`). For a Phoenix clash (Jupiter's differences are in their own section):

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
- **Jupiter Perps** charges its own fees (position, funding, price impact), reported in each fill's event as
  `feeUsd` and taken from the position's collateral. No referral or builder fee is added.

## Jupiter Perps legs (mainnet only)

`POST /lite/clash { …, venue: "jupiter" }` makes a clash whose legs are Jupiter Perps SOL positions. On a fork it
answers `Setup required` (Jupiter's keepers and attester run on mainnet only), and `/lite/health` lists the venues
the server offers.

- **Order.** `leg-tx` returns Jupiter's own transaction for the player's wallet, built by Jupiter's API
  (`chain/scripts/venues/jupiter-perps.ts`, 1x: the USDC collateral equals the size). Most of today's orders are
  *instant*: Jupiter's attester has already signed, the player signs, and `POST /lite/clash/<id>/jupiter-send`
  forwards it to Jupiter's relay, which adds its keeper signature and sends it. A *request* order is signed and sent
  by the player's wallet; a Jupiter keeper executes it in a later transaction.
- **Fill.** Read from the chain, never from Jupiter's API: the program's own Anchor event (`emit_cpi`, an inner
  self-invoke: event tag, event discriminator, borsh fields laid out per Jupiter's on-chain IDL). For a request, the
  keeper's transaction is found in the request account's history: the first successful one whose event names the
  request (keepers race; the losers fail). `chain/scripts/mainnet-lite/jupiter-legs.ts`.
- **Binding.** Jupiter's attester signs the whole message, so a Jupiter leg can't carry the clash memo; it is bound by
  its signer, its window, its side, its market, its position and single use (the player's signature and the keeper's).
- **Extra refusals.** `venue` (a Jupiter fill on a Phoenix clash, or the reverse); `size` when the open doesn't start
  the position from zero (a close realises the whole position) or the close doesn't fully close the position the open
  started; `not-found` while the keeper hasn't executed the request.
- **Score.** P&L = the close's realised P&L (`pnlDelta`, signed by `hasProfit`) − Jupiter's `feeUsd` on the open −
  `feeUsd` on the close; % return over the open's size. Checked on two real mainnet round trips: that number equals
  what the position's collateral paid out minus what was paid in, to the micro-dollar (a $14,924.63 SOL long:
  3,000.154021 − 2,995.423288 = 26.009120 − 10.447240 − 10.831147 = +4.730733 USD; a $169,411.68 short: −703.830063 USD).
- **Not covered:** take-profit and stop-loss fills (`instantCreateTpsl` creates the request, not a market order) and
  requests created by another program through CPI are refused, not guessed.

## Phoenix registration in production

Checked read-only on Dec 12, 2026 (`chain/scripts/mainnet-lite/register-check.ts`,
[result](../chain/evidence/phoenix-register-check-dec12.json)). Phoenix's exchange reports `gated: true`, and
`/v1/invite/check/<wallet>` said the sampled wallet was not whitelisted. Even so, the no-referral API
(`POST /v1/exchange/build-register-ixs`) built its registration: two Phoenix instructions, with the wallet and
Phoenix's onboarder `EzkM8YbCkBLaCqX2cdxtMyxfTLpKui3mWQWnhe5w2P4Z` as signers. Simulated against mainnet with
signature checks off, it succeeds (26,140 compute units). The payer pays **0.0042536 SOL**: 0.0042436 SOL of rent for
the 1,520-byte trader plus two signature fees. The new trader's capability flags are **62**, including
`TRADER_CAPABILITY_CAN_DEPOSIT`, so the SDK counts it as "activated", not just "registered". **No invite or access
code is needed** on this path. Phoenix's onboarder co-signs when `send-register-ixs` receives the player's signed
transaction; the docs say it checks that the onboarder pays no lamports before sending. The app's register step says
so. Referral-code activation (`/v1/referral/activate-tx`, needs a Phoenix login) and Flight builder onboarding are
separate paths that Mainnet Lite doesn't use. Not done: actually sending a registration, which needs a real wallet
(BLOCKED below).

## Hosting

`deploy/compose.vps.yml` service `lite` (image `clashy-chain-services`, 192 MB, health check `GET /lite/health`):

- **Start command:** `npx tsx scripts/mainnet-lite/server.ts` (working directory `chain/`).
- **Port:** 8794 (`CLASHY_LITE_PORT`), bound to `0.0.0.0` (`CLASHY_LITE_BIND`), behind Traefik at
  `https://clashy-lite.201-18-198-162.sslip.io` (router `hk-clashy-lite`).
- **Env:** `CLASHY_LITE_RPC`, a mainnet RPC used for reads and forwarding only; the server falls back to the
  hedger's `CLASHY_PHOENIX_RPC` from `env/hedger.env`. `CLASHY_LITE_DIR` holds clash, squad-call and Elo state (the
  volume `lite-data`). `CLASHY_LITE_ORIGINS` is the CORS allowlist (`https://play.clashy.fun,https://clashy.fun,https://www.clashy.fun,https://*.vercel.app`;
  unset means `*`). `CLASHY_FLIGHT_BUILDER` is optional. It holds no keys and needs none.
- **App:** the web and native builds read `EXPO_PUBLIC_CLASHY_LITE` (set in `app/env/devnet.env` and
  `app/env/mainnet.env`). Without it the screen says "Setup required".

## Files

| File | What |
|---|---|
| `chain/scripts/mainnet-lite/legs.ts` | reads a leg from the chain: signer, programs, market account, memo binding, Phoenix's returned fill |
| `chain/scripts/mainnet-lite/clash.ts` | pure: clash state, the venue/window/side/size rules, scoring, Elo and trophies, squad votes |
| `chain/scripts/mainnet-lite/jupiter-legs.ts` | reads a Jupiter Perps leg from the chain: the instant fill or the keeper's, from the program's event |
| `chain/scripts/mainnet-lite/jupiter-fixtures.ts`, `register-check.ts` | read-only mainnet: records the Jupiter fixtures; checks Phoenix's production onboarding |
| `chain/scripts/mainnet-lite/server.ts` | the HTTP service (`/lite/*`); never signs; refuses a non-mainnet RPC unless `CLASHY_LITE_ALLOW_FORK=1` on 127.0.0.1 |
| `chain/scripts/mainnet-lite/fork-build.ts`, `fork-run.ts`, `fork-proof.sh` | the local mainnet fork proof |
| `chain/tests/mainnet-lite.test.ts` + `chain/tests/fixtures/mainnet-lite-fork.json` | the rules replayed on the fork's real transactions |
| `chain/tests/jupiter-legs.test.ts` + `chain/tests/fixtures/jupiter-legs.json` | Jupiter legs replayed on real mainnet transactions |
| `app/src/chain/mainnet-lite.ts`, `app/src/app/lite.tsx` | the app's Mainnet Lite screen (Settings → Money → Mainnet Lite) |
| `app/src/ui/lite-squad.tsx`, `app/src/chain/lite-sign.ts` | squad copy: "Copy on mainnet (Mainnet Lite)" on a passed squad call, the copy cards, signing votes and legs |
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
| A squad call voted one member at a time; orders refused until it passes | the same fork | the 31-check log |
| The squad copy and `/lite` in a browser: vote, own order, close, receipt; a clash joined, opened and closed | the same fork, Expo web | screenshots (375 and 1440 px), not committed |
| Jupiter legs read and scored; score = collateral out − in | real mainnet transactions (other traders'), read only | `chain/tests/jupiter-legs.test.ts` |
| Phoenix's no-referral onboarding needs no invite; deposit-ready trader; 0.0042536 SOL | mainnet simulation, read only | `chain/evidence/phoenix-register-check-dec12.json` |
| A real mainnet open and close through the app | **not done** | BLOCKED below |

The fork proof: `cd chain && CLASHY_PHOENIX_RPC=<read-only mainnet RPC> bash scripts/mainnet-lite/fork-proof.sh`
(about 2.5 minutes; it reads mainnet only, runs everything on a throwaway local validator on ports 18990–19021 and
deletes the ledger afterwards). Dec 12 runs: **25/25 checks** (`chain/evidence/mainnet-lite-fork-dec12.log`), then
with squad voting and the Jupiter refusal **31/31** (`chain/evidence/mainnet-lite-fork-dec12-squad-vote.log`), 17 fork
transactions recorded to `chain/tests/fixtures/mainnet-lite-fork.json`; `npx tsx --test tests/mainnet-lite.test.ts`
replays them (15 tests, CI on every push). With `LITE_FORK_QA=1 LITE_QA_WEB_DIR=<web export>` it also leaves a clash
and a squad call waiting for a browser player and holds the fork until `<web export>/stop` exists.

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
2. **Deploy the Mainnet Lite server.** The `lite` compose service is ready (Hosting, above), and
   `EXPO_PUBLIC_CLASHY_LITE` is set in the app's env files. What's left is `docker compose up -d lite` on the VPS and a
   web redeploy.
3. **Flight builder registration on mainnet** (`phoenix-trader.ts builder 5`, from the house trading wallet) if Clashy
   should earn a builder fee; the rate is Clashy's choice, and Phoenix's terms should be re-read first.
4. **A real Jupiter Perps leg** (same wallet, ≈ 10 USDC of collateral at 1x): `POST /lite/clash` with
   `venue: "jupiter"`, then sign the `leg-tx` order and send it with `jupiter-send`. Nobody has built Clashy's own
   Jupiter order for a real wallet yet.

## Not in v1

- **Jupiter legs in the app.** The server and its rules are done; the `/lite` screen still starts Phoenix clashes only.
- **Funding** is not counted in a Phoenix clash's return (minutes-long windows); the fills and Phoenix's fee are.
  A Jupiter clash counts what Jupiter charged the position (its event's `feeUsd` on each leg), which the collateral
  check above confirms.
