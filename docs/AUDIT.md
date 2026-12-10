# Clashy security audit

**No external audit yet.** Everything below is internal review: a harsh technical judge on Dec 9 (findings C-1 to L-10
below, with working PoCs on a local validator) and the Nov 19 internal audit further down. A paid third-party audit
covering game trades, the keeper and cranks, private picks and session keys is still required before real money.

## Dec 10 round 3 (contracts judge r3: 6.0/10)

The round-3 contracts judge (research/clashy-dec9/judge-2-contracts-r3.md) found a High (R3-1, a zero-share captain
staking the members' chest, PoC-D, confirmed on a local stack), four Mediums (R3-2 to R3-6) and Low/Info items. Fixes:
program `b0660eb`, IDL `2756e9c`, app `99f698a`, tests `aac562a`, scripts `3411409`. Each fix has an attack
test on the real program on a fresh local MagicBlock stack, unless it says "unit". **Deployed:** Devnet upgraded to the SBPF v3 build of `b0660eb` at slot 531,454,631 (Dec 10 06:36 UTC, [upgrade tx](https://explorer.solana.com/tx/4ng3dUwMbc7one5thxaC8jD3Sh8ooW7QLpSBVfqSmzJCNUfpWfZJW7rXS8xcDvmFzi7r1QsFvVkZbVRgea5ctFtW?cluster=devnet)); the deployed bytes match `bash chain/scripts/verify-build.sh` (executable hash `9da843d1…`); the devnet live check passed 22/22 right after. **Not yet redeployed:** the hosted crank, the relay and the web app (chain/UPGRADE.md, "Round 3 upgrade").

**Account layout:** no live account changed size or field order. New state is in three new PDAs: `WarPool`
(`["wpool", war]`), `WarTicket` (`["wticket", war, wallet]`) and `FeedBand` (`["band", coin]`). Wars declared before
this build have no pool and keep the old path (the one live devnet war was settled with the old program before the
upgrade, [tx](https://explorer.solana.com/tx/3i3yiTBeM4izitqHYPWePeBN4fQHuFSZ8xnS2PZNZuEFvvidExLQnRcMjDLhSM313hMouzA8YZzRJ5Rn8YqPCese?cluster=devnet);
devnet holds no declared or live war now). A coin with no `FeedBand` uses the default band.

| # | Sev. | Finding (r3) | Fix | Proof |
|---|---|---|---|---|
| R3-1 | **High** | A captain holding no shares declared a war, held nothing through the notice, flashed a majority to accept with a sock squad, then traded the members' locked chest into a loss. PoC-D: victims −49.6% each, attacker +26.15 USDC. | **Fixed in code.** A war stakes only what members **enlist**. `declare_war` moves no money. Any member of either squad can `enlist_war(shares)`: their own shares are redeemed at the chest price into the war vault as a `WarTicket`, up to the declared stake per side, and never while those shares back an open vote (`SharesLocked`). Before the war starts only the owner can take a ticket back, in full. `accept_war` needs at least 1 USDC enlisted on each side (`NotEnoughEnlisted`) and stakes the smaller side's total; the excess on the bigger side comes back at settle. `settle_war` / `void_war` / `cancel_war` set the pool's payout, and `claim_war` pays each ticket pro rata (anyone can trigger it after the war; the crank does). The chest itself is never at stake, so deposits and withdrawals stay open all through a war (`WarLocked` is gone from both). Tenure, notice, `SameControl` and `CaptainChanged` checks are unchanged. **Residual:** a member who enlists trusts whoever has the squad's voting majority to trade during the war: a sock majority can still lose the war on purpose, but only the enlisted tickets (its own included) are at risk, never a non-enlisted member's shares. | `tests/audit.test.ts`: "the judge's PoC-D: a zero-share captain and their sock squad can only fight with their own money; members who don't enlist lose nothing and can leave mid-war" (X declares holding 0 shares; accept refused with nothing enlisted; over-stake and third-squad enlists refused; a stranger can't pull a ticket; the victim takes theirs back in full; X must deposit and enlist their own 60 USDC; accept moves nothing out of A's chest; a victim withdraws everything mid-war; tie pays each ticket back; the victim's part of the chest is exactly what they put in). `tests/clashy.test.ts`: the war flow (captains enlist 5 USDC each, a member who didn't enlist withdraws mid-war, payouts by `claim_war`, pool and vault closed by the last claim). Unit: `war_payouts_only_touch_enlisted_money` |
| R3-2 | Medium | Duels and Royale rounds were scored by whoever called at the moment they chose (`check_duel`, `resolve_round`, `tick_duel`, `tick_round` were permissionless). | **Fixed in code.** `tick_duel` and `tick_round` run only as the keeper's scheduled task for that game (`scheduled_by_keeper`, the N-3 check; `NotScheduler`). `check_duel` and `resolve_round` are the price crank's alone (`config.crank == payer`, `NotCrank`), and follow the same rule as the scheduled tick: before the bell a duel is only checked for knockouts at the live price; at the bell only a price **published within 2 s after the bell** scores it, within the 5 s bell window; past the window it is voided (duel refunded, Royale round voided: no lives lost). The relay no longer sponsors `check_duel`, `resolve_round` or `check_trade` for players. | `tests/magicblock.test.ts`: a player's `tick_duel` / `tick_round` refused (`NotScheduler`), a player's `check_duel` / `resolve_round` refused (`NotCrank`), cranked duel and Royale settle with no player call. `tests/clashy.test.ts`: the sponsor's and a player's `check_duel` and the sponsor's `resolve_round` refused; the duel and the Royale finish by crank checks. Unit: `duels_follow_the_tick_rules`, `the_bell_needs_a_price_from_right_after_it` |
| R3-3 | Medium | The on-chain suites never ran in CI. | **Fixed before this round** (`bd16558`, `1fa8ca7`): first green On-chain run [48478843327](https://github.com/KristenAB/clashy/actions/runs/48478843327). The round-3 suites run in the same workflow. | CI |
| R3-4 | Medium | The crank's bound (1%/s, 10% cap) was 50–100× a large-cap stock's real move; a paused crank froze live wars with no way out. | **Fixed in code.** Each coin has a `FeedBand` (bps per second of source time, cap per push). The default is **25 bps/s and 3%**; the admin can set 25–100 bps/s and 300–1,000 bps (`set_feed_band`, `BadBand` outside). Tightening, or setting a band on a coin never pushed, applies at once; loosening a live feed is queued behind the 2-day guard (change kind `BAND`) and starts are refused for games on that coin while it is pending. `scripts/set-bands.ts` sets crypto bands from 60-s volatility (3× vol, clamped); stocks keep the default. `void_war`: when a live war's base feed (for any open position's coin) has no fresh price for **30 minutes**, anyone can void it: every ticket is refunded, the squads are freed. **Open:** signed oracle prices for squad wars (MagicBlock/Pyth on Solana) are not wired; wars still read the crank's base feeds. | `tests/audit.test.ts`: "round 2, the judge's PoC: 20 pushes of +0.24% at one source time…" (default band), "a 5% jump…" (0.5%/s refused, 0.2% taken; 0.8% over 3 s refused, 0.7% taken), "round 3 (R3-4): a looser band for a live feed waits out the timelock; a tighter one is immediate; out-of-range and strangers are refused" (a push without the band account uses the default, another coin's band account is refused). Unit: `default_band_is_tight_and_bands_are_capped`, `validator_and_band_changes_reach_live_games`, `wars_void_only_on_a_stale_price` (`void_war` is unit-tested only: its 30-minute wait is a constant) |
| R3-5 | Low-Medium | N-3 relies on the hosted Hydra cranker; if it stalls, a player could pick the trigger moment inside the bell window. | **Narrowed in code.** The bell is scored only with a price published in `[bell, bell+2 s]`, so a stalled cranker leaves at most the two or three prices published in those 2 s to choose from (was any price in a 5 s window), then a void (full refund). **Open:** `scheduled_by_keeper` still doesn't check who signed Hydra's `Trigger`; no forged-Trigger test on a 2.1.1 stack. | unit: `the_bell_needs_a_price_from_right_after_it`, `only_the_keepers_scheduled_task_can_tick` |
| R3-6 | Medium | `start_trade` was caller-timed (entry = the latest price) and free to abandon. | **Fixed in code.** `start_trade`, `start_duel`, `start_tournament` (and the cranked and private starts) read no price. The entry is the first price **published at least 1 s after the start**, set by the next scheduled tick or crank check within 5 s; if none comes, the game is voided and refunded. So the starter can't pick the entry. After the start there's no free abandon: `void_trade` is refused until the bell window has passed (`NotExpired`). A trade that was never started still refunds after 2 minutes (no price was ever taken). | `tests/trades.test.ts`: "attack (R3-6, round 3): the starter cannot pick the entry price; it comes from a tick after the start request" (start time ≥ request + 1 s, strike = entry, `void_trade` refused); perps, duel and Royale suites wait for the tick-set entry. Unit: `entries_come_after_the_start_request` |
| R3-7 | Low | A failing due change made every `accept_war` fail. | **Fixed in code.** `apply_due` never errors: a due change that fails to apply is dropped (its slot freed) with a `ChangeSkipped` event; `accept_war` goes on. | unit: `a_failing_due_change_never_blocks`, `due_changes_apply_lazily` |
| N-7 | Low | A pending validator change didn't block games it would reach. | **Fixed in code.** `VALIDATOR` changes reach every coin and market game in `check_no_change`. | unit: `validator_and_band_changes_reach_live_games` |
| R3-8 | Low | `task_id` uses 63 bits of the game key. | **Documented, unchanged.** A collision needs about 2^31.5 games (or 2^63 grinding for a chosen victim); a colliding task is accepted but never runs, so the game voids and refunds. Changing it would orphan the devnet keeper's live crank ids. | `lib.rs` `task_id` |
| R3-9 | Low | Sponsor-paid accounts that can never close. | **Fixed for the new and the lock records.** `close_vote_lock` (after `locked_until`) and `close_squad_term` (after tenure + the longest notice + the accept window could still read it) return rent to whoever paid it; `WarTicket`s close when claimed and the `WarPool` and vault with the last claim; the crank sweeps vote locks and unclaimed tickets. **Open:** `Proposal`, `Vote` and `ClanPosition` have no rent-payer field, so they still can't close without a layout change. | `tests/audit.test.ts`: "round 3 (R3-9): a vote lock closes once its vote is over, rent back to the sponsor; a captaincy record only after its notice could matter" (refused while the vote is open, refused to the wrong rent payer, rent back to the sponsor; the captaincy record refused before its time) |
| R3-10 | Low | The verify script built SBPF v0 in Docker; devnet runs a v3 build. | **Fixed in tooling.** `chain/scripts/verify-build.sh` builds with `build-v3.sh` and compares the hash with the deployed bytes (`solana-verify` if installed, else `solana program dump` + the same hash). On Dec 10 it reported **MATCH** for devnet's program after the upgrade (`9da843d15afe2b47…`). **Open:** OtterSec's remote verification needs a verifiable-build image that can build SBPF v3; not submitted. | `bash chain/scripts/verify-build.sh FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS` |
| Info | Info | security.txt `source_release` named no tag, no `expiry`; MAINNET.md said crank rotation was immediate. | **Fixed.** `source_release: "v2.2.0-devnet"` (the tag on this build's commit; it must be pushed with it) and `expiry: "2027-12-31"`. MAINNET.md now says a new crank key and a looser band are queued 2 days; pausing and tightening are immediate. **Open:** one devnet key is both upgrade authority and admin (`6XdpT4…`); the Squads plan is Nick's step. | `lib.rs` `security_txt!`, docs/MAINNET.md |

**Runs on this build:** fresh ledger, `onchain.yml` order, MagicBlock 1.1.1 rollup, the program preloaded from the v3 build: audit 15/15, relay-rent 5/5, relay 9/9, sponsor 5/5 (4/5 in the first pass: the test still expected the relay to sponsor `check_duel`; fixed in the test, rerun 5/5), trades 12/12, perps 3/3, magicblock 4/4, clashy 5/5, void 1/1, geo-gate 9/9 ([summary](../chain/evidence/r3-dec10-er111-summary.txt)). Then the exact devnet upgrade, rehearsed with `scripts/rehearse-v3-upgrade.sh` (devnet's own program bytes upgraded to this build on an Agave 4.5 base with devnet's feature set; the program data grew from 1,706,256 to 1,813,920 bytes with no extend) on a MagicBlock **2.1.1** rollup with `hydra-cranker`, devnet's rollup version: audit 15/15, trades 12/12, perps 3/3, clashy 5/5, void 1/1, magicblock 1/4 ([summary](../chain/evidence/r3-dec10-er211-summary.txt)). The three 2.1.1 `magicblock` failures are the known post-cancel Hydra triggers (round 2's Open list): each game's entry came from a scheduled tick, it settled and paid out, and only the "no failed tick after the cancel" check fails, as with the round-2 build. Unit tests: 38/38; clippy `-D warnings` clean. Program size: 1,813,920 bytes (SBPF v3; was 1,706,256).

## Dec 9 round 2 (contracts judge r2: 5.5/10)

The round-2 contracts judge (research/clashy-dec9/judge-2-contracts-r2.md) broke three Dec 9 fixes, with working
PoCs on a local stack. Fixes below: program `76e28b7` and `eeeb42b`, relay `c221b87`, scripts `3ba129c`, tests `4c0c766`, `f9c0e63`, `1c5df5f`, `61da4c0`.
Every fix has an attack test on the real program; the judge's three PoCs, which worked against the previous build, fail
against this one. All run on a fresh local MagicBlock stack (base Agave 4.5.0-beta.0 with devnet's feature set, rollup MagicBlock 1.1.1, VRF oracle). **Deployed:**
Devnet upgraded to the SBPF v3 build of `eeeb42b` at slot 531,310,138 (Dec 10; Dec 9 20:55 UTC, [upgrade tx](https://explorer.solana.com/tx/4PsEVAQcnmmQYrbY1cYTuXuEfWNQcLa6zZSeZ5wzsMveLNT6YUhGRVeJajk4Xk9k6iickXHGBsUfu1uLzXCU4Yu?cluster=devnet)). Upgrade steps: [chain/UPGRADE.md](../chain/UPGRADE.md).

**Account layout:** live accounts keep their size and field order. New state is in the Guard (squad-rule fields; the
Guard has never been deployed) and in a new PDA, `SquadTerm` (`["squad", clan]`).

| # | Sev. | Finding (r2) | Fix | Proof |
|---|---|---|---|---|
| N-1 | **High** | Squad takeover in one transaction. An outsider deposited a majority, claimed the captaincy, declared war on the victims' chest against their own squad, and accepted it, all at once. The members were locked in (`WarLocked`), and the attacker picked when to close. PoC: the victims lost 30 of 60 USDC. | **Fixed in code.** Every change of captain (`claim_captain`, `transfer_captain`) writes a `SquadTerm` record. A new captain can't declare or accept a war until their **tenure** has run (default 3 days; founders and pre-upgrade captains count as served). `declare_war` stakes nothing and locks nothing. The war can be accepted only after a **notice** period (default 1 day), and members can withdraw until then. `accept_war` then moves both stakes and re-checks everything: both captains' tenure and majority, A's captain unchanged since the declaration (`CaptainChanged`), and not one actor on both sides (`SameControl`: the same captain, or a captain holding shares in the other squad). The bounds are 30 days and 7 days. `set_squad_rules` applies its first call at once; after that, raising applies at once and lowering is timelocked (`SQUAD_RULES`). **Residual (corrected in round 3):** an attacker with two unlinked wallets isn't detectable on chain. This row used to say they "still need a majority for the whole tenure and notice, in public, while members can leave". That was wrong: the round-3 judge's PoC-D held **zero** shares through the notice and flashed a majority only at declare and accept (R3-1). Since round 3 a war stakes only the shares members enlist, so this no longer reaches anyone who didn't enlist. | `tests/audit.test.ts`: "the judge's PoC: deposit + claim captain + declare + accept in one transaction is refused (CaptainTenure)". It replays the atomic transaction (refused, nothing changes), then the slow path: declare refused during tenure, a member withdraws while the war is only declared, accept refused before the notice (`WarNotice`), the same captain on both sides refused (`SameControl`), and a rival captain holding A shares refused (`SameControl`). `tests/clashy.test.ts`: the full war flow, with accept refused before the notice and then live. Unit: `squad_rules_default_and_unpack` |
| H-4 bypass | **High** | `check_push` took a push at the same source time and gave each push a full second of budget. PoC: 20 pushes of +0.99% at one source time in one transaction moved a feed **+21.77%**. A rotated crank key took effect at once. | **Fixed in code.** A push needs a **strictly newer** source time (at most 2 s ahead of the chain, at most 10 s old). The move is bounded by 1% per second of **elapsed source time** (10% cap), so pushes share one budget: one price per feed per second. A new crank key is **queued behind the 2-day timelock** (change kind `CRANK`; never the incoming admin), so it can only carry on from the feed's last price and source time. Pausing the crank (the default key) is immediate. | `tests/audit.test.ts`: "round 2, the judge's PoC: 20 pushes of +0.99% at one source time in one transaction move nothing" (the transaction fails with `StaleSource`, the feed is unchanged, and over 3 s of source time 3.2% is refused and 2.9% taken), "a 5% jump, a replayed or old source time…" (a second price in the same second is refused), "round 2: a new crank key waits out the timelock…". Unit: `repeated_pushes_share_one_budget`, `crank_pushes_are_bounded`, `crank_keys_wait_pauses_do_not` |
| N-3 | **High** | `tick_trade` was permissionless. The player timed `start_trade` and called `tick_trade` themselves the moment the rollup clock reached the bell, scoring at a moment they chose (PoC: 4/4 rounds scored by the player's own call). | **Fixed in code.** `tick_trade` runs only as the keeper's **scheduled task for that trade**, read from the instructions sysvar (`scheduled_by_keeper`). Validator 1.1.x: the top-level instruction is the validator-signed `ExecuteCrank` for the keeper's crank signer. Validator 2.x: the instruction right before is Hydra's `Trigger` on the keeper's crank for this trade; Hydra lets only the stored instruction follow it, and only once the task is due. A player's own call is refused (`NotScheduler`). A bell score also needs a price **published at or after the bell**. | `tests/trades.test.ts`: "attack (N-3, round 2): the player's own tick_trade at the bell is refused; the scheduled tick scores it". Unit: `only_the_keepers_scheduled_task_can_tick` (both validator versions, the PoC, other tasks' triggers, a second tick, a CPI), `a_trade_is_scored_at_the_bell_not_later` (a price published before the bell waits) |
| N-6 | Medium | A due admin change blocked new games until someone applied it. | **Fixed in code.** `accept_war` applies due config and guard changes itself (`apply_due`). The crank runs `scripts/apply-due.ts` (permissionless `apply_change` for every due slot) once a minute. | Unit: `due_changes_apply_lazily` |
| N-4 | Medium | The relay's per-IP caps didn't stop a Sybil farm rotating IPs, and one source could spend the whole day's rent budget. | **Fixed in code.** New wallets are capped per /24 (IPv4) and /64 (IPv6), at 60 a day, on top of 25 per IP. The day's rent budget is split: one IP spends at most 10% and one network at most 25%, charged with what the sponsor actually paid per confirmed transaction. Lasting-rent instructions (squads, channels, tournaments, stashes, proposals, votes, wars, captaincy records) wait until the player account is 10 minutes old, read from chain. `GET /health` shows the rent budget remaining. | `tests/relay-rent.test.ts` (5, no chain); `tests/relay.test.ts` (the rent-quota test covers `claim_captain` / `transfer_captain`) |
| Perp knockout | Test gap | The knockout test passed without a knockout. | **Fixed.** The test stops the crank, moves the price 1.5% within the band, and asserts the scheduled tick knocks the 100x perp out long before the bell: payout 0, the stake lost. | `tests/trades.test.ts`: "a perp at -100% is knocked out by the crank before the bell" |

**Judge's attacks against this build** (copies of the judge's scripts, changed only where the new IDL requires; logs in
`chain/evidence/r2-fixc-*`):

| PoC | Before (judge, r2) | After |
|---|---|---|
| A: 20 same-time pushes | landed, **+21.77%** | **refused**: the 2nd push at the same source time fails with `StaleSource` (0x17c6), the transaction reverts, the feed doesn't move |
| B: one-transaction takeover | landed: captain taken, members `WarLocked`, victims −50% | **refused** with `CaptainTenure`: the captain is unchanged and both victims can still withdraw |
| C: player tick at the bell | **4/4** scored by the player | **0/4**: every player call refused with `NotScheduler` (0x17d8); the scheduled tick scores the trade |

**Runs on this build** (fresh ledger, `onchain.yml` order): audit 12/12, relay-rent 5/5, relay 9/9, sponsor 5/5, trades 11/11, perps 3/3, magicblock 4/4, clashy 5/5, void 1/1 (`chain/evidence/r2-fixc-dec9-summary.txt`). Unit tests: 30/30; clippy `-D warnings`
clean. Program size: 2,026,112 bytes (was 1,974,488).

**Open:**
- The devnet rollups run MagicBlock 2.1.1. Since Dec 10 the 2.x branch of `scheduled_by_keeper` has run on a local
  2.1.1 rollup with `hydra-cranker` (all 11 trade tests pass, N-3 included) and on MagicBlock's hosted `devnet-tee`
  after the upgrade: game trades played in the app were ticked by the hosted cranker and settled at the bell by the
  scheduled tick's commit ([TESTING.md](../TESTING.md#december-10-devnet-after-the-sbpf-v3-upgrade)). On 2.1.1 the
  finishing tick's `CancelCrank` doesn't stop the Hydra crank at once: 8 to 11 failing triggers follow each finished
  game within 3 s, then stop (hosted and local alike; no effect on money; same with the v0 build). chain/UPGRADE.md,
  "The rollup validator version…".
- Devnet refuses SBPF v0 deployments. Solved in tooling on Dec 10: `chain/scripts/build-v3.sh` makes the SBPF v3 build
  (1,706,256 bytes), rehearsed as a devnet upgrade on a local stack with devnet's feature set (chain/UPGRADE.md
  sections 0–2 and 6). Devnet upgraded to the SBPF v3 build of `eeeb42b` at slot 531,310,138 (Dec 10; Dec 9 20:55 UTC, [upgrade tx](https://explorer.solana.com/tx/4PsEVAQcnmmQYrbY1cYTuXuEfWNQcLa6zZSeZ5wzsMveLNT6YUhGRVeJajk4Xk9k6iickXHGBsUfu1uLzXCU4Yu?cluster=devnet)).
- Two unlinked wallets on both sides of a war can't be detected on chain (N-1 residual; since round 3 it only reaches members who enlisted, R3-1).

## Dec 9 re-audit (contracts judge + engineering judge)

Program commit: **`0473f65`** (round-2 fixes after it: `76e28b7`, `eeeb42b`). **Devnet upgraded to the SBPF v3 build of `eeeb42b` at slot 531,310,138 (Dec 10; Dec 9 20:55 UTC, [upgrade tx](https://explorer.solana.com/tx/4PsEVAQcnmmQYrbY1cYTuXuEfWNQcLa6zZSeZ5wzsMveLNT6YUhGRVeJajk4Xk9k6iickXHGBsUfu1uLzXCU4Yu?cluster=devnet))**; the hosted relay, crank and
web app were redeployed from the same commit, so "Fixed in code" items are live on devnet. Every fix below has a test on the real program, on a fresh local MagicBlock stack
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
| C-1 | **Critical** | A game trade was scored whenever someone called `check_trade` after the bell: a free look-back option against the house (PoC: a 10 s ABOVE trade checked 7 s late). | **Fixed in code (`0473f65`) · live on devnet since Dec 10.** `start_trade` schedules a MagicBlock crank (`tick_trade`, every 1 s, signed and paid by the keeper PDA). Only the first tick at or after the bell, within `BELL_WINDOW_SECS = 5`, scores the trade, at a price under 3 s old. After the window no price can score it: it is voided and refunded in full. `check_trade` can only knock out a perp at -100% before the bell. `void_trade` works only after the window. | `tests/trades.test.ts`: "attack (C-1): checking a trade after its bell cannot score it at a later price; the tick at the bell does", "attack (C-1): when no tick can price the bell (the feed went stale), the trade is refunded, never scored late", "a perp at -100% is knocked out by the crank before the bell"; unit: `a_trade_is_scored_at_the_bell_not_later`, `perps_are_knocked_out_on_time` |
| H-1 | **High** | A 0.000001 USDC outsider's 7-day proposal froze every member's withdrawals (`open_votes > 0`). | **Fixed in code (`0473f65`) · live on devnet since Dec 10.** Voting locks only the voter's own shares until the proposal's deadline (`VoteLock`); a non-voter withdraws any time. Proposing needs 1% of the chest's shares (or the captain). The proposer or captain can cancel (`cancel_proposal`). The longest vote is 3 days (was 7). | `tests/audit.test.ts`: "the judge's PoC: a 1-unit outsider can't propose; a 1% member's proposal locks only voters; captain withdraws" |
| H-2 | **High** | The relay paid permanent rent with no caps (PoC: 6× `create_tournament` from a fresh wallet, no profile, no USDC). | **Fixed in code (program `0473f65`, relay `0160e1f`) · live on devnet since Dec 10.** `create_tournament` needs a Clashy profile (on chain). The relay caps every sponsored instruction that creates an account per player per UTC day (a test reads the program source and fails if one is missing), caps rent-making instructions, new wallets and transactions per IP, and stops paying at a daily SOL budget (`CLASHY_SPONSOR_DAILY_SOL`) or a reserve (`CLASHY_SPONSOR_RESERVE_SOL`), with an ops alert. `close_trade`, `close_war` and `close_tournament` return rent to the sponsor; the crank sweeps them. | `tests/relay.test.ts`: "six create_tournament from one fresh wallet: …the relay stops paying after 3", "every sponsored instruction that makes the sponsor pay rent has a daily cap", "caps per player, per IP and on new wallets from one IP", "the daily SOL budget stops paying when spent, and the reserve is never touched"; `tests/audit.test.ts`: "a Royale needs a Clashy profile"; `tests/trades.test.ts`: "a settled trade is closed after a day by anyone…" |
| H-3 | **High** | One hot key was admin and upgrade authority, with unbounded mid-game powers (swap a feed, raise the rake); `initialize` could be front-run. | **Fixed in code (`0473f65`) · live on devnet since Dec 10; multisig is Nick's step.** `initialize` requires the program's upgrade authority (ProgramData) and a USDC treasury account. Feed, market, validator, treasury and VRF-off changes are queued in the `Guard` for at least 2 days (15 days to raise the rake, longer than any war) and applied by anyone after; starts are refused for any game a pending change would still reach (`ChangePending`), so a live game never sees a change. Lowering the rake or edge, VRF on and crank rotation stay immediate. The admin role moves in two steps (`transfer_admin` / `accept_admin`). Mainnet plan with exact Squads commands: [MAINNET.md](MAINNET.md#admin-keys-squads-multisig-and-timelock) (not executed). | `tests/audit.test.ts`: "initialize is only for the upgrade authority…", "pointing a live coin at another feed is queued for 2 days…", "raising the rake waits 15 days, longer than any war: a war started while it is pending ends before it lands", "the ER validator, the treasury and VRF-off are queued too…", "the admin role moves in two steps…"; `tests/clashy.test.ts` (VRF test): VRF-off is queued; unit: `pending_changes_block_only_the_games_they_reach`, `queued_changes_wait_and_replace` |
| H-4 | **High** | The crank key could write any price. | **Fixed in code (`0473f65`) · live on devnet since Dec 10.** `push_price(price, source_ts)`: the source time must move forward and be under 10 s old in chain time, and the price may move at most 1% a second (10% at most). The crank cross-checks every reading against a second source (Kraken for crypto, GeckoTerminal for tokenized stocks) and doesn't push a coin whose sources differ by over 2%; disagreements show in its `/health` and the watchdog alerts. Oracle reads (MagicBlock / Pyth) require a fully verified update with confidence under 1% of price. | `tests/audit.test.ts`: "a 5% jump, a replayed or old source time and a future one are refused…", "a stranger cannot push at all"; `tests/perps.test.ts`: the staged 2.5% move is refused in one push; unit: `crank_pushes_are_bounded`, `refuses_partial_or_wide_oracle_prices` |
| M-1 | Medium | Caller-chosen entry moment; 15 s staleness; oracle confidence ignored. | **Fixed in code for trades, tightened elsewhere (`0473f65`) · live on devnet since Dec 10.** Trade entry needs a price under 3 s old, published after the trade opened; rollup reads 5 s (was 15), Solana reads 15 s (was 30); oracle confidence bound. **Open:** Royale calls still close at the bell (M-M2 below). | unit: `refuses_partial_or_wide_oracle_prices`; trades suite |
| M-2 | Medium | Prediction pricing: normal model, static admin volatility, any strike. | **Mitigated.** Volatility must be 0 (no predictions) or at least 5 bps; one trade's cover is capped at 10% of the house (`ExposureCap`). **Accepted risk:** the normal model has no tail markup; far strikes stay capped by the 10x multiplier cap and the 3% edge. The app mirrors the pricing math bit for bit, so changing it needs an app release; tracked for the external audit. | trades suite ("refused: … no fair odds …") |
| M-3 | Medium | An unaccepted war froze withdrawals forever; a vanished captain stranded the chest. | **Fixed in code (`0473f65`) · live on devnet since Dec 10.** A declared war must be accepted within 24 h; after that anyone can cancel it and the stake returns. `transfer_captain`, and `claim_captain` by a member holding over half the shares. | `tests/audit.test.ts`: the rake test checks the accept-by time and that a non-captain can't cancel early; the H-1 test covers captain transfer and claim |
| M-4 | Medium | Free self-duels drain the keeper and sponsor (ties refunded with no rake). | **Fixed in code (`0473f65`) · live on devnet since Dec 10.** A tie pays the rake like a win (a void still refunds in full). | code review (`settle_duel`, winner 3); `tests/perps.test.ts` asserts the tie and void payouts when a clash ends that way (the live-price runs ended in wins) |
| M-5 | Medium | Security process gaps. | **Improved:** `SECURITY.md` (disclosure, scope, safe harbor, response times, no bounty promised), on-chain `security.txt`, this table, `chain/scripts/verify-build.sh`, the on-chain CI workflow. **Open:** external audit. | — |
| M-6 | Medium | Relay IP limits counted the proxy, not the client. | **Fixed in code (relay `0160e1f`) · live on devnet since Dec 10.** With `CLASHY_TRUST_PROXY=1` the relay uses the last `X-Forwarded-For` hop (the one Caddy appends), never the client-written first one. | `tests/relay.test.ts`: "behind the proxy the client IP is the last X-Forwarded-For hop…" |
| L-1 | Low | Orphaned crank tasks after a game is finished by a check or void. | **Accepted.** The task fails harmlessly each tick until its iteration count runs out (at most len + 125 s); it moves no money. |
| L-2 | Low | `vrf_pending` stuck after abort made a duel unclosable. | **Fixed in code (`0473f65`) · live on devnet since Dec 10.** `abort_duel` clears it. | code review |
| L-3 | Low | A player can `commit_pick` on a private duel to force the 15-minute refund. | **Accepted.** Grief only, no money moves; both stakes are refunded. |
| L-4 | Low | Permanent rent sinks. | **Partly fixed.** Trades, wars and Royales are now closable (rent to the sponsor); proposals, votes, positions, holdings, stashes and profiles stay, capped per player per day by the relay. |
| L-5 | Low | Treasury not validated. | **Fixed in code (`0473f65`) · live on devnet since Dec 10.** `initialize` takes the treasury as a USDC token account; a new treasury is checked (key and mint) when its queued change is applied. | `tests/audit.test.ts` (treasury queued) |
| L-6 | Low | Elo moved on voids. | **Fixed in code (`0473f65`) · live on devnet since Dec 10.** `update_players` skips winner 0. | code review |
| L-7 | Low | Likes only for profile numbers under 1,024; ring buffers can be flushed. | **Accepted** for now (social only, no money). |
| L-8 | Low | Global vault signer passed to Orca. | **Open** (Stash only; per-stash authority before mainnet). |
| L-9 | Low | Limits skip chests and wars. | **Open.** |
| L-10 | Low | A duel could be started on Solana after an `admin_undelegate`. | **Open** (needs an admin action to arise). |
| Info | — | `create_request_randomness_ix_const`; f64 `isqrt`; `oracle_exponent` sign guess; CORS default. | VRF requests now use the compile-time program identity. The rest unchanged (noted). |
| J3-M6 | Medium | No health checks or alerts: the crank was down two days unnoticed; the relay had no `/health`; `HEAD /info` was 404; the sponsor sat under its alert line. | **Fixed in code (relay `0160e1f`, crank, indexer and watchdog `4a62e46`) · the relay's `/health` is live on devnet since Dec 10** (200 with the sponsor's budget and rent state). The live VPS compose file has no compose healthchecks and runs ClashyBot's `watch` instead of `scripts/watchdog.ts`, and its Telegram alerts are off (no token in `.env.devnet`; [DEPLOY-RUNBOOK.md](DEPLOY-RUNBOOK.md) section 1, a Nick step in [NICK.md](NICK.md)); the Live checks workflow probes the hosted services from outside every 6 hours (`scripts/hosted-health.mjs`). `/health` on the relay (GET and HEAD; 503 when paused), the crank (`:8789`, plus a heartbeat file) and the indexer (`:8793`); `HEAD /info`; compose healthchecks; `scripts/watchdog.ts` (compose service, or `--once` from cron) checks every service, the sponsor's and crank's SOL, feed freshness, the keeper escrow and queued admin changes, and alerts the ClashyBot ops chat (`CLASHY_TELEGRAM_TOKEN`, `CLASHY_TG_OPS_CHAT`; "Setup required" is logged when unset). | `tests/relay.test.ts`: "health: GET and HEAD /health and HEAD /info answer" |
| J3-M9 | Medium | CI didn't cover the money paths. | **Added** `.github/workflows/onchain.yml`: clippy `-D warnings`, the relay guards, and the attack and game suites (`audit`, `relay`, `sponsor`, `trades`, `perps`, `magicblock`, `clashy`, `void`) on a local MagicBlock stack built from the commit. The round-2 engineering judge found two jobs that couldn't pass on a runner: the relay guards loaded a gitignored key at import (fixed: `da166e5`, the local keys are made on first use) and the local stack needed a gitignored VRF queue (fixed: `d387504`, public fixtures under `chain/tests/fixtures/localnet/`). On GitHub it ran on every push from Dec 9 and failed before any suite: `cargo install anchor-cli` needs `libudev` (fixed Dec 10, `bd16558`: the job installs `libudev-dev` and `pkg-config`), then at the rollup's open-file limit (`1fa8ca7`). **First green run on GitHub: [48478843327](https://github.com/KristenAB/clashy/actions/runs/48478843327)** (Dec 10, every suite). The same steps on a Mac are in [TESTING.md](../TESTING.md#december-9-current-results-re-run-today-read-these-first). | `chain/evidence/onchain-local-dec9-*.log` |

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
