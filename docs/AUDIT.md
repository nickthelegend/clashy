# Clashy security audit

**No external audit yet.** Everything below is internal review: a harsh technical judge on Dec 9 (findings C-1 to L-10
below, with working PoCs on a local validator) and the Nov 19 internal audit further down. A paid third-party audit
covering game trades, the keeper and cranks, private picks and session keys is still required before real money.

## Dec 9 re-audit (contracts judge + engineering judge)

Program commit: **`0473f65`** (round-2 fixes after it: `76e28b7`, `eeeb42b`). **Devnet: upgrade to `eeeb42b` pending**: devnet and the hosted relay, crank and
apps still run the Nov 29 build, so "Fixed in code" means committed and tested, not live. Every fix below has a test on the real program, on a fresh local MagicBlock stack
(no mocks), unless it says "unit" (a Rust unit test of the same function the instruction calls).

**Account layout:** additive. No existing account changed size or field order; new state lives in two new PDAs
(`Guard` `[b"guard"]`, `VoteLock` `[b"vlock", clan, wallet]`). Instruction account lists and `push_price` /
`push_base_price` arguments changed, so the IDL changed (the app's copy is byte-identical, `a89b6a4`).
Upgrading the live devnet program needs: run `init_guard` right after the upgrade (every start and admin change reads
the guard), restart the crank (it now stamps each price with a source time), and ship the app with the new IDL. Trades
live at the moment of the upgrade have no tick scheduled: they are refunded by `void_trade` after their bell window.
Wars declared before the upgrade have no accept-by time (`end_ts = 0`), so anyone can cancel them (the stake goes back
to the declaring chest).

| # | Sev. | Finding | Status | Proof |
|---|---|---|---|---|
| C-1 | **Critical** | A game trade was scored whenever someone called `check_trade` after the bell: a free look-back option against the house (PoC: a 10 s ABOVE trade checked 7 s late). | **Fixed in code (`0473f65`) · deploy pending.** `start_trade` schedules a MagicBlock crank (`tick_trade`, every 1 s, signed and paid by the keeper PDA). Only the first tick at or after the bell, within `BELL_WINDOW_SECS = 5`, scores the trade, at a price under 3 s old. After the window no price can score it: it is voided and refunded in full. `check_trade` can only knock out a perp at -100% before the bell. `void_trade` works only after the window. | `tests/trades.test.ts`: "attack (C-1): checking a trade after its bell cannot score it at a later price; the tick at the bell does", "attack (C-1): when no tick can price the bell (the feed went stale), the trade is refunded, never scored late", "a perp at -100% is knocked out by the crank before the bell"; unit: `a_trade_is_scored_at_the_bell_not_later`, `perps_are_knocked_out_on_time` |
| H-1 | **High** | A 0.000001 USDC outsider's 7-day proposal froze every member's withdrawals (`open_votes > 0`). | **Fixed in code (`0473f65`) · deploy pending.** Voting locks only the voter's own shares until the proposal's deadline (`VoteLock`); a non-voter withdraws any time. Proposing needs 1% of the chest's shares (or the captain). The proposer or captain can cancel (`cancel_proposal`). The longest vote is 3 days (was 7). | `tests/audit.test.ts`: "the judge's PoC: a 1-unit outsider can't propose; a 1% member's proposal locks only voters; captain withdraws" |
| H-2 | **High** | The relay paid permanent rent with no caps (PoC: 6× `create_tournament` from a fresh wallet, no profile, no USDC). | **Fixed in code (program `0473f65`, relay `0160e1f`) · deploy pending.** `create_tournament` needs a Clashy profile (on chain). The relay caps every sponsored instruction that creates an account per player per UTC day (a test reads the program source and fails if one is missing), caps rent-making instructions, new wallets and transactions per IP, and stops paying at a daily SOL budget (`CLASHY_SPONSOR_DAILY_SOL`) or a reserve (`CLASHY_SPONSOR_RESERVE_SOL`), with an ops alert. `close_trade`, `close_war` and `close_tournament` return rent to the sponsor; the crank sweeps them. | `tests/relay.test.ts`: "six create_tournament from one fresh wallet: …the relay stops paying after 3", "every sponsored instruction that makes the sponsor pay rent has a daily cap", "caps per player, per IP and on new wallets from one IP", "the daily SOL budget stops paying when spent, and the reserve is never touched"; `tests/audit.test.ts`: "a Royale needs a Clashy profile"; `tests/trades.test.ts`: "a settled trade is closed after a day by anyone…" |
| H-3 | **High** | One hot key was admin and upgrade authority, with unbounded mid-game powers (swap a feed, raise the rake); `initialize` could be front-run. | **Fixed in code (`0473f65`) · deploy pending; multisig is Nick's step.** `initialize` requires the program's upgrade authority (ProgramData) and a USDC treasury account. Feed, market, validator, treasury and VRF-off changes are queued in the `Guard` for at least 2 days (15 days to raise the rake, longer than any war) and applied by anyone after; starts are refused for any game a pending change would still reach (`ChangePending`), so a live game never sees a change. Lowering the rake or edge, VRF on and crank rotation stay immediate. The admin role moves in two steps (`transfer_admin` / `accept_admin`). Mainnet plan with exact Squads commands: [MAINNET.md](MAINNET.md#admin-keys-squads-multisig-and-timelock) (not executed). | `tests/audit.test.ts`: "initialize is only for the upgrade authority…", "pointing a live coin at another feed is queued for 2 days…", "raising the rake waits 15 days, longer than any war: a war started while it is pending ends before it lands", "the ER validator, the treasury and VRF-off are queued too…", "the admin role moves in two steps…"; `tests/clashy.test.ts` (VRF test): VRF-off is queued; unit: `pending_changes_block_only_the_games_they_reach`, `queued_changes_wait_and_replace` |
| H-4 | **High** | The crank key could write any price. | **Fixed in code (`0473f65`) · deploy pending.** `push_price(price, source_ts)`: the source time must move forward and be under 10 s old in chain time, and the price may move at most 1% a second (10% at most). The crank cross-checks every reading against a second source (Kraken for crypto, GeckoTerminal for tokenized stocks) and doesn't push a coin whose sources differ by over 2%; disagreements show in its `/health` and the watchdog alerts. Oracle reads (MagicBlock / Pyth) require a fully verified update with confidence under 1% of price. | `tests/audit.test.ts`: "a 5% jump, a replayed or old source time and a future one are refused…", "a stranger cannot push at all"; `tests/perps.test.ts`: the staged 2.5% move is refused in one push; unit: `crank_pushes_are_bounded`, `refuses_partial_or_wide_oracle_prices` |
| M-1 | Medium | Caller-chosen entry moment; 15 s staleness; oracle confidence ignored. | **Fixed in code for trades, tightened elsewhere (`0473f65`) · deploy pending.** Trade entry needs a price under 3 s old, published after the trade opened; rollup reads 5 s (was 15), Solana reads 15 s (was 30); oracle confidence bound. **Open:** Royale calls still close at the bell (M-M2 below). | unit: `refuses_partial_or_wide_oracle_prices`; trades suite |
| M-2 | Medium | Prediction pricing: normal model, static admin volatility, any strike. | **Mitigated.** Volatility must be 0 (no predictions) or at least 5 bps; one trade's cover is capped at 10% of the house (`ExposureCap`). **Accepted risk:** the normal model has no tail markup; far strikes stay capped by the 10x multiplier cap and the 3% edge. The app mirrors the pricing math bit for bit, so changing it needs an app release; tracked for the external audit. | trades suite ("refused: … no fair odds …") |
| M-3 | Medium | An unaccepted war froze withdrawals forever; a vanished captain stranded the chest. | **Fixed in code (`0473f65`) · deploy pending.** A declared war must be accepted within 24 h; after that anyone can cancel it and the stake returns. `transfer_captain`, and `claim_captain` by a member holding over half the shares. | `tests/audit.test.ts`: the rake test checks the accept-by time and that a non-captain can't cancel early; the H-1 test covers captain transfer and claim |
| M-4 | Medium | Free self-duels drain the keeper and sponsor (ties refunded with no rake). | **Fixed in code (`0473f65`) · deploy pending.** A tie pays the rake like a win (a void still refunds in full). | code review (`settle_duel`, winner 3); `tests/perps.test.ts` asserts the tie and void payouts when a clash ends that way (the live-price runs ended in wins) |
| M-5 | Medium | Security process gaps. | **Improved:** `SECURITY.md` (disclosure, scope, safe harbor, response times, no bounty promised), on-chain `security.txt`, this table, `chain/scripts/verify-build.sh`, the on-chain CI workflow. **Open:** external audit. | — |
| M-6 | Medium | Relay IP limits counted the proxy, not the client. | **Fixed in code (relay `0160e1f`) · deploy pending.** With `CLASHY_TRUST_PROXY=1` the relay uses the last `X-Forwarded-For` hop (the one Caddy appends), never the client-written first one. | `tests/relay.test.ts`: "behind the proxy the client IP is the last X-Forwarded-For hop…" |
| L-1 | Low | Orphaned crank tasks after a game is finished by a check or void. | **Accepted.** The task fails harmlessly each tick until its iteration count runs out (at most len + 125 s); it moves no money. |
| L-2 | Low | `vrf_pending` stuck after abort made a duel unclosable. | **Fixed in code (`0473f65`) · deploy pending.** `abort_duel` clears it. | code review |
| L-3 | Low | A player can `commit_pick` on a private duel to force the 15-minute refund. | **Accepted.** Grief only, no money moves; both stakes are refunded. |
| L-4 | Low | Permanent rent sinks. | **Partly fixed.** Trades, wars and Royales are now closable (rent to the sponsor); proposals, votes, positions, holdings, stashes and profiles stay, capped per player per day by the relay. |
| L-5 | Low | Treasury not validated. | **Fixed in code (`0473f65`) · deploy pending.** `initialize` takes the treasury as a USDC token account; a new treasury is checked (key and mint) when its queued change is applied. | `tests/audit.test.ts` (treasury queued) |
| L-6 | Low | Elo moved on voids. | **Fixed in code (`0473f65`) · deploy pending.** `update_players` skips winner 0. | code review |
| L-7 | Low | Likes only for profile numbers under 1,024; ring buffers can be flushed. | **Accepted** for now (social only, no money). |
| L-8 | Low | Global vault signer passed to Orca. | **Open** (Stash only; per-stash authority before mainnet). |
| L-9 | Low | Limits skip chests and wars. | **Open.** |
| L-10 | Low | A duel could be started on Solana after an `admin_undelegate`. | **Open** (needs an admin action to arise). |
| Info | — | `create_request_randomness_ix_const`; f64 `isqrt`; `oracle_exponent` sign guess; CORS default. | VRF requests now use the compile-time program identity. The rest unchanged (noted). |
| J3-M6 | Medium | No health checks or alerts: the crank was down two days unnoticed; the relay had no `/health`; `HEAD /info` was 404; the sponsor sat under its alert line. | **Fixed in code (relay `0160e1f`, crank, indexer and watchdog `4a62e46`) · deploy pending** (the hosted relay still answers `/health` with 404). `/health` on the relay (GET and HEAD; 503 when paused), the crank (`:8789`, plus a heartbeat file) and the indexer (`:8793`); `HEAD /info`; compose healthchecks; `scripts/watchdog.ts` (compose service, or `--once` from cron) checks every service, the sponsor's and crank's SOL, feed freshness, the keeper escrow and queued admin changes, and alerts the ClashyBot ops chat (`CLASHY_TELEGRAM_TOKEN`, `CLASHY_TG_OPS_CHAT`; "Setup required" is logged when unset). | `tests/relay.test.ts`: "health: GET and HEAD /health and HEAD /info answer" |
| J3-M9 | Medium | CI didn't cover the money paths. | **Added** `.github/workflows/onchain.yml`: clippy `-D warnings`, the relay guards, and the attack and game suites (`audit`, `relay`, `sponsor`, `trades`, `perps`, `magicblock`, `clashy`, `void`) on a local MagicBlock stack built from the commit. The round-2 engineering judge found two jobs that couldn't pass on a runner: the relay guards loaded a gitignored key at import (fixed: `da166e5`, the local keys are made on first use) and the local stack needed a gitignored VRF queue (fixed: `d387504`, public fixtures under `chain/tests/fixtures/localnet/`). **Not yet run on GitHub** (it runs on the next push); the same steps on a Mac are in [TESTING.md](../TESTING.md#december-9-current-results-re-run-today-read-these-first). | `chain/evidence/onchain-local-dec9-*.log` |

**security.txt:** embedded with `solana-security-txt` (name, project URL, contact = GitHub private advisories, policy,
source code, release, auditors "None (internal review, see docs/AUDIT.md)"). The source commit is published through the
verified build rather than embedded.

**Tests on the fixed program (Dec 9, fresh local MagicBlock stack: Agave 4.5 base with the program loaded as
upgradeable, MagicBlock validator 1.1.1, VRF oracle; live Coinbase / Kraken / Jupiter / GeckoTerminal prices):**

| Suite | Result |
|---|---|
| Program unit tests (`cargo test -p clashy --lib`) | **25/25** |
| `cargo clippy -p clashy --lib -- -D warnings` | clean |
| `tests/audit.test.ts` (new: H-1, H-2, H-3, H-4 attacks, initialize front-run on a fresh ledger) | **9/9** |
| `tests/relay.test.ts` (new: SIWS, quotas, IP, budget, the 6× `create_tournament` PoC: `422 422 422 429 429 429`) | **9/9** |
| `tests/trades.test.ts` (C-1 attacks: 25 late `check_trade` calls, trade scored 0 s after the bell; stale bell voided 6 s after it and refunded) | **10/10** |
| `tests/perps.test.ts` (staged 2.5% push refused; stepped liquidation) | **3/3** |
| `tests/clashy.test.ts` (duel, challenge board, VRF with VRF-off queued, squad chest and war, Royale) | **5/5** |
| `tests/magicblock.test.ts` (cranks, keeper, Magic Actions) | **4/4** |
| `tests/sponsor.test.ts` | **5/5** |
| `tests/void.test.ts` | **1/1** |

**Re-run on a fresh ledger in `onchain.yml`'s order (Dec 9 evening, same build, logs in
`chain/evidence/onchain-local-dec9-*.log`):** audit 9/9, relay 9/9, sponsor 4/4 + 1 skipped (no Privy secret), trades
**9/10**, perps 3/3, magicblock **3/4**, clashy 5/5, void 1/1. The two failures: `delegate_private_duel` ran out of the
default 200,000 compute units (the app sends it with no compute-budget instruction), and the perp test's own late
`check_trade` raced the crank's tick sending the trade home (`0xbbf`, a test tolerance; the C-1 attack cases pass).
Details: [TESTING.md](../TESTING.md#december-9-current-results-re-run-today-read-these-first).

The Royale test passed 5/5 on the second run after a test fix (a VRF roll of coin 0 read as "not yet"); every other
suite passed on the first full run. Tests commits: `2f83eca`, `bfd3771`, `7b5c2b6`. Relay `0160e1f`, monitoring `4a62e46`, scripts
`07aea77`, CI `6622840`, policy and verify script `945ed89`.

**Verifiable build:** `chain/scripts/verify-build.sh` is written but **not run yet** (solana-verify isn't installed
here and its Docker image wasn't pulled: the Mac's boot disk has about 7 GB free). Exact commands for the OtterSec
registry after a deploy are in the script and in [MAINNET.md](MAINNET.md#admin-keys-squads-multisig-and-timelock).

---

# Nov 19 internal audit

**Status:** pre-mainnet internal audit. **Not a substitute for a paid third-party audit before real money.**

**Not covered (added after this audit, Nov 25):** MagicBlock cranks (`tick_duel`, `tick_round`), the keeper PDA, Magic
Action settlement, private picks on the TEE rollup and their permissions, session-key instructions, MagicBlock oracle
reads (including `oracle_exponent`, which infers the exponent's sign), `admin_undelegate` and the 0.5% Stash fee. None
of these has an audit finding yet.

**Scope:**

| Area | Files |
|---|---|
| Anchor program (all 3,498 lines on Nov 19; 4,546 lines on Nov 25, see Not covered) | `chain/programs/clashy/src` |
| MagicBlock links (delegation, commits, VRF, price feeds, crank) | `chain/scripts/crank.ts`, `chain/tests/common.ts` |
| Sponsor relay | `chain/scripts/sponsor.ts` |
| Social server | `server/` |
| Docker and deploy files | `docker-compose.yml`, `docker/`, `deploy/` |
| App wallet and session handling | `app/src/chain` |

## Method

- **Checklists:** [trailofbits/skills](https://github.com/trailofbits/skills) (CC-BY-SA-4.0, 8.3k stars, fetched from `main` on Nov 19). The skills used:
  - `building-secure-contracts/solana-vulnerability-scanner`, with its `VULNERABILITY_PATTERNS.md`;
  - `entry-point-analyzer` (Solana reference);
  - `insecure-defaults`;
  - `sharp-edges` (auth, config, crypto, JavaScript and Rust references).
- **Handling:** only the markdown was downloaded (no scripts). It was read in full and grepped for prompt injection before use, and used as a checklist.
- **Reviewers:**
  - Three independent reviewers, read-only, with no access to keys or `.env` files: program money paths, MagicBlock links, and off-chain services.
  - Each finding was re-checked against the code before fixing.
  - The MagicBlock reviewer also read the `ephemeral-rollups-sdk` 0.17 macro sources to confirm the VRF identity check. (The program moved to SDK `=0.18.0` on Nov 25.)
- **Tests after the fixes (Nov 19):**

| Suite | Result |
|---|---|
| Program unit tests | 11/11 |
| On-chain end-to-end (local MagicBlock stack, upgraded program) | 5/5 |
| Relay | 5/5, with new attack cases |
| Social server, SQLite | 4/4 |
| Social server, Postgres 16 | 4/4 |

## Summary

| Severity | Found | Fixed | Mitigated | Open |
|---|---|---|---|---|
| Critical | 4 | 4 | 0 | 0 |
| High | 6 | 3 | 3 | 0 (the 3 mitigated have follow-ups) |
| Medium | 12 | 6 | 2 | 4 |
| Low / Info | 20+ | 6 | 2 | the rest (listed) |

**Gate for mainnet:** every row marked **Open** at High or Medium below is fixed and re-audited, plus a paid external audit.

## Program: money paths

| # | Severity | Finding | Status |
|---|---|---|---|
| P1 | **Critical** | **Stealing the opponent's stake.**<br>• Picks had no deadline. After the 10-minute timeout, an attacker could `commit_pick`, `reveal_pick` and `abort_duel` in one transaction and take the forfeit pot.<br>• It needed only the honest player to commit first. | **Fixed.**<br>• Commits close at `matched_at + DUEL_SETUP_SECS`.<br>• Reveals close 5 minutes later (`DUEL_REVEAL_SECS`).<br>• Once both picks are in, abort is allowed only after the reveal window. A single transaction can't both reveal and abort, so the honest revealer wins. |
| P2 | **High** | **Draining a clan chest with a fake war.**<br>• A captain declares war on their own sock clan.<br>• The sock clan opens a long and a short at 20x on the same coin. Losses are floored at the notional with no liquidation, so the hedge can't lose.<br>• The sock clan wins the pot. | **Mitigated (Nov 19).**<br>• Declaring or accepting a war now requires the captain to hold more than half of the chest's shares (`NeedsMajority`), so a captain can't stake members' money. The e2e war test passes under this rule.<br>• **Open:** share-weighted war votes (so minority captains can war again), one position per coin per clan, liquidation at -100% |
| P3 | **High** | A tournament creator could delegate and never start, locking every entry on the rollup. | **Fixed.** Anyone can `start_tournament` once `created_at + TOUR_LOBBY_SECS` has passed. Delegation already requires 2 or more players. |
| P4 | Medium | An outsider with no shares could keep a 7-day proposal open and block withdrawals. | **Fixed (main path).**<br>• `propose` requires `member.shares > 0`.<br>• Open: a per-member vote lock instead of the clan-wide lock. |
| P5 | Medium | A declared war that's never accepted freezes withdrawals. | **Open.** Add an `accept_by` deadline; anyone cancels after it. |
| P6 | Medium | Breaks and daily limits aren't checked on chest deposits or wars. | **Open.** Call `check_stake` in `deposit_chest`, and in declare/accept. |
| P7 | Medium | `start_duel` on Solana could strand a duel LIVE if a coin pointed at an oracle readable there. | **Mitigated by delegation, not by code (Nov 25).** SOL, BTC and ETH were switched to MagicBlock oracle accounts on devnet on Nov 25. Those accounts are delegated on Solana (owner `DELeGG…`), so `read_price` there returns `FeedInvalid`. **Open:** a `delegated` flag and a LIVE-on-Solana timeout refund. |
| P8–P12 | Low | Other issues, all **Open** (tracked):<br>• the treasury mint isn't validated;<br>• rake is read at settle, not at creation;<br>• the global `auth` signer is passed to Orca;<br>• `initialize` can be front-run;<br>• one closed USDC account blocks settlement. | **Open** |

## MagicBlock links

| # | Severity | Finding | Status |
|---|---|---|---|
| M-C1 | **Critical** | **One key controlled everything.** The crank's always-online key was also the admin and program-upgrade key. Compromising the crank machine meant upgrading the program and draining every vault, or choosing every price. | **Fixed.**<br>• The program refuses `crank == authority` in `initialize` and `update_config` (`CrankIsAdmin`).<br>• The crank has its own key (`CLASHY_CRANK`; locally `.keys/local-crank.json`). Setup moved the live config onto it, verified on the local chain.<br>• Role-based key loading (`CLASHY_ROLE`): the crank process holds only the crank key and no longer runs admin setup; the relay holds only the sponsor key.<br>• `deploy.sh` refuses when the two keys are the same. |
| M-H1 | **High** | **The caller picks the exit price.**<br>• `check_duel` and `resolve_round` score at whatever price is live when called.<br>• A modified client can skip knockout checks and call at a favourable second after the bell. | **Mitigated (Nov 19).**<br>• Since Nov 25 the primary path is a MagicBlock crank on the rollup that ticks every live game every 1,000 ms (`TICK_MILLIS`). `chain/scripts/crank.ts` is the backup: it checks a cranked game only 10 s after its bell (`BACKUP_SECS`), and still checks games without a crank every 2 s with its own key.<br>• Both devices also check from the bell.<br>• **Open, before mainnet:** a price sampled at the bell (ring of `(ts, price)` in `PriceFeed`). |
| M-H2 | **High** | **Funds can get stuck on the rollup** if the crank stalls past 15 s, if a lobby is never started, or if the validator changes. | **Fixed (Nov 19).**<br>• New permissionless rollup instructions `void_duel` and `void_tournament`. 120 s after a bell that nobody could finish (`VOID_GRACE_SECS`), anyone ends the game and commits it back to Solana.<br>• A voided duel settles as a draw: both stakes refunded, no rake (`tests/void.test.ts`). A voided Royale settles to the players on the most lives.<br>• The keeper and the duel screen both call it.<br>• The tournament lobby is fixed too (P3).<br>• **Open:** an admin `undelegate_feed` for a validator change. |
| M-M1 | Medium | **Price feeds aren't sanity-checked.**<br>• Pushed prices have no per-update bound and no source timestamp.<br>• 15 s of staleness is tolerated on the rollup. | **Open.**<br>• `push_price(price, source_ts)`, monotonic and fresh.<br>• A move cap.<br>• A rollup age of about 3 s.<br>• For stocks, MagicBlock's oracle or a median of sources. |
| M-M2 | Medium | **Royale calls can wait for the price.** They can be changed until the bell with the price visible. | **Open.** Close calls at mid-round, or use commit-reveal. |
| M-M3 | Medium | **Any member chose the rollup validator** a squad's channels go to. | **Fixed.** Every delegation (channels, feeds, board) goes to `config.er_validator` (`pinned_validator`), never to a validator the caller passes. |
| M-L1 to L5 | Low | **Five low findings:**<br>1. Board and like spam on the zero-fee rollup.<br>2. `start_duel` isn't pinned to the rollup.<br>3. The advertised leverage isn't enforced.<br>4. The fallback roll lets the last revealer refuse.<br>5. The app swallowed failed checks. | • **L5 fixed:** check errors are shown.<br>• **L4 hardened:** local rules refuse a remote RPC.<br>• L1, L2 and L3: **Open**. |

**Checked and sound (verified in code and the SDK source):**
- VRF callbacks require MagicBlock's VRF identity signer and are one-shot per duel or tournament.
- The commit-reveal fallback is refused when VRF is required.
- Only the crank pushes prices; zero prices are rejected; oracle accounts are checked for key, owner, discriminator and freshness.
- Delegated accounts can't be mutated or settled on Solana.
- Duel and tournament delegation is pinned.
- Picks stay sealed until both are committed, and the hash binds duel, player and salt.
- Channel posts are members only.

## Off-chain services

| # | Severity | Finding | Status |
|---|---|---|---|
| R-C1 | **Critical** | **One transaction could empty the sponsor.** Compute Budget instructions were accepted unparsed. A transaction of only `[SetComputeUnitLimit(1.4M), SetComputeUnitPrice(huge)]` had no signers to check. | **Fixed + tests.**<br>• Only a unit limit (at most 1.4M) and a price (at most 100,000 micro-lamports) are allowed; anything else, including a heap request, is refused.<br>• A transaction of only compute-budget instructions is refused.<br>• Before signing, the network's own fee quote must be under 250,000 lamports. |
| R-C2 | **Critical** | **Rent farming.**<br>• The sponsor would create USDC accounts for any owner, without the owner's signature.<br>• Owners close them and keep the rent, about 0.002 SOL each, in a loop. | **Fixed + tests.**<br>• It must be the owner's own associated account, made by the System Program.<br>• The owner must sign the transaction, or receive USDC in it.<br>• Daily per-player quotas: 6 token accounts, 2 squads, 8 channels. |
| R-H1 | **High** | Squads and channels are permanent rent sinks: about 0.144 SOL per `create_clan` plus 4 channels, with no cap. | **Mitigated:** the relay's daily quotas. **Open:** an on-chain cap per player, a USDC fee for creating a squad, captain-only `open_channel`, and close instructions. |
| R-H2 | **High** | **Fail-open defaults.**<br>• `CLASHY_LOCAL` defaulted to 1 in compose (faucet on, no Privy auth, local keys).<br>• The localhost regex had no anchors. | **Fixed.**<br>• `CLASHY_LOCAL` defaults to 0, and local `.env` sets it.<br>• `IS_LOCAL` parses the hostname and refuses `CLASHY_LOCAL=1` for any host that isn't a local chain.<br>• The relay's `/faucet` stays local-only. |
| R-M1 | Medium | The internet-facing relay loaded the admin key. | **Fixed:** role-based keys (see M-C1). |
| R-M2 | Medium | **The market proxy could be abused:**<br>• `\b` and `..` let paths escape the allowlist;<br>• answers had no size cap;<br>• there was no per-IP limit. | **Fixed.**<br>• Dot segments, encoded slashes and backslashes are refused.<br>• Patterns are anchored.<br>• Answers are capped at 2 MB.<br>• 900 market reads per minute per IP.<br>(Async cache persistence: open, minor.) |
| R-M3 | Medium | **The rate limit could be dodged or abused through ports and the proxy:**<br>• service ports were published on all interfaces;<br>• the proxy's forwarded IP wasn't trusted. | **Fixed.**<br>• Every service port binds to 127.0.0.1, so only Caddy is public.<br>• The deploy env sets `CLASHY_TRUST_PROXY=1`. |
| R-M4 | Medium | The device test wallet's key sits in plain app storage, on any network. | **Fixed for mainnet:** the device wallet refuses mainnet builds; Privy is used there. **Open:** `expo-secure-store` on phones. |
| R-M5 | Medium | `/info` exposed the RPC URLs, which can carry API keys. | **Fixed:** hostnames only. |
| R-L | Low | **Remaining low issues:**<br>• a global nonce cap;<br>• no session-token revocation;<br>• private accounts' follower lists were public;<br>• unbounded maps;<br>• no CSP header;<br>• the inbox's N+1 queries;<br>• the local chain image runs as root;<br>• small-order Ed25519 keys. | • **Fixed:** private follower lists (now followers-only) and small-order keys (refused at sign-in).<br>• **Open:** the rest. |

**Checked and sound:**
- The sponsor signs only for Clashy, Compute Budget, Token and ATA programs. It is never a non-payer account, so it can't move SOL.
- USDC withdrawals come only from the signer's own account.
- Every program vault close refunds the recorded `rent_payer`.
- The signed bytes are the vetted bytes.
- Social:
  - SQL is fully parameterised;
  - DMs are keyed by the session's wallet (no IDOR);
  - sign-in nonces are single-use and wallet-bound;
  - the zero-blockhash sign-in is never sendable;
  - tokens are HMAC-signed, compared in constant time and expire;
  - the indexer endpoint compares its secret in constant time and fails closed.
- No secrets are in images or in git.

## Tests run after the fixes (local MagicBlock stack, program upgraded in place)

| Suite | Result |
|---|---|
| Program unit tests (`cargo test --lib`) | **11/11** |
| On-chain end-to-end (`tests/clashy.test.ts`: duel, challenge board, VRF, squad chest and war, Royale) | **5/5** |
| Relay (`tests/sponsor.test.ts`, with the new compute-budget, rent-farming and wrong-address cases) | **5/5** |
| Social server, SQLite and Postgres 16 | **4/4 each** |
| Stuck duel voided after the grace, both refunded, no rake (`tests/void.test.ts`) | **1/1** |

Latest local runs (Nov 25, not an audit re-run): 13/13 unit tests, clashy 5/5, perps 3/3, brief 9/9, void 1/1,
magicblock 4/4 (`chain/evidence/run-all.log`, `suite-*.log`, `c-vrf.log`).

On-chain, the end-to-end suite runs the full duel, VRF, squad chest and wars, and Royale flows. The fixes were checked in the following ways:
- **Crank / admin separation:** the live config moved from the admin key to the crank key through `update_config`, and the crank pushes with its own key.
- **Relay defences:** each has a test.
- **Pick deadlines:** checked by code review only. A deadline test would have to wait out the real 10-minute window. Add a clock-warp test in the program unit tests before mainnet.
