//! Clashy: PvP trading games on Solana, run on MagicBlock's stack.
//!
//! - **Knockout duel (open challenge):** both stakes escrowed in a USDC vault PDA on Solana; MagicBlock VRF rolls one
//!   coin for both players. Picks are sealed either privately on MagicBlock's Private Ephemeral Rollup (`lock_pick`,
//!   a Pick account readable only by its player until `start_private_duel`) or by commit-reveal on Solana. The duel is
//!   delegated to the rollup and scored against a live price (MagicBlock's oracle for crypto) with knockout checks.
//! - **Cranks and the keeper:** `start_*_cranked` / `start_private_duel` schedule a MagicBlock crank that runs
//!   `tick_duel` / `tick_round` every second; the keeper PDA (a delegated fee payer) commits and undelegates finished
//!   games, and a post-undelegate **Magic Action** runs `settle_duel` / `settle_tournament` on Solana (rake, Elo).
//! - **Session keys:** `lock_pick_session` / `call_round_session` accept a MagicBlock session token for the player.
//! - **Clans:** a chest vault, proposals voted by deposit weight, captain-executed positions scored on a Solana price.
//! - **Clan war:** both clans escrow a war pot from their chests; the better return over the window wins.
//! - **Royale:** entries escrowed; up/down calls and round resolution run on the rollup; survivors split the pot.
//! - **Stash:** USDC savings and tokenized-stock buys through Orca, with a 0.5% protocol fee to the treasury.
//!
//! Money is USDC (an SPL token, 6 decimals): every escrow, chest and pot is a token account owned
//! by the program's `auth` PDA. Rent and fees are paid by a separate `payer` signer (the sponsor),
//! so a player's wallet only ever needs USDC; vault rent goes back to whoever paid it.
//!
//! Prices come from Clashy `PriceFeed` accounts (crank-pushed, delegated to the rollup) or MagicBlock
//! pricing-oracle accounts; see `price.rs`.

use anchor_lang::prelude::*;
use anchor_lang::Discriminator;
use anchor_lang::solana_program::{instruction::{AccountMeta, Instruction}, program::invoke_signed};
use solana_sha256_hasher::hashv;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount, Transfer as TokenTransfer};
use ephemeral_rollups_sdk::anchor::{commit, delegate, ephemeral};
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::ephem::{CallHandler, MagicIntentBundleBuilder};
#[allow(deprecated)]
use ephemeral_rollups_sdk::crank::{CancelCrankCpi, ScheduleCrankCpi, ScheduleTaskArgs};
use ephemeral_rollups_sdk::{ActionArgs, ShortAccountMeta};
use session_keys::SessionTokenV2;
use ephemeral_rollups_sdk::access_control::instructions::{CreateEphemeralPermissionCpi, UpdateEphemeralPermissionCpi};
use ephemeral_rollups_sdk::access_control::structs::{EphemeralMembersArgs, EphemeralPermission, Member as PermissionMember, AUTHORITY_FLAG, TX_BALANCES_FLAG, TX_LOGS_FLAG, TX_MESSAGE_FLAG};
use ephemeral_rollups_sdk::vrf::anchor::{vrf, vrf_callback};
use ephemeral_rollups_sdk::vrf::instructions::{create_request_randomness_ix_const, RequestRandomnessParams};
use ephemeral_rollups_sdk::vrf::types::SerializableAccountMeta;

pub mod constants;
pub mod error;
pub mod math;
pub mod price;
pub mod state;

use constants::*;
use error::ClashyError;
use state::*;

declare_id!("FQKy8fTDjciqwzTfo5Ae7Qt6iT3Fi9fhtY6aR2gg1wdS");

// Security contact and disclosure policy, embedded in the program binary (readable with `query-security-txt` or on
// explorers). The macro takes literals only, so the exact commit of a deployed build is published with its verified
// build (scripts/verify-build.sh and OtterSec's registry), not embedded here.
#[cfg(not(feature = "no-entrypoint"))]
solana_security_txt::security_txt! {
    name: "Clashy",
    project_url: "https://clashy.fun",
    contacts: "link:https://github.com/KristenAB/clashy/security/advisories/new",
    policy: "https://github.com/KristenAB/clashy/blob/main/SECURITY.md",
    preferred_languages: "en",
    source_code: "https://github.com/KristenAB/clashy",
    source_release: "v2.5.0-devnet",
    auditors: "None (internal review, see docs/AUDIT.md)",
    expiry: "2027-12-31"
}

/// MagicBlock VRF's scoped identity for this program (PDA [b"identity", crate::ID] under the VRF program). Only the VRF
/// program can sign as it, so it authenticates every coin-roll callback. Computed at compile time: SDK 0.18's
/// `#[vrf_callback]` evaluates the same const fn inside the account check at runtime, which costs over 200,000 compute
/// units and made every callback fail (found on devnet, Nov 25 2026), so the callbacks declare it themselves.
pub const VRF_IDENTITY: Pubkey = Pubkey::new_from_array(ephemeral_rollups_sdk::vrf::consts::scoped_vrf_identity_const(&crate::ID).0);
/// This program's identity PDA for VRF requests, computed at compile time (no find_program_address per request).
pub const PROGRAM_IDENTITY: Pubkey = ephemeral_rollups_sdk::vrf::consts::program_identity_pubkey(&crate::ID);

/// Round 5 (R5-1): a war trade was executed; the crank prices its entry from a base price published after `opened_at`.
#[event]
pub struct WarTradeOpened {
    pub war: Pubkey,
    pub clan: Pubkey,
    pub position: Pubkey,
    pub opened_at: i64,
}

/// Round 5 (R5-1/R5-3): the crank priced a war position: its entry (`bell` false) or its mark at the bell (`bell` true).
#[event]
pub struct WarMarked {
    pub war: Pubkey,
    pub position: Pubkey,
    pub bell: bool,
    pub price: u64,
    pub published: i64,
}

#[event]
pub struct DuelFinished {
    pub duel: Pubkey,
    pub coin: u8,
    pub entry_price: u64,
    pub exit_price: u64,
    pub pnl_bps: [i64; 2],
    pub ko: u8,
    pub winner: u8,
}

/// A protocol fee taken on a trade (kind 1 = Stash stock buy, 2 = Stash stock sell), paid to the treasury.
#[event]
pub struct TradeFee {
    pub owner: Pubkey,
    pub kind: u8,
    pub mint: Pubkey,
    pub notional: u64,
    pub fee: u64,
}

#[event]
pub struct TradeFinished {
    pub trade: Pubkey,
    pub player: Pubkey,
    pub game: u16,
    pub kind: u8,
    pub market: u8,
    pub side: u8,
    pub entry_price: u64,
    pub exit_price: u64,
    pub pnl_bps: i64,
    pub payout: u64,
    pub ko: bool,
    pub voided: bool,
}

#[event]
pub struct TradeSettled {
    pub trade: Pubkey,
    pub player: Pubkey,
    pub payout: u64,
    pub fee: u64,
    pub to_house: u64,
}

#[event]
pub struct DuelSettled {
    pub duel: Pubkey,
    pub winner: u8,
    pub paid: u64,
    pub rake: u64,
}

/// Audit H-3: every admin change that could touch a game is announced, then waits out the timelock.
#[event]
pub struct ChangeQueued {
    pub slot: u8,
    pub kind: u8,
    pub index: u8,
    pub key: Pubkey,
    pub value: u64,
    pub eta: i64,
}

#[event]
pub struct ChangeApplied {
    pub slot: u8,
    pub kind: u8,
    pub index: u8,
    pub key: Pubkey,
    pub value: u64,
}

/// Round 3 (R3-7): a due change apply_due couldn't apply; it was dropped unapplied (the admin may queue it again).
#[event]
pub struct ChangeSkipped {
    pub slot: u8,
    pub kind: u8,
}

#[event]
pub struct ChangeCancelled {
    pub slot: u8,
    pub kind: u8,
}

#[event]
pub struct AdminChanged {
    pub old: Pubkey,
    pub new: Pubkey,
}

/// Round 3 (R3-1): a member enlisted part of their chest shares in a war.
#[event]
pub struct WarEnlisted {
    pub war: Pubkey,
    pub wallet: Pubkey,
    pub side: u8,
    pub amount: u64,
}

#[event]
pub struct WarClaimed {
    pub war: Pubkey,
    pub wallet: Pubkey,
    pub side: u8,
    pub amount: u64,
}

#[event]
pub struct WarSettled {
    pub war: Pubkey,
    pub winner: u8,
    pub return_bps: [i64; 2],
    /// What each side's tickets share.
    pub payout: [u64; 2],
}

/// Round 3 (R3-4): a live war was voided because an open position's price went stale; every ticket is refunded.
#[event]
pub struct WarVoided {
    pub war: Pubkey,
    pub coin: u8,
    pub feed_updated_at: i64,
}

/// Round 3 (R3-2): no price was published right after a Royale round's bell; the round was void and nobody lost a life.
#[event]
pub struct RoundVoided {
    pub tournament: Pubkey,
    pub round: u16,
}

#[event]
pub struct RoundResolved {
    pub tournament: Pubkey,
    pub round: u16,
    pub start_price: u64,
    pub end_price: u64,
    pub alive: u8,
}

/// Moves USDC out of a vault token account; the `auth` PDA signs.
fn pay_out<'info>(token_program: &AccountInfo<'info>, from: &AccountInfo<'info>, to: &AccountInfo<'info>, auth: &AccountInfo<'info>, auth_bump: u8, amount: u64) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let bump = [auth_bump];
    let seeds: &[&[u8]] = &[AUTH_SEED, &bump];
    token::transfer(
        CpiContext::new_with_signer(token_program.clone(), TokenTransfer { from: from.clone(), to: to.clone(), authority: auth.clone() }, &[seeds]),
        amount,
    )
}

/// Moves USDC from a player's own token account into a vault; the player signs.
fn pay_in<'info>(token_program: &AccountInfo<'info>, from: &AccountInfo<'info>, to: &AccountInfo<'info>, owner: &AccountInfo<'info>, amount: u64) -> Result<()> {
    token::transfer(CpiContext::new(token_program.clone(), TokenTransfer { from: from.clone(), to: to.clone(), authority: owner.clone() }), amount)
}

/// Closes an emptied vault token account and returns its rent to whoever paid it.
fn close_vault<'info>(token_program: &AccountInfo<'info>, vault: &AccountInfo<'info>, rent_to: &AccountInfo<'info>, auth: &AccountInfo<'info>, auth_bump: u8) -> Result<()> {
    let bump = [auth_bump];
    let seeds: &[&[u8]] = &[AUTH_SEED, &bump];
    token::close_account(CpiContext::new_with_signer(
        token_program.clone(),
        CloseAccount { account: vault.clone(), destination: rent_to.clone(), authority: auth.clone() },
        &[seeds],
    ))
}

/// The token balance of an SPL token account (bytes 64..72 of the account layout).
fn token_amount(info: &AccountInfo) -> Result<u64> {
    require_keys_eq!(*info.owner, token::ID, ClashyError::PayoutMismatch);
    let data = info.try_borrow_data()?;
    require!(data.len() >= 72, ClashyError::PayoutMismatch);
    Ok(u64::from_le_bytes(data[64..72].try_into().unwrap()))
}

/// A payout destination passed as a remaining account: a USDC token account owned by `owner`.
fn check_usdc_account(info: &AccountInfo, owner: &Pubkey, mint: &Pubkey) -> Result<()> {
    require_keys_eq!(*info.owner, token::ID, ClashyError::PayoutMismatch);
    let data = info.try_borrow_data()?;
    let ta = TokenAccount::try_deserialize(&mut &data[..])?;
    require_keys_eq!(ta.owner, *owner, ClashyError::PayoutMismatch);
    require_keys_eq!(ta.mint, *mint, ClashyError::PayoutMismatch);
    Ok(())
}

fn player_index(duel: &Duel, who: &Pubkey) -> Result<usize> {
    if *who == duel.creator {
        Ok(0)
    } else if *who == duel.joiner {
        Ok(1)
    } else {
        err!(ClashyError::NotPlayer)
    }
}

fn coin_feed(config: &Config, coin: u8) -> Result<Pubkey> {
    require!((coin as usize) < config.coin_count as usize, ClashyError::BadCoin);
    Ok(config.coins[coin as usize].feed)
}

/// Reads a coin's price on Solana (not in the rollup). The rollup feeds are delegated, so Solana reads the
/// crank's never-delegated base feed for the coin.
fn solana_price(config: &Config, coin: u8, account: &AccountInfo, now: i64) -> Result<u64> {
    coin_feed(config, coin)?;
    // one source only, so a captain cannot pick whichever of two prices suits them
    let expected = Pubkey::find_program_address(&[BASE_FEED_SEED, &[coin]], &crate::ID).0;
    price::read_price(account, &expected, now, MAX_BASE_PRICE_AGE)
}

/// Finishes a live duel at `price`: records exit, P&L, knockouts and the winner.
fn finish_duel(duel: &mut Duel, price: u64, now: i64) {
    duel.exit_price = price;
    duel.end_ts = now;
    duel.status = duel_status::FINISHED;
    let ka = duel.pnl_bps[0] <= -BPS;
    let kb = duel.pnl_bps[1] <= -BPS;
    duel.ko = (ka as u8) | ((kb as u8) << 1);
    // the exact move decides, not the rounded P&L: a quiet minute (under 0.01%) still has a winner (round 6, R6-6)
    let sa = math::exact_score(duel.entry_price, price, duel.side[0], duel.lev[0]);
    let sb = math::exact_score(duel.entry_price, price, duel.side[1], duel.lev[1]);
    duel.winner = if ka && kb {
        3
    } else if kb || (!ka && sa > sb) {
        1
    } else if ka || sb > sa {
        2
    } else {
        3
    };
}

/// Scores a live duel at `price`. Returns true when it just finished (a knockout or the bell).
fn score_duel(d: &mut Duel, key: Pubkey, price: u64, now: i64) -> bool {
    d.pnl_bps[0] = math::pnl_bps(d.entry_price, price, d.side[0], d.lev[0]);
    d.pnl_bps[1] = math::pnl_bps(d.entry_price, price, d.side[1], d.lev[1]);
    d.exit_price = price;
    let ko = d.pnl_bps[0] <= -BPS || d.pnl_bps[1] <= -BPS;
    if ko || now >= d.start_ts + d.len_secs as i64 {
        finish_duel(d, price, now);
        emit!(DuelFinished { duel: key, coin: d.coin, entry_price: d.entry_price, exit_price: price, pnl_bps: d.pnl_bps, ko: d.ko, winner: d.winner });
        true
    } else {
        false
    }
}

fn usdc_ata(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[owner.as_ref(), anchor_spl::token::ID.as_ref(), mint.as_ref()], &ATA_PROGRAM_ID).0
}

fn short(key: Pubkey, writable: bool) -> ShortAccountMeta {
    ShortAccountMeta { pubkey: key.to_bytes().into(), is_writable: writable }
}

/// The Magic Action that runs `settle_trade` on Solana right after a finished game trade is undelegated.
fn settle_trade_action<'info>(t: &GameTrade, trade: Pubkey, cfg: &Config, escrow_auth: AccountInfo<'info>) -> CallHandler<'info> {
    let id = crate::ID;
    let accounts = vec![
        short(Pubkey::find_program_address(&[CONFIG_SEED], &id).0, false),
        short(Pubkey::find_program_address(&[DESK_SEED], &id).0, true),
        short(trade, true),
        short(Pubkey::find_program_address(&[GTRADE_VAULT_SEED, trade.as_ref()], &id).0, true),
        short(Pubkey::find_program_address(&[AUTH_SEED], &id).0, false),
        short(usdc_ata(&t.player, &cfg.usdc_mint), true),
        short(Pubkey::find_program_address(&[HOUSE_SEED], &id).0, true),
        short(cfg.treasury, true),
        short(t.rent_payer, true),
        short(anchor_spl::token::ID, false),
    ];
    CallHandler {
        destination_program: id,
        accounts,
        args: ActionArgs::new(anchor_lang::InstructionData::data(&crate::instruction::SettleTrade {})),
        escrow_authority: escrow_auth,
        compute_units: SETTLE_ACTION_CU,
    }
}

/// Finishes a live game trade at `price`: a perp's P&L and payout, or a prediction's outcome.
fn finish_trade(t: &mut GameTrade, key: Pubkey, price: u64, now: i64, edge_bps: u16) {
    t.exit_price = price;
    if t.kind == trade_kind::PERP {
        t.pnl_bps = math::pnl_bps(t.entry_price, price, t.side, t.lev).min(BPS);
        t.ko = t.pnl_bps <= -BPS;
        let (payout, fee) = math::perp_payout(t.stake, t.pnl_bps, edge_bps);
        t.payout = payout;
        t.fee = fee;
    } else {
        match math::prediction_outcome(t.kind, t.side == side::LONG, price, t.strike_lo, t.strike_hi) {
            1 => {
                t.payout = (t.stake as u128 * t.mult_bps as u128 / BPS as u128) as u64;
                t.pnl_bps = t.mult_bps as i64 - BPS;
            }
            2 => {
                t.payout = t.stake;
                t.pnl_bps = 0;
            }
            _ => {
                t.payout = 0;
                t.pnl_bps = -BPS;
            }
        }
        t.fee = 0;
    }
    t.end_ts = now;
    t.status = trade_status::FINISHED;
    emit!(TradeFinished {
        trade: key, player: t.player, game: t.game, kind: t.kind, market: t.market, side: t.side, entry_price: t.entry_price,
        exit_price: price, pnl_bps: t.pnl_bps, payout: t.payout, ko: t.ko, voided: false,
    });
}

/// Ends a live game trade with a full refund (no valid bell price, or nobody could finish it).
fn void_trade_now(t: &mut GameTrade, key: Pubkey, now: i64) {
    t.payout = t.stake;
    t.fee = 0;
    t.pnl_bps = 0;
    t.voided = true;
    t.end_ts = now;
    t.status = trade_status::FINISHED;
    emit!(TradeFinished {
        trade: key, player: t.player, game: t.game, kind: t.kind, market: t.market, side: t.side, entry_price: t.entry_price,
        exit_price: t.exit_price, pnl_bps: 0, payout: t.stake, ko: false, voided: true,
    });
}

/// True when a perp is knocked out (-100%) at `price`.
fn perp_knocked_out(t: &GameTrade, price: u64) -> bool {
    t.kind == trade_kind::PERP && math::pnl_bps(t.entry_price, price, t.side, t.lev) <= -BPS
}

/// What a crank tick does to a live trade (audit C-1). The exit is bound to the bell: the first scheduled tick at or
/// after the bell that reads a fresh price *published at or after the bell* scores it, at that price. Round 2 (N-3):
/// tick_trade only runs as MagicBlock's scheduled crank (the keeper's task, checked in the instructions sysvar), so the player can neither call
/// it at a moment of their choosing nor score at a price from before the bell. If no tick could price it within
/// BELL_WINDOW_SECS of the bell, it is voided (full refund) instead of being scored late. Before the bell a tick only
/// enforces knockouts.
#[derive(PartialEq, Debug)]
enum TickOutcome {
    Wait,
    KnockOut,
    Bell,
    Void,
}

fn trade_tick_outcome(t: &GameTrade, price: Option<(u64, i64)>, now: i64) -> TickOutcome {
    let bell = t.start_ts + t.len_secs as i64;
    match price {
        Some((p, _)) if perp_knocked_out(t, p) && now <= bell + BELL_WINDOW_SECS => TickOutcome::KnockOut,
        Some((_, published)) if bell_price_ok(bell, published, now) => TickOutcome::Bell,
        _ if now > bell + BELL_WINDOW_SECS => TickOutcome::Void,
        _ => TickOutcome::Wait,
    }
}

/// Round 3 (R3-2, R3-5): a game is scored at its bell only by a tick within BELL_WINDOW_SECS of the bell that reads a
/// price published within BELL_PRICE_SECS after it. Whoever fires the tick (the hosted cranker, or anyone if it stalls)
/// can't wait for a later price that suits them: a price published later than that never scores the bell, and the game
/// is voided (full refund) once the window is over.
fn bell_price_ok(bell: i64, published: i64, now: i64) -> bool {
    now >= bell && now <= bell + BELL_WINDOW_SECS && published >= bell && published <= bell + BELL_PRICE_SECS
}

/// Round 3 (R3-6): what a scheduled tick does for a cranked game still waiting for its entry price (its start set the
/// entry to 0 and the start time to the request). The entry is the first price published at least ENTRY_DELAY_SECS after
/// the start request, so whoever starts a game can't choose the price they just saw (or the moment a slow oracle lags a
/// fast venue). No such price within ENTRY_WINDOW_SECS: the game is voided (full refund).
#[derive(PartialEq, Debug)]
enum Entry {
    Wait,
    Enter(u64),
    Void,
}

fn entry_outcome(start_ts: i64, price: Option<(u64, i64)>, now: i64) -> Entry {
    match price {
        Some((p, published)) if published >= start_ts + ENTRY_DELAY_SECS && now <= start_ts + ENTRY_WINDOW_SECS => Entry::Enter(p),
        _ if now > start_ts + ENTRY_WINDOW_SECS => Entry::Void,
        _ => Entry::Wait,
    }
}

/// Sets a game trade's entry at `price` (round 3: from the scheduled tick) and starts its clock now.
fn enter_trade(t: &mut GameTrade, price: u64, now: i64) {
    t.entry_price = price;
    t.exit_price = price;
    if t.kind == trade_kind::ABOVE {
        t.strike_lo = math::shift_price(price, t.offset_bps as i64);
        t.strike_hi = t.strike_lo;
    } else if t.kind == trade_kind::INSIDE {
        t.strike_lo = math::shift_price(price, -(t.band_bps as i64));
        t.strike_hi = math::shift_price(price, t.band_bps as i64);
    }
    t.start_ts = now;
}

/// What a scheduled tick (or the backup crank's check) does to a live duel (round 3, R3-2).
#[derive(PartialEq, Debug)]
enum DuelTick {
    Wait,
    Enter(u64),
    /// Score at this price: before the bell only knockouts end it; at the bell it finishes.
    Score(u64),
    Void,
}

fn duel_tick_outcome(d: &Duel, price: Option<(u64, i64)>, now: i64) -> DuelTick {
    if d.entry_price == 0 {
        return match entry_outcome(d.start_ts, price, now) {
            Entry::Enter(p) => DuelTick::Enter(p),
            Entry::Void => DuelTick::Void,
            Entry::Wait => DuelTick::Wait,
        };
    }
    let bell = d.start_ts + d.len_secs as i64;
    match price {
        Some((p, _)) if now < bell => DuelTick::Score(p),
        Some((p, published)) if bell_price_ok(bell, published, now) => DuelTick::Score(p),
        _ if now > bell + BELL_WINDOW_SECS => DuelTick::Void,
        _ => DuelTick::Wait,
    }
}

/// Ends a live duel as a draw (nobody could price its entry or its bell): settle_duel refunds both stakes, no rake.
fn void_duel_now(d: &mut Duel, key: Pubkey, now: i64) {
    d.end_ts = now;
    d.ko = 0;
    d.winner = 0;
    d.status = duel_status::FINISHED;
    emit!(DuelFinished { duel: key, coin: d.coin, entry_price: d.entry_price, exit_price: d.exit_price, pnl_bps: d.pnl_bps, ko: 0, winner: 0 });
}

/// Applies a duel tick's outcome. Returns true when the duel just finished.
fn run_duel_tick(d: &mut Duel, key: Pubkey, price: Option<(u64, i64)>, now: i64) -> bool {
    match duel_tick_outcome(d, price, now) {
        DuelTick::Wait => false,
        DuelTick::Enter(p) => {
            d.entry_price = p;
            d.exit_price = p;
            d.start_ts = now;
            false
        }
        DuelTick::Score(p) => score_duel(d, key, p, now),
        DuelTick::Void => {
            void_duel_now(d, key, now);
            true
        }
    }
}

/// What a scheduled tick (or the backup crank's resolve) does to a live Royale (round 3, R3-2). Returns true when the
/// Royale just finished. A cranked Royale waits for its opening price like a duel's entry (R3-6). A round's bell is
/// resolved only at a price published right after the bell; if none came in the window the round is void (nobody loses
/// a life, it still counts as a round) and the next round starts at the current price.
fn royale_tick(t: &mut Tournament, key: Pubkey, price: Option<(u64, i64)>, now: i64) -> bool {
    if t.round_price == 0 {
        match entry_outcome(t.round_started_at, price, now) {
            Entry::Enter(p) => {
                t.round_price = p;
                t.round_started_at = now;
            }
            Entry::Void => {
                // never priced: everyone is still on their starting lives and settle_tournament refunds the entries
                t.status = tour_status::FINISHED;
                return true;
            }
            Entry::Wait => {}
        }
        return false;
    }
    let bell = t.round_started_at + t.round_secs as i64;
    if now < bell {
        return false;
    }
    match price {
        Some((p, published)) if bell_price_ok(bell, published, now) => resolve_round_at(t, key, p, now),
        Some((p, _)) if now > bell + BELL_WINDOW_SECS => {
            emit!(RoundVoided { tournament: key, round: t.round });
            t.calls = [0; MAX_TOUR_PLAYERS];
            if t.round >= t.max_rounds {
                t.status = tour_status::FINISHED;
                true
            } else {
                t.round += 1;
                t.round_price = p;
                t.round_started_at = now;
                false
            }
        }
        None if now > bell + VOID_GRACE_SECS => {
            t.status = tour_status::FINISHED;
            true
        }
        _ => false,
    }
}

/// The longest a Royale can run from its start: every round, the void grace and the settle slack.
fn royale_life(t: &Tournament) -> i64 {
    t.max_rounds as i64 * (t.round_secs as i64 + BELL_WINDOW_SECS + 2) + VOID_GRACE_SECS + SETTLE_SLACK_SECS
}

/// Which games a pending admin change could reach (audit H-3).
enum Reach {
    /// A duel or Royale on this coin (reads the coin's feed and pays rake).
    Coin(u8),
    /// A game trade on this desk market (reads the market's feed and pays the desk's edge).
    Market(u8),
    /// A clan war (pays rake).
    War,
}

/// Refuses to start a game that a pending admin change would reach before the game could end, so a change never
/// touches a live game: games already live when it was queued end before its timelock does.
fn check_no_change(guard: &Guard, reach: Reach, until: i64) -> Result<()> {
    for c in guard.changes.iter() {
        let touches = match (c.kind, &reach) {
            (change_kind::COIN_FEED, Reach::Coin(i)) => c.index == *i,
            (change_kind::MARKET_FEED, Reach::Market(i)) => c.index == *i,
            (change_kind::RAKE, Reach::Coin(_) | Reach::War) => true,
            (change_kind::EDGE, Reach::Market(_)) => true,
            // round 3 (N-7): a new rollup validator breaks the fee-vault constraint of every game living on the rollup
            (change_kind::VALIDATOR, Reach::Coin(_) | Reach::Market(_)) => true,
            // round 3 (R3-4): a looser crank band on a coin a duel or Royale reads; wars read every coin's base feed
            (change_kind::BAND, Reach::Coin(i)) => c.index == *i,
            (change_kind::BAND, Reach::War) => true,
            _ => false,
        };
        require!(!touches || c.eta > until, ClashyError::ChangePending);
    }
    Ok(())
}

/// Queues an admin change (replacing a pending one of the same kind and index; its timelock starts over).
#[allow(clippy::too_many_arguments)]
fn queue_change(guard: &mut Guard, kind: u8, index: u8, key: Pubkey, value: u64, symbol: [u8; 8], min_delay: i64, now: i64) -> Result<()> {
    let slot = guard
        .changes
        .iter()
        .position(|c| c.kind == kind && c.index == index)
        .or_else(|| guard.changes.iter().position(|c| c.kind == change_kind::NONE))
        .ok_or(ClashyError::QueueFull)?;
    let eta = now + guard.delay.max(min_delay);
    guard.changes[slot] = Change { kind, index, key, value, symbol, queued_at: now, eta };
    guard.seq += 1;
    emit!(ChangeQueued { slot: slot as u8, kind, index, key, value, eta });
    Ok(())
}

#[derive(Debug, PartialEq, Eq)]
enum CrankStep {
    Keep,
    PauseNow,
    Queue,
}

/// Round 2 (H-4): what update_config does with a crank key. Unchanged: nothing. The default key (nobody can sign for
/// it): a pause, at once. Any other key waits out the timelock; never the incoming admin.
fn crank_step(current: Pubkey, next: Pubkey, pending_admin: Pubkey) -> Result<CrankStep> {
    if next == current {
        return Ok(CrankStep::Keep);
    }
    if next == Pubkey::default() {
        return Ok(CrankStep::PauseNow);
    }
    require_keys_neq!(next, pending_admin, ClashyError::CrankIsAdmin);
    Ok(CrankStep::Queue)
}

/// Applies one due admin change (apply_change, and accept_war for a due rake change).
fn apply_one(c: &Change, cfg: &mut Config, guard: &mut Guard, desk: Option<&mut Desk>, treasury: Option<(Pubkey, Pubkey)>) -> Result<()> {
    let i = c.index as usize;
    match c.kind {
        change_kind::COIN_FEED => {
            require!(i < cfg.coin_count as usize, ClashyError::BadCoin);
            cfg.coins[i] = Coin { feed: c.key, symbol: c.symbol };
        }
        change_kind::MARKET_FEED => {
            let d = desk.ok_or(ClashyError::NoChange)?;
            require!(i < d.market_count as usize, ClashyError::BadCoin);
            d.markets[i] = c.key;
            d.vol_bps[i] = c.value as u32;
        }
        change_kind::EDGE => desk.ok_or(ClashyError::NoChange)?.edge_bps = c.value as u16,
        change_kind::VALIDATOR => cfg.er_validator = c.key,
        change_kind::RAKE => cfg.rake_bps = c.value as u16,
        change_kind::TREASURY => {
            let (key, mint) = treasury.ok_or(ClashyError::BadTreasury)?;
            require_keys_eq!(key, c.key, ClashyError::BadTreasury);
            require_keys_eq!(mint, cfg.usdc_mint, ClashyError::BadTreasury);
            cfg.treasury = c.key;
        }
        change_kind::VRF_OFF => cfg.vrf_required = false,
        change_kind::DELAY => guard.delay = c.value as i64,
        change_kind::CRANK => {
            require_keys_neq!(c.key, cfg.authority, ClashyError::CrankIsAdmin);
            cfg.crank = c.key;
        }
        change_kind::SQUAD_RULES => {
            guard.squad_rules_set = true;
            guard.captain_tenure_secs = (c.value >> 32) as i64;
            guard.war_notice_secs = (c.value & 0xffff_ffff) as i64;
        }
        _ => return err!(ClashyError::NoChange),
    }
    Ok(())
}

/// Round 2 (N-6): applies every due change that needs only the config and the guard (rake, validator, VRF-off, delay,
/// crank, squad rules), so a due change never blocks a start until someone applies it. Returns how many it applied.
fn apply_due(cfg: &mut Config, guard: &mut Guard, now: i64) -> u8 {
    let mut n = 0;
    for slot in 0..MAX_CHANGES {
        let c = guard.changes[slot];
        let simple = matches!(c.kind, change_kind::RAKE | change_kind::VALIDATOR | change_kind::VRF_OFF | change_kind::DELAY | change_kind::CRANK | change_kind::SQUAD_RULES);
        if simple && now >= c.eta {
            // round 3 (R3-7): a due change that can't apply (say a queued crank key that has since become the admin) is
            // dropped, unapplied, and its slot freed (the admin may queue it again); it never makes the caller
            // (accept_war) fail, and never sits in the queue blocking starts
            if apply_one(&c, cfg, guard, None, None).is_ok() {
                guard.changes[slot] = Change::default();
                emit!(ChangeApplied { slot: slot as u8, kind: c.kind, index: c.index, key: c.key, value: c.value });
                n += 1;
            } else {
                guard.changes[slot] = Change::default();
                emit!(ChangeSkipped { slot: slot as u8, kind: c.kind });
            }
        }
    }
    n
}

/// Round 2 (N-1): when the squad's current captain took the role. A squad with no captaincy record is led by its founder
/// (or a captain from before the upgrade): tenure counts from the founding, so it has run.
fn captain_since(term: &AccountInfo, clan: &Clan) -> Result<i64> {
    if term.owner != &crate::ID || term.data_is_empty() {
        return Ok(0);
    }
    let t = SquadTerm::try_deserialize(&mut &term.try_borrow_data()?[..])?;
    // every change of captain writes the record, so a record naming someone else can't happen; refuse if it does
    require_keys_eq!(t.captain, clan.captain, ClashyError::CaptainChanged);
    Ok(t.since)
}

/// Shares a wallet holds in another squad (its Member account there may not exist).
fn shares_in(info: &AccountInfo) -> Result<u64> {
    if info.owner != &crate::ID || info.data_is_empty() {
        return Ok(0);
    }
    Ok(Member::try_deserialize(&mut &info.try_borrow_data()?[..])?.shares)
}

/// Writes the captaincy record when the captaincy changes hands (claim or transfer).
fn record_captain(term: &mut SquadTerm, clan: Pubkey, captain: Pubkey, now: i64, bump: u8, payer: Pubkey) {
    if term.clan == Pubkey::default() {
        term.clan = clan;
        term.bump = bump;
        term.rent_payer = payer;
    }
    term.captain = captain;
    term.since = now;
}

/// Reads a member's vote lock (an account that may not exist yet): the time until which their shares are locked.
fn vote_locked_until(info: &AccountInfo) -> Result<i64> {
    if info.owner != &crate::ID || info.data_is_empty() {
        return Ok(0);
    }
    Ok(VoteLock::try_deserialize(&mut &info.try_borrow_data()?[..])?.locked_until)
}

/// Round 3 (R3-4): the crank band for `coin`: the coin's FeedBand when it is passed as the first remaining account (at its
/// address), else the default. A band is never tighter than the default (set_feed_band refuses it), so leaving the account
/// out can only tighten what the crank may do.
fn feed_band(remaining: &[AccountInfo], coin: u8) -> Result<(u64, u64)> {
    let default = (DEFAULT_BAND_BPS_PER_SEC, DEFAULT_BAND_CAP_BPS);
    let Some(info) = remaining.first() else { return Ok(default) };
    let (pda, _) = Pubkey::find_program_address(&[BAND_SEED, &[coin]], &crate::ID);
    require_keys_eq!(info.key(), pda, ClashyError::FeedMismatch);
    if info.owner != &crate::ID || info.data_is_empty() {
        return Ok(default);
    }
    let b = FeedBand::try_deserialize(&mut &info.try_borrow_data()?[..])?;
    Ok(((b.bps_per_sec as u64).max(default.0), (b.cap_bps as u64).max(default.1)))
}

/// Round 4 (R4-6): when a declared war's roster closes: the end of the notice period it was declared with (its accept-by
/// time minus the accept window). From then on no ticket comes in or goes out, so nobody can join at the last moment and
/// nobody can pull a ticket out while, or right before, the war is accepted.
fn roster_closes(w: &War) -> i64 {
    w.end_ts - WAR_ACCEPT_SECS
}

/// Round 4 (R4-1/R4-6): enlisting is open for the first half of the notice only. In the second half members can still
/// take their ticket back, so everyone sees the final roster (and who would hold the side's majority) before they are
/// committed, and nobody can enlist a majority at the last moment.
fn enlist_closes(w: &War) -> i64 {
    let close = roster_closes(w);
    close - (close - w.start_ts).max(0) / 2
}

/// Which side of war `w` squad `clan` fights on: 0 = A, 1 = B.
fn side_of(w: &War, clan: &Pubkey) -> Result<usize> {
    if *clan == w.clan_a {
        Ok(0)
    } else if *clan == w.clan_b {
        Ok(1)
    } else {
        err!(ClashyError::WrongSide)
    }
}

/// A program account of type `T` passed after an instruction's listed accounts (`remaining[i]`), at the address `key`.
/// Round 4 uses this for a war trade's context so the listed accounts (and every existing client) stay as they were.
fn read_listed<T: AccountDeserialize>(remaining: &[AccountInfo], i: usize, key: &Pubkey, missing: ClashyError) -> Result<T> {
    let info = remaining.get(i).ok_or(error!(missing))?;
    require_keys_eq!(info.key(), *key, missing);
    require_keys_eq!(*info.owner, crate::ID, missing);
    T::try_deserialize(&mut &info.try_borrow_data()?[..])
}

/// Round 4 (R4-1/R4-2): a member's seat in their squad's live war: the side they fight on and the weight of their ticket
/// there. War trades are proposed, voted and executed by ticket holders only, weighted by their tickets: the people whose
/// money the war puts at risk. Chest shares (bought before or during the war) and the captaincy count for nothing here.
/// `remaining[at]` is the wallet's ticket ([WAR_TICKET_SEED, war, wallet]).
fn war_seat(w: &War, war_key: &Pubkey, remaining: &[AccountInfo], at: usize, clan: &Pubkey, wallet: &Pubkey, now: i64) -> Result<(usize, u64)> {
    require!(w.status == war_status::LIVE && now < w.end_ts, ClashyError::WarLocked);
    let side = side_of(w, clan)?;
    let ticket_key = Pubkey::find_program_address(&[WAR_TICKET_SEED, war_key.as_ref(), wallet.as_ref()], &crate::ID).0;
    let t: WarTicket = read_listed(remaining, at, &ticket_key, ClashyError::NoTicket)?;
    require!(t.war == *war_key && t.side as usize == side && t.amount > 0, ClashyError::NoTicket);
    Ok((side, t.amount))
}

/// Round 4 (R4-2): a war trade passes only with yes votes from over half of all the tickets on the squad's side (not
/// "more yes than no" and not "nobody said no in time"): silence never opens a war trade.
fn war_quorum(yes: u64, side_enlisted: u64) -> bool {
    (yes as u128) * 2 > side_enlisted as u128
}

/// Round 4 (R4-3): a war position still open at the war's end is marked at a base price published within
/// WAR_BELL_PRICE_SECS after the end, by the crank, within VOID_GRACE_SECS of the end. Nobody can wait for a price that
/// suits them: a later price never scores the war (R3-2's rule for duels and trades, applied to wars).
fn war_bell_ok(end_ts: i64, published: i64, now: i64) -> bool {
    now >= end_ts && now <= end_ts + VOID_GRACE_SECS && published >= end_ts && published <= end_ts + WAR_BELL_PRICE_SECS
}

/// Closes a slice of a war's positions, passed as pairs [position, its coin's base feed], at the price `price_of` gives for
/// each (mark_war_bell: one from the bell window; close_unmarked: the feed's last one). A position without a price is
/// left open, unless its entry was never priced: that one closes flat either way. Returns how many are closed now.
fn close_war_positions<'p, 'info>(
    pairs: &[AccountInfo<'p>], war: &Account<'info, War>, clan_a: &mut Account<'info, Clan>, clan_b: &mut Account<'info, Clan>, config: &Config, now: i64,
    price_of: impl Fn(&AccountInfo<'p>, &Pubkey) -> Option<(u64, i64)>,
) -> Result<usize> {
    require!(!pairs.is_empty() && pairs.len() % 2 == 0 && pairs.len() / 2 <= WAR_MARK_BATCH, ClashyError::WarPositionsList);
    let mut done = 0;
    for pair in pairs.chunks(2) {
        let (info, feed) = (&pair[0], &pair[1]);
        require_keys_eq!(*info.owner, crate::ID, ClashyError::WarPositionsList);
        let mut p = ClanPosition::try_deserialize(&mut &info.try_borrow_data()?[..]).map_err(|_| error!(ClashyError::WarPositionsList))?;
        let clan = if p.clan == clan_a.key() {
            &mut *clan_a
        } else if p.clan == clan_b.key() {
            &mut *clan_b
        } else {
            return err!(ClashyError::WarPositionsList);
        };
        require!(clan.war == war.key() && p.opened_at >= war.start_ts, ClashyError::WarPositionsList);
        if !p.open {
            done += 1;
            continue;
        }
        coin_feed(config, p.coin)?;
        let expected = Pubkey::find_program_address(&[BASE_FEED_SEED, &[p.coin]], &crate::ID).0;
        // the wrong feed is the caller's mistake, not a coin without a price
        require_keys_eq!(feed.key(), expected, ClashyError::FeedMismatch);
        let (price, published) = match price_of(feed, &expected) {
            Some(x) => x,
            None if p.entry_price == 0 => (0, 0),
            None => continue,
        };
        let pnl = if p.entry_price == 0 { 0 } else { math::position_pnl(p.notional, p.entry_price, price, p.side, p.lev) };
        p.exit_price = price;
        p.closed_at = now;
        p.pnl = pnl;
        p.open = false;
        p.try_serialize(&mut &mut info.try_borrow_mut_data()?[..])?;
        clan.score_pnl = clan.score_pnl.checked_add(pnl).ok_or(ClashyError::Overflow)?;
        clan.positions_open -= 1;
        emit!(WarMarked { war: war.key(), position: info.key(), bell: true, price, published });
        done += 1;
    }
    Ok(done)
}

/// Round 5 (R5-1): when a war stops taking trades: WAR_LAST_CALL_SECS before its end (a quarter of the war for wars under
/// four minutes). An entry is published at most WAR_ENTRY_PRICE_SECS after execution, so it always lands before the bell
/// and never inside the mark window, and every war trade runs for a while at prices nobody chose.
fn war_trades_close(w: &War) -> i64 {
    w.end_ts - WAR_LAST_CALL_SECS.min(w.duration / 4)
}

/// Round 5 (R5-1): a war trade enters at a base price published at least ENTRY_DELAY_SECS and at most
/// WAR_ENTRY_PRICE_SECS after its execution (never one the executor saw), read before the war's end. Round 4 entered at
/// the base price current at execution, up to 15 s old, so a bot could compare it with the live market and open only the
/// side the next push would favour (the judge's PoC-S1).
fn war_entry_ok(opened_at: i64, published: i64, end_ts: i64, now: i64) -> bool {
    now < end_ts && published >= opened_at + ENTRY_DELAY_SECS && published <= opened_at + WAR_ENTRY_PRICE_SECS && published < end_ts
}

/// Round 5 (R5-1/R5-3): the side's open war positions, passed after the executor's ticket and the war's pool. They must
/// be exactly the squad's `open` positions (distinct, open, of this squad: the squad holds no others in a war, since it
/// starts the war flat). A new trade adding `exposure` (notional x leverage) must keep the side under
/// WAR_MAX_POSITIONS, under WAR_MAX_EXPOSURE_X times its war capital in total, and on one direction per coin: a side
/// can't hedge a long with a short, or stack trades past one full-size trade at the top leverage.
fn war_book_ok(listed: &[AccountInfo], clan: &Pubkey, open: u16, coin: u8, dir: u8, exposure: u128, capital: u64) -> Result<()> {
    require!(open < WAR_MAX_POSITIONS, ClashyError::WarPositionCap);
    require!(listed.len() == open as usize, ClashyError::WarPositionsList);
    let mut total = exposure;
    for (i, info) in listed.iter().enumerate() {
        require!(listed[..i].iter().all(|o| o.key != info.key), ClashyError::WarPositionsList);
        require_keys_eq!(*info.owner, crate::ID, ClashyError::WarPositionsList);
        let p = ClanPosition::try_deserialize(&mut &info.try_borrow_data()?[..]).map_err(|_| error!(ClashyError::WarPositionsList))?;
        require!(p.clan == *clan && p.open, ClashyError::WarPositionsList);
        require!(p.coin != coin || p.side == dir, ClashyError::WarOppositeSide);
        total += p.notional as u128 * p.lev as u128;
    }
    require!(total <= capital as u128 * WAR_MAX_EXPOSURE_X as u128, ClashyError::WarExposureCap);
    Ok(())
}

/// Round 5 (R5-2): with two or more members enlisted on a side, a war trade needs yes votes from at least two of them, as
/// well as yes from over half of the side's tickets: one wallet holding a side's majority can't trade it (or throw it)
/// alone. `votes` are two of the proposal's Vote records (only ticket holders of the side can cast one on a war trade).
fn two_yes_voters(votes: &[AccountInfo], proposal: &Pubkey) -> Result<()> {
    require!(votes.len() >= 2, ClashyError::NeedTwoVoters);
    let mut voters = [Pubkey::default(); 2];
    for (i, info) in votes[..2].iter().enumerate() {
        require_keys_eq!(*info.owner, crate::ID, ClashyError::NeedTwoVoters);
        let v = Vote::try_deserialize(&mut &info.try_borrow_data()?[..]).map_err(|_| error!(ClashyError::NeedTwoVoters))?;
        require!(v.proposal == *proposal && v.yes, ClashyError::NeedTwoVoters);
        voters[i] = v.voter;
    }
    require!(voters[0] != voters[1], ClashyError::NeedTwoVoters);
    Ok(())
}

/// Round 5 (R5-4): the squad's war, if it is live. A captain's declaration now sets `clan.war` (so the captaincy is
/// frozen from the declaration on), but until the war is accepted the squad trades and governs its chest as usual.
fn live_war<'a>(clan_war: &Pubkey, war: Option<&'a War>, key: Option<Pubkey>) -> Result<Option<&'a War>> {
    if *clan_war == Pubkey::default() {
        return Ok(None);
    }
    let w = war.ok_or(ClashyError::WarLocked)?;
    require_keys_eq!(key.unwrap_or_default(), *clan_war, ClashyError::WarLocked);
    Ok(if w.status == war_status::LIVE { Some(w) } else { None })
}

/// Round 4 (R4-5): a live war can be voided only once its marking window is over with a position still open (the crank
/// never marked it). Never during the war, so the side that is behind can't void it when the crank stalls mid-war.
fn war_voidable(end_ts: i64, now: i64) -> bool {
    now > end_ts + VOID_GRACE_SECS
}

/// Round 6 (R6-1): whether a war past its marking window may refund: its bell was never rung, or WAR_STUCK_SECS have passed.
fn war_refunds(winner: u8, end_ts: i64, now: i64) -> bool {
    war_voidable(end_ts, now) && (winner != WAR_BELL_RUNG || now > end_ts + WAR_STUCK_SECS)
}

/// Round 4 (R4-7): whether a crank feed has never been pushed: it doesn't exist yet, or it is a Clashy feed (not
/// delegated) holding no price. A rollup feed delegated to the rollup lives there; on Solana its copy belongs to the
/// delegation program, so it counts as pushed.
fn feed_unpushed(info: &AccountInfo) -> Result<bool> {
    if info.data_is_empty() {
        return Ok(true);
    }
    if info.owner != &crate::ID {
        return Ok(false);
    }
    Ok(PriceFeed::try_deserialize(&mut &info.try_borrow_data()?[..])?.price == 0)
}

/// Closes a program-owned account by hand (its lamports go to `to`), for accounts passed unchecked.
fn close_program_account<'info>(info: &AccountInfo<'info>, to: &AccountInfo<'info>) -> Result<()> {
    let lamports = info.lamports();
    **to.try_borrow_mut_lamports()? = to.lamports().checked_add(lamports).ok_or(ClashyError::Overflow)?;
    **info.try_borrow_mut_lamports()? = 0;
    info.assign(&anchor_lang::system_program::ID);
    info.resize(0).map_err(Into::into)
}

/// A war's pool, if it has one (wars declared before round 3 don't).
fn war_pool(info: &AccountInfo) -> Result<Option<WarPool>> {
    if info.owner != &crate::ID || info.data_is_empty() {
        return Ok(None);
    }
    Ok(Some(WarPool::try_deserialize(&mut &info.try_borrow_data()?[..])?))
}

/// The Magic Action that runs `settle_duel` on Solana right after the finished duel is undelegated, so the pot is paid
/// in the same intent that brings the duel home. Its fees come from `escrow_auth`'s MagicBlock escrow. Actions are not
/// atomic: if it fails, the duel still comes home FINISHED and anyone can call settle_duel (the app does).
fn settle_duel_action<'info>(d: &Duel, duel: Pubkey, cfg: &Config, escrow_auth: AccountInfo<'info>) -> CallHandler<'info> {
    let id = crate::ID;
    let vault = Pubkey::find_program_address(&[VAULT_SEED, duel.as_ref()], &id).0;
    let accounts = vec![
        short(Pubkey::find_program_address(&[CONFIG_SEED], &id).0, false),
        short(duel, true),
        short(vault, true),
        short(Pubkey::find_program_address(&[AUTH_SEED], &id).0, false),
        short(usdc_ata(&d.creator, &cfg.usdc_mint), true),
        short(usdc_ata(&d.joiner, &cfg.usdc_mint), true),
        short(Pubkey::find_program_address(&[PLAYER_SEED, d.creator.as_ref()], &id).0, true),
        short(Pubkey::find_program_address(&[PLAYER_SEED, d.joiner.as_ref()], &id).0, true),
        short(cfg.treasury, true),
        short(d.rent_payer, true),
        short(anchor_spl::token::ID, false),
    ];
    CallHandler {
        destination_program: id,
        accounts,
        args: ActionArgs::new(anchor_lang::InstructionData::data(&crate::instruction::SettleDuel {})),
        escrow_authority: escrow_auth,
        compute_units: SETTLE_ACTION_CU,
    }
}

/// The Magic Action that runs `settle_tournament` on Solana after a finished Royale is undelegated: every player's USDC
/// account in join order, as settle_tournament requires.
fn settle_tournament_action<'info>(t: &Tournament, tournament: Pubkey, cfg: &Config, escrow_auth: AccountInfo<'info>) -> CallHandler<'info> {
    let id = crate::ID;
    let mut accounts = vec![
        short(Pubkey::find_program_address(&[CONFIG_SEED], &id).0, false),
        short(tournament, true),
        short(Pubkey::find_program_address(&[VAULT_SEED, tournament.as_ref()], &id).0, true),
        short(Pubkey::find_program_address(&[AUTH_SEED], &id).0, false),
        short(cfg.treasury, true),
        short(t.rent_payer, true),
        short(anchor_spl::token::ID, false),
    ];
    for p in &t.players[..t.count as usize] {
        accounts.push(short(usdc_ata(p, &cfg.usdc_mint), true));
    }
    CallHandler {
        destination_program: id,
        accounts,
        args: ActionArgs::new(anchor_lang::InstructionData::data(&crate::instruction::SettleTournament {})),
        escrow_authority: escrow_auth,
        compute_units: SETTLE_ACTION_CU,
    }
}

/// A crank task id unique to one game: the first 8 bytes of its address (task ids are shared by every program on a
/// validator, and a collision is accepted but never runs).
fn task_id(game: &Pubkey) -> i64 {
    i64::from_le_bytes(game.to_bytes()[..8].try_into().unwrap()) & i64::MAX
}

/// Resolves a Royale round whose bell has rung: wrong or missing calls lose a life. Returns true when it just finished.
fn resolve_round_at(t: &mut Tournament, key: Pubkey, price: u64, now: i64) -> bool {
    let start = t.round_price;
    let before = t.lives;
    let mut alive = 0u8;
    for i in 0..t.count as usize {
        if t.lives[i] == 0 {
            continue;
        }
        if !math::royale_call_ok(t.calls[i], start, price) {
            t.lives[i] -= 1;
        }
        if t.lives[i] > 0 {
            alive += 1;
        }
    }
    emit!(RoundResolved { tournament: key, round: t.round, start_price: start, end_price: price, alive });
    if alive == 0 {
        // everyone fell in the same round: the survivors of the previous round share the win
        t.lives = before;
        for i in 0..t.count as usize {
            if t.lives[i] > 0 {
                t.lives[i] = 1;
            }
        }
        alive = t.lives[..t.count as usize].iter().filter(|l| **l > 0).count() as u8;
    }
    t.alive = alive;
    t.calls = [0; MAX_TOUR_PLAYERS];
    if alive <= 1 || t.round >= t.max_rounds {
        t.status = tour_status::FINISHED;
        true
    } else {
        t.round += 1;
        t.round_price = price;
        t.round_started_at = now;
        false
    }
}

/// Locks one player's private pick (see lock_pick): the first lock creates the Pick's MagicBlock permission, private to
/// that player, then side and leverage are written once.
#[allow(clippy::too_many_arguments)]
fn lock_pick_inner<'info>(
    d: &Account<'info, Duel>,
    pick: &mut Account<'info, Pick>,
    permission: &UncheckedAccount<'info>,
    permission_program: &UncheckedAccount<'info>,
    ephemeral_vault: &UncheckedAccount<'info>,
    magic_program: &UncheckedAccount<'info>,
    me: Pubkey,
    dir: u8,
    lev: u16,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(d.status == duel_status::ROLLED, ClashyError::WrongStatus);
    require!(now <= d.matched_at + DUEL_SETUP_SECS + DUEL_REVEAL_SECS, ClashyError::StepClosed);
    require!(dir == side::LONG || dir == side::SHORT, ClashyError::BadSide);
    require!((1..=MAX_LEVERAGE).contains(&lev), ClashyError::BadLeverage);
    player_index(d, &me)?;
    require!(!pick.locked, ClashyError::AlreadyDone);
    let duel = d.key();
    if permission.lamports() == 0 {
        CreateEphemeralPermissionCpi {
            payer: pick.to_account_info(),
            permissioned_account: pick.to_account_info(),
            permission: permission.to_account_info(),
            vault: ephemeral_vault.to_account_info(),
            magic_program: magic_program.to_account_info(),
            permission_program: permission_program.to_account_info(),
            args: EphemeralMembersArgs {
                is_private: true,
                members: vec![PermissionMember { flags: AUTHORITY_FLAG | TX_LOGS_FLAG | TX_BALANCES_FLAG | TX_MESSAGE_FLAG, pubkey: me.to_bytes().into() }],
            },
        }
        .invoke_signed(&[&[PICK_SEED, duel.as_ref(), me.as_ref(), &[pick.bump]]])?;
    }
    pick.side = dir;
    pick.lev = lev;
    pick.locked = true;
    Ok(())
}

/// A Royale call for the current round (see call_round).
/// Whether a live Royale round still takes calls at `now` (round 4, R4-8: until ROYALE_CALL_CUTOFF_SECS before its bell).
fn calls_open(t: &Tournament, now: i64) -> bool {
    t.round_price == 0 || now < t.round_started_at + t.round_secs as i64 - ROYALE_CALL_CUTOFF_SECS
}

fn call_round_inner(t: &mut Tournament, me: Pubkey, dir: u8) -> Result<()> {
    require!(dir == 1 || dir == 2, ClashyError::BadSide);
    let now = Clock::get()?.unix_timestamp;
    require!(t.status == tour_status::LIVE, ClashyError::WrongStatus);
    // while a cranked Royale waits for its opening price, calls for round 1 are open; round 4 (R4-8): calls close
    // ROYALE_CALL_CUTOFF_SECS before the bell, so no call is made on a clock that has already seen the scoring price
    require!(calls_open(t, now), ClashyError::RoundOver);
    let i = t.players[..t.count as usize].iter().position(|p| *p == me).ok_or(ClashyError::NotPlayer)?;
    require!(t.lives[i] > 0, ClashyError::Eliminated);
    t.calls[i] = dir;
    Ok(())
}

/// A MagicBlock session token (gpl_session V2) lets `signer` act for `player` in this program until it expires. The token
/// must be the canonical PDA for (this program, signer, player), and every field must match.
fn check_session(token: &SessionTokenV2, token_key: &Pubkey, player: &Pubkey, signer: &Pubkey) -> Result<()> {
    let (expected, _) = Pubkey::find_program_address(
        &[SessionTokenV2::SEED_PREFIX.as_bytes(), crate::ID.as_ref(), signer.as_ref(), player.as_ref()],
        &session_keys::ID,
    );
    require_keys_eq!(*token_key, expected, ClashyError::BadSession);
    require!(token.authority == *player && token.target_program == crate::ID && token.session_signer == *signer, ClashyError::BadSession);
    require!(Clock::get()?.unix_timestamp < token.valid_until, ClashyError::BadSession);
    Ok(())
}

fn update_players(a: &mut Player, b: &mut Player, winner: u8) {
    // audit L-6: a void (nobody could finish the duel) is not a result; ratings and records stay as they were
    if winner == 0 {
        return;
    }
    let score_a = match winner {
        1 => 10_000,
        2 => 0,
        _ => 5_000,
    };
    let (ra, rb) = math::elo(a.rating, b.rating, score_a);
    a.rating = ra;
    b.rating = rb;
    let apply = |p: &mut Player, won: Option<bool>| match won {
        Some(true) => {
            p.wins += 1;
            p.rp = p.rp.saturating_add(RP_WIN);
            p.streak = p.streak.saturating_add(1);
            p.best_streak = p.best_streak.max(p.streak);
        }
        Some(false) => {
            p.losses += 1;
            p.rp = p.rp.saturating_sub(RP_LOSS);
            p.streak = 0;
        }
        None => {}
    };
    match winner {
        1 => {
            apply(a, Some(true));
            apply(b, Some(false));
        }
        2 => {
            apply(a, Some(false));
            apply(b, Some(true));
        }
        _ => {}
    }
}

/// UTC day index of a unix time.
fn day_of(ts: i64) -> i64 {
    ts.div_euclid(DAY_SECS)
}

/// Counts an active day (a stake or a save) toward the player's day streak.
fn mark_active(p: &mut Profile, now: i64) {
    let today = day_of(now);
    if p.last_active_day == today {
        return;
    }
    p.day_streak = if p.last_active_day == today - 1 { p.day_streak.saturating_add(1) } else { 1 };
    p.best_day_streak = p.best_day_streak.max(p.day_streak);
    p.last_active_day = today;
}

/// Every stake goes through here: the player's own break and daily limit are enforced on chain,
/// so no app (ours included) can stake past them.
fn check_stake(p: &mut Profile, amount: u64, now: i64) -> Result<()> {
    require!(now >= p.break_until, ClashyError::OnBreak);
    if p.pending_at != 0 && now >= p.pending_at {
        p.daily_limit = p.pending_limit;
        p.pending_limit = 0;
        p.pending_at = 0;
    }
    let today = day_of(now);
    if p.day != today {
        p.day = today;
        p.staked_today = 0;
    }
    let after = p.staked_today.checked_add(amount).ok_or(ClashyError::Overflow)?;
    require!(after <= p.daily_limit, ClashyError::DailyLimit);
    p.staked_today = after;
    mark_active(p, now);
    Ok(())
}

/// Handles are 3 to 16 bytes of lowercase letters, digits and underscore.
fn check_name(name: &str) -> Result<[u8; NAME_LEN]> {
    let b = name.as_bytes();
    require!(b.len() >= MIN_NAME_LEN && b.len() <= NAME_LEN, ClashyError::BadHandle);
    require!(b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_'), ClashyError::BadHandle);
    let mut out = [0u8; NAME_LEN];
    out[..b.len()].copy_from_slice(b);
    Ok(out)
}

fn fixed<const N: usize>(text: &str) -> Result<[u8; N]> {
    let b = text.as_bytes();
    require!(b.len() <= N, ClashyError::BadGoalName);
    let mut out = [0u8; N];
    out[..b.len()].copy_from_slice(b);
    Ok(out)
}

/// Token balance of an SPL Token or Token-2022 account (both keep the amount at bytes 64..72).
fn raw_amount(info: &AccountInfo) -> Result<u64> {
    require!(*info.owner == token::ID || *info.owner == anchor_spl::token_2022::ID, ClashyError::PayoutMismatch);
    let data = info.try_borrow_data()?;
    require!(data.len() >= 72, ClashyError::PayoutMismatch);
    Ok(u64::from_le_bytes(data[64..72].try_into().unwrap()))
}

/// Mint and owner of an SPL Token or Token-2022 account.
fn token_mint_owner(info: &AccountInfo) -> Result<(Pubkey, Pubkey)> {
    require!(*info.owner == token::ID || *info.owner == anchor_spl::token_2022::ID, ClashyError::PayoutMismatch);
    let data = info.try_borrow_data()?;
    require!(data.len() >= 72, ClashyError::PayoutMismatch);
    Ok((Pubkey::new_from_array(data[0..32].try_into().unwrap()), Pubkey::new_from_array(data[32..64].try_into().unwrap())))
}

/// The parts of an Orca Whirlpool account a swap needs: (mint A, vault A, mint B, vault B).
fn whirlpool_sides(info: &AccountInfo) -> Result<(Pubkey, Pubkey, Pubkey, Pubkey)> {
    require_keys_eq!(*info.owner, WHIRLPOOL_PROGRAM_ID, ClashyError::BadPool);
    let d = info.try_borrow_data()?;
    // discriminator 8, config 32, bump 1, tick spacing 2, fee tier seed 2, fee rate 2, protocol fee 2,
    // liquidity 16, sqrt price 16, tick 4, protocol fees owed 8 + 8 = 101 bytes before mint A
    let o = 8 + 32 + 1 + 2 + 2 + 2 + 2 + 16 + 16 + 4 + 8 + 8;
    require!(d.len() >= o + 32 + 32 + 16 + 32 + 32, ClashyError::BadPool);
    let k = |at: usize| Pubkey::new_from_array(d[at..at + 32].try_into().unwrap());
    Ok((k(o), k(o + 32), k(o + 32 + 32 + 16), k(o + 32 + 32 + 16 + 32)))
}

/// One swap through Orca Whirlpool's `swap_v2`, with `amount` of the input side. `a_to_b` sells token A.
#[allow(clippy::too_many_arguments)]
fn whirlpool_swap<'info>(
    sw: &StockSwap<'info>, a_to_b: bool, amount: u64, min_out: u64, authority: &AccountInfo<'info>,
    owner_a: &AccountInfo<'info>, owner_b: &AccountInfo<'info>, prog_a: &AccountInfo<'info>, prog_b: &AccountInfo<'info>,
    mint_a: &AccountInfo<'info>, mint_b: &AccountInfo<'info>, signer_seeds: &[&[&[u8]]],
) -> Result<()> {
    let mut data = WHIRLPOOL_SWAP_V2.to_vec();
    data.extend_from_slice(&amount.to_le_bytes());
    data.extend_from_slice(&min_out.to_le_bytes());
    let limit = if a_to_b { MIN_SQRT_PRICE_X64 } else { MAX_SQRT_PRICE_X64 };
    data.extend_from_slice(&limit.to_le_bytes());
    data.push(1); // amount is the input
    data.push(a_to_b as u8);
    data.push(0); // no remaining-accounts info
    let metas = vec![
        AccountMeta::new_readonly(prog_a.key(), false),
        AccountMeta::new_readonly(prog_b.key(), false),
        AccountMeta::new_readonly(MEMO_PROGRAM_ID, false),
        AccountMeta::new_readonly(authority.key(), true),
        AccountMeta::new(sw.whirlpool.key(), false),
        AccountMeta::new_readonly(mint_a.key(), false),
        AccountMeta::new_readonly(mint_b.key(), false),
        AccountMeta::new(owner_a.key(), false),
        AccountMeta::new(sw.vault_a.key(), false),
        AccountMeta::new(owner_b.key(), false),
        AccountMeta::new(sw.vault_b.key(), false),
        AccountMeta::new(sw.tick_array_0.key(), false),
        AccountMeta::new(sw.tick_array_1.key(), false),
        AccountMeta::new(sw.tick_array_2.key(), false),
        AccountMeta::new(sw.oracle.key(), false),
    ];
    let infos = vec![
        prog_a.clone(), prog_b.clone(), sw.memo_program.to_account_info(), authority.clone(), sw.whirlpool.to_account_info(),
        mint_a.clone(), mint_b.clone(), owner_a.clone(), sw.vault_a.to_account_info(), owner_b.clone(), sw.vault_b.to_account_info(),
        sw.tick_array_0.to_account_info(), sw.tick_array_1.to_account_info(), sw.tick_array_2.to_account_info(), sw.oracle.to_account_info(),
        sw.whirlpool_program.to_account_info(),
    ];
    invoke_signed(&Instruction { program_id: WHIRLPOOL_PROGRAM_ID, accounts: metas, data }, &infos, signer_seeds)?;
    Ok(())
}

#[ephemeral]
#[program]
pub mod clashy {
    use super::*;

    // ------------------------------------------------------------------ admin

    /// Only the program's upgrade authority can initialize (audit H-3: a watcher can't front-run the deploy and own the
    /// config). It may name a different admin later with transfer_admin. The treasury must be a USDC account (audit L-5).
    pub fn initialize(ctx: Context<Initialize>, rake_bps: u16, vrf_required: bool, crank: Pubkey, treasury: Pubkey) -> Result<()> {
        require!(rake_bps <= MAX_RAKE_BPS, ClashyError::RakeTooHigh);
        require_keys_neq!(crank, ctx.accounts.authority.key(), ClashyError::CrankIsAdmin);
        require_keys_eq!(treasury, ctx.accounts.treasury_account.key(), ClashyError::BadTreasury);
        let c = &mut ctx.accounts.config;
        c.authority = ctx.accounts.authority.key();
        c.treasury = treasury;
        c.crank = crank;
        c.rake_bps = rake_bps;
        c.vrf_required = vrf_required;
        c.coin_count = 0;
        c.coins = [Coin::default(); MAX_COINS];
        c.bump = ctx.bumps.config;
        c.vrf_queue = VRF_BASE_QUEUE;
        c.er_validator = Pubkey::default();
        c.usdc_mint = ctx.accounts.usdc_mint.key();
        c.auth_bump = ctx.bumps.auth;
        Ok(())
    }

    /// Admin: creates the guard (the timelock queue). `delay` is at least MIN_TIMELOCK_SECS.
    pub fn init_guard(ctx: Context<InitGuard>, delay: i64) -> Result<()> {
        require!(delay >= MIN_TIMELOCK_SECS, ClashyError::DelayTooShort);
        let g = &mut ctx.accounts.guard;
        g.bump = ctx.bumps.guard;
        g.delay = delay;
        g.pending_admin = Pubkey::default();
        g.changes = [Change::default(); MAX_CHANGES];
        g.squad_rules_set = false; // the defaults apply until the admin sets them (set_squad_rules)
        Ok(())
    }

    /// Admin: a longer timelock takes effect now; a shorter one waits out the current timelock.
    pub fn set_timelock(ctx: Context<AdminGuarded>, delay: i64) -> Result<()> {
        require!(delay >= MIN_TIMELOCK_SECS, ClashyError::DelayTooShort);
        let now = Clock::get()?.unix_timestamp;
        let g = &mut ctx.accounts.guard;
        if delay >= g.delay {
            g.delay = delay;
            Ok(())
        } else {
            queue_change(g, change_kind::DELAY, 0, Pubkey::default(), delay as u64, [0; 8], 0, now)
        }
    }

    /// Anyone, once a queued change's timelock is over: applies it. `desk` is needed for desk changes and `treasury`
    /// (the new treasury's USDC account) for a treasury change. The crank and the watchdog call this for every due
    /// change (round 2, N-6), and accept_war applies a due rake change itself, so nothing waits on a person.
    pub fn apply_change(ctx: Context<ApplyChange>, slot: u8) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let c = *ctx.accounts.guard.changes.get(slot as usize).ok_or(ClashyError::NoChange)?;
        require!(c.kind != change_kind::NONE, ClashyError::NoChange);
        require!(now >= c.eta, ClashyError::Timelocked);
        if c.kind == change_kind::BAND {
            // round 3 (R3-4): the coin's FeedBand is the first remaining account
            let info = ctx.remaining_accounts.first().ok_or(ClashyError::NoChange)?;
            let (pda, _) = Pubkey::find_program_address(&[BAND_SEED, &[c.index]], &crate::ID);
            require_keys_eq!(info.key(), pda, ClashyError::FeedMismatch);
            require!(info.owner == &crate::ID && info.is_writable, ClashyError::NoChange);
            let mut b = FeedBand::try_deserialize(&mut &info.try_borrow_data()?[..])?;
            b.bps_per_sec = (c.value >> 32) as u16;
            b.cap_bps = (c.value & 0xffff_ffff) as u16;
            b.try_serialize(&mut &mut info.try_borrow_mut_data()?[..])?;
            ctx.accounts.guard.changes[slot as usize] = Change::default();
            emit!(ChangeApplied { slot, kind: c.kind, index: c.index, key: c.key, value: c.value });
            return Ok(());
        }
        let treasury = ctx.accounts.treasury.as_ref().map(|t| (t.key(), t.mint));
        let a = &mut *ctx.accounts;
        apply_one(&c, &mut a.config, &mut a.guard, a.desk.as_deref_mut().map(|d| &mut **d), treasury)?;
        a.guard.changes[slot as usize] = Change::default();
        emit!(ChangeApplied { slot, kind: c.kind, index: c.index, key: c.key, value: c.value });
        Ok(())
    }

    /// Admin: the squad rules (audit N-1, round 2): how long a new captain waits before they can declare or accept a war,
    /// and how long a declared war waits before it can be accepted. The first call sets them (setup); after that raising
    /// applies now and lowering waits out the timelock.
    pub fn set_squad_rules(ctx: Context<AdminGuarded>, captain_tenure_secs: i64, war_notice_secs: i64) -> Result<()> {
        require!((0..=MAX_CAPTAIN_TENURE_SECS).contains(&captain_tenure_secs), ClashyError::BadWarLength);
        require!((0..=MAX_WAR_NOTICE_SECS).contains(&war_notice_secs), ClashyError::BadWarLength);
        let now = Clock::get()?.unix_timestamp;
        let g = &mut ctx.accounts.guard;
        let (tenure, notice) = g.squad_rules();
        if !g.squad_rules_set || (captain_tenure_secs >= tenure && war_notice_secs >= notice) {
            g.squad_rules_set = true;
            g.captain_tenure_secs = captain_tenure_secs;
            g.war_notice_secs = war_notice_secs;
            Ok(())
        } else {
            let packed = ((captain_tenure_secs as u64) << 32) | war_notice_secs as u64;
            queue_change(g, change_kind::SQUAD_RULES, 0, Pubkey::default(), packed, [0; 8], 0, now)
        }
    }

    /// Admin: drops a queued change before it applies.
    pub fn cancel_change(ctx: Context<AdminGuarded>, slot: u8) -> Result<()> {
        let g = &mut ctx.accounts.guard;
        let c = *g.changes.get(slot as usize).ok_or(ClashyError::NoChange)?;
        require!(c.kind != change_kind::NONE, ClashyError::NoChange);
        g.changes[slot as usize] = Change::default();
        emit!(ChangeCancelled { slot, kind: c.kind });
        Ok(())
    }

    /// Admin, step 1 of 2: names the next admin (for example a Squads multisig vault). Default clears it.
    pub fn transfer_admin(ctx: Context<AdminGuarded>, new_admin: Pubkey) -> Result<()> {
        require_keys_neq!(new_admin, ctx.accounts.config.crank, ClashyError::CrankIsAdmin);
        ctx.accounts.guard.pending_admin = new_admin;
        Ok(())
    }

    /// Step 2 of 2: the named key signs to take the admin role.
    pub fn accept_admin(ctx: Context<AcceptAdmin>) -> Result<()> {
        let me = ctx.accounts.new_admin.key();
        require_keys_eq!(me, ctx.accounts.guard.pending_admin, ClashyError::NotPendingAdmin);
        let old = ctx.accounts.config.authority;
        ctx.accounts.config.authority = me;
        ctx.accounts.guard.pending_admin = Pubkey::default();
        emit!(AdminChanged { old, new: me });
        Ok(())
    }

    /// Pins the rollup validator new delegations go to. The first one applies now; changing it waits out the timelock
    /// (a rogue validator could commit any state for the games delegated to it, audit H-3).
    pub fn set_er_validator(ctx: Context<AdminGuarded>, validator: Pubkey) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let current = ctx.accounts.config.er_validator;
        if current == Pubkey::default() {
            ctx.accounts.config.er_validator = validator;
            Ok(())
        } else if current == validator {
            Ok(())
        } else {
            queue_change(&mut ctx.accounts.guard, change_kind::VALIDATOR, 0, validator, 0, [0; 8], 0, now)
        }
    }

    /// Points coin rolls at another MagicBlock VRF queue (it must be owned by the VRF program).
    pub fn set_vrf_queue(ctx: Context<SetVrfQueue>) -> Result<()> {
        ctx.accounts.config.vrf_queue = ctx.accounts.queue.key();
        Ok(())
    }

    /// Round 2 (N-2/N-5): a new crank key waits out the timelock like any other change that can touch a live game (the
    /// crank moves prices within the per-second band, and a key the admin swapped in would carry on from the feed's last
    /// price and source time, never from scratch). Pausing the crank (crank = the default key, which nobody can sign for)
    /// applies at once: a leaked crank key is stopped immediately, the feeds go stale and live games are refunded.
    /// Lowering the rake and turning VRF on apply now; raising the rake (RAKE_TIMELOCK_SECS), a new treasury and turning
    /// VRF off wait out the timelock.
    pub fn update_config(ctx: Context<AdminGuarded>, rake_bps: u16, vrf_required: bool, crank: Pubkey, treasury: Pubkey) -> Result<()> {
        require!(rake_bps <= MAX_RAKE_BPS, ClashyError::RakeTooHigh);
        require_keys_neq!(crank, ctx.accounts.authority.key(), ClashyError::CrankIsAdmin);
        let now = Clock::get()?.unix_timestamp;
        let (g, c) = (&mut ctx.accounts.guard, &mut ctx.accounts.config);
        match crank_step(c.crank, crank, g.pending_admin)? {
            CrankStep::Keep => {}
            CrankStep::PauseNow => c.crank = crank,
            CrankStep::Queue => queue_change(g, change_kind::CRANK, 0, crank, 0, [0; 8], 0, now)?,
        }
        if rake_bps <= c.rake_bps {
            c.rake_bps = rake_bps;
        } else {
            queue_change(g, change_kind::RAKE, 0, Pubkey::default(), rake_bps as u64, [0; 8], RAKE_TIMELOCK_SECS, now)?;
        }
        if vrf_required {
            c.vrf_required = true;
        } else if c.vrf_required {
            queue_change(g, change_kind::VRF_OFF, 0, Pubkey::default(), 0, [0; 8], 0, now)?;
        }
        if treasury != c.treasury {
            queue_change(g, change_kind::TREASURY, 0, treasury, 0, [0; 8], 0, now)?;
        }
        Ok(())
    }

    /// Sets coin `index` to read from `feed` (a Clashy PriceFeed or a MagicBlock oracle account). A new coin (or a
    /// new symbol on the same feed) applies now; pointing an existing coin at another feed waits out the timelock, so a
    /// feed can't be swapped under a live game (audit H-3).
    pub fn set_coin(ctx: Context<AdminGuarded>, index: u8, feed: Pubkey, symbol: [u8; 8]) -> Result<()> {
        require!((index as usize) < MAX_COINS && feed != Pubkey::default(), ClashyError::BadCoin);
        let now = Clock::get()?.unix_timestamp;
        let c = &mut ctx.accounts.config;
        require!(index <= c.coin_count, ClashyError::BadCoin);
        if index == c.coin_count {
            c.coins[index as usize] = Coin { feed, symbol };
            c.coin_count += 1;
            Ok(())
        } else if c.coins[index as usize].feed == feed {
            c.coins[index as usize].symbol = symbol;
            Ok(())
        } else {
            queue_change(&mut ctx.accounts.guard, change_kind::COIN_FEED, index, feed, 0, symbol, 0, now)
        }
    }

    // ------------------------------------------------------------------ price feeds

    pub fn init_feed(ctx: Context<InitFeed>, coin: u8) -> Result<()> {
        let f = &mut ctx.accounts.feed;
        f.coin = coin;
        f.price = 0;
        f.updated_at = 0;
        f.bump = ctx.bumps.feed;
        Ok(())
    }

    /// Crank-only. Works on Solana and inside the ER (where the feed is delegated). `source_ts` is when the crank read
    /// the price from its sources (in chain time); it must move forward and be recent, and the price may move at most
    /// MAX_PUSH_MOVE_BPS_PER_SEC a second (audit H-4). `updated_at` is that source time, so staleness is the source's.
    /// Round 3 (R3-4): the move band is the coin's (see `feed_band`; the FeedBand goes in as the first remaining account).
    pub fn push_price(ctx: Context<PushPrice>, price: u64, source_ts: i64) -> Result<()> {
        let band = feed_band(ctx.remaining_accounts, ctx.accounts.feed.coin)?;
        let f = &mut ctx.accounts.feed;
        price::check_push(f.price, f.updated_at, price, source_ts, Clock::get()?.unix_timestamp, band)?;
        f.price = price;
        f.updated_at = source_ts;
        Ok(())
    }

    pub fn delegate_feed(ctx: Context<DelegateFeed>, coin: u8) -> Result<()> {
        ctx.accounts.delegate_feed(
            &ctx.accounts.authority,
            &[FEED_SEED, &[coin]],
            DelegateConfig { validator: Some(pinned_validator(&ctx.accounts.config)?), ..Default::default() },
        )?;
        Ok(())
    }

    /// A never-delegated copy of a coin's feed on Solana, for Solana-side reads (clan trades).
    /// MagicBlock sponsors only a few commits per delegated account, so the rollup feeds are not
    /// committed back; the crank writes this account directly instead.
    pub fn init_base_feed(ctx: Context<InitBaseFeed>, coin: u8) -> Result<()> {
        let f = &mut ctx.accounts.feed;
        f.coin = coin;
        f.price = 0;
        f.updated_at = 0;
        f.bump = ctx.bumps.feed;
        Ok(())
    }

    /// Crank-only, on Solana. Bounded like push_price.
    pub fn push_base_price(ctx: Context<PushBasePrice>, price: u64, source_ts: i64) -> Result<()> {
        let band = feed_band(ctx.remaining_accounts, ctx.accounts.feed.coin)?;
        let f = &mut ctx.accounts.feed;
        price::check_push(f.price, f.updated_at, price, source_ts, Clock::get()?.unix_timestamp, band)?;
        f.price = price;
        f.updated_at = source_ts;
        Ok(())
    }

    /// Admin (round 3, R3-4): a looser crank band for one coin, between the default (DEFAULT_BAND_BPS_PER_SEC, capped at
    /// DEFAULT_BAND_CAP_BPS) and the program's maximum (MAX_PUSH_MOVE_BPS_PER_SEC, MAX_PUSH_MOVE_BPS). Tightening applies
    /// now. Loosening waits out the timelock, except while neither of the coin's crank feeds (the base feed on Solana and
    /// the rollup feed duels, Royales and trades read) has ever been pushed (setup). Round 4 (R4-7): it used to look
    /// at the base feed only, so a coin with a live rollup feed could be loosened at once.
    /// `scripts/set-bands.ts` sets each crypto coin's band from its measured 60-second volatility.
    pub fn set_feed_band(ctx: Context<SetFeedBand>, coin: u8, bps_per_sec: u16, cap_bps: u16) -> Result<()> {
        require!((coin as usize) < MAX_COINS, ClashyError::BadCoin);
        require!(
            (DEFAULT_BAND_BPS_PER_SEC..=MAX_PUSH_MOVE_BPS_PER_SEC).contains(&(bps_per_sec as u64))
                && (DEFAULT_BAND_CAP_BPS..=MAX_PUSH_MOVE_BPS).contains(&(cap_bps as u64)),
            ClashyError::BadBand
        );
        let now = Clock::get()?.unix_timestamp;
        let unpushed = feed_unpushed(&ctx.accounts.base_feed.to_account_info())? && feed_unpushed(&ctx.accounts.feed.to_account_info())?;
        let b = &mut ctx.accounts.band;
        if b.cap_bps == 0 {
            // just created: it starts at the default
            b.coin = coin;
            b.bump = ctx.bumps.band;
            b.bps_per_sec = DEFAULT_BAND_BPS_PER_SEC as u16;
            b.cap_bps = DEFAULT_BAND_CAP_BPS as u16;
        }
        if unpushed || (bps_per_sec <= b.bps_per_sec && cap_bps <= b.cap_bps) {
            b.bps_per_sec = bps_per_sec;
            b.cap_bps = cap_bps;
            Ok(())
        } else {
            let packed = ((bps_per_sec as u64) << 32) | cap_bps as u64;
            queue_change(&mut ctx.accounts.guard, change_kind::BAND, coin, Pubkey::default(), packed, [0; 8], 0, now)
        }
    }

    // ------------------------------------------------------------------ players

    pub fn init_player(ctx: Context<InitPlayer>) -> Result<()> {
        let p = &mut ctx.accounts.player;
        p.owner = ctx.accounts.owner.key();
        p.rating = ELO_START;
        p.rp = 0;
        p.wins = 0;
        p.losses = 0;
        p.streak = 0;
        p.best_streak = 0;
        p.clan = Pubkey::default();
        p.bump = ctx.bumps.player;
        Ok(())
    }


    // ------------------------------------------------------------------ profile, limits, Stash

    /// A player's handle and avatar. The handle account makes names unique.
    pub fn create_profile(ctx: Context<CreateProfile>, name: String, avatar: u8) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(avatar < AVATARS, ClashyError::BadAvatar);
        let p = &mut ctx.accounts.profile;
        p.owner = ctx.accounts.owner.key();
        p.name = check_name(&name)?;
        p.avatar = avatar;
        p.daily_limit = DEFAULT_DAILY_LIMIT;
        p.day = day_of(now);
        p.save_bps = 0;
        p.roundup_step = 0;
        p.created_at = now;
        p.bump = ctx.bumps.profile;
        let r = &mut ctx.accounts.registry;
        r.bump = ctx.bumps.registry;
        p.number = r.profiles;
        r.profiles = r.profiles.checked_add(1).ok_or(ClashyError::Overflow)?;
        let h = &mut ctx.accounts.handle;
        h.owner = ctx.accounts.owner.key();
        h.bump = ctx.bumps.handle;
        Ok(())
    }

    pub fn set_avatar(ctx: Context<OwnProfile>, avatar: u8) -> Result<()> {
        require!(avatar < AVATARS, ClashyError::BadAvatar);
        ctx.accounts.profile.avatar = avatar;
        Ok(())
    }

    /// The player's own controls. A lower daily limit applies at once; a higher one waits a day.
    pub fn set_limits(ctx: Context<OwnProfile>, daily_limit: u64, save_bps: u16, roundup_step: u64) -> Result<()> {
        require!(save_bps <= BPS as u16, ClashyError::BadSaveShare);
        let now = Clock::get()?.unix_timestamp;
        let p = &mut ctx.accounts.profile;
        if daily_limit <= p.daily_limit {
            p.daily_limit = daily_limit;
            p.pending_limit = 0;
            p.pending_at = 0;
        } else {
            p.pending_limit = daily_limit;
            p.pending_at = now + LIMIT_RAISE_DELAY;
        }
        p.save_bps = save_bps;
        p.roundup_step = roundup_step;
        Ok(())
    }

    /// A break from staking that the player sets on themselves. It can be extended, never shortened.
    pub fn take_break(ctx: Context<OwnProfile>, secs: i64) -> Result<()> {
        require!(secs > 0 && secs <= MAX_BREAK_SECS, ClashyError::BadBreak);
        let now = Clock::get()?.unix_timestamp;
        let p = &mut ctx.accounts.profile;
        p.break_until = p.break_until.max(now + secs);
        Ok(())
    }

    pub fn open_stash(ctx: Context<OpenStash>, goal: u64, goal_name: String) -> Result<()> {
        let s = &mut ctx.accounts.stash;
        s.owner = ctx.accounts.owner.key();
        s.goal = goal;
        s.goal_name = fixed::<GOAL_NAME_LEN>(&goal_name)?;
        s.opened_at = Clock::get()?.unix_timestamp;
        s.bump = ctx.bumps.stash;
        s.vault_bump = ctx.bumps.vault;
        s.rent_payer = ctx.accounts.payer.key();
        Ok(())
    }

    pub fn set_goal(ctx: Context<StashOwner>, goal: u64, goal_name: String) -> Result<()> {
        let s = &mut ctx.accounts.stash;
        s.goal = goal;
        s.goal_name = fixed::<GOAL_NAME_LEN>(&goal_name)?;
        Ok(())
    }

    /// Moves USDC from the player's wallet into their Stash. `kind` records where it came from:
    /// put in by hand, a round-up on a payment made in the same transaction, or a slice of a win.
    pub fn stash_save(ctx: Context<StashMove>, amount: u64, kind: u8) -> Result<()> {
        require!(amount > 0, ClashyError::ZeroAmount);
        pay_in(&ctx.accounts.token_program.to_account_info(), &ctx.accounts.owner_usdc.to_account_info(), &ctx.accounts.vault.to_account_info(), &ctx.accounts.owner.to_account_info(), amount)?;
        let s = &mut ctx.accounts.stash;
        match kind {
            save_kind::ROUNDUP => s.saved_roundup += amount,
            save_kind::WIN => s.saved_wins += amount,
            _ => s.saved_manual += amount,
        }
        s.saves += 1;
        mark_active(&mut ctx.accounts.profile, Clock::get()?.unix_timestamp);
        Ok(())
    }

    /// The owner can always take their savings out.
    pub fn stash_withdraw(ctx: Context<StashMove>, amount: u64) -> Result<()> {
        require!(amount > 0, ClashyError::ZeroAmount);
        let vault = ctx.accounts.vault.to_account_info();
        require!(token_amount(&vault)? >= amount, ClashyError::StashLow);
        pay_out(&ctx.accounts.token_program.to_account_info(), &vault, &ctx.accounts.owner_usdc.to_account_info(), &ctx.accounts.auth.to_account_info(), ctx.accounts.config.auth_bump, amount)?;
        ctx.accounts.stash.withdrawn += amount;
        Ok(())
    }


    /// Buys a tokenized stock with USDC from the Stash, through Orca Whirlpool. The shares land in the
    /// player's own token account; the cost is recorded on chain in their Holding.
    pub fn stash_invest(ctx: Context<StashInvest>, usdc_in: u64, min_shares: u64) -> Result<()> {
        require!(usdc_in > 0, ClashyError::ZeroAmount);
        let usdc = ctx.accounts.config.usdc_mint;
        let stock = ctx.accounts.sw.stock_mint.key();
        let (mint_a, vault_a, mint_b, vault_b) = whirlpool_sides(&ctx.accounts.sw.whirlpool)?;
        require!((mint_a == stock && mint_b == usdc) || (mint_a == usdc && mint_b == stock), ClashyError::BadPool);
        require_keys_eq!(vault_a, ctx.accounts.sw.vault_a.key(), ClashyError::BadPool);
        require_keys_eq!(vault_b, ctx.accounts.sw.vault_b.key(), ClashyError::BadPool);
        let (m, o) = token_mint_owner(&ctx.accounts.sw.owner_stock)?;
        require!(m == stock && o == ctx.accounts.owner.key(), ClashyError::PayoutMismatch);
        let stash_vault = ctx.accounts.vault.to_account_info();
        require!(raw_amount(&stash_vault)? >= usdc_in, ClashyError::StashLow);
        // protocol fee: STASH_FEE_BPS of the order goes to the treasury, the rest buys the stock
        let fee = usdc_in * STASH_FEE_BPS / BPS as u64;
        let usdc_in = usdc_in - fee;
        let (tp, treasury) = (ctx.accounts.sw.token_program.to_account_info(), ctx.accounts.treasury.to_account_info());
        pay_out(&tp, &stash_vault, &treasury, &ctx.accounts.auth.to_account_info(), ctx.accounts.config.auth_bump, fee)?;
        emit!(TradeFee { owner: ctx.accounts.owner.key(), kind: 1, mint: stock, notional: usdc_in + fee, fee });
        let usdc_before = raw_amount(&stash_vault)?;
        let shares_before = raw_amount(&ctx.accounts.sw.owner_stock)?;
        let a_to_b = mint_a == usdc; // selling USDC
        let sw = &ctx.accounts.sw;
        let (usdc_prog, stock_prog) = (sw.token_program.to_account_info(), sw.token_2022_program.to_account_info());
        let (usdc_mint, stock_mint) = (sw.usdc_mint.to_account_info(), sw.stock_mint.to_account_info());
        let stock_acc = sw.owner_stock.to_account_info();
        let auth = ctx.accounts.auth.to_account_info();
        let bump = [ctx.accounts.config.auth_bump];
        let seeds: &[&[u8]] = &[AUTH_SEED, &bump];
        if a_to_b {
            whirlpool_swap(sw, true, usdc_in, min_shares, &auth, &stash_vault, &stock_acc, &usdc_prog, &stock_prog, &usdc_mint, &stock_mint, &[seeds])?;
        } else {
            whirlpool_swap(sw, false, usdc_in, min_shares, &auth, &stock_acc, &stash_vault, &stock_prog, &usdc_prog, &stock_mint, &usdc_mint, &[seeds])?;
        }
        let spent = usdc_before - raw_amount(&stash_vault)?;
        let got = raw_amount(&ctx.accounts.sw.owner_stock)? - shares_before;
        require!(got >= min_shares && got > 0, ClashyError::Slippage);
        let h = &mut ctx.accounts.holding;
        if h.owner == Pubkey::default() {
            h.owner = ctx.accounts.owner.key();
            h.mint = stock;
            h.bump = ctx.bumps.holding;
        }
        h.shares += got;
        h.cost += spent;
        h.bought += spent;
        mark_active(&mut ctx.accounts.profile, Clock::get()?.unix_timestamp);
        Ok(())
    }

    /// Sells shares bought through the Stash back to USDC (into the Stash), through Orca Whirlpool.
    pub fn stash_sell(ctx: Context<StashInvest>, shares: u64, min_usdc: u64) -> Result<()> {
        require!(shares > 0, ClashyError::ZeroAmount);
        require!(ctx.accounts.holding.shares >= shares, ClashyError::NotEnoughStock);
        let usdc = ctx.accounts.config.usdc_mint;
        let stock = ctx.accounts.sw.stock_mint.key();
        require_keys_eq!(ctx.accounts.holding.mint, stock, ClashyError::BadPool);
        let (mint_a, vault_a, mint_b, vault_b) = whirlpool_sides(&ctx.accounts.sw.whirlpool)?;
        require!((mint_a == stock && mint_b == usdc) || (mint_a == usdc && mint_b == stock), ClashyError::BadPool);
        require_keys_eq!(vault_a, ctx.accounts.sw.vault_a.key(), ClashyError::BadPool);
        require_keys_eq!(vault_b, ctx.accounts.sw.vault_b.key(), ClashyError::BadPool);
        let (m, o) = token_mint_owner(&ctx.accounts.sw.owner_stock)?;
        require!(m == stock && o == ctx.accounts.owner.key(), ClashyError::PayoutMismatch);
        let stash_vault = ctx.accounts.vault.to_account_info();
        let usdc_before = raw_amount(&stash_vault)?;
        let a_to_b = mint_a == stock; // selling the stock
        let sw = &ctx.accounts.sw;
        let (usdc_prog, stock_prog) = (sw.token_program.to_account_info(), sw.token_2022_program.to_account_info());
        let (usdc_mint, stock_mint) = (sw.usdc_mint.to_account_info(), sw.stock_mint.to_account_info());
        let stock_acc = sw.owner_stock.to_account_info();
        let owner = ctx.accounts.owner.to_account_info();
        if a_to_b {
            whirlpool_swap(sw, true, shares, min_usdc, &owner, &stock_acc, &stash_vault, &stock_prog, &usdc_prog, &stock_mint, &usdc_mint, &[])?;
        } else {
            whirlpool_swap(sw, false, shares, min_usdc, &owner, &stash_vault, &stock_acc, &usdc_prog, &stock_prog, &usdc_mint, &stock_mint, &[])?;
        }
        let gross = raw_amount(&stash_vault)? - usdc_before;
        // protocol fee: STASH_FEE_BPS of the proceeds goes to the treasury
        let fee = gross * STASH_FEE_BPS / BPS as u64;
        let (tp, treasury) = (ctx.accounts.sw.token_program.to_account_info(), ctx.accounts.treasury.to_account_info());
        pay_out(&tp, &stash_vault, &treasury, &ctx.accounts.auth.to_account_info(), ctx.accounts.config.auth_bump, fee)?;
        emit!(TradeFee { owner: ctx.accounts.owner.key(), kind: 2, mint: stock, notional: gross, fee });
        let got = gross - fee;
        require!(got >= min_usdc, ClashyError::Slippage);
        let h = &mut ctx.accounts.holding;
        let cost_part = ((h.cost as u128) * (shares as u128) / (h.shares as u128)) as u64;
        h.realized += got as i64 - cost_part as i64;
        h.cost -= cost_part;
        h.shares -= shares;
        h.sold_usdc += got;
        Ok(())
    }

    // ------------------------------------------------------------------ calls feed (on the rollup)

    pub fn open_board(ctx: Context<OpenBoard>, id: u8) -> Result<()> {
        let mut b = ctx.accounts.board.load_init()?;
        b.id = id;
        b.count = 0;
        b.bump = ctx.bumps.board;
        Ok(())
    }

    pub fn delegate_board(ctx: Context<DelegateBoard>, id: u8) -> Result<()> {
        ctx.accounts.delegate_board(
            &ctx.accounts.authority,
            &[BOARD_SEED, &[id]],
            DelegateConfig { validator: Some(pinned_validator(&ctx.accounts.config)?), ..Default::default() },
        )?;
        Ok(())
    }

    /// Posts to the feed (players with a profile). A call points at a stock mint and the app shows the
    /// author's live position in it; a reply points at the post it answers.
    pub fn post(ctx: Context<PostToBoard>, text: String, kind: u8, refkey: Pubkey, reply_to: u64) -> Result<()> {
        let bytes = text.as_bytes();
        require!(!bytes.is_empty() && bytes.len() <= POST_TEXT, ClashyError::BadPost);
        let now = Clock::get()?.unix_timestamp;
        let mut b = ctx.accounts.board.load_mut()?;
        if reply_to != u64::MAX {
            let i = b.posts.iter().position(|p| p.seq == reply_to && p.author != Pubkey::default()).ok_or(ClashyError::PostGone)?;
            b.posts[i].replies = b.posts[i].replies.saturating_add(1);
        }
        let seq = b.count;
        let p = &mut b.posts[(seq % BOARD_POSTS as u64) as usize];
        p.seq = seq;
        p.ts = now;
        p.reply_to = reply_to;
        p.author = ctx.accounts.author.key();
        p.refkey = refkey;
        p.likes = 0;
        p.replies = 0;
        p.kind = kind;
        p.len = bytes.len() as u8;
        p.text = [0; POST_TEXT];
        p.text[..bytes.len()].copy_from_slice(bytes);
        p.liked = [0; LIKE_BITS / 8];
        b.count += 1;
        Ok(())
    }

    /// One like per player per post (by profile number).
    pub fn like(ctx: Context<LikePost>, seq: u64) -> Result<()> {
        let n = ctx.accounts.profile.number as usize;
        require!(n < LIKE_BITS, ClashyError::Overflow);
        let mut b = ctx.accounts.board.load_mut()?;
        let i = b.posts.iter().position(|p| p.seq == seq && p.author != Pubkey::default()).ok_or(ClashyError::PostGone)?;
        let (byte, bit) = (n / 8, 1u8 << (n % 8));
        require!(b.posts[i].liked[byte] & bit == 0, ClashyError::AlreadyLiked);
        b.posts[i].liked[byte] |= bit;
        b.posts[i].likes += 1;
        Ok(())
    }

    // ------------------------------------------------------------------ clan chat (on the rollup)

    pub fn open_channel(ctx: Context<OpenChannel>, id: u8) -> Result<()> {
        require!(id < MAX_CHANNELS, ClashyError::BadChannel);
        let mut c = ctx.accounts.channel.load_init()?;
        c.clan = ctx.accounts.clan.key();
        c.id = id;
        c.count = 0;
        c.bump = ctx.bumps.channel;
        Ok(())
    }

    /// Moves a channel onto the MagicBlock rollup, where members post for free and instantly.
    pub fn delegate_channel(ctx: Context<DelegateChannel>, clan: Pubkey, id: u8) -> Result<()> {
        ctx.accounts.delegate_channel(
            &ctx.accounts.payer,
            &[CHANNEL_SEED, clan.as_ref(), &[id]],
            // audit M3: the validator is the one the admin pinned, never one a member picks
            DelegateConfig { validator: Some(pinned_validator(&ctx.accounts.config)?), ..Default::default() },
        )?;
        Ok(())
    }

    /// Posts to a clan channel (members only). Runs inside the rollup.
    pub fn post_message(ctx: Context<PostMessage>, text: String, kind: u8, refkey: Pubkey) -> Result<()> {
        let b = text.as_bytes();
        require!(!b.is_empty() && b.len() <= CHAT_TEXT, ClashyError::BadMessage);
        let now = Clock::get()?.unix_timestamp;
        let mut c = ctx.accounts.channel.load_mut()?;
        require_keys_eq!(c.clan, ctx.accounts.member.clan, ClashyError::NotMember);
        let i = (c.count % CHAT_MSGS as u64) as usize;
        let m = &mut c.msgs[i];
        m.author = ctx.accounts.author.key();
        m.refkey = refkey;
        m.ts = now;
        m.kind = kind;
        m.len = b.len() as u8;
        m.text = [0; CHAT_TEXT];
        m.text[..b.len()].copy_from_slice(b);
        c.count += 1;
        Ok(())
    }

    // ------------------------------------------------------------------ knockout duel

    /// Opens a duel and escrows the creator's stake. With a short expiry it is a quick-match
    /// ticket; with a long one it is an open challenge on the board.
    pub fn open_duel(ctx: Context<OpenDuel>, nonce: u64, stake: u64, pool_mask: u8, len_secs: u32, expires_in: i64, seed_hash: [u8; 32]) -> Result<()> {
        require!(stake >= MIN_STAKE, ClashyError::StakeTooLow);
        require!((MIN_DUEL_SECS..=MAX_DUEL_SECS).contains(&len_secs), ClashyError::BadLength);
        require!(expires_in > 0 && expires_in <= MAX_CHALLENGE_SECS, ClashyError::Expired);
        let cfg = &ctx.accounts.config;
        require!(math::pick_coin(&[0u8; 32], pool_mask, cfg.coin_count).is_some(), ClashyError::EmptyPool);
        check_stake(&mut ctx.accounts.profile, stake, Clock::get()?.unix_timestamp)?;
        pay_in(&ctx.accounts.token_program.to_account_info(), &ctx.accounts.creator_usdc.to_account_info(), &ctx.accounts.vault.to_account_info(), &ctx.accounts.creator.to_account_info(), stake)?;
        let d = &mut ctx.accounts.duel;
        d.rent_payer = ctx.accounts.payer.key();
        d.creator = ctx.accounts.creator.key();
        d.joiner = Pubkey::default();
        d.nonce = nonce;
        d.stake = stake;
        d.status = duel_status::OPEN;
        d.pool_mask = pool_mask;
        d.coin = NO_COIN;
        d.len_secs = len_secs;
        d.expires_at = Clock::get()?.unix_timestamp + expires_in;
        d.seed_hash[0] = seed_hash;
        d.bump = ctx.bumps.duel;
        d.vault_bump = ctx.bumps.vault;
        Ok(())
    }

    pub fn join_duel(ctx: Context<JoinDuel>, seed_hash: [u8; 32]) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let d = &mut ctx.accounts.duel;
        require!(d.status == duel_status::OPEN, ClashyError::WrongStatus);
        require!(now <= d.expires_at, ClashyError::Expired);
        require_keys_neq!(ctx.accounts.joiner.key(), d.creator, ClashyError::SelfJoin);
        check_stake(&mut ctx.accounts.profile, d.stake, now)?;
        pay_in(&ctx.accounts.token_program.to_account_info(), &ctx.accounts.joiner_usdc.to_account_info(), &ctx.accounts.vault.to_account_info(), &ctx.accounts.joiner.to_account_info(), d.stake)?;
        d.joiner = ctx.accounts.joiner.key();
        d.seed_hash[1] = seed_hash;
        d.status = duel_status::MATCHED;
        d.matched_at = now;
        Ok(())
    }

    /// Refunds an unmatched duel: the creator any time, anyone after expiry. No rake.
    pub fn cancel_duel(ctx: Context<CancelDuel>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let d = &ctx.accounts.duel;
        require!(d.status == duel_status::OPEN, ClashyError::WrongStatus);
        require!(ctx.accounts.signer.key() == d.creator || now > d.expires_at, ClashyError::NotExpired);
        let bump = ctx.accounts.config.auth_bump;
        let (tp, vault, auth) = (ctx.accounts.token_program.to_account_info(), ctx.accounts.vault.to_account_info(), ctx.accounts.auth.to_account_info());
        let amount = token_amount(&vault)?;
        pay_out(&tp, &vault, &ctx.accounts.creator_usdc.to_account_info(), &auth, bump, amount)?;
        close_vault(&tp, &vault, &ctx.accounts.rent_payer.to_account_info(), &auth, bump)?;
        ctx.accounts.duel.status = duel_status::CANCELLED;
        Ok(())
    }

    /// Anyone can end a duel that matched but never reached the rollup within DUEL_SETUP_SECS (a seed,
    /// pick or VRF answer never came). If both picks were committed and only one player revealed, the
    /// other forfeits: the revealer takes the pot minus rake. Otherwise both stakes are refunded.
    pub fn abort_duel(ctx: Context<AbortDuel>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let d = &ctx.accounts.duel;
        require!(d.status == duel_status::MATCHED || d.status == duel_status::ROLLED, ClashyError::WrongStatus);
        // audit (critical): once both picks are in, nobody can forfeit the other until the reveal window has closed,
        // so "reveal and abort in one transaction" can't steal the pot; picks themselves close at DUEL_SETUP_SECS
        let both = d.picks_committed == 0b11;
        require!(now > d.matched_at + DUEL_SETUP_SECS + if both { DUEL_REVEAL_SECS } else { 0 }, ClashyError::NotExpired);
        require_keys_eq!(ctx.accounts.treasury.key(), ctx.accounts.config.treasury, ClashyError::PayoutMismatch);
        let forfeit_to: u8 = if d.picks_committed == 0b11 && d.picks_revealed == 0b01 { 1 }
            else if d.picks_committed == 0b11 && d.picks_revealed == 0b10 { 2 } else { 0 };
        let stake = d.stake;
        let (bump, rake_bps) = (ctx.accounts.config.auth_bump, ctx.accounts.config.rake_bps);
        let (tp, vault, auth) = (ctx.accounts.token_program.to_account_info(), ctx.accounts.vault.to_account_info(), ctx.accounts.auth.to_account_info());
        if forfeit_to == 0 {
            pay_out(&tp, &vault, &ctx.accounts.creator_usdc.to_account_info(), &auth, bump, stake)?;
            let rest = token_amount(&vault)?;
            pay_out(&tp, &vault, &ctx.accounts.joiner_usdc.to_account_info(), &auth, bump, rest)?;
            ctx.accounts.duel.status = duel_status::CANCELLED;
        } else {
            let (_, rake) = math::split_rake(token_amount(&vault)?, rake_bps);
            pay_out(&tp, &vault, &ctx.accounts.treasury.to_account_info(), &auth, bump, rake)?;
            let dest = if forfeit_to == 1 { ctx.accounts.creator_usdc.to_account_info() } else { ctx.accounts.joiner_usdc.to_account_info() };
            let rest = token_amount(&vault)?;
            pay_out(&tp, &vault, &dest, &auth, bump, rest)?;
            let d = &mut ctx.accounts.duel;
            d.winner = forfeit_to;
            d.status = duel_status::SETTLED;
        }
        close_vault(&tp, &vault, &ctx.accounts.rent_payer.to_account_info(), &auth, bump)?;
        // audit L-2: a coin roll that never came back must not leave the duel unclosable; a late callback now fails
        ctx.accounts.duel.vrf_pending = false;
        Ok(())
    }

    /// Asks MagicBlock VRF (base-layer queue) to roll the coin for both players.
    pub fn request_coin_roll(ctx: Context<RequestCoinRoll>, caller_seed: [u8; 32]) -> Result<()> {
        require_keys_eq!(ctx.accounts.oracle_queue.key(), ctx.accounts.config.vrf_queue, ClashyError::InvalidQueue);
        let d = &mut ctx.accounts.duel;
        require!(d.status == duel_status::MATCHED, ClashyError::WrongStatus);
        require!(!d.vrf_pending, ClashyError::VrfInflight);
        let signer = ctx.accounts.player.key();
        require!(signer == d.creator || signer == d.joiner, ClashyError::NotPlayer);
        d.vrf_pending = true;
        let duel_key = d.key();
        let seed = hashv(&[&caller_seed, duel_key.as_ref(), &Clock::get()?.slot.to_le_bytes()]).to_bytes();
        let ix = create_request_randomness_ix_const(RequestRandomnessParams {
            payer: ctx.accounts.payer.key(),
            oracle_queue: ctx.accounts.oracle_queue.key(),
            callback_program_id: crate::ID,
            callback_discriminator: instruction::CoinRollCallback::DISCRIMINATOR.to_vec(),
            caller_seed: seed,
            accounts_metas: Some(vec![
                SerializableAccountMeta { pubkey: ctx.accounts.config.key(), is_signer: false, is_writable: false },
                SerializableAccountMeta { pubkey: duel_key, is_signer: false, is_writable: true },
            ]),
            callback_args: None,
        }, PROGRAM_IDENTITY);
        ctx.accounts.duel.exit(&crate::ID)?;
        ctx.accounts.invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;
        Ok(())
    }

    /// VRF callback (only the VRF program can call it): picks the coin from the duel's pool.
    pub fn coin_roll_callback(ctx: Context<CoinRollCallback>, randomness: [u8; 32]) -> Result<()> {
        let count = ctx.accounts.config.coin_count;
        let d = &mut ctx.accounts.duel;
        require!(d.status == duel_status::MATCHED && d.vrf_pending, ClashyError::WrongStatus);
        d.vrf_pending = false;
        d.randomness = randomness;
        d.coin = math::pick_coin(&randomness, d.pool_mask, count).ok_or(ClashyError::EmptyPool)?;
        d.status = duel_status::ROLLED;
        Ok(())
    }

    /// Local fallback when no VRF oracle runs: both players reveal the seeds they committed at
    /// open/join and the coin comes from sha256(seed_a || seed_b). Refused when VRF is required.
    pub fn reveal_seed(ctx: Context<PlayerDuel>, seed: [u8; 32]) -> Result<()> {
        require!(!ctx.accounts.config.vrf_required, ClashyError::VrfRequired);
        let count = ctx.accounts.config.coin_count;
        let d = &mut ctx.accounts.duel;
        require!(d.status == duel_status::MATCHED, ClashyError::WrongStatus);
        let i = player_index(d, &ctx.accounts.signer.key())?;
        require!(d.seeds_revealed & (1 << i) == 0, ClashyError::AlreadyDone);
        require!(hashv(&[&seed]).to_bytes() == d.seed_hash[i], ClashyError::RevealMismatch);
        d.seed[i] = seed;
        d.seeds_revealed |= 1 << i;
        if d.seeds_revealed == 0b11 {
            let r = hashv(&[&d.seed[0], &d.seed[1]]).to_bytes();
            d.randomness = r;
            d.coin = math::pick_coin(&r, d.pool_mask, count).ok_or(ClashyError::EmptyPool)?;
            d.status = duel_status::ROLLED;
        }
        Ok(())
    }

    /// Seals a pick: hash = sha256(side || leverage_le || salt).
    pub fn commit_pick(ctx: Context<PlayerDuel>, hash: [u8; 32]) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let d = &mut ctx.accounts.duel;
        require!(d.status == duel_status::ROLLED, ClashyError::WrongStatus);
        require!(now <= d.matched_at + DUEL_SETUP_SECS, ClashyError::StepClosed);
        let i = player_index(d, &ctx.accounts.signer.key())?;
        require!(d.picks_committed & (1 << i) == 0, ClashyError::AlreadyDone);
        d.pick_hash[i] = hash;
        d.picks_committed |= 1 << i;
        Ok(())
    }

    pub fn reveal_pick(ctx: Context<PlayerDuel>, dir: u8, lev: u16, salt: [u8; 32]) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let d = &mut ctx.accounts.duel;
        require!(d.status == duel_status::ROLLED, ClashyError::WrongStatus);
        require!(now <= d.matched_at + DUEL_SETUP_SECS + DUEL_REVEAL_SECS, ClashyError::StepClosed);
        require!(d.picks_committed == 0b11, ClashyError::CommitsPending);
        require!(dir == side::LONG || dir == side::SHORT, ClashyError::BadSide);
        require!((1..=MAX_LEVERAGE).contains(&lev), ClashyError::BadLeverage);
        let i = player_index(d, &ctx.accounts.signer.key())?;
        require!(d.picks_revealed & (1 << i) == 0, ClashyError::AlreadyDone);
        require!(hashv(&[&math::pick_preimage(&d.key(), &ctx.accounts.signer.key(), dir, lev, &salt)]).to_bytes() == d.pick_hash[i], ClashyError::RevealMismatch);
        d.side[i] = dir;
        d.lev[i] = lev;
        d.picks_revealed |= 1 << i;
        Ok(())
    }

    /// Hands the duel to the ER once both picks are revealed.
    pub fn delegate_duel(ctx: Context<DelegateDuel>, creator: Pubkey, nonce: u64) -> Result<()> {
        {
            // only a rolled duel with both picks revealed, only by one of its players, only to the pinned validator
            let info = &ctx.accounts.duel;
            require_keys_eq!(*info.owner, crate::ID, ClashyError::WrongStatus);
            let d = Duel::try_deserialize(&mut &info.try_borrow_data()?[..])?;
            require!(d.status == duel_status::ROLLED && d.picks_revealed == 0b11, ClashyError::WrongStatus);
            let who = ctx.accounts.player.key();
            require!(who == d.creator || who == d.joiner, ClashyError::NotPlayer);
        }
        let validator = ctx.accounts.config.er_validator;
        require!(validator != Pubkey::default(), ClashyError::NoValidator);
        ctx.accounts.delegate_duel(
            &ctx.accounts.payer,
            &[DUEL_SEED, creator.as_ref(), &nonce.to_le_bytes()],
            DelegateConfig { validator: Some(validator), ..Default::default() },
        )?;
        Ok(())
    }

    /// ER, anyone: starts a duel with no MagicBlock crank (the backup crank's check_duel runs it). Round 3 (R3-6): it no
    /// longer reads a price; the entry is the first price the crank's check reads that was published at least
    /// ENTRY_DELAY_SECS after this request (none within ENTRY_WINDOW_SECS: the duel is a refunded draw).
    pub fn start_duel(ctx: Context<RunDuel>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let feed = coin_feed(&ctx.accounts.config, ctx.accounts.duel.coin)?;
        require_keys_eq!(ctx.accounts.price.key(), feed, ClashyError::FeedMismatch);
        let d = &mut ctx.accounts.duel;
        require!(d.status == duel_status::ROLLED && d.picks_revealed == 0b11, ClashyError::WrongStatus);
        check_no_change(&ctx.accounts.guard, Reach::Coin(d.coin), now + ENTRY_WINDOW_SECS + d.len_secs as i64 + VOID_GRACE_SECS + SETTLE_SLACK_SECS)?;
        d.entry_price = 0;
        d.exit_price = 0;
        d.start_ts = now;
        d.status = duel_status::LIVE;
        Ok(())
    }

    /// ER, the backup crank only (round 3, R3-2: a player can no longer pick the moment a duel is scored). It applies the
    /// same rule as the scheduled tick: before the bell a knockout ends the duel; at the bell only a price published right
    /// after the bell scores it; past the bell window it is voided. Its first checks set the entry (R3-6).
    pub fn check_duel(ctx: Context<CheckDuel>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let feed = coin_feed(&ctx.accounts.config, ctx.accounts.duel.coin)?;
        let price = price::read_price_at(&ctx.accounts.price.to_account_info(), &feed, now, MAX_ER_PRICE_AGE).ok();
        let duel_key = ctx.accounts.duel.key();
        let finished = {
            let d = &mut ctx.accounts.duel;
            require!(d.status == duel_status::LIVE, ClashyError::WrongStatus);
            run_duel_tick(d, duel_key, price, now)
        };
        if finished {
            let action = settle_duel_action(&ctx.accounts.duel, duel_key, &ctx.accounts.config, ctx.accounts.payer.to_account_info());
            ctx.accounts.duel.exit(&crate::ID)?;
            MagicIntentBundleBuilder::new(
                ctx.accounts.payer.to_account_info(),
                ctx.accounts.magic_context.to_account_info(),
                ctx.accounts.magic_program.to_account_info(),
            )
            .commit_and_undelegate(&[ctx.accounts.duel.to_account_info()])
            .add_post_undelegate_actions([action])
            .build_and_invoke()?;
        }
        Ok(())
    }

    /// Rollup, anyone: a live duel nobody could finish (the crank stalled, or nobody checked) is voided once its bell is
    /// VOID_GRACE_SECS past. It ends as a draw and goes back to Solana, where settle_duel refunds both stakes with no rake,
    /// so money can never be stuck on the rollup (audit M-H2).
    pub fn void_duel(ctx: Context<VoidDuel>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        {
            let d = &mut ctx.accounts.duel;
            require!(d.status == duel_status::LIVE, ClashyError::WrongStatus);
            require!(now > d.start_ts + d.len_secs as i64 + VOID_GRACE_SECS, ClashyError::NotExpired);
            d.end_ts = now;
            d.ko = 0;
            d.winner = 0;
            d.status = duel_status::FINISHED;
            emit!(DuelFinished { duel: d.key(), coin: d.coin, entry_price: d.entry_price, exit_price: d.exit_price, pnl_bps: d.pnl_bps, ko: 0, winner: 0 });
        }
        // the refund runs as a Magic Action right after the duel is home (settle_duel refunds a draw, no rake)
        let action = settle_duel_action(&ctx.accounts.duel, ctx.accounts.duel.key(), &ctx.accounts.config, ctx.accounts.payer.to_account_info());
        ctx.accounts.duel.exit(&crate::ID)?;
        MagicIntentBundleBuilder::new(
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[ctx.accounts.duel.to_account_info()])
        .add_post_undelegate_actions([action])
        .build_and_invoke()?;
        Ok(())
    }

    /// Solana: pays the pot (minus rake) to the winner, or refunds both on a tie; updates ratings.
    pub fn settle_duel(ctx: Context<SettleDuel>) -> Result<()> {
        let d = &ctx.accounts.duel;
        require!(d.status == duel_status::FINISHED, ClashyError::WrongStatus);
        let duel_key = d.key();
        let (bump, rake_bps) = (ctx.accounts.config.auth_bump, ctx.accounts.config.rake_bps);
        let (tp, vault, auth) = (ctx.accounts.token_program.to_account_info(), ctx.accounts.vault.to_account_info(), ctx.accounts.auth.to_account_info());
        let pot = token_amount(&vault)?;
        let winner = d.winner;
        let (paid, rake) = match winner {
            1 | 2 => {
                let (to_winner, rake) = math::split_rake(pot, rake_bps);
                let dest = if winner == 1 { ctx.accounts.creator_usdc.to_account_info() } else { ctx.accounts.joiner_usdc.to_account_info() };
                pay_out(&tp, &vault, &ctx.accounts.treasury.to_account_info(), &auth, bump, rake)?;
                pay_out(&tp, &vault, &dest, &auth, bump, to_winner)?;
                (to_winner, rake)
            }
            _ => {
                // audit M-4: a played tie pays the rake too (two wallets duelling the same pick no longer cost the
                // sponsor and keeper nothing); a void (winner 0, nobody could finish it) refunds in full
                let (back, rake) = if winner == 3 { math::split_rake(pot, rake_bps) } else { (pot, 0) };
                pay_out(&tp, &vault, &ctx.accounts.treasury.to_account_info(), &auth, bump, rake)?;
                let half = back / 2;
                pay_out(&tp, &vault, &ctx.accounts.creator_usdc.to_account_info(), &auth, bump, half)?;
                pay_out(&tp, &vault, &ctx.accounts.joiner_usdc.to_account_info(), &auth, bump, back - half)?;
                (back, rake)
            }
        };
        close_vault(&tp, &vault, &ctx.accounts.rent_payer.to_account_info(), &auth, bump)?;
        update_players(&mut ctx.accounts.creator_player, &mut ctx.accounts.joiner_player, winner);
        ctx.accounts.duel.status = duel_status::SETTLED;
        emit!(DuelSettled { duel: duel_key, winner, paid, rake });
        Ok(())
    }

    /// Closes a settled or cancelled duel once it has been kept DUEL_KEEP_SECS, returning its rent to whoever paid it
    /// (the sponsor). Anyone can call it (the crank sweeps them); the vault was already closed when the duel ended.
    pub fn close_duel(ctx: Context<CloseDuel>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let d = &ctx.accounts.duel;
        let done = d.status == duel_status::SETTLED || d.status == duel_status::CANCELLED;
        require!(done && !d.vrf_pending, ClashyError::WrongStatus);
        require!(math::duel_closable(done, d.vrf_pending, d.end_ts, d.expires_at, d.matched_at, now, DUEL_KEEP_SECS), ClashyError::NotExpired);
        Ok(())
    }

    // ------------------------------------------------------------------ game trades (Nov 27)
    // Every mini-game round can open a real position matching its call: a leveraged perp, or a yes/no prediction on
    // where the price ends. The house desk takes the other side and locks the trade's maximum win, so every payout is
    // fully covered. The trade is scored on the MagicBlock rollup against MagicBlock's live oracle and settles back on
    // Solana with a Magic Action.

    /// Admin: creates the desk and its house vault.
    pub fn init_desk(ctx: Context<InitDesk>, edge_bps: u16, max_mult_bps: u32) -> Result<()> {
        require!(edge_bps <= MAX_EDGE_BPS && (10_000..=MAX_MULT_CAP_BPS).contains(&max_mult_bps), ClashyError::BadTrade);
        let d = &mut ctx.accounts.desk;
        d.bump = ctx.bumps.desk;
        d.house_bump = ctx.bumps.house;
        d.edge_bps = edge_bps;
        d.max_mult_bps = max_mult_bps;
        Ok(())
    }

    /// Admin: the edge and the payout cap. The cap only prices new predictions and a lower edge only helps players, so
    /// both apply now; a higher edge (taken from live perps at the bell) waits out the timelock (audit H-3).
    pub fn set_desk(ctx: Context<SetDesk>, edge_bps: u16, max_mult_bps: u32) -> Result<()> {
        require!(edge_bps <= MAX_EDGE_BPS && (10_000..=MAX_MULT_CAP_BPS).contains(&max_mult_bps), ClashyError::BadTrade);
        let now = Clock::get()?.unix_timestamp;
        let d = &mut ctx.accounts.desk;
        d.max_mult_bps = max_mult_bps;
        if edge_bps <= d.edge_bps {
            d.edge_bps = edge_bps;
            Ok(())
        } else {
            queue_change(&mut ctx.accounts.guard, change_kind::EDGE, 0, Pubkey::default(), edge_bps as u64, [0; 8], 0, now)
        }
    }

    /// Admin: sets market `index` (an existing one, or the next new one): its price account and its 60-second
    /// volatility in bps, which prices predictions (0 turns predictions off for it; perps stay on; otherwise at least
    /// MIN_VOL_BPS). A new market or a new volatility applies now (a trade's odds are fixed when it opens); pointing an
    /// existing market at another price account waits out the timelock, so no live trade's feed can be swapped.
    pub fn set_market(ctx: Context<SetDesk>, index: u8, feed: Pubkey, vol_bps: u32) -> Result<()> {
        require!(vol_bps == 0 || vol_bps >= MIN_VOL_BPS, ClashyError::VolTooLow);
        let now = Clock::get()?.unix_timestamp;
        let d = &mut ctx.accounts.desk;
        require!((index as usize) < MAX_MARKETS && index <= d.market_count && feed != Pubkey::default(), ClashyError::BadCoin);
        if index == d.market_count {
            d.markets[index as usize] = feed;
            d.vol_bps[index as usize] = vol_bps;
            d.market_count += 1;
            Ok(())
        } else if d.markets[index as usize] == feed {
            d.vol_bps[index as usize] = vol_bps;
            Ok(())
        } else {
            queue_change(&mut ctx.accounts.guard, change_kind::MARKET_FEED, index, feed, vol_bps as u64, [0; 8], 0, now)
        }
    }

    /// Solana, admin: takes free USDC out of the house vault (to any USDC account). Safe while trades are open: each
    /// open trade's stake and the house's cover for it sit in that trade's own vault, never in the house vault.
    pub fn withdraw_house(ctx: Context<WithdrawHouse>, amount: u64) -> Result<()> {
        require!(amount > 0 && amount <= ctx.accounts.house.amount, ClashyError::HouseShort);
        let bump = ctx.accounts.config.auth_bump;
        pay_out(&ctx.accounts.token_program.to_account_info(), &ctx.accounts.house.to_account_info(), &ctx.accounts.to.to_account_info(), &ctx.accounts.auth.to_account_info(), bump, amount)
    }

    /// Solana, the player: opens a game round's position. The stake goes into the trade's vault and the house locks
    /// the maximum win next to it.
    #[allow(clippy::too_many_arguments)]
    pub fn open_trade(ctx: Context<OpenTrade>, nonce: u64, game: u16, kind: u8, market: u8, trade_side: u8, lev: u16, offset_bps: i32, band_bps: u32, len_secs: u32, stake: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(stake >= MIN_STAKE, ClashyError::StakeTooLow);
        require!((MIN_TRADE_SECS..=MAX_TRADE_SECS).contains(&len_secs), ClashyError::BadLength);
        let desk = &ctx.accounts.desk;
        require!(market < desk.market_count, ClashyError::BadCoin);
        require!(trade_side == side::LONG || trade_side == side::SHORT, ClashyError::BadTrade);
        let (cover, mult_bps) = match kind {
            trade_kind::PERP => {
                require!((1..=MAX_LEVERAGE).contains(&lev), ClashyError::BadTrade);
                (stake, 0u32)
            }
            trade_kind::ABOVE | trade_kind::INSIDE => {
                require!(kind == trade_kind::ABOVE || band_bps > 0, ClashyError::BadTrade);
                let vol = desk.vol_bps[market as usize];
                require!(vol > 0, ClashyError::NoVol);
                let sigma = math::sigma_bps(vol, len_secs);
                let p = math::win_ppm(kind, trade_side == side::LONG, offset_bps, band_bps, sigma).ok_or(ClashyError::BadOdds)?;
                let m = math::prediction_mult_bps(p, desk.edge_bps, desk.max_mult_bps).ok_or(ClashyError::BadOdds)?;
                ((stake as u128 * (m as u128 - BPS as u128) / BPS as u128) as u64, m)
            }
            _ => return err!(ClashyError::BadTrade),
        };
        let house = token_amount(&ctx.accounts.house.to_account_info())?;
        require!(house >= cover, ClashyError::HouseShort);
        // audit M-2: one trade's maximum win is at most MAX_COVER_BPS of the house, so mispriced tails can't empty it
        require!((cover as u128) * BPS as u128 <= (house as u128) * MAX_COVER_BPS as u128, ClashyError::ExposureCap);
        check_stake(&mut ctx.accounts.profile, stake, now)?;
        let tp = ctx.accounts.token_program.to_account_info();
        pay_in(&tp, &ctx.accounts.player_usdc.to_account_info(), &ctx.accounts.vault.to_account_info(), &ctx.accounts.player.to_account_info(), stake)?;
        pay_out(&tp, &ctx.accounts.house.to_account_info(), &ctx.accounts.vault.to_account_info(), &ctx.accounts.auth.to_account_info(), ctx.accounts.config.auth_bump, cover)?;
        let desk = &mut ctx.accounts.desk;
        desk.cover_locked += cover;
        desk.open_trades += 1;
        desk.trades += 1;
        let t = &mut ctx.accounts.trade;
        t.player = ctx.accounts.player.key();
        t.nonce = nonce;
        t.game = game;
        t.kind = kind;
        t.market = market;
        t.side = trade_side;
        t.lev = if kind == trade_kind::PERP { lev } else { 1 };
        t.offset_bps = offset_bps;
        t.band_bps = band_bps;
        t.stake = stake;
        t.cover = cover;
        t.mult_bps = mult_bps;
        t.len_secs = len_secs;
        t.status = trade_status::OPEN;
        t.opened_at = now;
        t.bump = ctx.bumps.trade;
        t.vault_bump = ctx.bumps.vault;
        t.rent_payer = ctx.accounts.payer.key();
        Ok(())
    }

    /// Solana, anyone: hands an open trade to the rollup validator.
    pub fn delegate_trade(ctx: Context<DelegateTrade>, player: Pubkey, nonce: u64) -> Result<()> {
        {
            let info = &ctx.accounts.trade;
            require_keys_eq!(*info.owner, crate::ID, ClashyError::WrongStatus);
            let t = GameTrade::try_deserialize(&mut &info.try_borrow_data()?[..])?;
            require!(t.status == trade_status::OPEN, ClashyError::WrongStatus);
        }
        let validator = ctx.accounts.config.er_validator;
        require!(validator != Pubkey::default(), ClashyError::NoValidator);
        ctx.accounts.delegate_trade(
            &ctx.accounts.payer,
            &[GTRADE_SEED, player.as_ref(), &nonce.to_le_bytes()],
            DelegateConfig { validator: Some(validator), ..Default::default() },
        )?;
        Ok(())
    }

    /// Rollup, anyone: starts the trade and schedules a MagicBlock crank that runs tick_trade every second (audit C-1):
    /// ticks enforce knockouts on time and score the trade at the bell, so nobody chooses the exit moment. Round 3 (R3-6):
    /// the start no longer reads a price. The entry is the first price a scheduled tick reads that was published at least
    /// ENTRY_DELAY_SECS after this request (a prediction's strikes are fixed then, relative to it), so starting at a
    /// moment of your choosing buys nothing; with no such price within ENTRY_WINDOW_SECS the trade is voided in full.
    pub fn start_trade(ctx: Context<RunTrade>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let feed = ctx.accounts.desk.markets[ctx.accounts.trade.market as usize];
        require_keys_eq!(ctx.accounts.price.key(), feed, ClashyError::FeedMismatch);
        let t = &mut ctx.accounts.trade;
        require!(t.status == trade_status::OPEN, ClashyError::WrongStatus);
        check_no_change(&ctx.accounts.guard, Reach::Market(t.market), now + ENTRY_WINDOW_SECS + t.len_secs as i64 + BELL_WINDOW_SECS + VOID_GRACE_SECS + SETTLE_SLACK_SECS)?;
        t.entry_price = 0;
        t.exit_price = 0;
        t.strike_lo = 0;
        t.strike_hi = 0;
        t.start_ts = now;
        t.status = trade_status::LIVE;
        let iterations = (ENTRY_WINDOW_SECS + t.len_secs as i64 + BELL_WINDOW_SECS + 2) * 1000 / TICK_MILLIS;
        let a = &ctx.accounts;
        let metas = vec![
            AccountMeta::new(a.keeper.key(), false),
            AccountMeta::new_readonly(a.config.key(), false),
            AccountMeta::new_readonly(a.desk.key(), false),
            AccountMeta::new(a.trade.key(), false),
            AccountMeta::new_readonly(a.price.key(), false),
            AccountMeta::new(a.magic_fee_vault.key(), false),
            // round 2 (N-3): tick_trade reads the instructions sysvar to check it runs as this scheduled task
            AccountMeta::new_readonly(a.instructions.key(), false),
            AccountMeta::new_readonly(a.magic_program.key(), false),
            AccountMeta::new(a.magic_context.key(), false),
        ];
        let infos = vec![
            a.keeper.to_account_info(), a.config.to_account_info(), a.desk.to_account_info(), a.trade.to_account_info(), a.price.to_account_info(),
            a.magic_fee_vault.to_account_info(), a.instructions.to_account_info(), a.magic_program.to_account_info(), a.magic_context.to_account_info(),
        ];
        schedule_task(&a.keeper, a.magic_program.to_account_info(), a.trade.key(), metas, infos, crate::instruction::TickTrade {}, iterations)
    }

    /// Rollup, the backup crank only (round 3: knockouts happen at the scheduled ticks' prices, never at a moment a
    /// third party picks): knocks out a perp whose live price is at -100%. It never scores a trade at the bell: that is
    /// the crank's tick, at the bell (audit C-1). Otherwise, or while the trade waits for its entry, it does nothing.
    pub fn check_trade(ctx: Context<CheckTrade>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let feed = ctx.accounts.desk.markets[ctx.accounts.trade.market as usize];
        let price = price::read_raw(&ctx.accounts.price.to_account_info(), &feed, now, MAX_TRADE_PRICE_AGE)?;
        let key = ctx.accounts.trade.key();
        let edge = ctx.accounts.desk.edge_bps;
        {
            let t = &mut ctx.accounts.trade;
            require!(t.status == trade_status::LIVE, ClashyError::WrongStatus);
            if t.entry_price == 0 || !(perp_knocked_out(t, price) && now <= t.start_ts + t.len_secs as i64 + BELL_WINDOW_SECS) {
                return Ok(());
            }
            finish_trade(t, key, price, now, edge);
        }
        let action = settle_trade_action(&ctx.accounts.trade, key, &ctx.accounts.config, ctx.accounts.payer.to_account_info());
        ctx.accounts.trade.exit(&crate::ID)?;
        MagicIntentBundleBuilder::new(
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[ctx.accounts.trade.to_account_info()])
        .add_post_undelegate_actions([action])
        .build_and_invoke()?;
        Ok(())
    }

    /// Rollup, run every second by the MagicBlock crank start_trade scheduled, and only by it (round 2, N-3): the rollup
    /// instructions sysvar must show this instruction running as the keeper's scheduled task for this trade (see
    /// scheduled_by_keeper); a player's own tick_trade at a moment they chose is refused. It acts only as trade_tick_outcome says: a knockout, the bell (at a price published
    /// at or after the bell), or a void when no tick could price the bell within BELL_WINDOW_SECS. A finished trade goes
    /// home signed by the keeper with the settle Magic Action.
    pub fn tick_trade(ctx: Context<TickTrade>) -> Result<()> {
        let height = anchor_lang::solana_program::instruction::get_stack_height();
        require!(
            scheduled_by_keeper(&ctx.accounts.instructions.to_account_info(), &ctx.accounts.keeper.key(), &ctx.accounts.trade.key(), height)?,
            ClashyError::NotScheduler
        );
        let now = Clock::get()?.unix_timestamp;
        if ctx.accounts.trade.status != trade_status::LIVE {
            return Ok(());
        }
        let key = ctx.accounts.trade.key();
        let feed = ctx.accounts.desk.markets[ctx.accounts.trade.market as usize];
        let price = price::read_raw_at(&ctx.accounts.price.to_account_info(), &feed, now, MAX_TRADE_PRICE_AGE).ok();
        let edge = ctx.accounts.desk.edge_bps;
        ctx.accounts.keeper.ticks += 1;
        {
            let t = &mut ctx.accounts.trade;
            if t.entry_price == 0 {
                // round 3 (R3-6): the entry comes from a scheduled tick, at a price published after the start request
                match entry_outcome(t.start_ts, price, now) {
                    Entry::Enter(p) => {
                        enter_trade(t, p, now);
                        return Ok(());
                    }
                    Entry::Void => void_trade_now(t, key, now),
                    Entry::Wait => return Ok(()),
                }
            } else {
                match (trade_tick_outcome(t, price, now), price) {
                    (TickOutcome::KnockOut | TickOutcome::Bell, Some((p, _))) => finish_trade(t, key, p, now, edge),
                    (TickOutcome::Void, _) => void_trade_now(t, key, now),
                    _ => {
                        if let Some((p, _)) = price {
                            t.exit_price = p; // the latest tick's price, for the live chart
                        }
                        return Ok(());
                    }
                }
            }
        }
        ctx.accounts.keeper.finished += 1;
        let keeper = ctx.accounts.keeper.to_account_info();
        let action = settle_trade_action(&ctx.accounts.trade, key, &ctx.accounts.config, keeper.clone());
        ctx.accounts.trade.exit(&crate::ID)?;
        ctx.accounts.keeper.exit(&crate::ID)?;
        cancel_ticks(&ctx.accounts.keeper, ctx.accounts.magic_context.to_account_info(), ctx.accounts.magic_program.to_account_info(), &key)?;
        MagicIntentBundleBuilder::new(keeper, ctx.accounts.magic_context.to_account_info(), ctx.accounts.magic_program.to_account_info())
            .magic_fee_vault(ctx.accounts.magic_fee_vault.to_account_info())
            .commit_and_undelegate(&[ctx.accounts.trade.to_account_info()])
            .add_post_undelegate_actions([action])
            .build_and_invoke_signed(&[&[KEEPER_SEED, &[ctx.accounts.keeper.bump]]])?;
        Ok(())
    }

    /// Rollup, anyone: a trade nobody finished (VOID_GRACE_SECS past its bell), or one that never started
    /// (TRADE_SETUP_SECS after it opened), is voided: the stake comes back in full and the house gets its cover back.
    pub fn void_trade(ctx: Context<VoidTrade>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let key = ctx.accounts.trade.key();
        {
            let t = &mut ctx.accounts.trade;
            // past the bell window no tick can score it any more (audit C-1), so a refund is the only outcome left
            let stuck_live = t.status == trade_status::LIVE && now > t.start_ts + t.len_secs as i64 + BELL_WINDOW_SECS + 5;
            let never_started = t.status == trade_status::OPEN && now > t.opened_at + TRADE_SETUP_SECS;
            require!(stuck_live || never_started, ClashyError::NotExpired);
            void_trade_now(t, key, now);
        }
        let action = settle_trade_action(&ctx.accounts.trade, key, &ctx.accounts.config, ctx.accounts.payer.to_account_info());
        ctx.accounts.trade.exit(&crate::ID)?;
        MagicIntentBundleBuilder::new(
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[ctx.accounts.trade.to_account_info()])
        .add_post_undelegate_actions([action])
        .build_and_invoke()?;
        Ok(())
    }

    /// Solana, anyone (normally the Magic Action): pays a finished trade. The player gets the payout, the fee goes to
    /// the treasury and the rest of the vault (the unused cover, or the lost stake) goes to the house.
    pub fn settle_trade(ctx: Context<SettleTrade>) -> Result<()> {
        let t = &ctx.accounts.trade;
        require!(t.status == trade_status::FINISHED, ClashyError::WrongStatus);
        let key = t.key();
        let bump = ctx.accounts.config.auth_bump;
        let (tp, vault, auth) = (ctx.accounts.token_program.to_account_info(), ctx.accounts.vault.to_account_info(), ctx.accounts.auth.to_account_info());
        let held = token_amount(&vault)?;
        let payout = t.payout.min(held);
        let fee = t.fee.min(held - payout);
        let to_house = held - payout - fee;
        pay_out(&tp, &vault, &ctx.accounts.player_usdc.to_account_info(), &auth, bump, payout)?;
        pay_out(&tp, &vault, &ctx.accounts.treasury.to_account_info(), &auth, bump, fee)?;
        pay_out(&tp, &vault, &ctx.accounts.house.to_account_info(), &auth, bump, to_house)?;
        close_vault(&tp, &vault, &ctx.accounts.rent_payer.to_account_info(), &auth, bump)?;
        let (player, cover) = (t.player, t.cover);
        let desk = &mut ctx.accounts.desk;
        desk.cover_locked = desk.cover_locked.saturating_sub(cover);
        desk.open_trades = desk.open_trades.saturating_sub(1);
        ctx.accounts.trade.status = trade_status::SETTLED;
        emit!(TradeSettled { trade: key, player, payout, fee, to_house });
        Ok(())
    }

    /// Solana, anyone: a trade that was opened but never delegated is cancelled after TRADE_SETUP_SECS; the stake goes
    /// back to the player and the cover to the house.
    pub fn cancel_trade(ctx: Context<CancelTrade>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let t = &ctx.accounts.trade;
        require!(t.status == trade_status::OPEN && now > t.opened_at + TRADE_SETUP_SECS, ClashyError::NotExpired);
        let bump = ctx.accounts.config.auth_bump;
        let (tp, vault, auth) = (ctx.accounts.token_program.to_account_info(), ctx.accounts.vault.to_account_info(), ctx.accounts.auth.to_account_info());
        let (stake, cover) = (t.stake, t.cover);
        pay_out(&tp, &vault, &ctx.accounts.player_usdc.to_account_info(), &auth, bump, stake)?;
        let rest = token_amount(&vault)?;
        pay_out(&tp, &vault, &ctx.accounts.house.to_account_info(), &auth, bump, rest)?;
        close_vault(&tp, &vault, &ctx.accounts.rent_payer.to_account_info(), &auth, bump)?;
        let desk = &mut ctx.accounts.desk;
        desk.cover_locked = desk.cover_locked.saturating_sub(cover);
        desk.open_trades = desk.open_trades.saturating_sub(1);
        ctx.accounts.trade.status = trade_status::CANCELLED;
        Ok(())
    }

    /// Solana, anyone (the crank sweeps them): closes a settled or cancelled trade TRADE_KEEP_SECS after it ended; its
    /// rent goes back to whoever paid it (audit H-2 / L-4).
    pub fn close_trade(ctx: Context<CloseTrade>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let t = &ctx.accounts.trade;
        require!(t.status == trade_status::SETTLED || t.status == trade_status::CANCELLED, ClashyError::WrongStatus);
        require!(now > t.end_ts.max(t.opened_at) + TRADE_KEEP_SECS, ClashyError::NotExpired);
        Ok(())
    }

    // ------------------------------------------------------------------ clans

    pub fn create_clan(ctx: Context<CreateClan>, name: String, crest: u8) -> Result<()> {
        let bytes = name.as_bytes();
        require!(!bytes.is_empty() && bytes.len() <= CLAN_NAME_LEN, ClashyError::BadName);
        let mut fixed = [0u8; CLAN_NAME_LEN];
        fixed[..bytes.len()].copy_from_slice(bytes);
        let clan_key = ctx.accounts.clan.key();
        let c = &mut ctx.accounts.clan;
        c.name = fixed;
        c.captain = ctx.accounts.founder.key();
        c.crest = crest;
        c.members = 1;
        c.chest = 0;
        c.shares = 0;
        c.score_pnl = 0;
        c.proposals = 0;
        c.positions_open = 0;
        c.open_votes = 0;
        c.war = Pubkey::default();
        c.bump = ctx.bumps.clan;
        c.chest_bump = ctx.bumps.chest;
        let m = &mut ctx.accounts.member;
        m.clan = clan_key;
        m.wallet = ctx.accounts.founder.key();
        m.deposit = 0;
        m.shares = 0;
        m.joined_at = Clock::get()?.unix_timestamp;
        m.bump = ctx.bumps.member;
        m.rent_payer = ctx.accounts.payer.key();
        // a player can be in any number of squads (each membership is its own Member account); the first one is their main squad
        if ctx.accounts.player.clan == Pubkey::default() {
            ctx.accounts.player.clan = clan_key;
        }
        Ok(())
    }

    pub fn join_clan(ctx: Context<JoinClan>) -> Result<()> {
        let clan_key = ctx.accounts.clan.key();
        let m = &mut ctx.accounts.member;
        m.clan = clan_key;
        m.wallet = ctx.accounts.wallet.key();
        m.deposit = 0;
        m.shares = 0;
        m.joined_at = Clock::get()?.unix_timestamp;
        m.bump = ctx.bumps.member;
        m.rent_payer = ctx.accounts.payer.key();
        ctx.accounts.clan.members += 1;
        // a player can be in any number of squads (each membership is its own Member account); the first one is their main squad
        if ctx.accounts.player.clan == Pubkey::default() {
            ctx.accounts.player.clan = clan_key;
        }
        Ok(())
    }

    /// Leaves the clan. Withdraw your deposit first; the captain leaves last.
    pub fn leave_clan(ctx: Context<LeaveClan>) -> Result<()> {
        require!(ctx.accounts.member.shares == 0, ClashyError::ChestTooLow);
        let c = &mut ctx.accounts.clan;
        if ctx.accounts.wallet.key() == c.captain {
            require!(c.members == 1, ClashyError::NotCaptain);
        }
        c.members -= 1;
        if ctx.accounts.player.clan == c.key() {
            ctx.accounts.player.clan = Pubkey::default();
        }
        Ok(())
    }

    pub fn deposit_chest(ctx: Context<ChestMove>, amount: u64) -> Result<()> {
        require!(amount > 0, ClashyError::StakeTooLow);
        // round 3 (R3-1): a war holds only what members enlisted (their tickets), never the chest, so deposits and
        // withdrawals stay open through a war and the share price is never touched by it
        let minted = math::shares_for_deposit(amount, ctx.accounts.clan.chest, ctx.accounts.clan.shares).ok_or(ClashyError::ChestTooLow)?;
        require!(minted > 0, ClashyError::StakeTooLow);
        pay_in(&ctx.accounts.token_program.to_account_info(), &ctx.accounts.wallet_usdc.to_account_info(), &ctx.accounts.chest.to_account_info(), &ctx.accounts.wallet.to_account_info(), amount)?;
        let m = &mut ctx.accounts.member;
        m.deposit += amount;
        m.shares += minted;
        let c = &mut ctx.accounts.clan;
        c.chest += amount;
        c.shares += minted;
        Ok(())
    }

    /// Redeems `shares` of your chest shares for their pro-rata part of the chest. Blocked only for a member whose own
    /// vote is still open (audit H-1: an open proposal no longer freezes anyone else's withdrawals). Round 3 (R3-1): a war
    /// never locks the chest; only members' enlisted tickets are at stake.
    pub fn withdraw_chest(ctx: Context<ChestMove>, shares: u64) -> Result<()> {
        let c = &ctx.accounts.clan;
        require!(Clock::get()?.unix_timestamp > vote_locked_until(&ctx.accounts.vote_lock.to_account_info())?, ClashyError::SharesLocked);
        let held = ctx.accounts.member.shares;
        require!(shares > 0 && shares <= held, ClashyError::NotEnoughShares);
        // the last redeemer takes everything left in the chest, so a stray transfer cannot strand it
        let payout = if shares == c.shares { token_amount(&ctx.accounts.chest.to_account_info())? } else { math::payout_for_shares(shares, c.chest, c.shares) };
        require!(payout > 0, ClashyError::ChestTooLow);
        pay_out(&ctx.accounts.token_program.to_account_info(), &ctx.accounts.chest.to_account_info(), &ctx.accounts.wallet_usdc.to_account_info(), &ctx.accounts.auth.to_account_info(), ctx.accounts.config.auth_bump, payout)?;
        let m = &mut ctx.accounts.member;
        m.deposit -= (m.deposit as u128 * shares as u128 / held as u128) as u64;
        m.shares -= shares;
        let c = &mut ctx.accounts.clan;
        c.chest = c.chest.saturating_sub(payout);
        c.shares -= shares;
        if c.shares == 0 {
            c.chest = 0;
        }
        Ok(())
    }

    /// Group trading: a member proposes a trade on the chest.
    ///
    /// Round 4 (R4-1/R4-2): while the squad is in a live war, every trade it opens is a **war trade**: only a member
    /// enlisted on the squad's side may propose one, it is voted by war-ticket weight (not chest shares), and its voting
    /// window ends before the war does. Pass the war ([WAR_SEED…], at `clan.war`) and your ticket
    /// ([WAR_TICKET_SEED, war, wallet]) after the listed accounts.
    pub fn propose(ctx: Context<Propose>, coin: u8, dir: u8, lev: u16, size_bps: u16, vote_secs: i64) -> Result<()> {
        coin_feed(&ctx.accounts.config, coin)?;
        require!(dir == side::LONG || dir == side::SHORT, ClashyError::BadSide);
        require!((1..=MAX_CLAN_LEV).contains(&lev), ClashyError::BadLeverage);
        require!(size_bps >= 100 && size_bps as i64 <= BPS, ClashyError::BadSize);
        require!((MIN_VOTE_SECS..=MAX_VOTE_SECS).contains(&vote_secs), ClashyError::BadVoteWindow);
        let now = Clock::get()?.unix_timestamp;
        let (clan_key, clan_war, wallet) = (ctx.accounts.clan.key(), ctx.accounts.clan.war, ctx.accounts.wallet.key());
        // round 5 (R5-4): a declared war sets clan.war too; until it is accepted the squad's proposals are chest votes
        let war: Option<War> = if clan_war != Pubkey::default() { Some(read_listed(ctx.remaining_accounts, 0, &clan_war, ClashyError::WarLocked)?) } else { None };
        let status = if let Some(w) = war.as_ref().filter(|w| w.status == war_status::LIVE) {
            war_seat(w, &clan_war, ctx.remaining_accounts, 1, &clan_key, &wallet, now)?;
            // its vote (and so its execution) ends before war trades stop (round 5, R5-1: the war's last call)
            require!(now + vote_secs <= war_trades_close(w), ClashyError::WarLastCall);
            proposal_status::WAR_OPEN
        } else {
            // audit (medium): a member with nothing in the chest can't keep it locked with an endless proposal
            require!(ctx.accounts.member.shares > 0, ClashyError::NoShares);
            // audit H-1: and proposing takes at least 1% of the chest's shares, unless you are the captain
            let is_captain = wallet == ctx.accounts.clan.captain;
            require!(
                is_captain || (ctx.accounts.member.shares as u128) * BPS as u128 >= (ctx.accounts.clan.shares as u128) * MIN_PROPOSE_BPS as u128,
                ClashyError::StakeTooSmall
            );
            proposal_status::OPEN
        };
        let clan = &mut ctx.accounts.clan;
        let id = clan.proposals;
        clan.proposals += 1;
        let p = &mut ctx.accounts.proposal;
        p.clan = clan.key();
        p.id = id;
        p.proposer = ctx.accounts.wallet.key();
        p.coin = coin;
        p.side = dir;
        p.lev = lev;
        p.size_bps = size_bps;
        p.yes = 0;
        p.no = 0;
        p.deadline = now + vote_secs;
        p.status = status;
        p.bump = ctx.bumps.proposal;
        p.rent_payer = ctx.accounts.payer.key();
        ctx.accounts.clan.open_votes += 1;
        Ok(())
    }

    /// Votes are weighted by the member's chest shares; one vote per member per proposal. Voting locks the voter's own
    /// shares until the proposal's deadline (no vote can be cast after it), so one deposit can't vote twice.
    ///
    /// Round 4 (R4-1/R4-2): a war trade (WAR_OPEN) is voted by members enlisted on the squad's side, weighted by their
    /// war ticket (tickets can't move during a live war, so nothing is locked). Pass the war and your ticket after the
    /// listed accounts, as for `propose`.
    pub fn vote(ctx: Context<CastVote>, yes: bool) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let (clan_key, clan_war, wallet, payer) = (ctx.accounts.clan.key(), ctx.accounts.clan.war, ctx.accounts.wallet.key(), ctx.accounts.payer.key());
        let (status, deadline) = (ctx.accounts.proposal.status, ctx.accounts.proposal.deadline);
        let war_vote = status == proposal_status::WAR_OPEN;
        // round 5 (R5-1): a war vote also passes the war's pool, so the vote that gives the trade its ticket majority
        // starts its execution clock (WAR_EXECUTE_SECS)
        let mut side_enlisted = 0;
        let weight = if war_vote {
            require!(clan_war != Pubkey::default(), ClashyError::WarLocked);
            let w: War = read_listed(ctx.remaining_accounts, 0, &clan_war, ClashyError::WarLocked)?;
            let (side, weight) = war_seat(&w, &clan_war, ctx.remaining_accounts, 1, &clan_key, &wallet, now)?;
            let pool_key = Pubkey::find_program_address(&[WAR_POOL_SEED, clan_war.as_ref()], &crate::ID).0;
            let pool: WarPool = read_listed(ctx.remaining_accounts, 2, &pool_key, ClashyError::NoQuorum)?;
            side_enlisted = pool.enlisted[side];
            weight
        } else {
            require!(status == proposal_status::OPEN, ClashyError::WrongStatus);
            ctx.accounts.member.shares
        };
        require!(weight > 0, ClashyError::NoWeight);
        {
            let l = &mut ctx.accounts.vote_lock;
            if l.wallet == Pubkey::default() {
                l.clan = clan_key;
                l.wallet = wallet;
                l.bump = ctx.bumps.vote_lock;
                l.rent_payer = payer;
            }
            if !war_vote {
                l.locked_until = l.locked_until.max(deadline);
            }
        }
        let p = &mut ctx.accounts.proposal;
        require!(now <= p.deadline, ClashyError::VotingClosed);
        if yes {
            let had = war_quorum(p.yes, side_enlisted);
            p.yes += weight;
            // round 5 (R5-1): a war trade that has just reached its majority must be executed promptly or it lapses, so
            // a side can't keep an approved long and an approved short and fire whichever suits it later
            if war_vote && !had && war_quorum(p.yes, side_enlisted) {
                p.deadline = p.deadline.min(now + WAR_EXECUTE_SECS);
            }
        } else {
            p.no += weight;
        }
        let v = &mut ctx.accounts.vote;
        v.proposal = p.key();
        v.voter = ctx.accounts.wallet.key();
        v.yes = yes;
        v.weight = weight;
        v.bump = ctx.bumps.vote;
        v.rent_payer = payer;
        Ok(())
    }

    /// Captain executes a passed proposal at the oracle price: opens a scored clan position.
    /// Passed = more yes than no, and either the window closed or yes holds over half of all shares.
    ///
    /// Round 4 (R4-1/R4-2): while the squad is in a live war only its war trades open positions. A war trade is executed
    /// by any member enlisted on the squad's side (not the captain as such), before its deadline, and only once yes votes
    /// hold over half of all the tickets on that side. Pass your ticket and the war's pool ([WAR_POOL_SEED, war]) after
    /// the listed accounts.
    /// Round 5 (R5-1/R5-2/R5-3): then pass every open position of the squad (it has `positions_open` of them, all opened
    /// in this war) and, when two or more members are enlisted on the side, two of the proposal's yes votes from two
    /// different members. A war trade opens with no entry price: the crank sets it from a base price published after
    /// this execution (mark_war_entries), so nobody enters at a price they have already seen. No war trade in the war's
    /// last call (`war_trades_close`), at most WAR_MAX_POSITIONS a side, one direction per coin, and at most one
    /// full-size trade at the top leverage in total.
    pub fn execute_proposal(ctx: Context<ExecuteProposal>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let (clan_key, clan_war, captain, chest, shares, open) =
            (ctx.accounts.clan.key(), ctx.accounts.clan.war, ctx.accounts.clan.captain, ctx.accounts.clan.chest, ctx.accounts.clan.shares, ctx.accounts.clan.positions_open);
        let signer = ctx.accounts.captain.key();
        let war_ref = ctx.accounts.war.as_ref();
        let live = live_war(&clan_war, war_ref.map(|a| &**a), war_ref.map(|a| a.key()))?;
        let p = &ctx.accounts.proposal;
        let (base, war_trade) = if let Some(w) = live {
            // a proposal voted by chest shares never opens a position in a war
            require!(p.status == proposal_status::WAR_OPEN, ClashyError::WarTradeOnly);
            require!(now <= p.deadline, ClashyError::VotingClosed);
            let (side, _) = war_seat(w, &clan_war, ctx.remaining_accounts, 0, &clan_key, &signer, now)?;
            require!(now < war_trades_close(w), ClashyError::WarLastCall);
            let pool_key = Pubkey::find_program_address(&[WAR_POOL_SEED, clan_war.as_ref()], &crate::ID).0;
            let pool: WarPool = read_listed(ctx.remaining_accounts, 1, &pool_key, ClashyError::NoQuorum)?;
            require!(war_quorum(p.yes, pool.enlisted[side]), ClashyError::NoQuorum);
            // round 3 (R3-1): war trades are sized on the squad's capital at the start of the war, so deposits or
            // withdrawals during it can't change the war's leverage
            let capital = if side == 0 { w.chest_a } else { w.chest_b };
            let notional = (capital as u128 * p.size_bps as u128 / BPS as u128) as u64;
            let listed = ctx.remaining_accounts.get(2..2 + open as usize).ok_or(ClashyError::WarPositionsList)?;
            war_book_ok(listed, &clan_key, open, p.coin, p.side, notional as u128 * p.lev as u128, capital)?;
            if pool.tickets[side] >= 2 {
                two_yes_voters(&ctx.remaining_accounts[2 + open as usize..], &p.key())?;
            }
            (capital, true)
        } else {
            require_keys_eq!(signer, captain, ClashyError::NotCaptain);
            require!(p.status == proposal_status::OPEN, ClashyError::WrongStatus);
            require!(p.yes > p.no, ClashyError::NotPassed);
            // votes are in shares: early execution needs yes from over half of all shares
            require!(now > p.deadline || (p.yes as u128) * 2 > shares as u128, ClashyError::VotingOpen);
            (chest, false)
        };
        // a war trade's entry comes later, from a price published after now (round 5, R5-1); a chest trade enters now
        // (round 6, R6-1: but its coin's feed must be alive now, so nobody opens a trade the crank may never be able to price)
        let live_price = solana_price(&ctx.accounts.config, p.coin, &ctx.accounts.price.to_account_info(), now)?;
        let price = if war_trade { 0 } else { live_price };
        let notional = (base as u128 * p.size_bps as u128 / BPS as u128) as u64;
        require!(notional > 0, ClashyError::ChestTooLow);
        let pos = &mut ctx.accounts.position;
        pos.clan = ctx.accounts.clan.key();
        pos.proposal = p.id;
        pos.coin = p.coin;
        pos.side = p.side;
        pos.lev = p.lev;
        pos.notional = notional;
        pos.entry_price = price;
        pos.opened_at = now;
        pos.open = true;
        pos.bump = ctx.bumps.position;
        pos.rent_payer = ctx.accounts.payer.key();
        ctx.accounts.proposal.status = proposal_status::EXECUTED;
        ctx.accounts.clan.positions_open += 1;
        ctx.accounts.clan.open_votes = ctx.accounts.clan.open_votes.saturating_sub(1);
        if war_trade {
            emit!(WarTradeOpened { war: clan_war, clan: clan_key, position: ctx.accounts.position.key(), opened_at: now });
        }
        Ok(())
    }

    /// Anyone can close a proposal that failed once its window is over.
    pub fn reject_proposal(ctx: Context<RejectProposal>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let p = &mut ctx.accounts.proposal;
        if p.status == proposal_status::WAR_OPEN {
            // round 4: a war trade executes only until its deadline (at most the war's end), so after it, it is over
            require!(now > p.deadline, ClashyError::VotingOpen);
        } else {
            require!(p.status == proposal_status::OPEN, ClashyError::WrongStatus);
            // a failed vote once its window closes, or any vote the captain left unexecuted past the grace period
            require!((now > p.deadline && p.yes <= p.no) || now > p.deadline + EXECUTE_GRACE_SECS, ClashyError::VotingOpen);
        }
        p.status = proposal_status::REJECTED;
        ctx.accounts.clan.open_votes = ctx.accounts.clan.open_votes.saturating_sub(1);
        Ok(())
    }

    /// The proposer or the captain withdraws an open proposal (audit H-1). Round 4 (R4-2): a war trade belongs to the
    /// side's tickets, so only its proposer can withdraw it, never the captain.
    pub fn cancel_proposal(ctx: Context<CancelProposal>) -> Result<()> {
        let me = ctx.accounts.signer.key();
        let p = &mut ctx.accounts.proposal;
        require!(p.status == proposal_status::OPEN || p.status == proposal_status::WAR_OPEN, ClashyError::WrongStatus);
        require!(me == p.proposer || (p.status == proposal_status::OPEN && me == ctx.accounts.clan.captain), ClashyError::NotProposer);
        p.status = proposal_status::REJECTED;
        ctx.accounts.clan.open_votes = ctx.accounts.clan.open_votes.saturating_sub(1);
        Ok(())
    }

    /// The captain hands the role to another member (audit M-3: a captain could never leave or hand over). The new
    /// captain's tenure starts now (round 2, N-1): no war for them until it has run. Round 4 (R4-1): never during a war.
    /// Round 5 (R5-4): nor while the squad's own declaration is pending (clan.war is set from declare_war on).
    pub fn transfer_captain(ctx: Context<SetCaptain>) -> Result<()> {
        require_keys_eq!(ctx.accounts.signer.key(), ctx.accounts.clan.captain, ClashyError::NotCaptain);
        require!(ctx.accounts.clan.war == Pubkey::default(), ClashyError::CaptaincyFrozen);
        let (clan, who, payer, now) = (ctx.accounts.clan.key(), ctx.accounts.new_captain.wallet, ctx.accounts.payer.key(), Clock::get()?.unix_timestamp);
        record_captain(&mut ctx.accounts.term, clan, who, now, ctx.bumps.term, payer);
        ctx.accounts.clan.captain = who;
        Ok(())
    }

    /// A member holding over half of the chest's shares takes the captaincy (a vanished captain can't strand a squad).
    /// Round 2 (N-1): the claim is recorded, and the new captain can't declare or accept a war until their tenure has run,
    /// so a same-transaction deposit buys a title with no power over the chest; members see it and can withdraw.
    /// Round 4 (R4-1): never while the squad is in a war (the judge's PoC-E bought the captaincy mid-war). A captain has
    /// no say over war trades anyway; the freeze keeps the squad's leadership what its members saw when they enlisted.
    /// Round 5 (R5-4): frozen from the declaration, not only from the acceptance: the judge's PoC-G bought the emptied
    /// chest (members' shares had gone into tickets) for 1 USDC during the notice, took the captaincy and cancelled the war.
    pub fn claim_captain(ctx: Context<SetCaptain>) -> Result<()> {
        require_keys_eq!(ctx.accounts.signer.key(), ctx.accounts.new_captain.wallet, ClashyError::NotSquadMember);
        require!(ctx.accounts.clan.war == Pubkey::default(), ClashyError::CaptaincyFrozen);
        require!((ctx.accounts.new_captain.shares as u128) * 2 > ctx.accounts.clan.shares as u128, ClashyError::NoMajority);
        let (clan, who, payer, now) = (ctx.accounts.clan.key(), ctx.accounts.new_captain.wallet, ctx.accounts.payer.key(), Clock::get()?.unix_timestamp);
        record_captain(&mut ctx.accounts.term, clan, who, now, ctx.bumps.term, payer);
        ctx.accounts.clan.captain = who;
        Ok(())
    }

    /// Captain closes a clan position at the oracle price; the P&L feeds the clan's score.
    ///
    /// Round 4 (R4-1, R4-3): a position opened in a war runs to the war's end. Nobody (not the captain, not anyone else)
    /// closes it during the war, so nobody picks the moment that decides the war. At the end the crank marks it at a
    /// base price published within WAR_BELL_PRICE_SECS after the end (`war_bell_ok`); if that can't happen within
    /// VOID_GRACE_SECS the war is voided (void_war) and every ticket is refunded.
    pub fn close_position(ctx: Context<ClosePosition>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let pos = &ctx.accounts.position;
        require!(pos.open, ClashyError::WrongStatus);
        let clan_war = ctx.accounts.clan.war;
        // round 5 (R5-4): a squad with a declared (not yet accepted) war closes its chest positions as usual
        let declared = clan_war != Pubkey::default() && ctx.accounts.war.as_ref().is_some_and(|w| w.key() == clan_war && w.status == war_status::DECLARED);
        let price = if clan_war != Pubkey::default() && !declared {
            let w = ctx.accounts.war.as_ref().ok_or(ClashyError::WarBell)?;
            require_keys_eq!(w.key(), clan_war, ClashyError::WarBell);
            require!(w.status == war_status::LIVE && now >= w.end_ts, ClashyError::WarBell);
            require_keys_eq!(ctx.accounts.closer.key(), ctx.accounts.config.crank, ClashyError::NotCrank);
            coin_feed(&ctx.accounts.config, pos.coin)?;
            let expected = Pubkey::find_program_address(&[BASE_FEED_SEED, &[pos.coin]], &crate::ID).0;
            let (price, published) = price::read_price_at(&ctx.accounts.price.to_account_info(), &expected, now, VOID_GRACE_SECS)?;
            require!(war_bell_ok(w.end_ts, published, now), ClashyError::WarBell);
            price
        } else {
            require_keys_eq!(ctx.accounts.closer.key(), ctx.accounts.clan.captain, ClashyError::NotCaptain);
            solana_price(&ctx.accounts.config, pos.coin, &ctx.accounts.price.to_account_info(), now)?
        };
        // round 5 (R5-1): a war trade whose entry was never priced closes flat
        let pnl = if pos.entry_price == 0 { 0 } else { math::position_pnl(pos.notional, pos.entry_price, price, pos.side, pos.lev) };
        let pos = &mut ctx.accounts.position;
        pos.exit_price = price;
        pos.closed_at = now;
        pos.pnl = pnl;
        pos.open = false;
        let c = &mut ctx.accounts.clan;
        c.score_pnl = c.score_pnl.checked_add(pnl).ok_or(ClashyError::Overflow)?;
        c.positions_open -= 1;
        Ok(())
    }

    /// Round 5 (R5-1): the crank prices the entry of war trades still waiting for one, from each coin's base feed: a price
    /// published at least ENTRY_DELAY_SECS and at most WAR_ENTRY_PRICE_SECS after the trade's execution, before the war's
    /// end (`war_entry_ok`). Pass up to WAR_MARK_BATCH pairs [position, its coin's base feed] after the listed accounts.
    /// A position already priced or closed is skipped, so a retry is harmless. Round 6 (R6-4): so is one outside its window,
    /// so one bad pair no longer keeps the rest of the slice unpriced; a slice with nothing to price is refused. One the
    /// crank never prices closes flat at the bell.
    pub fn mark_war_entries(ctx: Context<MarkWarEntries>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let w = &ctx.accounts.war;
        require!(w.status == war_status::LIVE && now < w.end_ts, ClashyError::NoEntryPending);
        let pairs = ctx.remaining_accounts;
        require!(!pairs.is_empty() && pairs.len() % 2 == 0 && pairs.len() / 2 <= WAR_MARK_BATCH, ClashyError::WarPositionsList);
        let mut done = 0;
        for pair in pairs.chunks(2) {
            let (info, feed) = (&pair[0], &pair[1]);
            require_keys_eq!(*info.owner, crate::ID, ClashyError::WarPositionsList);
            let mut p = ClanPosition::try_deserialize(&mut &info.try_borrow_data()?[..]).map_err(|_| error!(ClashyError::WarPositionsList))?;
            require!((p.clan == w.clan_a || p.clan == w.clan_b) && p.opened_at >= w.start_ts, ClashyError::WarPositionsList);
            if !p.open || p.entry_price != 0 {
                done += 1;
                continue;
            }
            coin_feed(&ctx.accounts.config, p.coin)?;
            let expected = Pubkey::find_program_address(&[BASE_FEED_SEED, &[p.coin]], &crate::ID).0;
            let Ok((price, published)) = price::read_price_at(feed, &expected, now, WAR_ENTRY_PRICE_SECS) else { continue };
            if !war_entry_ok(p.opened_at, published, w.end_ts, now) {
                continue;
            }
            p.entry_price = price;
            p.try_serialize(&mut &mut info.try_borrow_mut_data()?[..])?;
            emit!(WarMarked { war: w.key(), position: info.key(), bell: false, price, published });
            done += 1;
        }
        require!(done > 0, ClashyError::NoEntryPending);
        Ok(())
    }

    /// Round 5 (R5-3): the crank marks a slice of a war's open positions at the bell (close_position for many at once): each
    /// at a base price published within WAR_BELL_PRICE_SECS after the end, within VOID_GRACE_SECS of it (`war_bell_ok`).
    /// Pass up to WAR_MARK_BATCH pairs [position, its coin's base feed]; a position already marked is skipped, so the crank
    /// sends slices until none is open and a retry is harmless. Round 4's crank put every position in one transaction,
    /// which stopped fitting at about 19 positions, and the side that was behind could then let the war void (PoC-T).
    /// Round 6 (R6-1): a position whose coin has no bell price is skipped too, so it can't keep the others unmarked; a slice
    /// with nothing to mark is refused. A position whose entry was never priced closes flat, with or without a price.
    pub fn mark_war_bell(ctx: Context<MarkWarBell>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let w = &ctx.accounts.war;
        require!(w.status == war_status::LIVE && now >= w.end_ts && !war_voidable(w.end_ts, now), ClashyError::WarBell);
        let end = w.end_ts;
        let done = close_war_positions(ctx.remaining_accounts, w, &mut ctx.accounts.clan_a, &mut ctx.accounts.clan_b, &ctx.accounts.config, now, |feed, expected| {
            price::read_price_at(feed, expected, now, VOID_GRACE_SECS).ok().filter(|(_, published)| war_bell_ok(end, *published, now))
        })?;
        require!(done > 0, ClashyError::WarBell);
        Ok(())
    }

    /// Round 6 (R6-1): anyone shows a war that is over one coin's base price published in the bell window (`war_bell_ok`).
    /// It proves the crank was up at the bell, so from here on the war is scored, never voided. Any configured coin does:
    /// before this, one position whose coin had no price at the bell voided the whole war, and the side that was behind
    /// could open such a position on purpose and turn its loss into a refund (the judge's PoC-V).
    pub fn ring_war_bell(ctx: Context<RingWarBell>, coin: u8) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let w = &mut ctx.accounts.war;
        require!(w.status == war_status::LIVE, ClashyError::WrongStatus);
        coin_feed(&ctx.accounts.config, coin)?;
        let expected = Pubkey::find_program_address(&[BASE_FEED_SEED, &[coin]], &crate::ID).0;
        let (_, published) = price::read_price_at(&ctx.accounts.base_feed.to_account_info(), &expected, now, VOID_GRACE_SECS)?;
        require!(war_bell_ok(w.end_ts, published, now), ClashyError::WarBell);
        w.winner = WAR_BELL_RUNG;
        Ok(())
    }

    /// Round 6 (R6-1): once the marking window is over, anyone closes the positions the crank couldn't mark, each at the
    /// last price its coin's base feed has (pairs as in mark_war_bell). So a coin whose feed died near the end keeps the
    /// profit or loss it last had: it can't erase its own side's loss, wipe out the other side's gain, or void the war. The
    /// crank calls this in the first seconds after the window, so a feed that came back is not a price anyone waited for.
    pub fn close_unmarked(ctx: Context<CloseUnmarked>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let w = &ctx.accounts.war;
        require!(w.status == war_status::LIVE && w.winner == WAR_BELL_RUNG && war_voidable(w.end_ts, now), ClashyError::WarNotOver);
        let done = close_war_positions(ctx.remaining_accounts, w, &mut ctx.accounts.clan_a, &mut ctx.accounts.clan_b, &ctx.accounts.config, now, |feed, expected| {
            price::read_price_at(feed, expected, now, i64::MAX).ok()
        })?;
        require!(done > 0, ClashyError::WarPositionsList);
        Ok(())
    }

    /// Round 5 (R3-9): the admin grows a squad record made before round 5 (a Proposal, Vote or ClanPosition without
    /// `rent_payer`) to the current layout, naming who paid its rent (the relay's sponsor paid for every record on devnet).
    /// The admin pays the extra rent. Records left unmigrated keep working nowhere (the program can't read them) and stay
    /// on chain; docs/AUDIT.md lists how many there were.
    pub fn migrate_record(ctx: Context<MigrateRecord>) -> Result<()> {
        let info = ctx.accounts.record.to_account_info();
        let len = info.data_len();
        let disc: [u8; 8] = info.try_borrow_data()?.get(..8).ok_or(ClashyError::NotMigratable)?.try_into().unwrap();
        let old = if disc == Proposal::DISCRIMINATOR[..] {
            OLD_PROPOSAL_LEN
        } else if disc == Vote::DISCRIMINATOR[..] {
            OLD_VOTE_LEN
        } else if disc == ClanPosition::DISCRIMINATOR[..] {
            OLD_POSITION_LEN
        } else {
            return err!(ClashyError::NotMigratable);
        };
        require!(len == old, ClashyError::NotMigratable);
        let new_len = old + 32;
        let need = Rent::get()?.minimum_balance(new_len).saturating_sub(info.lamports());
        if need > 0 {
            anchor_lang::system_program::transfer(
                CpiContext::new(ctx.accounts.system_program.to_account_info(), anchor_lang::system_program::Transfer { from: ctx.accounts.authority.to_account_info(), to: info.clone() }),
                need,
            )?;
        }
        info.resize(new_len)?;
        info.try_borrow_mut_data()?[old..new_len].copy_from_slice(ctx.accounts.rent_payer.key().as_ref());
        Ok(())
    }

    /// Round 5 (R3-9): anyone closes a proposal that is over (executed or rejected) TRADE_KEEP_SECS after its deadline;
    /// its rent goes back to whoever paid it. Its number is never reused (proposal ids only grow).
    pub fn close_proposal(ctx: Context<CloseProposal>) -> Result<()> {
        let p = &ctx.accounts.proposal;
        require!(p.status == proposal_status::EXECUTED || p.status == proposal_status::REJECTED, ClashyError::WrongStatus);
        require!(Clock::get()?.unix_timestamp > p.deadline + TRADE_KEEP_SECS, ClashyError::NotExpired);
        Ok(())
    }

    /// Round 5 (R3-9): anyone closes a vote once its proposal is over (executed or rejected) or closed; the rent goes back
    /// to whoever paid it. Never while the proposal is open, so nobody can vote twice.
    pub fn close_vote(ctx: Context<CloseVote>) -> Result<()> {
        let info = ctx.accounts.proposal.to_account_info();
        if !info.data_is_empty() {
            require_keys_eq!(*info.owner, crate::ID, ClashyError::WrongStatus);
            let data = info.try_borrow_data()?;
            require!(data.len() >= OLD_PROPOSAL_LEN && data[..8] == Proposal::DISCRIMINATOR[..], ClashyError::WrongStatus);
            // the status byte sits at the same offset in both layouts (rent_payer was appended after it)
            let status = data[PROPOSAL_STATUS_OFFSET];
            require!(status == proposal_status::EXECUTED || status == proposal_status::REJECTED, ClashyError::VotingOpen);
        }
        Ok(())
    }

    /// Round 5 (R3-9): anyone closes a squad position closed (or marked at a war's bell) TRADE_KEEP_SECS ago; its rent goes
    /// back to whoever paid it. Its address can't be opened again (its proposal is executed for good).
    pub fn close_clan_position(ctx: Context<CloseClanPosition>) -> Result<()> {
        let p = &ctx.accounts.position;
        require!(!p.open, ClashyError::PositionsOpen);
        require!(Clock::get()?.unix_timestamp > p.closed_at + TRADE_KEEP_SECS, ClashyError::NotExpired);
        Ok(())
    }

    // ------------------------------------------------------------------ clan war

    /// Round 3 (R3-1): a war stakes only what members **enlist**. Declaring moves no money and needs no majority: the
    /// captain (past their tenure) proposes a fight and the most each side may put at risk (`stake`). Members who don't
    /// enlist risk nothing and keep depositing and withdrawing as usual, through the war.
    /// Round 4 (R4-1, R4-6): the notice has two halves. In the first, members of both squads enlist (enlist_war: their
    /// own chest shares become a ticket) or take their ticket back (claim_war); in the second they can only take it back,
    /// so everyone sees the final roster before they are committed. At the end of the notice the roster closes for good,
    /// and the war can be accepted.
    pub fn declare_war(ctx: Context<DeclareWar>, nonce: u64, stake: u64, duration: i64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!((MIN_WAR_SECS..=MAX_WAR_SECS).contains(&duration), ClashyError::BadWarLength);
        require!(stake >= MIN_STAKE, ClashyError::StakeTooLow);
        let a = &ctx.accounts.clan_a;
        require_keys_neq!(a.key(), ctx.accounts.clan_b.key(), ClashyError::SelfWar);
        let (tenure, notice) = ctx.accounts.guard.squad_rules();
        require!(now >= captain_since(&ctx.accounts.term_a, a)? + tenure, ClashyError::CaptainTenure);
        require_keys_neq!(a.captain, ctx.accounts.clan_b.captain, ClashyError::SameControl);
        require!(a.war == Pubkey::default(), ClashyError::WarLocked);
        let (a_key, war_key) = (a.key(), ctx.accounts.war.key());
        let w = &mut ctx.accounts.war;
        w.clan_a = a_key;
        w.clan_b = ctx.accounts.clan_b.key();
        w.nonce = nonce;
        w.stake = stake;
        w.duration = duration;
        w.status = war_status::DECLARED;
        // while declared, start_ts is when it was declared and end_ts the accept-by time (after the notice)
        w.start_ts = now;
        w.end_ts = now + notice + WAR_ACCEPT_SECS;
        w.bump = ctx.bumps.war;
        w.vault_bump = ctx.bumps.vault;
        w.rent_payer = ctx.accounts.payer.key();
        let pool = &mut ctx.accounts.pool;
        pool.war = war_key;
        pool.state = pool_state::OPEN;
        pool.vault_bump = ctx.bumps.vault;
        pool.bump = ctx.bumps.pool;
        pool.rent_payer = ctx.accounts.payer.key();
        // round 5 (R5-4): from the declaration on, squad A's captaincy is frozen (claim_captain and transfer_captain refuse
        // while clan.war is set), so nobody can buy the emptied chest during the notice, take the captaincy and cancel
        // the war. cancel_war, an expired accept-by time, settle_war and void_war clear it.
        ctx.accounts.clan_a.war = war_key;
        Ok(())
    }

    /// Round 3 (R3-1): a member of either squad puts `shares` of their own chest shares into a declared war. The shares
    /// are redeemed at the chest's price (exactly as a withdrawal) and the USDC moves into the war vault as the member's
    /// ticket; nobody else's shares move. A wallet fights on one side only.
    /// Round 4 (R4-6): open only in the first half of the notice (`enlist_closes`), and a side may enlist more than the
    /// declared stake (the stake caps what is at risk, not who may join): nobody can fill a side to lock honest members
    /// out and then pull out before the war starts. Each ticket risks the same share of itself; the rest comes back.
    pub fn enlist_war(ctx: Context<EnlistWar>, shares: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let w = &ctx.accounts.war;
        require!(w.status == war_status::DECLARED && ctx.accounts.pool.state == pool_state::OPEN && now < enlist_closes(w), ClashyError::EnlistClosed);
        let clan_key = ctx.accounts.clan.key();
        let side: u8 = if clan_key == w.clan_a {
            0
        } else if clan_key == w.clan_b {
            1
        } else {
            return err!(ClashyError::WrongSide);
        };
        let war_key = w.key();
        // shares a vote is counting can't leave the chest until that vote closes (audit H-1)
        require!(now > vote_locked_until(&ctx.accounts.vote_lock.to_account_info())?, ClashyError::SharesLocked);
        let held = ctx.accounts.member.shares;
        require!(shares > 0 && shares <= held, ClashyError::NotEnoughShares);
        let c = &ctx.accounts.clan;
        let amount = if shares == c.shares { token_amount(&ctx.accounts.chest.to_account_info())? } else { math::payout_for_shares(shares, c.chest, c.shares) };
        require!(amount > 0, ClashyError::ChestTooLow);
        let enlisted = ctx.accounts.pool.enlisted[side as usize].checked_add(amount).ok_or(ClashyError::Overflow)?;
        pay_out(&ctx.accounts.token_program.to_account_info(), &ctx.accounts.chest.to_account_info(), &ctx.accounts.vault.to_account_info(), &ctx.accounts.auth.to_account_info(), ctx.accounts.config.auth_bump, amount)?;
        let m = &mut ctx.accounts.member;
        m.deposit -= (m.deposit as u128 * shares as u128 / held as u128) as u64;
        m.shares -= shares;
        let c = &mut ctx.accounts.clan;
        c.chest = c.chest.saturating_sub(amount);
        c.shares -= shares;
        if c.shares == 0 {
            c.chest = 0;
        }
        let (wallet, payer) = (ctx.accounts.wallet.key(), ctx.accounts.payer.key());
        let t = &mut ctx.accounts.ticket;
        let pool = &mut ctx.accounts.pool;
        if t.wallet == Pubkey::default() {
            t.war = war_key;
            t.wallet = wallet;
            t.side = side;
            t.bump = ctx.bumps.ticket;
            t.rent_payer = payer;
            pool.tickets[side as usize] += 1;
        } else {
            require!(t.side == side, ClashyError::WrongSide);
        }
        t.amount += amount;
        pool.enlisted[side as usize] = enlisted;
        emit!(WarEnlisted { war: war_key, wallet, side, amount });
        Ok(())
    }

    /// Round 3 (R3-1): pays out one ticket. While the war is only declared, its owner takes it back in full (they changed
    /// their mind before anything was at stake). After a settlement, each side's tickets share that side's payout pro rata;
    /// after a cancel or a void, every ticket gets its own amount back. Then anyone may claim it (the money goes to the
    /// ticket owner's own USDC account), so the crank can sweep. The last claim closes the vault and the pool.
    /// Round 4 (R4-6): taking a ticket back while the war is declared works only until the roster closes (the end of the
    /// notice), never while or right before the war is accepted; pass the war after the listed accounts. A war never
    /// accepted is cancelled by anyone once its accept-by time has passed, and then every ticket is refunded.
    pub fn claim_war(ctx: Context<ClaimWar>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let t = &ctx.accounts.ticket;
        let s = t.side as usize;
        let pool = &mut ctx.accounts.pool;
        let state = pool.state;
        let amount = match state {
            pool_state::OPEN => {
                require_keys_eq!(ctx.accounts.signer.key(), t.wallet, ClashyError::Unauthorized);
                let w: War = read_listed(ctx.remaining_accounts, 0, &pool.war, ClashyError::EnlistClosed)?;
                require!(now < roster_closes(&w), ClashyError::EnlistClosed);
                pool.enlisted[s] -= t.amount;
                t.amount
            }
            pool_state::SETTLED | pool_state::REFUND => {
                let total = if state == pool_state::SETTLED { pool.payout[s] } else { pool.enlisted[s] };
                let share = if pool.tickets[s] == 1 { total - pool.paid[s] } else { (total as u128 * t.amount as u128 / pool.enlisted[s] as u128) as u64 };
                pool.paid[s] += share;
                share
            }
            _ => return err!(ClashyError::ClaimNotReady),
        };
        pool.tickets[s] -= 1;
        let (tp, vault, auth, bump) = (ctx.accounts.token_program.to_account_info(), ctx.accounts.vault.to_account_info(), ctx.accounts.auth.to_account_info(), ctx.accounts.config.auth_bump);
        if amount > 0 {
            pay_out(&tp, &vault, &ctx.accounts.wallet_usdc.to_account_info(), &auth, bump, amount)?;
        }
        emit!(WarClaimed { war: t.war, wallet: t.wallet, side: t.side, amount });
        if state != pool_state::OPEN && pool.tickets == [0, 0] {
            // the last ticket of a finished war: anything stray in the vault goes to the treasury, then the vault and the
            // pool close and their rent goes back to whoever paid it
            let stray = token_amount(&vault)?;
            if stray > 0 {
                pay_out(&tp, &vault, &ctx.accounts.treasury.to_account_info(), &auth, bump, stray)?;
            }
            close_vault(&tp, &vault, &ctx.accounts.pool_rent_payer.to_account_info(), &auth, bump)?;
            ctx.accounts.pool.close(ctx.accounts.pool_rent_payer.to_account_info())?;
        }
        Ok(())
    }

    /// Round 3 (R3-1): B's captain accepts after the notice period. Both captains must have served their tenure, A's
    /// captain must be the one who declared, and neither captain may hold shares in the other squad. No money moves here:
    /// the stake each side puts at risk is the smallest of the two sides' enlisted amounts and the declared stake (each
    /// side's excess comes back to its tickets at settlement), and both sides need at least MIN_STAKE enlisted. The war
    /// goes live now. Round 4: the roster is closed by then (`roster_closes`), so nobody pulls a ticket out from under
    /// the acceptance, and from now on neither squad's captaincy can change.
    pub fn accept_war(ctx: Context<AcceptWar>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        {
            let a = &mut *ctx.accounts;
            apply_due(&mut a.config, &mut a.guard, now); // round 2, N-6 (round 3, R3-7: never fails)
        }
        let w = &ctx.accounts.war;
        require!(w.status == war_status::DECLARED && ctx.accounts.pool.state == pool_state::OPEN, ClashyError::WrongStatus);
        require!(w.end_ts == 0 || now <= w.end_ts, ClashyError::StepClosed);
        let (tenure, notice) = ctx.accounts.guard.squad_rules();
        require!(now >= w.start_ts + notice && now >= roster_closes(w), ClashyError::WarNotice);
        check_no_change(&ctx.accounts.guard, Reach::War, now + w.duration + SETTLE_SLACK_SECS)?;
        let war_key = w.key();
        let (a, b) = (&ctx.accounts.clan_a, &ctx.accounts.clan_b);
        // one actor on both sides: the same captain, or a captain holding shares in the other squad
        require_keys_neq!(a.captain, b.captain, ClashyError::SameControl);
        require!(shares_in(&ctx.accounts.a_captain_in_b)? == 0 && shares_in(&ctx.accounts.b_captain_in_a)? == 0, ClashyError::SameControl);
        // A's captain is still the one who declared, and both have served their tenure
        let since_a = captain_since(&ctx.accounts.term_a, a)?;
        require!(since_a <= w.start_ts, ClashyError::CaptainChanged);
        require!(now >= since_a + tenure && now >= captain_since(&ctx.accounts.term_b, b)? + tenure, ClashyError::CaptainTenure);
        // round 5 (R5-4): A's declaration set a.war to this war (a war declared before round 5 left it unset)
        require!((a.war == Pubkey::default() || a.war == war_key) && b.war == Pubkey::default(), ClashyError::WarLocked);
        // only trades opened during the war count, so both clans start flat
        require!(b.positions_open == 0 && a.positions_open == 0, ClashyError::PositionsOpen);
        let enlisted = ctx.accounts.pool.enlisted;
        let stake = enlisted[0].min(enlisted[1]).min(w.stake);
        require!(stake >= MIN_STAKE, ClashyError::NotEnoughEnlisted);
        let pool = &mut ctx.accounts.pool;
        pool.state = pool_state::LIVE;
        pool.stake = stake;
        let (sa, ca, sb, cb) = (ctx.accounts.clan_a.score_pnl, ctx.accounts.clan_a.chest + enlisted[0], ctx.accounts.clan_b.score_pnl, ctx.accounts.clan_b.chest + enlisted[1]);
        ctx.accounts.clan_a.war = war_key;
        ctx.accounts.clan_b.war = war_key;
        let w = &mut ctx.accounts.war;
        w.stake = stake;
        w.start_ts = now;
        w.end_ts = now + w.duration;
        w.base_a = sa;
        w.base_b = sb;
        // each squad's capital at the start (its chest plus what its members enlisted): the war's return is measured
        // against it and war trades are sized on it
        w.chest_a = ca;
        w.chest_b = cb;
        w.status = war_status::LIVE;
        Ok(())
    }

    /// The declaring captain withdraws an unaccepted war, or anyone once its accept-by time has passed (audit M-3). A war
    /// declared before the round-2 upgrade holds A's stake: it goes back to the chest.
    /// Round 3 (R3-1): every ticket is then refunded in full (claim_war); with no tickets the vault and pool close now.
    pub fn cancel_war(ctx: Context<CancelWar>) -> Result<()> {
        let w = &ctx.accounts.war;
        require!(w.status == war_status::DECLARED, ClashyError::WrongStatus);
        let expired = Clock::get()?.unix_timestamp > w.end_ts;
        require!(expired || ctx.accounts.captain.key() == ctx.accounts.clan_a.captain, ClashyError::NotCaptain);
        let war_key = w.key();
        let bump = ctx.accounts.config.auth_bump;
        let (tp, vault, auth) = (ctx.accounts.token_program.to_account_info(), ctx.accounts.vault.to_account_info(), ctx.accounts.auth.to_account_info());
        let pool_info = ctx.accounts.pool.to_account_info();
        let mut amount = 0;
        match war_pool(&pool_info)? {
            Some(mut pool) if pool.tickets != [0, 0] => {
                // tickets hold the money: each is refunded in full by claim_war
                pool.state = pool_state::REFUND;
                pool.try_serialize(&mut &mut pool_info.try_borrow_mut_data()?[..])?;
            }
            found => {
                // no tickets (or a war declared before round 3): anything in the vault goes back to A's chest, and the
                // vault and pool close now
                amount = token_amount(&vault)?;
                if amount > 0 {
                    pay_out(&tp, &vault, &ctx.accounts.chest_a.to_account_info(), &auth, bump, amount)?;
                }
                close_vault(&tp, &vault, &ctx.accounts.rent_payer.to_account_info(), &auth, bump)?;
                if found.is_some() {
                    close_program_account(&pool_info, &ctx.accounts.rent_payer.to_account_info())?;
                }
            }
        }
        let a = &mut ctx.accounts.clan_a;
        a.chest += amount;
        if a.war == war_key {
            a.war = Pubkey::default();
        }
        ctx.accounts.war.status = war_status::CANCELLED;
        Ok(())
    }

    /// After the window: the clan with the better return (score change over starting chest) takes
    /// the pot minus rake into its chest; a tie refunds both.
    pub fn settle_war(ctx: Context<SettleWar>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let w = &ctx.accounts.war;
        require!(w.status == war_status::LIVE, ClashyError::WrongStatus);
        require!(now >= w.end_ts, ClashyError::WarNotOver);
        // open positions would let a captain bank winners and park losers; everything must be closed
        require!(ctx.accounts.clan_a.positions_open == 0 && ctx.accounts.clan_b.positions_open == 0, ClashyError::PositionsOpen);
        let ra = math::war_return_bps(ctx.accounts.clan_a.score_pnl, w.base_a, w.chest_a);
        let rb = math::war_return_bps(ctx.accounts.clan_b.score_pnl, w.base_b, w.chest_b);
        let winner = if ra > rb { 1 } else if rb > ra { 2 } else { 3 };
        let (bump, rake_bps) = (ctx.accounts.config.auth_bump, ctx.accounts.config.rake_bps);
        let (tp, vault, auth) = (ctx.accounts.token_program.to_account_info(), ctx.accounts.vault.to_account_info(), ctx.accounts.auth.to_account_info());
        let pool_info = ctx.accounts.pool.to_account_info();
        if let Some(mut pool) = war_pool(&pool_info)? {
            // round 3 (R3-1): the pot is both sides' stake; each side's tickets share that side's payout (claim_war)
            require!(pool.state == pool_state::LIVE, ClashyError::WrongStatus);
            let st = pool.stake;
            let excess = [pool.enlisted[0] - st, pool.enlisted[1] - st];
            pool.payout = match winner {
                1 | 2 => {
                    let (to_winner, rake) = math::split_rake(2 * st, rake_bps);
                    pay_out(&tp, &vault, &ctx.accounts.treasury.to_account_info(), &auth, bump, rake)?;
                    if winner == 1 { [to_winner + excess[0], excess[1]] } else { [excess[0], to_winner + excess[1]] }
                }
                _ => pool.enlisted,
            };
            pool.state = pool_state::SETTLED;
            pool.try_serialize(&mut &mut pool_info.try_borrow_mut_data()?[..])?;
            if winner == 1 {
                ctx.accounts.clan_a.wins += 1;
                ctx.accounts.clan_b.losses += 1;
            } else if winner == 2 {
                ctx.accounts.clan_b.wins += 1;
                ctx.accounts.clan_a.losses += 1;
            }
            ctx.accounts.clan_a.war = Pubkey::default();
            ctx.accounts.clan_b.war = Pubkey::default();
            let w = &mut ctx.accounts.war;
            w.return_bps = [ra, rb];
            w.winner = winner;
            w.status = war_status::SETTLED;
            emit!(WarSettled { war: w.key(), winner, return_bps: [ra, rb], payout: pool.payout });
            return Ok(());
        }
        // a war accepted before round 3: its stakes came out of both chests
        let pot = token_amount(&vault)?;
        match winner {
            1 | 2 => {
                let (to_winner, rake) = math::split_rake(pot, rake_bps);
                let dest = if winner == 1 { ctx.accounts.chest_a.to_account_info() } else { ctx.accounts.chest_b.to_account_info() };
                pay_out(&tp, &vault, &ctx.accounts.treasury.to_account_info(), &auth, bump, rake)?;
                pay_out(&tp, &vault, &dest, &auth, bump, to_winner)?;
                if winner == 1 {
                    ctx.accounts.clan_a.chest += to_winner;
                    ctx.accounts.clan_a.wins += 1;
                    ctx.accounts.clan_b.losses += 1;
                } else {
                    ctx.accounts.clan_b.chest += to_winner;
                    ctx.accounts.clan_b.wins += 1;
                    ctx.accounts.clan_a.losses += 1;
                }
            }
            _ => {
                let half = pot / 2;
                pay_out(&tp, &vault, &ctx.accounts.chest_a.to_account_info(), &auth, bump, half)?;
                pay_out(&tp, &vault, &ctx.accounts.chest_b.to_account_info(), &auth, bump, pot - half)?;
                ctx.accounts.clan_a.chest += half;
                ctx.accounts.clan_b.chest += pot - half;
            }
        }
        close_vault(&tp, &vault, &ctx.accounts.rent_payer.to_account_info(), &auth, bump)?;
        ctx.accounts.clan_a.war = Pubkey::default();
        ctx.accounts.clan_b.war = Pubkey::default();
        let w = &mut ctx.accounts.war;
        w.return_bps = [ra, rb];
        w.winner = winner;
        w.status = war_status::SETTLED;
        Ok(())
    }

    /// Round 4 (R4-5, replacing R3-4's stale-feed void): anyone may void a live war that still has an open position once
    /// its marking window is over (VOID_GRACE_SECS after the end: the crank never marked it at the bell). Never during the
    /// war, so the side that is behind can't wait for a crank stall and void a war it is losing; a void favours nobody:
    /// every ticket gets exactly its own amount back (claim_war), no rake, and both squads are free again. The position
    /// stays open for its captain to close once prices return; it no longer counts for any war.
    pub fn void_war(ctx: Context<VoidWar>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let w = &ctx.accounts.war;
        require!(w.status == war_status::LIVE && ctx.accounts.pool.state == pool_state::LIVE, ClashyError::WrongStatus);
        let pos = &ctx.accounts.position;
        require!(pos.open && (pos.clan == w.clan_a || pos.clan == w.clan_b), ClashyError::WrongStatus);
        require!(war_voidable(w.end_ts, now), ClashyError::WarNotOver);
        // round 6 (R6-1): only a war that never got a bell price; otherwise what is open closes at its last price. A war
        // nobody could finish in WAR_STUCK_SECS refunds anyway, so no stake is ever locked for good.
        require!(war_refunds(w.winner, w.end_ts, now), ClashyError::WarBellRung);
        ctx.accounts.pool.state = pool_state::REFUND;
        ctx.accounts.clan_a.war = Pubkey::default();
        ctx.accounts.clan_b.war = Pubkey::default();
        let w = &mut ctx.accounts.war;
        w.winner = 0;
        w.status = war_status::CANCELLED;
        emit!(WarVoided { war: w.key(), coin: pos.coin, feed_updated_at: ctx.accounts.base_feed.updated_at });
        Ok(())
    }

    /// Round 3 (R3-9): anyone closes a member's vote lock once its last vote has closed; the rent goes back to whoever
    /// paid it (the sponsor). A later vote makes a new one.
    pub fn close_vote_lock(ctx: Context<CloseVoteLock>) -> Result<()> {
        require!(Clock::get()?.unix_timestamp > ctx.accounts.vote_lock.locked_until, ClashyError::SharesLocked);
        Ok(())
    }

    /// Round 3 (R3-9): anyone closes a squad's captaincy record once it can no longer matter: the captain's tenure, the
    /// longest war notice and the accept window have all run since they took the role (a squad with no record counts as
    /// served). A later change of captain makes a new one.
    pub fn close_squad_term(ctx: Context<CloseSquadTerm>) -> Result<()> {
        let (tenure, _) = ctx.accounts.guard.squad_rules();
        let t = &ctx.accounts.term;
        require!(Clock::get()?.unix_timestamp > t.since + tenure + MAX_WAR_NOTICE_SECS + WAR_ACCEPT_SECS, ClashyError::NotExpired);
        Ok(())
    }

    /// Anyone (the crank sweeps them): closes a settled or cancelled war DUEL_KEEP_SECS after it ended; its rent goes back
    /// to whoever paid it (audit H-2 / L-4).
    pub fn close_war(ctx: Context<CloseWar>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let w = &ctx.accounts.war;
        require!(w.status == war_status::SETTLED || w.status == war_status::CANCELLED, ClashyError::WrongStatus);
        require!(now > w.end_ts.max(w.start_ts) + DUEL_KEEP_SECS, ClashyError::NotExpired);
        Ok(())
    }

    // ------------------------------------------------------------------ tournaments (Royale)

    #[allow(clippy::too_many_arguments)]
    pub fn create_tournament(ctx: Context<CreateTournament>, nonce: u64, entry: u64, max_players: u8, coin: u8, start_lives: u8, max_rounds: u16, round_secs: u32) -> Result<()> {
        require!(entry >= MIN_STAKE, ClashyError::StakeTooLow);
        require!(max_players >= 2 && max_players as usize <= MAX_TOUR_PLAYERS, ClashyError::TooFewPlayers);
        require!((MIN_ROUND_SECS..=MAX_ROUND_SECS).contains(&round_secs), ClashyError::BadLength);
        require!((1..=MAX_ROUNDS).contains(&max_rounds) && start_lives >= 1, ClashyError::BadLength);
        if coin != NO_COIN {
            require!(!ctx.accounts.config.vrf_required, ClashyError::VrfRequired);
            coin_feed(&ctx.accounts.config, coin)?;
        }
        let t = &mut ctx.accounts.tournament;
        t.creator = ctx.accounts.creator.key();
        t.nonce = nonce;
        t.entry = entry;
        t.coin = coin;
        t.max_players = max_players;
        t.count = 0;
        t.start_lives = start_lives;
        t.max_rounds = max_rounds;
        t.round_secs = round_secs;
        t.status = tour_status::OPEN;
        t.bump = ctx.bumps.tournament;
        t.vault_bump = ctx.bumps.vault;
        t.created_at = Clock::get()?.unix_timestamp;
        t.rent_payer = ctx.accounts.payer.key();
        Ok(())
    }

    pub fn join_tournament(ctx: Context<JoinTournament>) -> Result<()> {
        let t = &ctx.accounts.tournament;
        require!(t.status == tour_status::OPEN, ClashyError::WrongStatus);
        require!((t.count as usize) < t.max_players as usize, ClashyError::TourFull);
        let me = ctx.accounts.player.key();
        require!(!t.players[..t.count as usize].contains(&me), ClashyError::AlreadyJoined);
        let entry = t.entry;
        check_stake(&mut ctx.accounts.profile, entry, Clock::get()?.unix_timestamp)?;
        pay_in(&ctx.accounts.token_program.to_account_info(), &ctx.accounts.player_usdc.to_account_info(), &ctx.accounts.vault.to_account_info(), &ctx.accounts.player.to_account_info(), t.entry)?;
        let t = &mut ctx.accounts.tournament;
        let i = t.count as usize;
        t.players[i] = me;
        t.lives[i] = t.start_lives;
        t.count += 1;
        Ok(())
    }

    /// Creator cancels an unstarted tournament; remaining accounts are every player's USDC token account in join order.
    pub fn cancel_tournament<'info>(ctx: Context<'_, '_, 'info, 'info, CancelTournament<'info>>) -> Result<()> {
        let t = &ctx.accounts.tournament;
        require!(t.status == tour_status::OPEN, ClashyError::WrongStatus);
        // the creator any time; anyone once the lobby is stale, so entries cannot be held hostage
        let now = Clock::get()?.unix_timestamp;
        require!(ctx.accounts.signer.key() == t.creator || now > t.created_at + TOUR_LOBBY_SECS, ClashyError::NotExpired);
        require!(ctx.remaining_accounts.len() == t.count as usize, ClashyError::PayoutMismatch);
        let (bump, mint) = (ctx.accounts.config.auth_bump, ctx.accounts.config.usdc_mint);
        let (tp, vault, auth) = (ctx.accounts.token_program.to_account_info(), ctx.accounts.vault.to_account_info(), ctx.accounts.auth.to_account_info());
        let n = ctx.remaining_accounts.len();
        for (i, acc) in ctx.remaining_accounts.iter().enumerate() {
            check_usdc_account(acc, &t.players[i], &mint)?;
            let amount = if i + 1 == n { token_amount(&vault)? } else { t.entry };
            pay_out(&tp, &vault, acc, &auth, bump, amount)?;
        }
        close_vault(&tp, &vault, &ctx.accounts.rent_payer.to_account_info(), &auth, bump)?;
        ctx.accounts.tournament.status = tour_status::CANCELLED;
        Ok(())
    }

    /// Asks MagicBlock VRF to roll the tournament's coin (required on devnet / mainnet).
    pub fn request_tournament_coin(ctx: Context<RequestTournamentCoin>, caller_seed: [u8; 32]) -> Result<()> {
        require_keys_eq!(ctx.accounts.oracle_queue.key(), ctx.accounts.config.vrf_queue, ClashyError::InvalidQueue);
        let t = &mut ctx.accounts.tournament;
        require!(t.status == tour_status::OPEN && t.coin == NO_COIN && !t.vrf_pending, ClashyError::WrongStatus);
        require_keys_eq!(ctx.accounts.creator.key(), t.creator, ClashyError::Unauthorized);
        t.vrf_pending = true;
        let key = t.key();
        let seed = hashv(&[&caller_seed, key.as_ref(), &Clock::get()?.slot.to_le_bytes()]).to_bytes();
        let ix = create_request_randomness_ix_const(RequestRandomnessParams {
            payer: ctx.accounts.payer.key(),
            oracle_queue: ctx.accounts.oracle_queue.key(),
            callback_program_id: crate::ID,
            callback_discriminator: instruction::TournamentCoinCallback::DISCRIMINATOR.to_vec(),
            caller_seed: seed,
            accounts_metas: Some(vec![
                SerializableAccountMeta { pubkey: ctx.accounts.config.key(), is_signer: false, is_writable: false },
                SerializableAccountMeta { pubkey: key, is_signer: false, is_writable: true },
            ]),
            callback_args: None,
        }, PROGRAM_IDENTITY);
        ctx.accounts.tournament.exit(&crate::ID)?;
        ctx.accounts.invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;
        Ok(())
    }

    pub fn tournament_coin_callback(ctx: Context<TournamentCoinCallback>, randomness: [u8; 32]) -> Result<()> {
        let count = ctx.accounts.config.coin_count;
        let t = &mut ctx.accounts.tournament;
        require!(t.vrf_pending, ClashyError::WrongStatus);
        t.vrf_pending = false;
        t.coin = math::pick_coin(&randomness, 0xff, count).ok_or(ClashyError::EmptyPool)?;
        Ok(())
    }

    pub fn delegate_tournament(ctx: Context<DelegateTournament>, creator: Pubkey, nonce: u64) -> Result<()> {
        {
            // only an open lobby with its coin rolled and two or more players, only by its creator
            let info = &ctx.accounts.tournament;
            require_keys_eq!(*info.owner, crate::ID, ClashyError::WrongStatus);
            let t = Tournament::try_deserialize(&mut &info.try_borrow_data()?[..])?;
            require!(t.status == tour_status::OPEN && t.coin != NO_COIN, ClashyError::WrongStatus);
            require!(t.count >= 2, ClashyError::TooFewPlayers);
            require_keys_eq!(ctx.accounts.host.key(), t.creator, ClashyError::Unauthorized);
        }
        let validator = ctx.accounts.config.er_validator;
        require!(validator != Pubkey::default(), ClashyError::NoValidator);
        ctx.accounts.delegate_tournament(
            &ctx.accounts.payer,
            &[TOUR_SEED, creator.as_ref(), &nonce.to_le_bytes()],
            DelegateConfig { validator: Some(validator), ..Default::default() },
        )?;
        Ok(())
    }

    /// ER, creator (or anyone after the lobby time): starts a Royale with no MagicBlock crank. Round 3 (R3-6): round 1's
    /// opening price is the first one the crank's resolve_round reads that was published after this request.
    pub fn start_tournament(ctx: Context<RunTournament>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let t = &ctx.accounts.tournament;
        require!(t.status == tour_status::OPEN && t.coin != NO_COIN, ClashyError::WrongStatus);
        require!(t.count >= 2, ClashyError::TooFewPlayers);
        // audit (high): the creator starts it, or anyone once the lobby time is up, so entries can't be held hostage
        require!(ctx.accounts.signer.key() == t.creator || now > t.created_at + TOUR_LOBBY_SECS, ClashyError::Unauthorized);
        check_no_change(&ctx.accounts.guard, Reach::Coin(t.coin), now + ENTRY_WINDOW_SECS + royale_life(t))?;
        let feed = coin_feed(&ctx.accounts.config, t.coin)?;
        require_keys_eq!(ctx.accounts.price.key(), feed, ClashyError::FeedMismatch);
        let t = &mut ctx.accounts.tournament;
        t.alive = t.count;
        t.round = 1;
        t.round_price = 0;
        t.round_started_at = now;
        t.calls = [0; MAX_TOUR_PLAYERS];
        t.status = tour_status::LIVE;
        Ok(())
    }

    /// ER, player: calls up (1) or down (2) for the current round. Can be changed until the bell.
    pub fn call_round(ctx: Context<CallRound>, dir: u8) -> Result<()> {
        let me = ctx.accounts.player.key();
        call_round_inner(&mut ctx.accounts.tournament, me, dir)
    }

    /// ER, the backup crank only (round 3, R3-2), after the bell: the same rule as the scheduled tick (royale_tick). Wrong
    /// or missing calls lose a life. When one player (or none) is left, or the last round ends, the tournament finishes
    /// and goes back to Solana.
    pub fn resolve_round(ctx: Context<ResolveRound>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let coin = ctx.accounts.tournament.coin;
        let feed = coin_feed(&ctx.accounts.config, coin)?;
        let price = price::read_price_at(&ctx.accounts.price.to_account_info(), &feed, now, MAX_ER_PRICE_AGE).ok();
        let key = ctx.accounts.tournament.key();
        let finished = {
            let t = &mut ctx.accounts.tournament;
            require!(t.status == tour_status::LIVE, ClashyError::WrongStatus);
            require!(t.round_price == 0 || now >= t.round_started_at + t.round_secs as i64, ClashyError::RoundRunning);
            royale_tick(t, key, price, now)
        };
        if finished {
            let key = ctx.accounts.tournament.key();
            let action = settle_tournament_action(&ctx.accounts.tournament, key, &ctx.accounts.config, ctx.accounts.payer.to_account_info());
            ctx.accounts.tournament.exit(&crate::ID)?;
            MagicIntentBundleBuilder::new(
                ctx.accounts.payer.to_account_info(),
                ctx.accounts.magic_context.to_account_info(),
                ctx.accounts.magic_program.to_account_info(),
            )
            .commit_and_undelegate(&[ctx.accounts.tournament.to_account_info()])
            .add_post_undelegate_actions([action])
            .build_and_invoke()?;
        }
        Ok(())
    }

    /// Solana: players left with the most lives split the pot minus rake. Remaining accounts are
    /// every player's USDC token account in join order.
    /// Rollup, anyone: a Royale whose round nobody could resolve (the crank stalled) ends VOID_GRACE_SECS after that round's
    /// bell, with the players still on the most lives sharing the pot at settle, and goes back to Solana (audit M-H2).
    pub fn void_tournament(ctx: Context<VoidTournament>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        {
            let t = &mut ctx.accounts.tournament;
            require!(t.status == tour_status::LIVE, ClashyError::WrongStatus);
            require!(now > t.round_started_at + t.round_secs as i64 + VOID_GRACE_SECS, ClashyError::NotExpired);
            t.status = tour_status::FINISHED;
        }
        let key = ctx.accounts.tournament.key();
        let action = settle_tournament_action(&ctx.accounts.tournament, key, &ctx.accounts.config, ctx.accounts.payer.to_account_info());
        ctx.accounts.tournament.exit(&crate::ID)?;
        MagicIntentBundleBuilder::new(
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[ctx.accounts.tournament.to_account_info()])
        .add_post_undelegate_actions([action])
        .build_and_invoke()?;
        Ok(())
    }

    pub fn settle_tournament<'info>(ctx: Context<'_, '_, 'info, 'info, SettleTournament<'info>>) -> Result<()> {
        let t = &ctx.accounts.tournament;
        require!(t.status == tour_status::FINISHED, ClashyError::WrongStatus);
        // the players' USDC accounts come first; a Magic Action appends its own three accounts after them
        let n = t.count as usize;
        require!(ctx.remaining_accounts.len() >= n, ClashyError::PayoutMismatch);
        let top = *t.lives[..n].iter().max().unwrap_or(&0);
        let winners: Vec<usize> = (0..n).filter(|i| top > 0 && t.lives[*i] == top).collect();
        let (bump, rake_bps, mint) = (ctx.accounts.config.auth_bump, ctx.accounts.config.rake_bps, ctx.accounts.config.usdc_mint);
        let (tp, vault, auth) = (ctx.accounts.token_program.to_account_info(), ctx.accounts.vault.to_account_info(), ctx.accounts.auth.to_account_info());
        // every account must be that player's own USDC account, winner or not, so the list cannot be shuffled
        for (i, acc) in ctx.remaining_accounts[..n].iter().enumerate() {
            check_usdc_account(acc, &t.players[i], &mint)?;
        }
        let pot = token_amount(&vault)?;
        // nobody standing (cannot happen after a resolved round, but never strand the pot): all of it is rake. A Royale
        // whose opening price never came (round 3, R3-6) was never played: every entry comes back, no rake.
        let (to_winners, rake) = if winners.is_empty() {
            (0, pot)
        } else if t.round_price == 0 {
            (pot, 0)
        } else {
            math::split_rake(pot, rake_bps)
        };
        pay_out(&tp, &vault, &ctx.accounts.treasury.to_account_info(), &auth, bump, rake)?;
        let share = to_winners / winners.len().max(1) as u64;
        for (k, i) in winners.iter().enumerate() {
            let acc = &ctx.remaining_accounts[*i];
            let amount = if k == winners.len() - 1 { to_winners - share * (winners.len() as u64 - 1) } else { share };
            pay_out(&tp, &vault, acc, &auth, bump, amount)?;
        }
        close_vault(&tp, &vault, &ctx.accounts.rent_payer.to_account_info(), &auth, bump)?;
        ctx.accounts.tournament.status = tour_status::SETTLED;
        Ok(())
    }

    /// Anyone (the crank sweeps them): closes a settled or cancelled Royale DUEL_KEEP_SECS after it was created or last
    /// played; its rent goes back to whoever paid it (audit H-2 / L-4).
    pub fn close_tournament(ctx: Context<CloseTournament>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let t = &ctx.accounts.tournament;
        require!((t.status == tour_status::SETTLED || t.status == tour_status::CANCELLED) && !t.vrf_pending, ClashyError::WrongStatus);
        require!(now > t.created_at.max(t.round_started_at) + DUEL_KEEP_SECS, ClashyError::NotExpired);
        Ok(())
    }

    // ------------------------------------------------------------------ MagicBlock keeper and cranks
    //
    // A MagicBlock crank (a task scheduled on the rollup) runs tick_duel or tick_round every second, so knockouts, bells
    // and Royale rounds land on time with nobody online. A scheduled instruction carries no wallet signature, so the
    // keeper PDA (delegated to the rollup) signs the final commit, and its escrow pays the settlement Magic Action.

    /// Solana, admin: creates the keeper and funds it with `lamports` for Magic Action fees on the rollup.
    pub fn init_keeper(ctx: Context<InitKeeper>, lamports: u64) -> Result<()> {
        let k = &mut ctx.accounts.keeper;
        k.bump = ctx.bumps.keeper;
        if lamports > 0 {
            anchor_lang::system_program::transfer(
                CpiContext::new(ctx.accounts.system_program.to_account_info(), anchor_lang::system_program::Transfer {
                    from: ctx.accounts.authority.to_account_info(),
                    to: ctx.accounts.keeper.to_account_info(),
                }),
                lamports,
            )?;
        }
        Ok(())
    }

    /// Solana, admin: delegates the keeper to the pinned rollup validator (once).
    pub fn delegate_keeper(ctx: Context<DelegateKeeper>) -> Result<()> {
        let validator = pinned_validator(&ctx.accounts.config)?;
        ctx.accounts.delegate_keeper(
            &ctx.accounts.authority,
            &[KEEPER_SEED],
            DelegateConfig { validator: Some(validator), ..Default::default() },
        )?;
        Ok(())
    }

    /// Rollup: start_duel, plus a MagicBlock crank that runs tick_duel every second until the bell and the void grace
    /// have passed. Either player (or the sponsor) can send it.
    pub fn start_duel_cranked<'info>(ctx: Context<'_, '_, '_, 'info, StartCranked<'info>>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let config = &ctx.accounts.config;
        let d = Box::new(Duel::try_deserialize(&mut &ctx.accounts.game.try_borrow_data()?[..])?);
        require_keys_eq!(ctx.accounts.game.key(), Pubkey::create_program_address(&[DUEL_SEED, d.creator.as_ref(), &d.nonce.to_le_bytes(), &[d.bump]], &crate::ID).map_err(|_| error!(ClashyError::WrongStatus))?);
        require!(d.status == duel_status::ROLLED && d.picks_revealed == 0b11, ClashyError::WrongStatus);
        check_no_change(&ctx.accounts.guard, Reach::Coin(d.coin), now + ENTRY_WINDOW_SECS + d.len_secs as i64 + VOID_GRACE_SECS + SETTLE_SLACK_SECS)?;
        let feed = coin_feed(config, d.coin)?;
        require_keys_eq!(ctx.accounts.price.key(), feed, ClashyError::FeedMismatch);
        let mut d = d;
        // round 3 (R3-6): the entry is the first scheduled tick's price published after this request
        d.entry_price = 0;
        d.exit_price = 0;
        d.start_ts = now;
        d.status = duel_status::LIVE;
        {
            let mut data = ctx.accounts.game.try_borrow_mut_data()?;
            d.try_serialize(&mut &mut data[..])?;
        }
        let iterations = (ENTRY_WINDOW_SECS + d.len_secs as i64 + BELL_WINDOW_SECS + 5) * 1000 / TICK_MILLIS;
        let a = &ctx.accounts;
        schedule_ticks(&a.keeper, a.config.to_account_info(), a.game.to_account_info(), a.price.to_account_info(), a.magic_fee_vault.to_account_info(), a.instructions.to_account_info(), a.magic_program.to_account_info(), a.magic_context.to_account_info(), crate::instruction::TickDuel {}, iterations)
    }

    /// Rollup: start_tournament, plus a MagicBlock crank that runs tick_round every second until the last round could end.
    pub fn start_tournament_cranked<'info>(ctx: Context<'_, '_, '_, 'info, StartCranked<'info>>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let t = Box::new(Tournament::try_deserialize(&mut &ctx.accounts.game.try_borrow_data()?[..])?);
        require_keys_eq!(ctx.accounts.game.key(), Pubkey::create_program_address(&[TOUR_SEED, t.creator.as_ref(), &t.nonce.to_le_bytes(), &[t.bump]], &crate::ID).map_err(|_| error!(ClashyError::WrongStatus))?);
        require!(t.status == tour_status::OPEN && t.coin != NO_COIN, ClashyError::WrongStatus);
        require!(t.count >= 2, ClashyError::TooFewPlayers);
        require!(ctx.accounts.signer.key() == t.creator || now > t.created_at + TOUR_LOBBY_SECS, ClashyError::Unauthorized);
        check_no_change(&ctx.accounts.guard, Reach::Coin(t.coin), now + ENTRY_WINDOW_SECS + royale_life(&t))?;
        let feed = coin_feed(&ctx.accounts.config, t.coin)?;
        require_keys_eq!(ctx.accounts.price.key(), feed, ClashyError::FeedMismatch);
        let mut t = t;
        t.alive = t.count;
        t.round = 1;
        // round 3 (R3-6): the opening price is the first scheduled tick's price published after this request
        t.round_price = 0;
        t.round_started_at = now;
        t.calls = [0; MAX_TOUR_PLAYERS];
        t.status = tour_status::LIVE;
        {
            let mut data = ctx.accounts.game.try_borrow_mut_data()?;
            t.try_serialize(&mut &mut data[..])?;
        }
        let iterations = (ENTRY_WINDOW_SECS + t.max_rounds as i64 * (t.round_secs as i64 + BELL_WINDOW_SECS + 2) + 5) * 1000 / TICK_MILLIS;
        let a = &ctx.accounts;
        schedule_ticks(&a.keeper, a.config.to_account_info(), a.game.to_account_info(), a.price.to_account_info(), a.magic_fee_vault.to_account_info(), a.instructions.to_account_info(), a.magic_program.to_account_info(), a.magic_context.to_account_info(), crate::instruction::TickRound {}, iterations)
    }

    /// Rollup, run every second by the MagicBlock crank the start scheduled, and only by it (round 3, R3-2: the same
    /// instructions-sysvar check as tick_trade; a player's own tick is refused). The first ticks set the entry (R3-6); then
    /// each tick scores the duel at its price: a knockout ends it before the bell, and at the bell only a price published
    /// right after the bell finishes it. With no such price in the bell window, or no entry price in the entry window,
    /// it ends as a draw and is refunded. A finished duel goes home signed by the keeper, with the settle Magic Action.
    pub fn tick_duel(ctx: Context<TickDuel>) -> Result<()> {
        let height = anchor_lang::solana_program::instruction::get_stack_height();
        require!(
            scheduled_by_keeper(&ctx.accounts.instructions.to_account_info(), &ctx.accounts.keeper.key(), &ctx.accounts.duel.key(), height)?,
            ClashyError::NotScheduler
        );
        let now = Clock::get()?.unix_timestamp;
        let duel_key = ctx.accounts.duel.key();
        if ctx.accounts.duel.status != duel_status::LIVE {
            return Ok(());
        }
        let feed = coin_feed(&ctx.accounts.config, ctx.accounts.duel.coin)?;
        let price = price::read_price_at(&ctx.accounts.price.to_account_info(), &feed, now, MAX_ER_PRICE_AGE).ok();
        let finished = run_duel_tick(&mut ctx.accounts.duel, duel_key, price, now);
        ctx.accounts.keeper.ticks += 1;
        if finished {
            ctx.accounts.keeper.finished += 1;
            let keeper = ctx.accounts.keeper.to_account_info();
            let action = settle_duel_action(&ctx.accounts.duel, duel_key, &ctx.accounts.config, keeper.clone());
            ctx.accounts.duel.exit(&crate::ID)?;
            ctx.accounts.keeper.exit(&crate::ID)?;
            cancel_ticks(&ctx.accounts.keeper, ctx.accounts.magic_context.to_account_info(), ctx.accounts.magic_program.to_account_info(), &duel_key)?;
            MagicIntentBundleBuilder::new(keeper, ctx.accounts.magic_context.to_account_info(), ctx.accounts.magic_program.to_account_info())
                .magic_fee_vault(ctx.accounts.magic_fee_vault.to_account_info())
                .commit_and_undelegate(&[ctx.accounts.duel.to_account_info()])
                .add_post_undelegate_actions([action])
                .build_and_invoke_signed(&[&[KEEPER_SEED, &[ctx.accounts.keeper.bump]]])?;
        }
        Ok(())
    }

    /// Rollup, run every second by the MagicBlock crank the start scheduled, and only by it (round 3, R3-2): sets the
    /// opening price, then resolves each round at a price published right after its bell (see royale_tick). When the
    /// Royale ends it goes home signed by the keeper, with the settle Magic Action.
    pub fn tick_round(ctx: Context<TickRound>) -> Result<()> {
        let height = anchor_lang::solana_program::instruction::get_stack_height();
        require!(
            scheduled_by_keeper(&ctx.accounts.instructions.to_account_info(), &ctx.accounts.keeper.key(), &ctx.accounts.tournament.key(), height)?,
            ClashyError::NotScheduler
        );
        let now = Clock::get()?.unix_timestamp;
        let t = &ctx.accounts.tournament;
        if t.status != tour_status::LIVE {
            return Ok(());
        }
        let feed = coin_feed(&ctx.accounts.config, t.coin)?;
        let key = t.key();
        let price = price::read_price_at(&ctx.accounts.price.to_account_info(), &feed, now, MAX_ER_PRICE_AGE).ok();
        let finished = royale_tick(&mut ctx.accounts.tournament, key, price, now);
        ctx.accounts.keeper.ticks += 1;
        if finished {
            ctx.accounts.keeper.finished += 1;
            let keeper = ctx.accounts.keeper.to_account_info();
            let action = settle_tournament_action(&ctx.accounts.tournament, key, &ctx.accounts.config, keeper.clone());
            ctx.accounts.tournament.exit(&crate::ID)?;
            ctx.accounts.keeper.exit(&crate::ID)?;
            cancel_ticks(&ctx.accounts.keeper, ctx.accounts.magic_context.to_account_info(), ctx.accounts.magic_program.to_account_info(), &key)?;
            MagicIntentBundleBuilder::new(keeper, ctx.accounts.magic_context.to_account_info(), ctx.accounts.magic_program.to_account_info())
                .magic_fee_vault(ctx.accounts.magic_fee_vault.to_account_info())
                .commit_and_undelegate(&[ctx.accounts.tournament.to_account_info()])
                .add_post_undelegate_actions([action])
                .build_and_invoke_signed(&[&[KEEPER_SEED, &[ctx.accounts.keeper.bump]]])?;
        }
        Ok(())
    }

    // ------------------------------------------------------------------ private duel (MagicBlock Private Ephemeral Rollup)
    //
    // Instead of commit-reveal on Solana (four transactions), each player locks their pick on MagicBlock's TEE rollup in
    // a Pick account that only they can read. start_private_duel copies both picks into the duel, makes them public and
    // starts the cranked clash. Each Pick is pre-funded with the rent of its permission, which it pays itself on the rollup.

    /// Solana, sponsor: creates the two Pick accounts of a matched (or rolled) duel that will use private picks.
    pub fn open_private_picks(ctx: Context<OpenPrivatePicks>) -> Result<()> {
        let d = &ctx.accounts.duel;
        require!(d.status == duel_status::MATCHED || d.status == duel_status::ROLLED, ClashyError::WrongStatus);
        require!(d.picks_committed == 0, ClashyError::WrongStatus);
        let duel = d.key();
        let rent = ephemeral_rollups_sdk::ephemeral_accounts::rent(EphemeralPermission::size_of(1) as u32);
        for (pick, player, bump) in [
            (&mut ctx.accounts.pick_a, d.creator, ctx.bumps.pick_a),
            (&mut ctx.accounts.pick_b, d.joiner, ctx.bumps.pick_b),
        ] {
            pick.duel = duel;
            pick.player = player;
            pick.bump = bump;
        }
        for to in [ctx.accounts.pick_a.to_account_info(), ctx.accounts.pick_b.to_account_info()] {
            anchor_lang::system_program::transfer(
                CpiContext::new(ctx.accounts.system_program.to_account_info(), anchor_lang::system_program::Transfer { from: ctx.accounts.payer.to_account_info(), to }),
                rent,
            )?;
        }
        Ok(())
    }

    /// Solana, a player: hands a rolled duel and both Pick accounts to the pinned (TEE) rollup validator.
    pub fn delegate_private_duel(ctx: Context<DelegatePrivateDuel>, creator: Pubkey, nonce: u64) -> Result<()> {
        let d = Duel::try_deserialize(&mut &ctx.accounts.duel.try_borrow_data()?[..])?;
        require!(d.status == duel_status::ROLLED && d.picks_committed == 0, ClashyError::WrongStatus);
        let who = ctx.accounts.player.key();
        require!(who == d.creator || who == d.joiner, ClashyError::NotPlayer);
        let duel = ctx.accounts.duel.key();
        let validator = pinned_validator(&ctx.accounts.config)?;
        let cfg = || DelegateConfig { validator: Some(validator), ..Default::default() };
        ctx.accounts.delegate_duel(&ctx.accounts.payer, &[DUEL_SEED, creator.as_ref(), &nonce.to_le_bytes()], cfg())?;
        ctx.accounts.delegate_pick_a(&ctx.accounts.payer, &[PICK_SEED, duel.as_ref(), d.creator.as_ref()], cfg())?;
        ctx.accounts.delegate_pick_b(&ctx.accounts.payer, &[PICK_SEED, duel.as_ref(), d.joiner.as_ref()], cfg())?;
        Ok(())
    }

    /// TEE rollup, the player: locks their side and leverage. The first lock makes the Pick private to that player
    /// (a MagicBlock ephemeral permission), so the other player cannot read it until the duel starts.
    pub fn lock_pick(ctx: Context<LockPick>, dir: u8, lev: u16) -> Result<()> {
        let a = ctx.accounts;
        let me = a.player.key();
        lock_pick_inner(&a.duel, &mut a.pick, &a.permission, &a.permission_program, &a.ephemeral_vault, &a.magic_program, me, dir, lev)
    }

    /// TEE rollup: lock_pick signed by the player's MagicBlock session key instead of their wallet (no wallet prompt mid
    /// clash). The session token must be the player's, for this program and this signer, and unexpired.
    pub fn lock_pick_session(ctx: Context<LockPickSession>, dir: u8, lev: u16) -> Result<()> {
        let a = ctx.accounts;
        let me = a.player.key();
        check_session(&a.session_token, &a.session_token.key(), &me, &a.signer.key())?;
        lock_pick_inner(&a.duel, &mut a.pick, &a.permission, &a.permission_program, &a.ephemeral_vault, &a.magic_program, me, dir, lev)
    }

    /// Rollup: call_round signed by the player's MagicBlock session key.
    pub fn call_round_session(ctx: Context<CallRoundSession>, dir: u8) -> Result<()> {
        let me = ctx.accounts.player.key();
        check_session(&ctx.accounts.session_token, &ctx.accounts.session_token.key(), &me, &ctx.accounts.signer.key())?;
        call_round_inner(&mut ctx.accounts.tournament, me, dir)
    }

    /// TEE rollup, either player (or the sponsor): once both picks are locked, copies them into the duel, makes both
    /// picks public, sets the entry price, starts the clock, schedules the MagicBlock crank that runs tick_duel every
    /// second, and sends the two Picks home (the keeper signs).
    pub fn start_private_duel<'info>(ctx: Context<'_, '_, '_, 'info, StartPrivateDuel<'info>>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let a = &ctx.accounts;
        require!(a.duel.status == duel_status::ROLLED && a.duel.picks_committed == 0, ClashyError::WrongStatus);
        check_no_change(&a.guard, Reach::Coin(a.duel.coin), now + ENTRY_WINDOW_SECS + a.duel.len_secs as i64 + VOID_GRACE_SECS + SETTLE_SLACK_SECS)?;
        require!(a.pick_a.locked && a.pick_b.locked, ClashyError::CommitsPending);
        let feed = coin_feed(&a.config, a.duel.coin)?;
        require_keys_eq!(a.price.key(), feed, ClashyError::FeedMismatch);
        let duel_key = a.duel.key();
        for (pick, permission) in [(&a.pick_a, &a.permission_a), (&a.pick_b, &a.permission_b)] {
            UpdateEphemeralPermissionCpi {
                payer: pick.to_account_info(),
                permissioned_account: pick.to_account_info(),
                permission: permission.to_account_info(),
                vault: a.ephemeral_vault.to_account_info(),
                magic_program: a.magic_program.to_account_info(),
                permission_program: a.permission_program.to_account_info(),
                authority: pick.to_account_info(),
                authority_is_signer: false,
                args: EphemeralMembersArgs { is_private: false, members: vec![] },
            }
            .invoke_signed(&[&[PICK_SEED, duel_key.as_ref(), pick.player.as_ref(), &[pick.bump]]])?;
        }
        let (sa, la, sb, lb) = (a.pick_a.side, a.pick_a.lev, a.pick_b.side, a.pick_b.lev);
        let d = &mut ctx.accounts.duel;
        d.side = [sa, sb];
        d.lev = [la, lb];
        d.picks_revealed = 0b11;
        // round 3 (R3-6): the entry is the first scheduled tick's price published after this request
        d.entry_price = 0;
        d.exit_price = 0;
        d.start_ts = now;
        d.status = duel_status::LIVE;
        let iterations = (ENTRY_WINDOW_SECS + d.len_secs as i64 + BELL_WINDOW_SECS + 5) * 1000 / TICK_MILLIS;
        d.exit(&crate::ID)?;
        let a = &ctx.accounts;
        schedule_ticks(&a.keeper, a.config.to_account_info(), a.duel.to_account_info(), a.price.to_account_info(), a.magic_fee_vault.to_account_info(), a.instructions.to_account_info(), a.magic_program.to_account_info(), a.magic_context.to_account_info(), crate::instruction::TickDuel {}, iterations)?;
        a.pick_a.exit(&crate::ID)?;
        a.pick_b.exit(&crate::ID)?;
        MagicIntentBundleBuilder::new(a.keeper.to_account_info(), a.magic_context.to_account_info(), a.magic_program.to_account_info())
            .magic_fee_vault(a.magic_fee_vault.to_account_info())
            .commit_and_undelegate(&[a.pick_a.to_account_info(), a.pick_b.to_account_info()])
            .build_and_invoke_signed(&[&[KEEPER_SEED, &[a.keeper.bump]]])?;
        Ok(())
    }

    /// TEE rollup, anyone: a private duel whose picks were never both locked (the setup and reveal windows are over)
    /// ends as a draw and goes home with its Picks; the settle Magic Action refunds both stakes, no rake.
    pub fn abandon_private_duel(ctx: Context<AbandonPrivateDuel>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let duel_key = ctx.accounts.duel.key();
        {
            let d = &mut ctx.accounts.duel;
            require!(d.status == duel_status::ROLLED, ClashyError::WrongStatus);
            require!(now > d.matched_at + DUEL_SETUP_SECS + DUEL_REVEAL_SECS, ClashyError::NotExpired);
            d.end_ts = now;
            d.ko = 0;
            d.winner = 0;
            d.status = duel_status::FINISHED;
            emit!(DuelFinished { duel: duel_key, coin: d.coin, entry_price: 0, exit_price: 0, pnl_bps: [0, 0], ko: 0, winner: 0 });
        }
        let action = settle_duel_action(&ctx.accounts.duel, duel_key, &ctx.accounts.config, ctx.accounts.payer.to_account_info());
        ctx.accounts.duel.exit(&crate::ID)?;
        MagicIntentBundleBuilder::new(ctx.accounts.payer.to_account_info(), ctx.accounts.magic_context.to_account_info(), ctx.accounts.magic_program.to_account_info())
            .commit_and_undelegate(&[ctx.accounts.duel.to_account_info(), ctx.accounts.pick_a.to_account_info(), ctx.accounts.pick_b.to_account_info()])
            .add_post_undelegate_actions([action])
            .build_and_invoke()?;
        Ok(())
    }

    /// Rollup, admin: brings a delegated price feed, calls board or squad channel home to Solana, so a deployment can move
    /// them to another rollup validator (for example from a regional rollup to MagicBlock's TEE rollup). Games and
    /// money accounts are refused: only the program's own flows send those home.
    pub fn admin_undelegate(ctx: Context<AdminUndelegate>) -> Result<()> {
        let info = ctx.accounts.target.to_account_info();
        {
            let data = info.try_borrow_data()?;
            require!(data.len() >= 8, ClashyError::WrongStatus);
            let disc = &data[..8];
            require!(
                disc == PriceFeed::DISCRIMINATOR || disc == Board::DISCRIMINATOR || disc == Channel::DISCRIMINATOR,
                ClashyError::WrongStatus
            );
        }
        MagicIntentBundleBuilder::new(ctx.accounts.authority.to_account_info(), ctx.accounts.magic_context.to_account_info(), ctx.accounts.magic_program.to_account_info())
            .commit_and_undelegate(&[info])
            .build_and_invoke()?;
        Ok(())
    }

    /// Solana, anyone: closes a Pick once its duel is settled or cancelled; the rent goes back to whoever paid the duel's.
    pub fn close_pick(ctx: Context<ClosePick>) -> Result<()> {
        let d = &ctx.accounts.duel;
        require!(d.status == duel_status::SETTLED || d.status == duel_status::CANCELLED, ClashyError::WrongStatus);
        Ok(())
    }
}

/// Cancels a game's crank once the tick that finished it has run, so MagicBlock's scheduler stops ticking a game that
/// has gone home (each later tick would fail on the undelegated account). Only the task's authority, the keeper, can
/// cancel it. Validator 1.1.1 reads just the authority; the SDK's second account slot gets the magic context.
#[allow(deprecated)]
fn cancel_ticks<'info>(keeper: &Account<'info, Keeper>, magic_context: AccountInfo<'info>, magic_program: AccountInfo<'info>, game: &Pubkey) -> Result<()> {
    let authority: &'info AccountInfo<'info> = Box::leak(Box::new(keeper.to_account_info()));
    let task_context: &'info AccountInfo<'info> = Box::leak(Box::new(magic_context));
    let magic: &'info AccountInfo<'info> = Box::leak(Box::new(magic_program));
    CancelCrankCpi { authority, task_context, magic_program: magic, crank_id: task_id(game) }
        .invoke_signed(&[&[KEEPER_SEED, &[keeper.bump]]])
        .map_err(Into::into)
}

/// Schedules a MagicBlock crank on the rollup that runs `tick` (tick_duel or tick_round) on this game every TICK_MILLIS,
/// paid and signed by the keeper PDA. The scheduled instruction's accounts are exactly TickDuel / TickRound's.
#[allow(deprecated, clippy::too_many_arguments)]
fn schedule_ticks<'info, T: anchor_lang::InstructionData>(
    keeper: &Account<'info, Keeper>,
    config: AccountInfo<'info>,
    game: AccountInfo<'info>,
    price: AccountInfo<'info>,
    fee_vault: AccountInfo<'info>,
    instructions: AccountInfo<'info>,
    magic_program: AccountInfo<'info>,
    magic_context: AccountInfo<'info>,
    tick: T,
    iterations: i64,
) -> Result<()> {
    let accounts = vec![
        AccountMeta::new(keeper.key(), false),
        AccountMeta::new_readonly(config.key(), false),
        AccountMeta::new(game.key(), false),
        AccountMeta::new_readonly(price.key(), false),
        AccountMeta::new(fee_vault.key(), false),
        // round 3 (R3-2): the tick reads the instructions sysvar to check it runs as this scheduled task
        AccountMeta::new_readonly(instructions.key(), false),
        // #[commit] appends magic_program, then magic_context
        AccountMeta::new_readonly(magic_program.key(), false),
        AccountMeta::new(magic_context.key(), false),
    ];
    let game_key = game.key();
    let infos = vec![keeper.to_account_info(), config, game, price, fee_vault, instructions, magic_program.clone(), magic_context];
    schedule_task(keeper, magic_program, game_key, accounts, infos, tick, iterations)
}

/// Schedules `tick` on the rollup every TICK_MILLIS for `iterations` runs, with exactly `metas` as its accounts, paid
/// and signed by the keeper PDA. The task id is derived from `game`, so cancel_ticks can stop it.
#[allow(deprecated)]
fn schedule_task<'info, T: anchor_lang::InstructionData>(
    keeper: &Account<'info, Keeper>,
    magic_program: AccountInfo<'info>,
    game: Pubkey,
    metas: Vec<AccountMeta>,
    infos: Vec<AccountInfo<'info>>,
    tick: T,
    iterations: i64,
) -> Result<()> {
    let ix = Instruction { program_id: crate::ID, accounts: metas, data: tick.data() };
    let task = task_id(&game);
    // ScheduleCrankCpi borrows its AccountInfos for the whole 'info lifetime; leaking these few (on the per-transaction
    // heap) gives it that.
    let payer: &'info AccountInfo<'info> = Box::leak(Box::new(keeper.to_account_info()));
    let magic: &'info AccountInfo<'info> = Box::leak(Box::new(magic_program));
    let infos: &'info [AccountInfo<'info>] = Box::leak(infos.into_boxed_slice());
    ScheduleCrankCpi {
        payer,
        magic_program: magic,
        instruction_accounts: infos,
        args: ScheduleTaskArgs { task_id: task, execution_interval_millis: TICK_MILLIS, iterations, instructions: vec![ix] },
    }
    .invoke_signed(&[&[KEEPER_SEED, &[keeper.bump]]])
    .map_err(Into::into)
}

/// MagicBlock's crank program. Validator 1.1.x runs a due task as a top-level `ExecuteCrank` instruction of this program
/// (signed by the validator, account 1 = the task authority's crank signer, ["crank-executor", authority] under it);
/// validator 2.x uses it for its legacy wrapper (validator-attested).
const CRANK_PROGRAM_ID: Pubkey = pubkey!("Crank11111111111111111111111111111111111111");
/// MagicBlock's Hydra crank program on the rollup. Validator 2.x stores each task in a Hydra crank
/// (["crank", sha256(authority, task id)]) and runs it as `Trigger(crank)` followed by the stored instruction, which
/// Hydra checks byte for byte; `Trigger` is refused before the task's next due slot.
const HYDRA_EPHEMERAL_ID: Pubkey = pubkey!("eHyd5BU8QffvHi4GnXwxrK4WpS7pM2x9UGKHBWii7mf");
const HYDRA_TRIGGER: u8 = 1;

/// The validator 1.1.x crank signer for tasks the keeper scheduled.
fn crank_signer_of(keeper: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"crank-executor", keeper.as_ref()], &CRANK_PROGRAM_ID).0
}

/// The validator 2.x Hydra crank holding the keeper's task for `game`.
fn hydra_crank_of(keeper: &Pubkey, game: &Pubkey) -> Pubkey {
    let seed = hashv(&[keeper.as_ref(), &task_id(game).to_le_bytes()]).to_bytes();
    Pubkey::find_program_address(&[b"crank", &seed], &HYDRA_EPHEMERAL_ID).0
}

/// Round 2 (N-3): whether the running instruction is the keeper's scheduled task for `game`, from the instructions
/// sysvar. Validator 1.1.x: the top-level instruction is the validator's `ExecuteCrank` for the keeper's crank signer.
/// Validator 2.x: the top-level instruction right before this one is Hydra's `Trigger` on the keeper's crank for this
/// game (Hydra only lets the stored instruction follow it, and only once the task is due), and this instruction is that
/// stored one (`stack_height` 1) or runs inside the validator's legacy wrapper. A player's own call has neither.
fn scheduled_by_keeper(ixs: &AccountInfo, keeper: &Pubkey, game: &Pubkey, stack_height: usize) -> Result<bool> {
    use anchor_lang::solana_program::sysvar::instructions::{load_current_index_checked, load_instruction_at_checked};
    let cur = load_current_index_checked(ixs)? as usize;
    let top = load_instruction_at_checked(cur, ixs)?;
    if top.program_id == CRANK_PROGRAM_ID
        && top.accounts.first().is_some_and(|m| m.is_signer)
        && top.accounts.get(1).is_some_and(|m| m.pubkey == crank_signer_of(keeper))
    {
        return Ok(true);
    }
    let wraps_this = (top.program_id == crate::ID && stack_height == 1) || top.program_id == CRANK_PROGRAM_ID;
    if !wraps_this || cur == 0 {
        return Ok(false);
    }
    let prev = load_instruction_at_checked(cur - 1, ixs)?;
    Ok(prev.program_id == HYDRA_EPHEMERAL_ID
        && prev.data == [HYDRA_TRIGGER]
        && prev.accounts.first().is_some_and(|m| m.pubkey == hydra_crank_of(keeper, game)))
}

/// The pinned rollup validator's magic fee vault ([b"magic-fee-vault", validator] under the delegation program): the
/// keeper is a delegated fee payer, and MagicBlock bills a delegated payer's commits and actions through this vault.
fn fee_vault_of(config: &Config) -> Pubkey {
    Pubkey::find_program_address(&[b"magic-fee-vault", config.er_validator.as_ref()], &DELEGATION_PROGRAM_ID).0
}

fn permission_of(account: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[PERMISSION_SEED, account.as_ref()], &ephemeral_rollups_sdk::consts::PERMISSION_PROGRAM_ID).0
}

// ====================================================================== accounts
//
// Money accounts: `vault` / `chest` are USDC token accounts at program PDAs, owned by the `auth` PDA.
// `payer` is whoever pays rent and fees (the sponsor in the app), never the source of a stake: stakes
// always come from the player's own USDC token account, signed by the player.

/// The rollup validator every delegation goes to: the one the admin pinned with set_er_validator (audit M3).
fn pinned_validator(config: &Config) -> Result<Pubkey> {
    require!(config.er_validator != Pubkey::default(), ClashyError::NoValidator);
    Ok(config.er_validator)
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(init, payer = authority, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    /// The stake currency (USDC).
    pub usdc_mint: Account<'info, Mint>,
    /// CHECK: the PDA that owns every vault token account; only its bump is stored.
    #[account(seeds = [AUTH_SEED], bump)]
    pub auth: UncheckedAccount<'info>,
    /// The treasury's USDC account (audit L-5: a wrong treasury would brick every settlement).
    #[account(token::mint = usdc_mint)]
    pub treasury_account: Account<'info, TokenAccount>,
    /// Audit H-3: initialize is gated on the upgrade authority, read from the program's ProgramData.
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ ClashyError::NotUpgradeAuthority)]
    pub program: Program<'info, crate::program::Clashy>,
    #[account(
        seeds = [crate::ID.as_ref()], bump, seeds::program = anchor_lang::solana_program::bpf_loader_upgradeable::ID,
        constraint = program_data.upgrade_authority_address == Some(authority.key()) @ ClashyError::NotUpgradeAuthority
    )]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct InitGuard<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ ClashyError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(init, payer = authority, space = 8 + Guard::INIT_SPACE, seeds = [GUARD_SEED], bump)]
    pub guard: Box<Account<'info, Guard>>,
    pub system_program: Program<'info, System>,
}

/// Admin instructions that may queue a timelocked change.
#[derive(Accounts)]
pub struct AdminGuarded<'info> {
    pub authority: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ ClashyError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [GUARD_SEED], bump = guard.bump)]
    pub guard: Box<Account<'info, Guard>>,
}

#[derive(Accounts)]
pub struct ApplyChange<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [GUARD_SEED], bump = guard.bump)]
    pub guard: Box<Account<'info, Guard>>,
    #[account(mut, seeds = [DESK_SEED], bump = desk.bump)]
    pub desk: Option<Box<Account<'info, Desk>>>,
    pub treasury: Option<Box<Account<'info, TokenAccount>>>,
}

#[derive(Accounts)]
pub struct AcceptAdmin<'info> {
    pub new_admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [GUARD_SEED], bump = guard.bump)]
    pub guard: Box<Account<'info, Guard>>,
}

#[derive(Accounts)]
#[instruction(coin: u8)]
pub struct InitFeed<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ ClashyError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(init, payer = authority, space = 8 + PriceFeed::INIT_SPACE, seeds = [FEED_SEED, &[coin]], bump)]
    pub feed: Account<'info, PriceFeed>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct PushPrice<'info> {
    pub crank: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = config.crank == crank.key() @ ClashyError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [FEED_SEED, &[feed.coin]], bump = feed.bump)]
    pub feed: Account<'info, PriceFeed>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(coin: u8)]
pub struct DelegateFeed<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ ClashyError::Unauthorized)]
    pub config: Account<'info, Config>,
    /// CHECK: the feed PDA for `coin`, checked by seeds.
    #[account(mut, del, seeds = [FEED_SEED, &[coin]], bump)]
    pub feed: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct SetVrfQueue<'info> {
    pub authority: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ ClashyError::Unauthorized)]
    pub config: Account<'info, Config>,
    /// CHECK: any MagicBlock VRF oracle queue; ownership is checked here.
    #[account(owner = VRF_PROGRAM_ID @ ClashyError::InvalidQueue)]
    pub queue: UncheckedAccount<'info>,
}

#[derive(Accounts)]
#[instruction(coin: u8)]
pub struct InitBaseFeed<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ ClashyError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(init, payer = authority, space = 8 + PriceFeed::INIT_SPACE, seeds = [BASE_FEED_SEED, &[coin]], bump)]
    pub feed: Account<'info, PriceFeed>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct PushBasePrice<'info> {
    pub crank: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = config.crank == crank.key() @ ClashyError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [BASE_FEED_SEED, &[feed.coin]], bump = feed.bump)]
    pub feed: Account<'info, PriceFeed>,
}

#[derive(Accounts)]
#[instruction(coin: u8)]
pub struct SetFeedBand<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ ClashyError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [GUARD_SEED], bump = guard.bump)]
    pub guard: Box<Account<'info, Guard>>,
    #[account(init_if_needed, payer = authority, space = 8 + FeedBand::INIT_SPACE, seeds = [BAND_SEED, &[coin]], bump)]
    pub band: Box<Account<'info, FeedBand>>,
    /// CHECK: the coin's base feed, if any: a band for a coin never pushed applies at once (setup).
    #[account(seeds = [BASE_FEED_SEED, &[coin]], bump)]
    pub base_feed: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
    /// CHECK: the coin's rollup feed, if any (round 4, R4-7): delegated or holding a price, it counts as pushed.
    #[account(seeds = [FEED_SEED, &[coin]], bump)]
    pub feed: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct InitPlayer<'info> {
    pub owner: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init, payer = payer, space = 8 + Player::INIT_SPACE, seeds = [PLAYER_SEED, owner.key().as_ref()], bump)]
    pub player: Account<'info, Player>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct OpenDuel<'info> {
    pub creator: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [PLAYER_SEED, creator.key().as_ref()], bump = player.bump)]
    pub player: Account<'info, Player>,
    #[account(mut, seeds = [PROFILE_SEED, creator.key().as_ref()], bump = profile.bump)]
    pub profile: Box<Account<'info, Profile>>,
    #[account(init, payer = payer, space = 8 + Duel::INIT_SPACE, seeds = [DUEL_SEED, creator.key().as_ref(), &nonce.to_le_bytes()], bump)]
    pub duel: Box<Account<'info, Duel>>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = creator)]
    pub creator_usdc: Box<Account<'info, TokenAccount>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    #[account(init, payer = payer, seeds = [VAULT_SEED, duel.key().as_ref()], bump, token::mint = usdc_mint, token::authority = auth)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct JoinDuel<'info> {
    pub joiner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [PLAYER_SEED, joiner.key().as_ref()], bump = player.bump)]
    pub player: Account<'info, Player>,
    #[account(mut, seeds = [PROFILE_SEED, joiner.key().as_ref()], bump = profile.bump)]
    pub profile: Box<Account<'info, Profile>>,
    #[account(mut, seeds = [DUEL_SEED, duel.creator.as_ref(), &duel.nonce.to_le_bytes()], bump = duel.bump)]
    pub duel: Box<Account<'info, Duel>>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = joiner)]
    pub joiner_usdc: Box<Account<'info, TokenAccount>>,
    /// CHECK: the duel's USDC vault, checked by seeds; the token program checks the transfer.
    #[account(mut, seeds = [VAULT_SEED, duel.key().as_ref()], bump = duel.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct AbortDuel<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [DUEL_SEED, duel.creator.as_ref(), &duel.nonce.to_le_bytes()], bump = duel.bump)]
    pub duel: Box<Account<'info, Duel>>,
    /// CHECK: the duel's USDC vault, checked by seeds.
    #[account(mut, seeds = [VAULT_SEED, duel.key().as_ref()], bump = duel.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = duel.creator)]
    pub creator_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = duel.joiner)]
    pub joiner_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = config.treasury @ ClashyError::PayoutMismatch)]
    pub treasury: Box<Account<'info, TokenAccount>>,
    /// CHECK: gets the vault's rent back; must be who paid it.
    #[account(mut, address = duel.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct CancelDuel<'info> {
    pub signer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [DUEL_SEED, duel.creator.as_ref(), &duel.nonce.to_le_bytes()], bump = duel.bump)]
    pub duel: Box<Account<'info, Duel>>,
    /// CHECK: the duel's USDC vault, checked by seeds.
    #[account(mut, seeds = [VAULT_SEED, duel.key().as_ref()], bump = duel.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = duel.creator)]
    pub creator_usdc: Box<Account<'info, TokenAccount>>,
    /// CHECK: gets the vault's rent back; must be who paid it.
    #[account(mut, address = duel.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[vrf]
#[derive(Accounts)]
pub struct RequestCoinRoll<'info> {
    /// One of the duel's two players.
    pub player: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [DUEL_SEED, duel.creator.as_ref(), &duel.nonce.to_le_bytes()], bump = duel.bump)]
    pub duel: Account<'info, Duel>,
    /// CHECK: the MagicBlock VRF base queue, checked in the handler.
    #[account(mut)]
    pub oracle_queue: UncheckedAccount<'info>,
}

#[vrf_callback]
#[derive(Accounts)]
pub struct CoinRollCallback<'info> {
    /// MagicBlock VRF's scoped identity for this program: only the VRF program can sign as it.
    #[account(address = VRF_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [DUEL_SEED, duel.creator.as_ref(), &duel.nonce.to_le_bytes()], bump = duel.bump)]
    pub duel: Account<'info, Duel>,
}

#[derive(Accounts)]
pub struct PlayerDuel<'info> {
    pub signer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [DUEL_SEED, duel.creator.as_ref(), &duel.nonce.to_le_bytes()], bump = duel.bump)]
    pub duel: Account<'info, Duel>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(creator: Pubkey, nonce: u64)]
pub struct DelegateDuel<'info> {
    /// One of the duel's two players.
    pub player: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    /// CHECK: the duel PDA, checked by seeds. Must be rolled with both picks revealed.
    #[account(mut, del, seeds = [DUEL_SEED, creator.as_ref(), &nonce.to_le_bytes()], bump)]
    pub duel: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct RunDuel<'info> {
    pub signer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [DUEL_SEED, duel.creator.as_ref(), &duel.nonce.to_le_bytes()], bump = duel.bump)]
    pub duel: Account<'info, Duel>,
    /// CHECK: validated against the configured feed for the duel's coin.
    pub price: UncheckedAccount<'info>,
    #[account(seeds = [GUARD_SEED], bump = guard.bump)]
    pub guard: Box<Account<'info, Guard>>,
}

#[commit]
#[derive(Accounts)]
pub struct CheckDuel<'info> {
    /// Round 3 (R3-2): the crank (the backup scorer) only.
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = config.crank == payer.key() @ ClashyError::NotCrank)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [DUEL_SEED, duel.creator.as_ref(), &duel.nonce.to_le_bytes()], bump = duel.bump)]
    pub duel: Account<'info, Duel>,
    /// CHECK: validated against the configured feed for the duel's coin.
    pub price: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct SettleDuel<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [DUEL_SEED, duel.creator.as_ref(), &duel.nonce.to_le_bytes()], bump = duel.bump)]
    pub duel: Box<Account<'info, Duel>>,
    /// CHECK: the duel's USDC vault, checked by seeds.
    #[account(mut, seeds = [VAULT_SEED, duel.key().as_ref()], bump = duel.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = duel.creator)]
    pub creator_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = duel.joiner)]
    pub joiner_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [PLAYER_SEED, duel.creator.as_ref()], bump = creator_player.bump)]
    pub creator_player: Box<Account<'info, Player>>,
    #[account(mut, seeds = [PLAYER_SEED, duel.joiner.as_ref()], bump = joiner_player.bump)]
    pub joiner_player: Box<Account<'info, Player>>,
    #[account(mut, address = config.treasury @ ClashyError::PayoutMismatch)]
    pub treasury: Box<Account<'info, TokenAccount>>,
    /// CHECK: gets the vault's rent back; must be who paid it.
    #[account(mut, address = duel.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct InitKeeper<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ ClashyError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(init, payer = authority, space = 8 + Keeper::INIT_SPACE, seeds = [KEEPER_SEED], bump)]
    pub keeper: Account<'info, Keeper>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateKeeper<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ ClashyError::Unauthorized)]
    pub config: Account<'info, Config>,
    /// CHECK: the keeper PDA, checked by seeds.
    #[account(mut, del, seeds = [KEEPER_SEED], bump)]
    pub keeper: AccountInfo<'info>,
}

/// Rollup: start a duel or a Royale (`game`) and schedule its MagicBlock crank.
#[derive(Accounts)]
pub struct StartCranked<'info> {
    pub signer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: the duel or tournament; its seeds are checked in the handler.
    #[account(mut, owner = crate::ID)]
    pub game: UncheckedAccount<'info>,
    /// CHECK: validated against the configured feed for the game's coin.
    pub price: UncheckedAccount<'info>,
    /// CHECK: the pinned validator's magic fee vault (the keeper is a delegated fee payer).
    #[account(mut, address = fee_vault_of(&config))]
    pub magic_fee_vault: UncheckedAccount<'info>,
    #[account(mut, seeds = [KEEPER_SEED], bump = keeper.bump)]
    pub keeper: Box<Account<'info, Keeper>>,
    #[account(seeds = [GUARD_SEED], bump = guard.bump)]
    pub guard: Box<Account<'info, Guard>>,
    /// CHECK: MagicBlock's magic context (the scheduled ticks commit through it).
    #[account(mut, address = ephemeral_rollups_sdk::consts::MAGIC_CONTEXT_ID)]
    pub magic_context: UncheckedAccount<'info>,
    /// CHECK: MagicBlock's magic program (schedules the crank).
    #[account(address = ephemeral_rollups_sdk::consts::MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar; the scheduled ticks read it (round 3, R3-2).
    #[account(address = anchor_lang::solana_program::sysvar::instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
}

/// The crank's duel tick. Account order is the order schedule_ticks writes.
#[commit]
#[derive(Accounts)]
pub struct TickDuel<'info> {
    #[account(mut, seeds = [KEEPER_SEED], bump = keeper.bump)]
    pub keeper: Box<Account<'info, Keeper>>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [DUEL_SEED, duel.creator.as_ref(), &duel.nonce.to_le_bytes()], bump = duel.bump)]
    pub duel: Box<Account<'info, Duel>>,
    /// CHECK: validated against the configured feed for the duel's coin.
    pub price: UncheckedAccount<'info>,
    /// CHECK: the pinned validator's magic fee vault (the keeper is a delegated fee payer).
    #[account(mut, address = fee_vault_of(&config))]
    pub magic_fee_vault: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar (round 3, R3-2): tick_duel runs only as the keeper's scheduled task for this duel.
    #[account(address = anchor_lang::solana_program::sysvar::instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
}

/// The crank's Royale tick. Account order is the order schedule_ticks writes.
#[commit]
#[derive(Accounts)]
pub struct TickRound<'info> {
    #[account(mut, seeds = [KEEPER_SEED], bump = keeper.bump)]
    pub keeper: Box<Account<'info, Keeper>>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [TOUR_SEED, tournament.creator.as_ref(), &tournament.nonce.to_le_bytes()], bump = tournament.bump)]
    pub tournament: Box<Account<'info, Tournament>>,
    /// CHECK: validated against the configured feed for the tournament coin.
    pub price: UncheckedAccount<'info>,
    /// CHECK: the pinned validator's magic fee vault (the keeper is a delegated fee payer).
    #[account(mut, address = fee_vault_of(&config))]
    pub magic_fee_vault: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar (round 3, R3-2): tick_round runs only as the keeper's scheduled task for this Royale.
    #[account(address = anchor_lang::solana_program::sysvar::instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct OpenPrivatePicks<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [DUEL_SEED, duel.creator.as_ref(), &duel.nonce.to_le_bytes()], bump = duel.bump)]
    pub duel: Box<Account<'info, Duel>>,
    #[account(init, payer = payer, space = 8 + Pick::INIT_SPACE, seeds = [PICK_SEED, duel.key().as_ref(), duel.creator.as_ref()], bump)]
    pub pick_a: Box<Account<'info, Pick>>,
    #[account(init, payer = payer, space = 8 + Pick::INIT_SPACE, seeds = [PICK_SEED, duel.key().as_ref(), duel.joiner.as_ref()], bump)]
    pub pick_b: Box<Account<'info, Pick>>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(creator: Pubkey, nonce: u64)]
pub struct DelegatePrivateDuel<'info> {
    /// One of the duel's two players.
    pub player: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    /// CHECK: the duel PDA, checked by seeds.
    #[account(mut, del, seeds = [DUEL_SEED, creator.as_ref(), &nonce.to_le_bytes()], bump)]
    pub duel: AccountInfo<'info>,
    /// CHECK: the creator's Pick, checked by seeds in the handler's delegation.
    #[account(mut, del)]
    pub pick_a: AccountInfo<'info>,
    /// CHECK: the joiner's Pick.
    #[account(mut, del)]
    pub pick_b: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct LockPick<'info> {
    pub player: Signer<'info>,
    #[account(seeds = [DUEL_SEED, duel.creator.as_ref(), &duel.nonce.to_le_bytes()], bump = duel.bump)]
    pub duel: Account<'info, Duel>,
    #[account(mut, seeds = [PICK_SEED, duel.key().as_ref(), player.key().as_ref()], bump = pick.bump)]
    pub pick: Account<'info, Pick>,
    /// CHECK: the Pick's MagicBlock permission PDA.
    #[account(mut, address = permission_of(&pick.key()))]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: MagicBlock permission program.
    #[account(address = ephemeral_rollups_sdk::consts::PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: MagicBlock ephemeral vault.
    #[account(mut, address = ephemeral_rollups_sdk::consts::EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: MagicBlock magic program.
    #[account(address = ephemeral_rollups_sdk::consts::MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct StartPrivateDuel<'info> {
    pub signer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [DUEL_SEED, duel.creator.as_ref(), &duel.nonce.to_le_bytes()], bump = duel.bump)]
    pub duel: Box<Account<'info, Duel>>,
    #[account(mut, seeds = [PICK_SEED, duel.key().as_ref(), duel.creator.as_ref()], bump = pick_a.bump)]
    pub pick_a: Box<Account<'info, Pick>>,
    #[account(mut, seeds = [PICK_SEED, duel.key().as_ref(), duel.joiner.as_ref()], bump = pick_b.bump)]
    pub pick_b: Box<Account<'info, Pick>>,
    #[account(seeds = [GUARD_SEED], bump = guard.bump)]
    pub guard: Box<Account<'info, Guard>>,
    /// CHECK: pick_a's permission PDA.
    #[account(mut, address = permission_of(&pick_a.key()))]
    pub permission_a: UncheckedAccount<'info>,
    /// CHECK: pick_b's permission PDA.
    #[account(mut, address = permission_of(&pick_b.key()))]
    pub permission_b: UncheckedAccount<'info>,
    /// CHECK: validated against the configured feed for the duel's coin.
    pub price: UncheckedAccount<'info>,
    /// CHECK: the pinned validator's magic fee vault (the keeper is a delegated fee payer).
    #[account(mut, address = fee_vault_of(&config))]
    pub magic_fee_vault: UncheckedAccount<'info>,
    #[account(mut, seeds = [KEEPER_SEED], bump = keeper.bump)]
    pub keeper: Box<Account<'info, Keeper>>,
    /// CHECK: MagicBlock permission program.
    #[account(address = ephemeral_rollups_sdk::consts::PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: MagicBlock ephemeral vault.
    #[account(mut, address = ephemeral_rollups_sdk::consts::EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: MagicBlock magic context.
    #[account(mut, address = ephemeral_rollups_sdk::consts::MAGIC_CONTEXT_ID)]
    pub magic_context: UncheckedAccount<'info>,
    /// CHECK: MagicBlock magic program.
    #[account(address = ephemeral_rollups_sdk::consts::MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar; the scheduled ticks read it (round 3, R3-2).
    #[account(address = anchor_lang::solana_program::sysvar::instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
}

#[commit]
#[derive(Accounts)]
pub struct AbandonPrivateDuel<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [DUEL_SEED, duel.creator.as_ref(), &duel.nonce.to_le_bytes()], bump = duel.bump)]
    pub duel: Box<Account<'info, Duel>>,
    #[account(mut, seeds = [PICK_SEED, duel.key().as_ref(), duel.creator.as_ref()], bump = pick_a.bump)]
    pub pick_a: Box<Account<'info, Pick>>,
    #[account(mut, seeds = [PICK_SEED, duel.key().as_ref(), duel.joiner.as_ref()], bump = pick_b.bump)]
    pub pick_b: Box<Account<'info, Pick>>,
}

#[derive(Accounts)]
pub struct ClosePick<'info> {
    #[account(mut, close = rent_payer, seeds = [PICK_SEED, duel.key().as_ref(), pick.player.as_ref()], bump = pick.bump, has_one = duel @ ClashyError::WrongStatus)]
    pub pick: Account<'info, Pick>,
    pub duel: Box<Account<'info, Duel>>,
    /// CHECK: gets the Pick's rent back; must be whoever paid the duel's.
    #[account(mut, address = duel.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
}

#[commit]
#[derive(Accounts)]
pub struct AdminUndelegate<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ ClashyError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: a delegated PriceFeed, Board or Channel of this program (checked by discriminator in the handler).
    #[account(mut, owner = crate::ID)]
    pub target: UncheckedAccount<'info>,
}

/// lock_pick signed by a MagicBlock session key: `signer` is the session key, `player` the wallet it acts for.
#[derive(Accounts)]
pub struct LockPickSession<'info> {
    pub signer: Signer<'info>,
    /// CHECK: the player the session acts for; bound by the session token and the Pick's seeds.
    pub player: UncheckedAccount<'info>,
    #[account(owner = session_keys::ID)]
    pub session_token: Account<'info, SessionTokenV2>,
    #[account(seeds = [DUEL_SEED, duel.creator.as_ref(), &duel.nonce.to_le_bytes()], bump = duel.bump)]
    pub duel: Account<'info, Duel>,
    #[account(mut, seeds = [PICK_SEED, duel.key().as_ref(), player.key().as_ref()], bump = pick.bump)]
    pub pick: Account<'info, Pick>,
    /// CHECK: the Pick's MagicBlock permission PDA.
    #[account(mut, address = permission_of(&pick.key()))]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: MagicBlock permission program.
    #[account(address = ephemeral_rollups_sdk::consts::PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: MagicBlock ephemeral vault.
    #[account(mut, address = ephemeral_rollups_sdk::consts::EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: MagicBlock magic program.
    #[account(address = ephemeral_rollups_sdk::consts::MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

/// call_round signed by a MagicBlock session key.
#[derive(Accounts)]
pub struct CallRoundSession<'info> {
    pub signer: Signer<'info>,
    /// CHECK: the player the session acts for; bound by the session token.
    pub player: UncheckedAccount<'info>,
    #[account(owner = session_keys::ID)]
    pub session_token: Account<'info, SessionTokenV2>,
    #[account(mut, seeds = [TOUR_SEED, tournament.creator.as_ref(), &tournament.nonce.to_le_bytes()], bump = tournament.bump)]
    pub tournament: Box<Account<'info, Tournament>>,
}

#[derive(Accounts)]
pub struct CloseDuel<'info> {
    #[account(mut, close = rent_payer, seeds = [DUEL_SEED, duel.creator.as_ref(), &duel.nonce.to_le_bytes()], bump = duel.bump)]
    pub duel: Box<Account<'info, Duel>>,
    /// CHECK: gets the duel's rent back; must be who paid it.
    #[account(mut, address = duel.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
}

#[derive(Accounts)]
#[instruction(name: String)]
pub struct CreateClan<'info> {
    pub founder: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [PLAYER_SEED, founder.key().as_ref()], bump = player.bump)]
    pub player: Box<Account<'info, Player>>,
    #[account(init, payer = payer, space = 8 + Clan::INIT_SPACE, seeds = [CLAN_SEED, name.as_bytes()], bump)]
    pub clan: Box<Account<'info, Clan>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    #[account(init, payer = payer, seeds = [CHEST_SEED, clan.key().as_ref()], bump, token::mint = usdc_mint, token::authority = auth)]
    pub chest: Box<Account<'info, TokenAccount>>,
    #[account(init, payer = payer, space = 8 + Member::INIT_SPACE, seeds = [MEMBER_SEED, clan.key().as_ref(), founder.key().as_ref()], bump)]
    pub member: Box<Account<'info, Member>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct JoinClan<'info> {
    pub wallet: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [PLAYER_SEED, wallet.key().as_ref()], bump = player.bump)]
    pub player: Account<'info, Player>,
    #[account(mut)]
    pub clan: Account<'info, Clan>,
    #[account(init, payer = payer, space = 8 + Member::INIT_SPACE, seeds = [MEMBER_SEED, clan.key().as_ref(), wallet.key().as_ref()], bump)]
    pub member: Account<'info, Member>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct LeaveClan<'info> {
    pub wallet: Signer<'info>,
    #[account(mut, seeds = [PLAYER_SEED, wallet.key().as_ref()], bump = player.bump)]
    pub player: Account<'info, Player>,
    #[account(mut)]
    pub clan: Account<'info, Clan>,
    /// Membership is proven by this account existing (seeds), not by the player's main squad.
    #[account(mut, close = rent_payer, seeds = [MEMBER_SEED, clan.key().as_ref(), wallet.key().as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
    /// CHECK: gets the member account's rent back; must be who paid it.
    #[account(mut, address = member.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ChestMove<'info> {
    pub wallet: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut)]
    pub clan: Box<Account<'info, Clan>>,
    #[account(mut, seeds = [MEMBER_SEED, clan.key().as_ref(), wallet.key().as_ref()], bump = member.bump)]
    pub member: Box<Account<'info, Member>>,
    /// CHECK: the clan's USDC chest, checked by seeds.
    #[account(mut, seeds = [CHEST_SEED, clan.key().as_ref()], bump = clan.chest_bump)]
    pub chest: UncheckedAccount<'info>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = wallet)]
    pub wallet_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    /// CHECK: this member's vote lock, if they ever voted (it may not exist); read in withdraw_chest.
    #[account(seeds = [VOTE_LOCK_SEED, clan.key().as_ref(), wallet.key().as_ref()], bump)]
    pub vote_lock: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Propose<'info> {
    pub wallet: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub clan: Account<'info, Clan>,
    #[account(seeds = [MEMBER_SEED, clan.key().as_ref(), wallet.key().as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
    #[account(init, payer = payer, space = 8 + Proposal::INIT_SPACE, seeds = [PROPOSAL_SEED, clan.key().as_ref(), &clan.proposals.to_le_bytes()], bump)]
    pub proposal: Account<'info, Proposal>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CastVote<'info> {
    pub wallet: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub clan: Account<'info, Clan>,
    #[account(seeds = [MEMBER_SEED, clan.key().as_ref(), wallet.key().as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
    #[account(mut, has_one = clan)]
    pub proposal: Account<'info, Proposal>,
    #[account(init, payer = payer, space = 8 + Vote::INIT_SPACE, seeds = [VOTE_SEED, proposal.key().as_ref(), wallet.key().as_ref()], bump)]
    pub vote: Account<'info, Vote>,
    #[account(init_if_needed, payer = payer, space = 8 + VoteLock::INIT_SPACE, seeds = [VOTE_LOCK_SEED, clan.key().as_ref(), wallet.key().as_ref()], bump)]
    pub vote_lock: Box<Account<'info, VoteLock>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CancelProposal<'info> {
    /// The proposer or the captain.
    pub signer: Signer<'info>,
    #[account(mut, address = proposal.clan)]
    pub clan: Account<'info, Clan>,
    #[account(mut)]
    pub proposal: Account<'info, Proposal>,
}

#[derive(Accounts)]
pub struct SetCaptain<'info> {
    pub signer: Signer<'info>,
    #[account(mut)]
    pub clan: Account<'info, Clan>,
    /// The new captain's membership in this squad.
    #[account(seeds = [MEMBER_SEED, clan.key().as_ref(), new_captain.wallet.as_ref()], bump = new_captain.bump)]
    pub new_captain: Account<'info, Member>,
    #[account(mut)]
    pub payer: Signer<'info>,
    /// The squad's captaincy record (round 2, N-1): who is captain and since when.
    #[account(init_if_needed, payer = payer, space = 8 + SquadTerm::INIT_SPACE, seeds = [SQUAD_SEED, clan.key().as_ref()], bump)]
    pub term: Box<Account<'info, SquadTerm>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ExecuteProposal<'info> {
    /// The captain; for a war trade (round 4), any member enlisted on the squad's side (checked in the handler).
    pub captain: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut)]
    pub clan: Box<Account<'info, Clan>>,
    #[account(mut, has_one = clan)]
    pub proposal: Box<Account<'info, Proposal>>,
    #[account(init, payer = payer, space = 8 + ClanPosition::INIT_SPACE, seeds = [POSITION_SEED, clan.key().as_ref(), &proposal.id.to_le_bytes()], bump)]
    pub position: Box<Account<'info, ClanPosition>>,
    /// CHECK: validated against the configured feed for the proposal's coin.
    pub price: UncheckedAccount<'info>,
    /// The clan's war, required while it is at war.
    pub war: Option<Account<'info, War>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RejectProposal<'info> {
    #[account(mut, address = proposal.clan)]
    pub clan: Account<'info, Clan>,
    #[account(mut)]
    pub proposal: Account<'info, Proposal>,
}

#[derive(Accounts)]
pub struct ClosePosition<'info> {
    /// The captain; for a position of a squad in a live war, only the crank, at the war's end (round 4, R4-3).
    pub closer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub clan: Account<'info, Clan>,
    #[account(mut, has_one = clan)]
    pub position: Account<'info, ClanPosition>,
    /// CHECK: validated against the coin's base feed.
    pub price: UncheckedAccount<'info>,
    /// The clan's war, needed while the clan is in one.
    pub war: Option<Account<'info, War>>,
}

/// Round 5 (R5-1): the crank prices war trades' entries.
#[derive(Accounts)]
pub struct MarkWarEntries<'info> {
    #[account(address = config.crank @ ClashyError::NotCrank)]
    pub crank: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [WAR_SEED, war.clan_a.as_ref(), war.clan_b.as_ref(), &war.nonce.to_le_bytes()], bump = war.bump)]
    pub war: Box<Account<'info, War>>,
}

/// Round 5 (R5-3): the crank marks a slice of a war's positions at the bell.
#[derive(Accounts)]
pub struct RingWarBell<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [WAR_SEED, war.clan_a.as_ref(), war.clan_b.as_ref(), &war.nonce.to_le_bytes()], bump = war.bump)]
    pub war: Box<Account<'info, War>>,
    /// CHECK: the coin's base feed; its address, owner and price are checked in read_price_at.
    pub base_feed: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseUnmarked<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [WAR_SEED, war.clan_a.as_ref(), war.clan_b.as_ref(), &war.nonce.to_le_bytes()], bump = war.bump)]
    pub war: Box<Account<'info, War>>,
    #[account(mut, address = war.clan_a)]
    pub clan_a: Box<Account<'info, Clan>>,
    #[account(mut, address = war.clan_b)]
    pub clan_b: Box<Account<'info, Clan>>,
}

#[derive(Accounts)]
pub struct MarkWarBell<'info> {
    #[account(address = config.crank @ ClashyError::NotCrank)]
    pub crank: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [WAR_SEED, war.clan_a.as_ref(), war.clan_b.as_ref(), &war.nonce.to_le_bytes()], bump = war.bump)]
    pub war: Box<Account<'info, War>>,
    #[account(mut, address = war.clan_a)]
    pub clan_a: Box<Account<'info, Clan>>,
    #[account(mut, address = war.clan_b)]
    pub clan_b: Box<Account<'info, Clan>>,
}

/// Round 5 (R3-9): the admin grows a pre-round-5 squad record to the current layout.
#[derive(Accounts)]
pub struct MigrateRecord<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ ClashyError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: a Clashy Proposal, Vote or ClanPosition of the old size (checked in the handler).
    #[account(mut, owner = crate::ID @ ClashyError::NotMigratable)]
    pub record: UncheckedAccount<'info>,
    /// CHECK: who paid the record's rent; written into it and paid back when it is closed.
    pub rent_payer: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CloseProposal<'info> {
    #[account(mut, close = rent_payer)]
    pub proposal: Box<Account<'info, Proposal>>,
    /// CHECK: gets the proposal's rent back; must be who paid it.
    #[account(mut, address = proposal.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseVote<'info> {
    #[account(mut, close = rent_payer)]
    pub vote: Box<Account<'info, Vote>>,
    /// CHECK: the vote's proposal (it may be closed already); its status is read in the handler.
    #[account(address = vote.proposal)]
    pub proposal: UncheckedAccount<'info>,
    /// CHECK: gets the vote's rent back; must be who paid it.
    #[account(mut, address = vote.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseClanPosition<'info> {
    #[account(mut, close = rent_payer)]
    pub position: Box<Account<'info, ClanPosition>>,
    /// CHECK: gets the position's rent back; must be who paid it.
    #[account(mut, address = position.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
}

#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct DeclareWar<'info> {
    pub captain: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, constraint = clan_a.captain == captain.key() @ ClashyError::NotCaptain)]
    pub clan_a: Box<Account<'info, Clan>>,
    pub clan_b: Box<Account<'info, Clan>>,
    #[account(init, payer = payer, space = 8 + War::INIT_SPACE, seeds = [WAR_SEED, clan_a.key().as_ref(), clan_b.key().as_ref(), &nonce.to_le_bytes()], bump)]
    pub war: Box<Account<'info, War>>,
    /// Round 3 (R3-1): what each side's members enlist, and later what each side is paid.
    #[account(init, payer = payer, space = 8 + WarPool::INIT_SPACE, seeds = [WAR_POOL_SEED, war.key().as_ref()], bump)]
    pub pool: Box<Account<'info, WarPool>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    #[account(init, payer = payer, seeds = [VAULT_SEED, war.key().as_ref()], bump, token::mint = usdc_mint, token::authority = auth)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    /// The squad rules (captain tenure, war notice).
    #[account(seeds = [GUARD_SEED], bump = guard.bump)]
    pub guard: Box<Account<'info, Guard>>,
    /// CHECK: squad A's captaincy record, if it has one (read in declare_war).
    #[account(seeds = [SQUAD_SEED, clan_a.key().as_ref()], bump)]
    pub term_a: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct AcceptWar<'info> {
    pub captain: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, address = war.clan_a)]
    pub clan_a: Box<Account<'info, Clan>>,
    #[account(mut, address = war.clan_b, constraint = clan_b.captain == captain.key() @ ClashyError::NotCaptain)]
    pub clan_b: Box<Account<'info, Clan>>,
    /// Pending admin changes (a rake rise can't land inside a war; a due one is applied here) and the squad rules.
    #[account(mut, seeds = [GUARD_SEED], bump = guard.bump)]
    pub guard: Box<Account<'info, Guard>>,
    #[account(mut, seeds = [WAR_SEED, war.clan_a.as_ref(), war.clan_b.as_ref(), &war.nonce.to_le_bytes()], bump = war.bump)]
    pub war: Box<Account<'info, War>>,
    #[account(mut, seeds = [WAR_POOL_SEED, war.key().as_ref()], bump = pool.bump)]
    pub pool: Box<Account<'info, WarPool>>,
    /// CHECK: squad A's captaincy record, if any.
    #[account(seeds = [SQUAD_SEED, clan_a.key().as_ref()], bump)]
    pub term_a: UncheckedAccount<'info>,
    /// CHECK: squad B's captaincy record, if any.
    #[account(seeds = [SQUAD_SEED, clan_b.key().as_ref()], bump)]
    pub term_b: UncheckedAccount<'info>,
    /// CHECK: A's captain's membership in B, if any (must hold no shares).
    #[account(seeds = [MEMBER_SEED, clan_b.key().as_ref(), clan_a.captain.as_ref()], bump)]
    pub a_captain_in_b: UncheckedAccount<'info>,
    /// CHECK: B's captain's membership in A, if any (must hold no shares).
    #[account(seeds = [MEMBER_SEED, clan_a.key().as_ref(), captain.key().as_ref()], bump)]
    pub b_captain_in_a: UncheckedAccount<'info>,
}

/// Round 3 (R3-1): a member of either squad enlists their own chest shares in a declared war.
#[derive(Accounts)]
pub struct EnlistWar<'info> {
    pub wallet: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// The member's squad: one of the war's two.
    #[account(mut)]
    pub clan: Box<Account<'info, Clan>>,
    #[account(mut, seeds = [MEMBER_SEED, clan.key().as_ref(), wallet.key().as_ref()], bump = member.bump)]
    pub member: Box<Account<'info, Member>>,
    /// CHECK: the squad's USDC chest, checked by seeds.
    #[account(mut, seeds = [CHEST_SEED, clan.key().as_ref()], bump = clan.chest_bump)]
    pub chest: UncheckedAccount<'info>,
    #[account(seeds = [WAR_SEED, war.clan_a.as_ref(), war.clan_b.as_ref(), &war.nonce.to_le_bytes()], bump = war.bump)]
    pub war: Box<Account<'info, War>>,
    #[account(mut, seeds = [WAR_POOL_SEED, war.key().as_ref()], bump = pool.bump)]
    pub pool: Box<Account<'info, WarPool>>,
    /// CHECK: the war's USDC vault, checked by seeds.
    #[account(mut, seeds = [VAULT_SEED, war.key().as_ref()], bump = war.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    #[account(init_if_needed, payer = payer, space = 8 + WarTicket::INIT_SPACE, seeds = [WAR_TICKET_SEED, war.key().as_ref(), wallet.key().as_ref()], bump)]
    pub ticket: Box<Account<'info, WarTicket>>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    /// CHECK: this member's vote lock, if they ever voted (it may not exist).
    #[account(seeds = [VOTE_LOCK_SEED, clan.key().as_ref(), wallet.key().as_ref()], bump)]
    pub vote_lock: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

/// Round 3 (R3-1): pays out one war ticket (see claim_war). Needs no War record: the pool holds everything.
#[derive(Accounts)]
pub struct ClaimWar<'info> {
    /// The ticket's owner while the war is only declared; anyone once it has settled, been cancelled or voided.
    pub signer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [WAR_POOL_SEED, pool.war.as_ref()], bump = pool.bump)]
    pub pool: Box<Account<'info, WarPool>>,
    #[account(mut, close = ticket_rent_payer, seeds = [WAR_TICKET_SEED, pool.war.as_ref(), ticket.wallet.as_ref()], bump = ticket.bump)]
    pub ticket: Box<Account<'info, WarTicket>>,
    /// CHECK: gets the ticket's rent back; must be who paid it.
    #[account(mut, address = ticket.rent_payer @ ClashyError::PayoutMismatch)]
    pub ticket_rent_payer: UncheckedAccount<'info>,
    /// CHECK: the war's USDC vault, checked by seeds.
    #[account(mut, seeds = [VAULT_SEED, pool.war.as_ref()], bump = pool.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    /// The ticket owner's own USDC account (payouts go nowhere else).
    #[account(mut, token::mint = config.usdc_mint, token::authority = ticket.wallet)]
    pub wallet_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = config.treasury @ ClashyError::PayoutMismatch)]
    pub treasury: Box<Account<'info, TokenAccount>>,
    /// CHECK: gets the pool's and the vault's rent back after the last claim; must be who paid them.
    #[account(mut, address = pool.rent_payer @ ClashyError::PayoutMismatch)]
    pub pool_rent_payer: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

/// Round 3 (R3-4): voids a live war whose open position can't be priced.
#[derive(Accounts)]
pub struct VoidWar<'info> {
    #[account(mut, address = war.clan_a)]
    pub clan_a: Box<Account<'info, Clan>>,
    #[account(mut, address = war.clan_b)]
    pub clan_b: Box<Account<'info, Clan>>,
    #[account(mut, seeds = [WAR_SEED, war.clan_a.as_ref(), war.clan_b.as_ref(), &war.nonce.to_le_bytes()], bump = war.bump)]
    pub war: Box<Account<'info, War>>,
    #[account(mut, seeds = [WAR_POOL_SEED, war.key().as_ref()], bump = pool.bump)]
    pub pool: Box<Account<'info, WarPool>>,
    /// An open position of either squad.
    pub position: Box<Account<'info, ClanPosition>>,
    /// The position's coin's base feed. Round 4: no longer read (a void depends only on the clock); kept so the
    /// instruction's accounts stay as clients know them.
    #[account(seeds = [BASE_FEED_SEED, &[position.coin]], bump = base_feed.bump)]
    pub base_feed: Box<Account<'info, PriceFeed>>,
}

#[derive(Accounts)]
pub struct CloseVoteLock<'info> {
    #[account(mut, close = rent_payer, seeds = [VOTE_LOCK_SEED, vote_lock.clan.as_ref(), vote_lock.wallet.as_ref()], bump = vote_lock.bump)]
    pub vote_lock: Box<Account<'info, VoteLock>>,
    /// CHECK: gets the lock's rent back; must be who paid it.
    #[account(mut, address = vote_lock.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseSquadTerm<'info> {
    #[account(mut, close = rent_payer, seeds = [SQUAD_SEED, term.clan.as_ref()], bump = term.bump)]
    pub term: Box<Account<'info, SquadTerm>>,
    /// CHECK: gets the record's rent back; must be who paid it.
    #[account(mut, address = term.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
    #[account(seeds = [GUARD_SEED], bump = guard.bump)]
    pub guard: Box<Account<'info, Guard>>,
}

#[derive(Accounts)]
pub struct CancelWar<'info> {
    /// Clan A's captain, or anyone once the war's accept-by time has passed.
    pub captain: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, address = war.clan_a)]
    pub clan_a: Box<Account<'info, Clan>>,
    /// CHECK: clan A's USDC chest, checked by seeds.
    #[account(mut, seeds = [CHEST_SEED, clan_a.key().as_ref()], bump = clan_a.chest_bump)]
    pub chest_a: UncheckedAccount<'info>,
    #[account(mut, seeds = [WAR_SEED, war.clan_a.as_ref(), war.clan_b.as_ref(), &war.nonce.to_le_bytes()], bump = war.bump)]
    pub war: Box<Account<'info, War>>,
    /// CHECK: the war's USDC vault, checked by seeds.
    #[account(mut, seeds = [VAULT_SEED, war.key().as_ref()], bump = war.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    /// CHECK: gets the vault's rent back; must be who paid it.
    #[account(mut, address = war.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    /// CHECK: the war's pool (round 3), checked by seeds; a war declared before round 3 has none.
    #[account(mut, seeds = [WAR_POOL_SEED, war.key().as_ref()], bump)]
    pub pool: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct SettleWar<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, address = war.clan_a)]
    pub clan_a: Box<Account<'info, Clan>>,
    #[account(mut, address = war.clan_b)]
    pub clan_b: Box<Account<'info, Clan>>,
    /// CHECK: clan A's USDC chest, checked by seeds.
    #[account(mut, seeds = [CHEST_SEED, clan_a.key().as_ref()], bump = clan_a.chest_bump)]
    pub chest_a: UncheckedAccount<'info>,
    /// CHECK: clan B's USDC chest, checked by seeds.
    #[account(mut, seeds = [CHEST_SEED, clan_b.key().as_ref()], bump = clan_b.chest_bump)]
    pub chest_b: UncheckedAccount<'info>,
    #[account(mut, seeds = [WAR_SEED, war.clan_a.as_ref(), war.clan_b.as_ref(), &war.nonce.to_le_bytes()], bump = war.bump)]
    pub war: Box<Account<'info, War>>,
    /// CHECK: the war's USDC vault, checked by seeds.
    #[account(mut, seeds = [VAULT_SEED, war.key().as_ref()], bump = war.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    #[account(mut, address = config.treasury @ ClashyError::PayoutMismatch)]
    pub treasury: Box<Account<'info, TokenAccount>>,
    /// CHECK: gets the vault's rent back; must be who paid it.
    #[account(mut, address = war.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    /// CHECK: the war's pool (round 3), checked by seeds; a war accepted before round 3 has none.
    #[account(mut, seeds = [WAR_POOL_SEED, war.key().as_ref()], bump)]
    pub pool: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseWar<'info> {
    #[account(mut, close = rent_payer, seeds = [WAR_SEED, war.clan_a.as_ref(), war.clan_b.as_ref(), &war.nonce.to_le_bytes()], bump = war.bump)]
    pub war: Box<Account<'info, War>>,
    /// CHECK: gets the war's rent back; must be who paid it.
    #[account(mut, address = war.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseTournament<'info> {
    #[account(mut, close = rent_payer, seeds = [TOUR_SEED, tournament.creator.as_ref(), &tournament.nonce.to_le_bytes()], bump = tournament.bump)]
    pub tournament: Box<Account<'info, Tournament>>,
    /// CHECK: gets the Royale's rent back; must be who paid it.
    #[account(mut, address = tournament.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
}

#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct CreateTournament<'info> {
    pub creator: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// Audit H-2: only a player with a profile can open a Royale lobby (the sponsor pays its rent).
    #[account(seeds = [PROFILE_SEED, creator.key().as_ref()], bump = profile.bump)]
    pub profile: Box<Account<'info, Profile>>,
    #[account(init, payer = payer, space = 8 + Tournament::INIT_SPACE, seeds = [TOUR_SEED, creator.key().as_ref(), &nonce.to_le_bytes()], bump)]
    pub tournament: Box<Account<'info, Tournament>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    #[account(init, payer = payer, seeds = [VAULT_SEED, tournament.key().as_ref()], bump, token::mint = usdc_mint, token::authority = auth)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct JoinTournament<'info> {
    pub player: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [PROFILE_SEED, player.key().as_ref()], bump = profile.bump)]
    pub profile: Box<Account<'info, Profile>>,
    #[account(mut, seeds = [TOUR_SEED, tournament.creator.as_ref(), &tournament.nonce.to_le_bytes()], bump = tournament.bump)]
    pub tournament: Box<Account<'info, Tournament>>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = player)]
    pub player_usdc: Box<Account<'info, TokenAccount>>,
    /// CHECK: the tournament's USDC vault, checked by seeds.
    #[account(mut, seeds = [VAULT_SEED, tournament.key().as_ref()], bump = tournament.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct CancelTournament<'info> {
    pub signer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [TOUR_SEED, tournament.creator.as_ref(), &tournament.nonce.to_le_bytes()], bump = tournament.bump)]
    pub tournament: Box<Account<'info, Tournament>>,
    /// CHECK: the tournament's USDC vault, checked by seeds.
    #[account(mut, seeds = [VAULT_SEED, tournament.key().as_ref()], bump = tournament.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    /// CHECK: gets the vault's rent back; must be who paid it.
    #[account(mut, address = tournament.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[vrf]
#[derive(Accounts)]
pub struct RequestTournamentCoin<'info> {
    pub creator: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [TOUR_SEED, tournament.creator.as_ref(), &tournament.nonce.to_le_bytes()], bump = tournament.bump)]
    pub tournament: Account<'info, Tournament>,
    /// CHECK: the MagicBlock VRF base queue, checked in the handler.
    #[account(mut)]
    pub oracle_queue: UncheckedAccount<'info>,
}

#[vrf_callback]
#[derive(Accounts)]
pub struct TournamentCoinCallback<'info> {
    /// MagicBlock VRF's scoped identity for this program: only the VRF program can sign as it.
    #[account(address = VRF_IDENTITY)]
    pub vrf_program_identity: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [TOUR_SEED, tournament.creator.as_ref(), &tournament.nonce.to_le_bytes()], bump = tournament.bump)]
    pub tournament: Account<'info, Tournament>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(creator: Pubkey, nonce: u64)]
pub struct DelegateTournament<'info> {
    /// The tournament's creator.
    pub host: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    /// CHECK: the tournament PDA, checked by seeds.
    #[account(mut, del, seeds = [TOUR_SEED, creator.as_ref(), &nonce.to_le_bytes()], bump)]
    pub tournament: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct RunTournament<'info> {
    pub signer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [TOUR_SEED, tournament.creator.as_ref(), &tournament.nonce.to_le_bytes()], bump = tournament.bump)]
    pub tournament: Account<'info, Tournament>,
    /// CHECK: validated against the configured feed for the tournament coin.
    pub price: UncheckedAccount<'info>,
    #[account(seeds = [GUARD_SEED], bump = guard.bump)]
    pub guard: Box<Account<'info, Guard>>,
}

#[derive(Accounts)]
pub struct CallRound<'info> {
    pub player: Signer<'info>,
    #[account(mut, seeds = [TOUR_SEED, tournament.creator.as_ref(), &tournament.nonce.to_le_bytes()], bump = tournament.bump)]
    pub tournament: Account<'info, Tournament>,
}

#[commit]
#[derive(Accounts)]
pub struct VoidTournament<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [TOUR_SEED, tournament.creator.as_ref(), &tournament.nonce.to_le_bytes()], bump = tournament.bump)]
    pub tournament: Account<'info, Tournament>,
}

#[commit]
#[derive(Accounts)]
pub struct VoidDuel<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [DUEL_SEED, duel.creator.as_ref(), &duel.nonce.to_le_bytes()], bump = duel.bump)]
    pub duel: Account<'info, Duel>,
}

#[commit]
#[derive(Accounts)]
pub struct ResolveRound<'info> {
    /// Round 3 (R3-2): the crank (the backup scorer) only.
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = config.crank == payer.key() @ ClashyError::NotCrank)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [TOUR_SEED, tournament.creator.as_ref(), &tournament.nonce.to_le_bytes()], bump = tournament.bump)]
    pub tournament: Account<'info, Tournament>,
    /// CHECK: validated against the configured feed for the tournament coin.
    pub price: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct SettleTournament<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [TOUR_SEED, tournament.creator.as_ref(), &tournament.nonce.to_le_bytes()], bump = tournament.bump)]
    pub tournament: Box<Account<'info, Tournament>>,
    /// CHECK: the tournament's USDC vault, checked by seeds.
    #[account(mut, seeds = [VAULT_SEED, tournament.key().as_ref()], bump = tournament.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    #[account(mut, address = config.treasury @ ClashyError::PayoutMismatch)]
    pub treasury: Box<Account<'info, TokenAccount>>,
    /// CHECK: gets the vault's rent back; must be who paid it.
    #[account(mut, address = tournament.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(name: String)]
pub struct CreateProfile<'info> {
    pub owner: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init, payer = payer, space = 8 + Profile::INIT_SPACE, seeds = [PROFILE_SEED, owner.key().as_ref()], bump)]
    pub profile: Box<Account<'info, Profile>>,
    #[account(init, payer = payer, space = 8 + Handle::INIT_SPACE, seeds = [HANDLE_SEED, name.as_bytes()], bump)]
    pub handle: Account<'info, Handle>,
    #[account(init_if_needed, payer = payer, space = 8 + Registry::INIT_SPACE, seeds = [REGISTRY_SEED], bump)]
    pub registry: Account<'info, Registry>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct OwnProfile<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [PROFILE_SEED, owner.key().as_ref()], bump = profile.bump, has_one = owner)]
    pub profile: Box<Account<'info, Profile>>,
}

#[derive(Accounts)]
pub struct OpenStash<'info> {
    pub owner: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = payer, space = 8 + Stash::INIT_SPACE, seeds = [STASH_SEED, owner.key().as_ref()], bump)]
    pub stash: Box<Account<'info, Stash>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    #[account(init, payer = payer, seeds = [STASH_VAULT_SEED, owner.key().as_ref()], bump, token::mint = usdc_mint, token::authority = auth)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct StashOwner<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [STASH_SEED, owner.key().as_ref()], bump = stash.bump, has_one = owner)]
    pub stash: Box<Account<'info, Stash>>,
}

#[derive(Accounts)]
pub struct StashMove<'info> {
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [PROFILE_SEED, owner.key().as_ref()], bump = profile.bump, has_one = owner)]
    pub profile: Box<Account<'info, Profile>>,
    #[account(mut, seeds = [STASH_SEED, owner.key().as_ref()], bump = stash.bump, has_one = owner)]
    pub stash: Box<Account<'info, Stash>>,
    /// CHECK: the Stash's USDC vault, checked by seeds; the token program checks the transfer.
    #[account(mut, seeds = [STASH_VAULT_SEED, owner.key().as_ref()], bump = stash.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = owner)]
    pub owner_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(id: u8)]
pub struct OpenChannel<'info> {
    pub wallet: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub clan: Box<Account<'info, Clan>>,
    #[account(seeds = [MEMBER_SEED, clan.key().as_ref(), wallet.key().as_ref()], bump = member.bump)]
    pub member: Box<Account<'info, Member>>,
    #[account(init, payer = payer, space = 8 + std::mem::size_of::<Channel>(), seeds = [CHANNEL_SEED, clan.key().as_ref(), &[id]], bump)]
    pub channel: AccountLoader<'info, Channel>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(clan: Pubkey, id: u8)]
pub struct DelegateChannel<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    pub wallet: Signer<'info>,
    #[account(seeds = [MEMBER_SEED, clan.as_ref(), wallet.key().as_ref()], bump = member.bump)]
    pub member: Box<Account<'info, Member>>,
    /// CHECK: the channel PDA, checked by seeds.
    #[account(mut, del, seeds = [CHANNEL_SEED, clan.as_ref(), &[id]], bump)]
    pub channel: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct PostMessage<'info> {
    pub author: Signer<'info>,
    #[account(mut, owner = crate::ID)]
    pub channel: AccountLoader<'info, Channel>,
    /// The author's membership in the channel's clan (the handler checks it is the same clan).
    #[account(seeds = [MEMBER_SEED, member.clan.as_ref(), author.key().as_ref()], bump = member.bump, constraint = member.wallet == author.key() @ ClashyError::NotMember)]
    pub member: Box<Account<'info, Member>>,
}

/// The Orca Whirlpool accounts one stock swap touches.
#[derive(Accounts)]
pub struct StockSwap<'info> {
    /// CHECK: an Orca Whirlpool pool; its mints and vaults are checked in the handler.
    #[account(mut, owner = WHIRLPOOL_PROGRAM_ID @ ClashyError::BadPool)]
    pub whirlpool: UncheckedAccount<'info>,
    /// CHECK: the tokenized stock's mint (Token-2022); checked against the pool.
    pub stock_mint: UncheckedAccount<'info>,
    /// CHECK: USDC's mint; checked against the config.
    pub usdc_mint: UncheckedAccount<'info>,
    /// CHECK: the player's own token account for the stock; mint and owner checked in the handler.
    #[account(mut)]
    pub owner_stock: UncheckedAccount<'info>,
    /// CHECK: the pool's vault A, checked against the pool.
    #[account(mut)]
    pub vault_a: UncheckedAccount<'info>,
    /// CHECK: the pool's vault B, checked against the pool.
    #[account(mut)]
    pub vault_b: UncheckedAccount<'info>,
    /// CHECK: tick array checked by the Whirlpool program.
    #[account(mut)]
    pub tick_array_0: UncheckedAccount<'info>,
    /// CHECK: tick array checked by the Whirlpool program.
    #[account(mut)]
    pub tick_array_1: UncheckedAccount<'info>,
    /// CHECK: tick array checked by the Whirlpool program.
    #[account(mut)]
    pub tick_array_2: UncheckedAccount<'info>,
    /// CHECK: the pool's oracle PDA, checked by the Whirlpool program.
    #[account(mut)]
    pub oracle: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    /// CHECK: the Token-2022 program.
    #[account(address = anchor_spl::token_2022::ID)]
    pub token_2022_program: UncheckedAccount<'info>,
    /// CHECK: the SPL Memo program (Whirlpool's swap_v2 asks for it).
    #[account(address = MEMO_PROGRAM_ID)]
    pub memo_program: UncheckedAccount<'info>,
    /// CHECK: Orca Whirlpool.
    #[account(address = WHIRLPOOL_PROGRAM_ID)]
    pub whirlpool_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct StashInvest<'info> {
    pub owner: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = sw.usdc_mint.key() == config.usdc_mint @ ClashyError::BadPool)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [PROFILE_SEED, owner.key().as_ref()], bump = profile.bump, has_one = owner)]
    pub profile: Box<Account<'info, Profile>>,
    #[account(seeds = [STASH_SEED, owner.key().as_ref()], bump = stash.bump, has_one = owner)]
    pub stash: Box<Account<'info, Stash>>,
    /// CHECK: the Stash's USDC vault, checked by seeds.
    #[account(mut, seeds = [STASH_VAULT_SEED, owner.key().as_ref()], bump = stash.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    #[account(init_if_needed, payer = payer, space = 8 + Holding::INIT_SPACE, seeds = [HOLDING_SEED, owner.key().as_ref(), sw.stock_mint.key().as_ref()], bump)]
    pub holding: Box<Account<'info, Holding>>,
    /// The treasury's USDC account: receives the protocol fee on every Stash trade.
    #[account(mut, address = config.treasury @ ClashyError::PayoutMismatch)]
    pub treasury: Box<Account<'info, TokenAccount>>,
    pub sw: StockSwap<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(id: u8)]
pub struct OpenBoard<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ ClashyError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = authority, space = 8 + std::mem::size_of::<Board>(), seeds = [BOARD_SEED, &[id]], bump)]
    pub board: AccountLoader<'info, Board>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(id: u8)]
pub struct DelegateBoard<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ ClashyError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: the board PDA, checked by seeds.
    #[account(mut, del, seeds = [BOARD_SEED, &[id]], bump)]
    pub board: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct PostToBoard<'info> {
    pub author: Signer<'info>,
    #[account(seeds = [PROFILE_SEED, author.key().as_ref()], bump = profile.bump)]
    pub profile: Box<Account<'info, Profile>>,
    #[account(mut, owner = crate::ID)]
    pub board: AccountLoader<'info, Board>,
}

#[derive(Accounts)]
pub struct LikePost<'info> {
    pub liker: Signer<'info>,
    #[account(seeds = [PROFILE_SEED, liker.key().as_ref()], bump = profile.bump)]
    pub profile: Box<Account<'info, Profile>>,
    #[account(mut, owner = crate::ID)]
    pub board: AccountLoader<'info, Board>,
}

// ------------------------------------------------------------------ game trades (Nov 27)
#[derive(Accounts)]
pub struct InitDesk<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ ClashyError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = authority, space = 8 + Desk::INIT_SPACE, seeds = [DESK_SEED], bump)]
    pub desk: Box<Account<'info, Desk>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    #[account(init, payer = authority, seeds = [HOUSE_SEED], bump, token::mint = usdc_mint, token::authority = auth)]
    pub house: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetDesk<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ ClashyError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [DESK_SEED], bump = desk.bump)]
    pub desk: Box<Account<'info, Desk>>,
    #[account(mut, seeds = [GUARD_SEED], bump = guard.bump)]
    pub guard: Box<Account<'info, Guard>>,
}

#[derive(Accounts)]
pub struct WithdrawHouse<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ ClashyError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [DESK_SEED], bump = desk.bump)]
    pub desk: Box<Account<'info, Desk>>,
    #[account(mut, seeds = [HOUSE_SEED], bump = desk.house_bump)]
    pub house: Box<Account<'info, TokenAccount>>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    #[account(mut, token::mint = config.usdc_mint)]
    pub to: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct OpenTrade<'info> {
    pub player: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [DESK_SEED], bump = desk.bump)]
    pub desk: Box<Account<'info, Desk>>,
    #[account(mut, seeds = [PROFILE_SEED, player.key().as_ref()], bump = profile.bump)]
    pub profile: Box<Account<'info, Profile>>,
    #[account(init, payer = payer, space = 8 + GameTrade::INIT_SPACE, seeds = [GTRADE_SEED, player.key().as_ref(), &nonce.to_le_bytes()], bump)]
    pub trade: Box<Account<'info, GameTrade>>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = player)]
    pub player_usdc: Box<Account<'info, TokenAccount>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    #[account(init, payer = payer, seeds = [GTRADE_VAULT_SEED, trade.key().as_ref()], bump, token::mint = usdc_mint, token::authority = auth)]
    pub vault: Box<Account<'info, TokenAccount>>,
    /// CHECK: the house vault, checked by seeds; the token program checks the transfer.
    #[account(mut, seeds = [HOUSE_SEED], bump = desk.house_bump)]
    pub house: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(player: Pubkey, nonce: u64)]
pub struct DelegateTrade<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    /// CHECK: the trade PDA, checked by seeds. Must be open.
    #[account(mut, del, seeds = [GTRADE_SEED, player.as_ref(), &nonce.to_le_bytes()], bump)]
    pub trade: AccountInfo<'info>,
}

#[derive(Accounts)]
pub struct RunTrade<'info> {
    pub signer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// Names the trade's price account; the desk stays on Solana and is cloned read-only into the rollup.
    #[account(seeds = [DESK_SEED], bump = desk.bump)]
    pub desk: Box<Account<'info, Desk>>,
    #[account(mut, seeds = [GTRADE_SEED, trade.player.as_ref(), &trade.nonce.to_le_bytes()], bump = trade.bump)]
    pub trade: Box<Account<'info, GameTrade>>,
    /// CHECK: validated against the desk's price account for the trade's market.
    pub price: UncheckedAccount<'info>,
    /// Pending admin changes (a trade can't start if one would reach it before it ends).
    #[account(seeds = [GUARD_SEED], bump = guard.bump)]
    pub guard: Box<Account<'info, Guard>>,
    /// The keeper schedules and pays the trade's crank (it is delegated to the rollup).
    #[account(mut, seeds = [KEEPER_SEED], bump = keeper.bump)]
    pub keeper: Box<Account<'info, Keeper>>,
    /// CHECK: the pinned validator's magic fee vault (the keeper is a delegated fee payer); by seeds, so clients resolve it.
    #[account(mut, seeds = [b"magic-fee-vault", config.er_validator.as_ref()], bump, seeds::program = DELEGATION_PROGRAM_ID)]
    pub magic_fee_vault: UncheckedAccount<'info>,
    /// CHECK: MagicBlock's magic context.
    #[account(mut, address = ephemeral_rollups_sdk::consts::MAGIC_CONTEXT_ID)]
    pub magic_context: UncheckedAccount<'info>,
    /// CHECK: MagicBlock's magic program (schedules the crank).
    #[account(address = ephemeral_rollups_sdk::consts::MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar; the scheduled ticks read it (round 2, N-3).
    #[account(address = anchor_lang::solana_program::sysvar::instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
}

/// The crank's trade tick. Account order is the order start_trade schedules.
#[commit]
#[derive(Accounts)]
pub struct TickTrade<'info> {
    #[account(mut, seeds = [KEEPER_SEED], bump = keeper.bump)]
    pub keeper: Box<Account<'info, Keeper>>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [DESK_SEED], bump = desk.bump)]
    pub desk: Box<Account<'info, Desk>>,
    #[account(mut, seeds = [GTRADE_SEED, trade.player.as_ref(), &trade.nonce.to_le_bytes()], bump = trade.bump)]
    pub trade: Box<Account<'info, GameTrade>>,
    /// CHECK: validated against the desk's price account for the trade's market.
    pub price: UncheckedAccount<'info>,
    /// CHECK: the pinned validator's magic fee vault.
    #[account(mut, address = fee_vault_of(&config))]
    pub magic_fee_vault: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar (round 2, N-3): tick_trade runs only as the keeper's scheduled task for this trade.
    #[account(address = anchor_lang::solana_program::sysvar::instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CloseTrade<'info> {
    #[account(mut, close = rent_payer, seeds = [GTRADE_SEED, trade.player.as_ref(), &trade.nonce.to_le_bytes()], bump = trade.bump)]
    pub trade: Box<Account<'info, GameTrade>>,
    /// CHECK: gets the trade's rent back; must be who paid it.
    #[account(mut, address = trade.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
}

#[commit]
#[derive(Accounts)]
pub struct CheckTrade<'info> {
    /// Round 3: the crank (the backup scorer) only.
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = config.crank == payer.key() @ ClashyError::NotCrank)]
    pub config: Box<Account<'info, Config>>,
    /// The edge and the trade's price account; the desk stays on Solana and is cloned read-only into the rollup.
    #[account(seeds = [DESK_SEED], bump = desk.bump)]
    pub desk: Box<Account<'info, Desk>>,
    #[account(mut, seeds = [GTRADE_SEED, trade.player.as_ref(), &trade.nonce.to_le_bytes()], bump = trade.bump)]
    pub trade: Box<Account<'info, GameTrade>>,
    /// CHECK: validated against the desk's price account for the trade's market.
    pub price: UncheckedAccount<'info>,
}

#[commit]
#[derive(Accounts)]
pub struct VoidTrade<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [GTRADE_SEED, trade.player.as_ref(), &trade.nonce.to_le_bytes()], bump = trade.bump)]
    pub trade: Box<Account<'info, GameTrade>>,
}

#[derive(Accounts)]
pub struct SettleTrade<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [DESK_SEED], bump = desk.bump)]
    pub desk: Box<Account<'info, Desk>>,
    #[account(mut, seeds = [GTRADE_SEED, trade.player.as_ref(), &trade.nonce.to_le_bytes()], bump = trade.bump)]
    pub trade: Box<Account<'info, GameTrade>>,
    /// CHECK: the trade's USDC vault, checked by seeds.
    #[account(mut, seeds = [GTRADE_VAULT_SEED, trade.key().as_ref()], bump = trade.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = trade.player)]
    pub player_usdc: Box<Account<'info, TokenAccount>>,
    /// CHECK: the house vault, checked by seeds.
    #[account(mut, seeds = [HOUSE_SEED], bump = desk.house_bump)]
    pub house: UncheckedAccount<'info>,
    #[account(mut, address = config.treasury @ ClashyError::PayoutMismatch)]
    pub treasury: Box<Account<'info, TokenAccount>>,
    /// CHECK: gets the vault's rent back; must be who paid it.
    #[account(mut, address = trade.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct CancelTrade<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [DESK_SEED], bump = desk.bump)]
    pub desk: Box<Account<'info, Desk>>,
    #[account(mut, seeds = [GTRADE_SEED, trade.player.as_ref(), &trade.nonce.to_le_bytes()], bump = trade.bump)]
    pub trade: Box<Account<'info, GameTrade>>,
    /// CHECK: the trade's USDC vault, checked by seeds.
    #[account(mut, seeds = [GTRADE_VAULT_SEED, trade.key().as_ref()], bump = trade.vault_bump)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: vault owner PDA.
    #[account(seeds = [AUTH_SEED], bump = config.auth_bump)]
    pub auth: UncheckedAccount<'info>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = trade.player)]
    pub player_usdc: Box<Account<'info, TokenAccount>>,
    /// CHECK: the house vault, checked by seeds.
    #[account(mut, seeds = [HOUSE_SEED], bump = desk.house_bump)]
    pub house: UncheckedAccount<'info>,
    /// CHECK: gets the vault's rent back; must be who paid it.
    #[account(mut, address = trade.rent_payer @ ClashyError::PayoutMismatch)]
    pub rent_payer: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[cfg(test)]
mod audit_dec9_tests {
    use super::*;

    fn live_trade(kind: u8, side: u8, lev: u16, start: i64, len: u32) -> GameTrade {
        GameTrade {
            player: Pubkey::new_unique(), nonce: 1, game: 0, kind, market: 0, side, lev, offset_bps: 0, band_bps: 0, stake: 2_000_000,
            cover: 2_000_000, mult_bps: 19_400, len_secs: len, status: trade_status::LIVE, entry_price: 100_000_000, exit_price: 100_000_000,
            strike_lo: 100_000_000, strike_hi: 100_000_000, opened_at: start - 3, start_ts: start, end_ts: 0, pnl_bps: 0, payout: 0, fee: 0,
            ko: false, voided: false, bump: 0, vault_bump: 0, rent_payer: Pubkey::new_unique(),
        }
    }

    /// Audit C-1 (judge's PoC-2): a 10 s ABOVE trade can only be scored by the tick at the bell, never by a later tick.
    #[test]
    fn a_trade_is_scored_at_the_bell_not_later() {
        let t = live_trade(trade_kind::ABOVE, side::LONG, 1, 1_000, 10);
        assert_eq!(trade_tick_outcome(&t, Some((100_500_000, 1_005)), 1_005), TickOutcome::Wait, "before the bell a prediction waits");
        assert_eq!(trade_tick_outcome(&t, Some((100_500_000, 1_010)), 1_010), TickOutcome::Bell, "the tick at the bell scores it");
        assert_eq!(trade_tick_outcome(&t, None, 1_012), TickOutcome::Wait, "a stale price waits for the next tick");
        // round 2 (N-3): a fresh price published before the bell never scores it; the next tick with a bell price does
        assert_eq!(trade_tick_outcome(&t, Some((100_500_000, 1_009)), 1_010), TickOutcome::Wait, "a price from before the bell waits");
        assert_eq!(trade_tick_outcome(&t, Some((100_500_000, 1_011)), 1_011), TickOutcome::Bell);
        // the PoC called check_trade 7 s after the bell: no tick can score it that late; it is refunded instead
        assert_eq!(trade_tick_outcome(&t, Some((100_500_000, 1_017)), 1_017), TickOutcome::Void);
        assert_eq!(trade_tick_outcome(&t, None, 1_017), TickOutcome::Void);
    }

    /// The perp knockout leak: a perp at -100% is knocked out on the tick that sees it, before the bell.
    #[test]
    fn perps_are_knocked_out_on_time() {
        let t = live_trade(trade_kind::PERP, side::LONG, 100, 1_000, 60);
        assert_eq!(trade_tick_outcome(&t, Some((99_000_000, 1_020)), 1_020), TickOutcome::KnockOut, "-1% at 100x is -100%");
        assert_eq!(trade_tick_outcome(&t, Some((99_500_000, 1_020)), 1_020), TickOutcome::Wait);
        assert!(perp_knocked_out(&t, 98_000_000));
        let mut done = t.clone();
        finish_trade(&mut done, Pubkey::new_unique(), 98_000_000, 1_020, 300);
        assert!(done.ko && done.payout == 0 && done.status == trade_status::FINISHED);
    }

    fn guard_with(kind: u8, index: u8, eta: i64) -> Guard {
        let mut g = Guard {
            bump: 0, delay: MIN_TIMELOCK_SECS, pending_admin: Pubkey::default(), changes: [Change::default(); MAX_CHANGES], seq: 0,
            squad_rules_set: false, captain_tenure_secs: 0, war_notice_secs: 0,
        };
        g.changes[0] = Change { kind, index, key: Pubkey::new_unique(), value: 0, symbol: [0; 8], queued_at: 0, eta };
        g
    }

    /// Audit H-3: a game that a pending feed or rake change would reach can't start; others can.
    #[test]
    fn pending_changes_block_only_the_games_they_reach() {
        let g = guard_with(change_kind::COIN_FEED, 2, 10_000);
        assert!(check_no_change(&g, Reach::Coin(2), 9_000).is_ok(), "ends before the change");
        assert!(check_no_change(&g, Reach::Coin(2), 10_000).is_err(), "would still be live when it lands");
        assert!(check_no_change(&g, Reach::Coin(3), 20_000).is_ok(), "another coin");
        assert!(check_no_change(&g, Reach::Market(2), 20_000).is_ok(), "a desk market is not a coin");
        let g = guard_with(change_kind::RAKE, 0, 10_000);
        assert!(check_no_change(&g, Reach::War, 10_500).is_err());
        assert!(check_no_change(&g, Reach::Coin(0), 10_500).is_err());
        assert!(check_no_change(&g, Reach::Market(0), 10_500).is_ok(), "trades pay the edge, not the rake");
        let g = guard_with(change_kind::EDGE, 0, 10_000);
        assert!(check_no_change(&g, Reach::Market(7), 10_500).is_err());
    }

    #[test]
    fn queued_changes_wait_and_replace() {
        let mut g = guard_with(change_kind::NONE, 0, 0);
        queue_change(&mut g, change_kind::MARKET_FEED, 1, Pubkey::new_unique(), 50, [0; 8], 0, 100).unwrap();
        assert_eq!(g.changes[0].eta, 100 + MIN_TIMELOCK_SECS);
        // the same market again replaces it and restarts the clock
        queue_change(&mut g, change_kind::MARKET_FEED, 1, Pubkey::new_unique(), 60, [0; 8], 0, 200).unwrap();
        assert_eq!(g.changes.iter().filter(|c| c.kind != change_kind::NONE).count(), 1);
        assert_eq!(g.changes[0].eta, 200 + MIN_TIMELOCK_SECS);
        // a rake rise waits longer than the longest war
        queue_change(&mut g, change_kind::RAKE, 0, Pubkey::default(), 500, [0; 8], RAKE_TIMELOCK_SECS, 200).unwrap();
        assert_eq!(g.changes[1].eta, 200 + RAKE_TIMELOCK_SECS);
        assert!(RAKE_TIMELOCK_SECS > MAX_WAR_SECS && MIN_TIMELOCK_SECS > MAX_DUEL_SECS as i64 + VOID_GRACE_SECS + SETTLE_SLACK_SECS);
        for i in 0..MAX_CHANGES as u8 {
            let _ = queue_change(&mut g, change_kind::COIN_FEED, i, Pubkey::new_unique(), 0, [0; 8], 0, 300);
        }
        assert!(queue_change(&mut g, change_kind::VALIDATOR, 0, Pubkey::new_unique(), 0, [0; 8], 0, 300).is_err(), "a full queue refuses");
    }

    fn config() -> Config {
        Config {
            authority: Pubkey::new_unique(), treasury: Pubkey::new_unique(), crank: Pubkey::new_unique(), rake_bps: 300, vrf_required: true,
            coin_count: 0, coins: [Coin::default(); MAX_COINS], bump: 0, vrf_queue: Pubkey::default(), er_validator: Pubkey::new_unique(),
            usdc_mint: Pubkey::new_unique(), auth_bump: 0,
        }
    }

    /// Round 2 (N-6): a due change is applied by the next instruction that reads it (accept_war, the crank's sweep),
    /// never left blocking starts; one still in its timelock is left alone.
    #[test]
    fn due_changes_apply_lazily() {
        let mut cfg = config();
        let mut g = guard_with(change_kind::RAKE, 0, 10_000);
        g.changes[0].value = 500;
        let crank = Pubkey::new_unique();
        g.changes[1] = Change { kind: change_kind::CRANK, index: 0, key: crank, value: 0, symbol: [0; 8], queued_at: 0, eta: 20_000 };
        assert_eq!(apply_due(&mut cfg, &mut g, 9_999), 0, "nothing is due yet");
        assert_eq!(cfg.rake_bps, 300);
        assert_eq!(apply_due(&mut cfg, &mut g, 10_000), 1);
        assert_eq!(cfg.rake_bps, 500);
        assert_eq!(g.changes[0].kind, change_kind::NONE, "the slot is freed");
        assert!(check_no_change(&g, Reach::War, 15_000).is_ok(), "an applied change no longer blocks a war");
        assert_ne!(cfg.crank, crank, "a crank swap waits out its timelock");
        assert_eq!(apply_due(&mut cfg, &mut g, 20_000), 1);
        assert_eq!(cfg.crank, crank);
        // desk changes need the desk: apply_due leaves them for apply_change
        let mut g = guard_with(change_kind::MARKET_FEED, 1, 10);
        assert_eq!(apply_due(&mut cfg, &mut g, 100), 0);
        assert_eq!(g.changes[0].kind, change_kind::MARKET_FEED);
    }

    /// Round 3 (R3-7): a due change that can't apply (here a crank change naming the admin, refused when applied) is
    /// skipped and its slot freed; it never makes the instruction that applies due changes (accept_war) fail.
    #[test]
    fn a_failing_due_change_never_blocks() {
        let mut cfg = config();
        let mut g = guard_with(change_kind::CRANK, 0, 10);
        g.changes[0].key = cfg.authority;
        g.changes[1] = Change { kind: change_kind::RAKE, index: 0, key: Pubkey::default(), value: 400, symbol: [0; 8], queued_at: 0, eta: 10 };
        let crank = cfg.crank;
        assert_eq!(apply_due(&mut cfg, &mut g, 100), 1, "the good change applies, the bad one is skipped");
        assert_eq!(cfg.crank, crank);
        assert_eq!(cfg.rake_bps, 400);
        assert!(g.changes.iter().all(|c| c.kind == change_kind::NONE), "both slots are free");
        assert!(check_no_change(&g, Reach::War, 1_000).is_ok());
    }

    /// Round 3 (N-7, R3-4): a queued validator change reaches games and trades; a band change reaches its coin's games
    /// and wars, never another coin.
    #[test]
    fn validator_and_band_changes_reach_live_games() {
        let g = guard_with(change_kind::VALIDATOR, 0, 10_000);
        assert!(check_no_change(&g, Reach::Coin(5), 10_000).is_err());
        assert!(check_no_change(&g, Reach::Market(9), 10_000).is_err());
        let g = guard_with(change_kind::BAND, 2, 10_000);
        assert!(check_no_change(&g, Reach::Coin(2), 10_000).is_err());
        assert!(check_no_change(&g, Reach::Coin(3), 10_000).is_ok());
        assert!(check_no_change(&g, Reach::War, 10_000).is_err());
    }

    /// Round 3 (R3-5): the bell scores only at a price published within BELL_PRICE_SECS of it, by a tick within the window.
    #[test]
    fn the_bell_needs_a_price_from_right_after_it() {
        assert!(bell_price_ok(1_000, 1_000, 1_000));
        assert!(bell_price_ok(1_000, 1_000 + BELL_PRICE_SECS, 1_000 + BELL_WINDOW_SECS));
        assert!(!bell_price_ok(1_000, 999, 1_001), "from before the bell");
        assert!(!bell_price_ok(1_000, 1_000 + BELL_PRICE_SECS + 1, 1_000 + BELL_PRICE_SECS + 1), "a later price the caller waited for");
        assert!(!bell_price_ok(1_000, 1_000, 1_000 + BELL_WINDOW_SECS + 1), "a tick after the window");
        let t = live_trade(trade_kind::ABOVE, side::LONG, 1, 1_000, 10);
        assert_eq!(trade_tick_outcome(&t, Some((1, 1_013)), 1_013), TickOutcome::Wait, "a price 3 s after the bell never scores it");
    }

    /// Round 3 (R3-6): the entry is the first price published at least ENTRY_DELAY_SECS after the start request; none in
    /// the entry window voids the game.
    #[test]
    fn entries_come_after_the_start_request() {
        assert_eq!(entry_outcome(1_000, Some((5, 1_000)), 1_000), Entry::Wait, "the price the starter just saw");
        assert_eq!(entry_outcome(1_000, Some((5, 999)), 1_002), Entry::Wait);
        assert_eq!(entry_outcome(1_000, Some((7, 1_000 + ENTRY_DELAY_SECS)), 1_001), Entry::Enter(7));
        assert_eq!(entry_outcome(1_000, None, 1_000 + ENTRY_WINDOW_SECS), Entry::Wait);
        assert_eq!(entry_outcome(1_000, Some((7, 1_002)), 1_000 + ENTRY_WINDOW_SECS + 1), Entry::Void);
        let mut t = live_trade(trade_kind::INSIDE, side::LONG, 1, 1_000, 10);
        t.band_bps = 100;
        enter_trade(&mut t, 200_000_000, 1_002);
        assert_eq!((t.entry_price, t.strike_lo, t.strike_hi, t.start_ts), (200_000_000, 198_000_000, 202_000_000, 1_002));
    }

    fn live_duel(start: i64, len: u32, entry: u64) -> Duel {
        let mut d: Duel = Duel::try_deserialize_unchecked(&mut &vec![0u8; 8 + Duel::INIT_SPACE][..]).unwrap();
        d.status = duel_status::LIVE;
        d.start_ts = start;
        d.len_secs = len;
        d.entry_price = entry;
        d.exit_price = entry;
        d
    }

    /// Round 3 (R3-2): duel ticks set the entry, score before the bell, finish only at a bell price, else void.
    #[test]
    fn duels_follow_the_tick_rules() {
        let d = live_duel(1_000, 30, 0);
        assert_eq!(duel_tick_outcome(&d, Some((9, 1_000)), 1_000), DuelTick::Wait);
        assert_eq!(duel_tick_outcome(&d, Some((9, 1_001)), 1_001), DuelTick::Enter(9));
        assert_eq!(duel_tick_outcome(&d, None, 1_000 + ENTRY_WINDOW_SECS + 1), DuelTick::Void);
        let d = live_duel(1_000, 30, 100);
        assert_eq!(duel_tick_outcome(&d, Some((101, 1_010)), 1_010), DuelTick::Score(101));
        assert_eq!(duel_tick_outcome(&d, Some((101, 1_029)), 1_031), DuelTick::Wait, "a pre-bell price after the bell");
        assert_eq!(duel_tick_outcome(&d, Some((101, 1_031)), 1_031), DuelTick::Score(101));
        assert_eq!(duel_tick_outcome(&d, Some((101, 1_034)), 1_034), DuelTick::Wait, "published too late for the bell");
        assert_eq!(duel_tick_outcome(&d, Some((101, 1_036)), 1_030 + BELL_WINDOW_SECS + 1), DuelTick::Void);
        let mut d = live_duel(1_000, 30, 100);
        assert!(run_duel_tick(&mut d, Pubkey::new_unique(), None, 1_030 + BELL_WINDOW_SECS + 1));
        assert_eq!((d.status, d.winner), (duel_status::FINISHED, 0), "a void duel is a draw (both refunded)");
    }

    /// Round 4 (R4-3, R4-5): a war position is marked only by a price published in [end, end + WAR_BELL_PRICE_SECS],
    /// sent within VOID_GRACE_SECS of the end; the war can be voided only after that window, never during the war.
    #[test]
    fn wars_are_marked_at_the_bell_and_voided_only_after_it() {
        let end = 10_000;
        assert!(war_bell_ok(end, end, end), "a price published at the bell, read at once");
        assert!(war_bell_ok(end, end + WAR_BELL_PRICE_SECS, end + VOID_GRACE_SECS), "the last second of both windows");
        assert!(!war_bell_ok(end, end - 1, end + 3), "a price from before the end never marks the war");
        assert!(!war_bell_ok(end, end + WAR_BELL_PRICE_SECS + 1, end + 30), "nor a later one: nobody waits for a better price");
        assert!(!war_bell_ok(end, end + 2, end + VOID_GRACE_SECS + 1), "nor a bell price sent after the window");
        assert!(!war_bell_ok(end, end - 5, end - 1), "and nothing before the end");
        for now in [end - 86_400, end - 1, end, end + VOID_GRACE_SECS] {
            assert!(!war_voidable(end, now), "no void during the war or its marking window ({now})");
        }
        assert!(war_voidable(end, end + VOID_GRACE_SECS + 1));
        // the crank pushes base feeds every ~5 s: the window holds at least one push
        const { assert!(WAR_BELL_PRICE_SECS > 5) };
    }

    /// Round 6 (R6-1): once the bell was rung, a coin without a price can't turn the war into a refund; only a war nobody
    /// could finish for WAR_STUCK_SECS refunds, so the stakes are never locked for good.
    #[test]
    fn a_war_with_a_bell_price_never_refunds_the_losing_side() {
        let end = 10_000;
        assert!(!war_refunds(0, end, end + VOID_GRACE_SECS), "never inside the marking window");
        assert!(war_refunds(0, end, end + VOID_GRACE_SECS + 1), "no bell price at all: everyone is refunded");
        for now in [end + VOID_GRACE_SECS + 1, end + 3_600, end + WAR_STUCK_SECS] {
            assert!(!war_refunds(WAR_BELL_RUNG, end, now), "the bell was rung: no refund ({now})");
        }
        assert!(war_refunds(WAR_BELL_RUNG, end, end + WAR_STUCK_SECS + 1), "the backstop");
        // a settled war's winner is 1, 2 or 3 and an unsettled one's 0: the flag is none of them
        const { assert!(WAR_BELL_RUNG > 3) };
    }

    /// Round 4 (R4-2): a war trade needs yes votes from over half of the side's tickets; silence or a minority never passes.
    #[test]
    fn war_trades_need_a_ticket_majority() {
        assert!(!war_quorum(0, 60_000_000), "nobody voted: no trade (round 3 passed it after 30 s)");
        assert!(!war_quorum(30_000_000, 60_000_000), "exactly half is not a majority");
        assert!(war_quorum(30_000_001, 60_000_000));
        assert!(war_quorum(u64::MAX, u64::MAX), "no overflow");
        // the judge's PoC-E: the rival's 31 USDC of chest shares carry no ticket, so no weight at all
        assert!(!war_quorum(0, 20_000_000 * 3));
    }

    fn war_at(start: i64, notice: i64) -> War {
        War {
            clan_a: Pubkey::new_unique(), clan_b: Pubkey::new_unique(), nonce: 1, stake: 60_000_000, duration: 300, start_ts: start,
            end_ts: start + notice + WAR_ACCEPT_SECS, base_a: 0, base_b: 0, chest_a: 0, chest_b: 0, return_bps: [0; 2], status: war_status::DECLARED,
            winner: 0, bump: 0, vault_bump: 0, rent_payer: Pubkey::new_unique(),
        }
    }

    /// Round 4 (R4-6, R4-1): enlisting closes halfway through the notice; tickets come back until the notice ends; the
    /// war is accepted only after that, so the roster it starts with is the one everyone saw.
    #[test]
    fn the_roster_closes_before_acceptance() {
        let w = war_at(1_000, 86_400);
        assert_eq!(enlist_closes(&w), 1_000 + 43_200, "enlisting: the first half of the notice");
        assert_eq!(roster_closes(&w), 1_000 + 86_400, "taking a ticket back: until the notice ends, which is when accept opens");
        let local = war_at(1_000, 20);
        assert_eq!((enlist_closes(&local), roster_closes(&local)), (1_010, 1_020));
        // a war declared with no notice at all closes its roster at once
        let none = war_at(1_000, 0);
        assert_eq!((enlist_closes(&none), roster_closes(&none)), (1_000, 1_000));
    }

    fn info<'a>(key: &'a Pubkey, owner: &'a Pubkey, lamports: &'a mut u64, data: &'a mut [u8]) -> AccountInfo<'a> {
        AccountInfo::new(key, false, false, lamports, data, owner, false, 0)
    }

    fn bytes<T: AccountSerialize>(a: &T) -> Vec<u8> {
        let mut v = Vec::new();
        a.try_serialize(&mut v).unwrap();
        v
    }

    /// Round 4 (R4-1/R4-2): only a ticket on the squad's own side of its live war gives weight in a war trade, at the
    /// ticket's own address; a member without one (the PoC-E rival, a chest depositor, the captain) has none.
    #[test]
    fn only_a_ticket_on_your_side_of_a_live_war_counts() {
        let mut w = war_at(1_000, 20);
        w.status = war_status::LIVE;
        w.end_ts = 5_000;
        let war_key = Pubkey::new_unique();
        let (me, other) = (Pubkey::new_unique(), Pubkey::new_unique());
        let ticket_of = |wallet: &Pubkey| Pubkey::find_program_address(&[WAR_TICKET_SEED, war_key.as_ref(), wallet.as_ref()], &crate::ID).0;
        let ticket = |wallet: Pubkey, side: u8, amount: u64| bytes(&WarTicket { war: war_key, wallet, side, amount, bump: 0, rent_payer: Pubkey::new_unique() });
        let (pid, sys) = (crate::ID, anchor_lang::system_program::ID);
        let seat = |key: Pubkey, owner: Pubkey, mut data: Vec<u8>, clan: Pubkey, wallet: Pubkey, w: &War, now: i64| {
            let mut lamports = 1u64;
            let i = info(&key, &owner, &mut lamports, &mut data);
            war_seat(w, &war_key, &[i], 0, &clan, &wallet, now).ok()
        };
        let (a, b) = (w.clan_a, w.clan_b);
        assert_eq!(seat(ticket_of(&me), pid, ticket(me, 0, 20_000_000), a, me, &w, 2_000), Some((0, 20_000_000)), "my ticket on A");
        assert_eq!(seat(ticket_of(&me), pid, ticket(me, 0, 20_000_000), b, me, &w, 2_000), None, "it gives nothing in B");
        assert_eq!(seat(ticket_of(&me), pid, ticket(me, 1, 20_000_000), a, me, &w, 2_000), None, "a B ticket gives nothing in A");
        assert_eq!(seat(ticket_of(&other), pid, ticket(other, 0, 20_000_000), a, me, &w, 2_000), None, "someone else's ticket");
        assert_eq!(seat(ticket_of(&me), sys, ticket(me, 0, 20_000_000), a, me, &w, 2_000), None, "not a program account");
        assert_eq!(seat(ticket_of(&me), pid, vec![], a, me, &w, 2_000), None, "no ticket (a chest depositor, the captain)");
        assert_eq!(seat(ticket_of(&me), pid, ticket(me, 0, 0), a, me, &w, 2_000), None, "an empty ticket");
        assert_eq!(seat(ticket_of(&me), pid, ticket(me, 0, 20_000_000), a, me, &w, 5_000), None, "the war is over");
        w.status = war_status::DECLARED;
        assert_eq!(seat(ticket_of(&me), pid, ticket(me, 0, 20_000_000), a, me, &w, 2_000), None, "not live yet");
    }

    /// Round 5 (R5-1): war trades stop a minute before the bell (a quarter of a short war); an entry is published at
    /// least a second and at most WAR_ENTRY_PRICE_SECS after execution, before the end, so never a price the executor saw
    /// and never one inside the mark window.
    #[test]
    fn war_entries_come_after_execution_and_before_the_bell() {
        let mut w = war_at(1_000, 20);
        for (dur, cutoff) in [(60, 15), (90, 22), (240, 60), (300, 60), (86_400, 60)] {
            w.duration = dur;
            w.end_ts = 10_000;
            assert_eq!(war_trades_close(&w), 10_000 - cutoff, "a {dur} s war");
            // the last execution's entry window still ends before the bell
            assert!(war_trades_close(&w) - 1 + WAR_ENTRY_PRICE_SECS < w.end_ts);
        }
        let (opened, end) = (5_000, 10_000);
        assert!(!war_entry_ok(opened, opened, end, opened + 1), "the price current at execution (PoC-S1's stale entry)");
        assert!(!war_entry_ok(opened, opened - 8, end, opened + 1), "an older one");
        assert!(war_entry_ok(opened, opened + ENTRY_DELAY_SECS, end, opened + 2));
        assert!(war_entry_ok(opened, opened + WAR_ENTRY_PRICE_SECS, end, opened + WAR_ENTRY_PRICE_SECS + 1));
        assert!(!war_entry_ok(opened, opened + WAR_ENTRY_PRICE_SECS + 1, end, opened + 20), "nor a later one the crank waited for");
        assert!(!war_entry_ok(9_995, 10_000, end, 10_001), "never at or after the bell");
        assert!(!war_entry_ok(9_990, 9_995, end, 10_000), "nor marked after the end");
    }

    fn position(clan: Pubkey, coin: u8, side: u8, lev: u16, notional: u64, open: bool) -> Vec<u8> {
        bytes(&ClanPosition {
            clan, proposal: 0, coin, side, lev, notional, entry_price: 0, exit_price: 0, opened_at: 0, closed_at: 0, pnl: 0, open, bump: 0, rent_payer: Pubkey::new_unique(),
        })
    }

    /// Round 5 (R5-1/R5-3): a side's war book: every open position listed exactly once, at most WAR_MAX_POSITIONS, one
    /// direction per coin, and at most one full-size trade at the top leverage in total (PoC-S1's long and short both
    /// pre-approved, PoC-T's 20 positions).
    #[test]
    fn a_side_holds_one_direction_and_one_full_trade_at_most() {
        let (clan, other, pid) = (Pubkey::new_unique(), Pubkey::new_unique(), crate::ID);
        let capital = 60_000_000u64;
        let check = |rows: Vec<(Pubkey, Pubkey, Vec<u8>)>, open: u16, coin: u8, dir: u8, notional: u64, lev: u16| {
            let mut lamports: Vec<u64> = vec![1; rows.len()];
            let mut datas: Vec<Vec<u8>> = rows.iter().map(|r| r.2.clone()).collect();
            let infos: Vec<AccountInfo> = rows.iter().zip(lamports.iter_mut()).zip(datas.iter_mut()).map(|((r, l), d)| info(&r.0, &r.1, l, d)).collect();
            war_book_ok(&infos, &clan, open, coin, dir, notional as u128 * lev as u128, capital).map_err(|e| e.to_string())
        };
        let (k1, k2) = (Pubkey::new_unique(), Pubkey::new_unique());
        let long_half = position(clan, 0, side::LONG, 20, capital / 2, true);
        assert!(check(vec![], 0, 0, side::LONG, capital, 20).is_ok(), "one full-size 20x trade");
        assert!(check(vec![(k1, pid, long_half.clone())], 1, 0, side::LONG, capital / 2, 20).is_ok(), "20x on half twice: 20x in all");
        assert!(check(vec![(k1, pid, long_half.clone())], 1, 0, side::LONG, capital / 2, 21).unwrap_err().contains("WarExposureCap"), "past it");
        assert!(check(vec![(k1, pid, long_half.clone())], 1, 0, side::SHORT, capital / 100, 1).unwrap_err().contains("WarOppositeSide"), "a short beside the long");
        assert!(check(vec![(k1, pid, long_half.clone())], 1, 1, side::SHORT, capital / 100, 1).is_ok(), "another coin may go the other way");
        // the list must be the squad's open positions, each once
        assert!(check(vec![], 1, 0, side::LONG, 1, 1).unwrap_err().contains("WarPositionsList"), "a position left out");
        assert!(check(vec![(k1, pid, long_half.clone()), (k1, pid, long_half.clone())], 2, 0, side::LONG, 1, 1).unwrap_err().contains("WarPositionsList"), "one listed twice");
        assert!(check(vec![(k1, pid, position(other, 0, side::LONG, 1, 1, true))], 1, 0, side::LONG, 1, 1).unwrap_err().contains("WarPositionsList"), "another squad's");
        assert!(check(vec![(k1, pid, position(clan, 0, side::LONG, 1, 1, false))], 1, 0, side::LONG, 1, 1).unwrap_err().contains("WarPositionsList"), "a closed one");
        assert!(check(vec![(k2, anchor_lang::system_program::ID, long_half)], 1, 0, side::LONG, 1, 1).unwrap_err().contains("WarPositionsList"), "not a program account");
        // PoC-T: the eleventh position is refused, so the bell never has more than 20 to mark
        assert!(check(vec![], WAR_MAX_POSITIONS, 0, side::LONG, 1, 1).unwrap_err().contains("WarPositionCap"));
        const { assert!(WAR_MAX_POSITIONS as usize * 2 <= WAR_MARK_BATCH * 3) };
    }

    /// Round 5 (R5-2): two yes votes of the proposal from two different members.
    #[test]
    fn a_side_with_two_members_needs_two_yes_voters() {
        let (prop, pid) = (Pubkey::new_unique(), crate::ID);
        let vote = |voter: Pubkey, proposal: Pubkey, yes: bool| bytes(&Vote { proposal, voter, yes, weight: 1, bump: 0, rent_payer: Pubkey::new_unique() });
        let check = |rows: Vec<(Pubkey, Vec<u8>)>| {
            let keys: Vec<Pubkey> = rows.iter().map(|_| Pubkey::new_unique()).collect();
            let mut lamports: Vec<u64> = vec![1; rows.len()];
            let mut datas: Vec<Vec<u8>> = rows.iter().map(|r| r.1.clone()).collect();
            let infos: Vec<AccountInfo> = rows.iter().zip(keys.iter()).zip(lamports.iter_mut()).zip(datas.iter_mut()).map(|(((r, k), l), d)| info(k, &r.0, l, d)).collect();
            two_yes_voters(&infos, &prop).is_ok()
        };
        let (a, b) = (Pubkey::new_unique(), Pubkey::new_unique());
        assert!(check(vec![(pid, vote(a, prop, true)), (pid, vote(b, prop, true))]));
        assert!(!check(vec![(pid, vote(a, prop, true))]), "one voter (PoC-M's sock alone)");
        assert!(!check(vec![(pid, vote(a, prop, true)), (pid, vote(a, prop, true))]), "the same voter twice");
        assert!(!check(vec![(pid, vote(a, prop, true)), (pid, vote(b, prop, false))]), "a no");
        assert!(!check(vec![(pid, vote(a, prop, true)), (pid, vote(b, Pubkey::new_unique(), true))]), "a vote on another proposal");
        assert!(!check(vec![(pid, vote(a, prop, true)), (anchor_lang::system_program::ID, vote(b, prop, true))]), "not a program account");
    }

    /// Round 5 (R3-9): the old record sizes and the proposal's status offset, against the serialized layouts.
    #[test]
    fn record_layouts_for_migration() {
        let p = Proposal { clan: Pubkey::new_unique(), id: 7, proposer: Pubkey::new_unique(), coin: 1, side: 2, lev: 3, size_bps: 4, yes: 5, no: 6, deadline: 8, status: 0xAB, bump: 9, rent_payer: Pubkey::new_unique() };
        let b = bytes(&p);
        assert_eq!(b.len(), 8 + Proposal::INIT_SPACE);
        assert_eq!(b[PROPOSAL_STATUS_OFFSET], 0xAB);
        assert_eq!(OLD_PROPOSAL_LEN, 8 + 104, "round 4's Proposal");
        assert_eq!(&b[OLD_PROPOSAL_LEN..], p.rent_payer.as_ref(), "rent_payer is appended");
        assert_eq!(OLD_VOTE_LEN, 8 + 74);
        assert_eq!(OLD_POSITION_LEN, 8 + 94);
        assert_eq!(position(Pubkey::new_unique(), 0, 1, 1, 1, true).len(), OLD_POSITION_LEN + 32);
    }

    /// Round 4 (R4-8): a Royale round takes calls until ROYALE_CALL_CUTOFF_SECS before its bell (and while a cranked
    /// Royale waits for its opening price).
    #[test]
    fn royale_calls_close_before_the_bell() {
        let mut t: Tournament = unsafe { std::mem::zeroed() };
        t.round_secs = 10;
        t.round_started_at = 1_000;
        t.round_price = 0;
        assert!(calls_open(&t, 5_000), "waiting for the opening price");
        t.round_price = 100_000_000;
        assert!(calls_open(&t, 1_000));
        assert!(calls_open(&t, 1_010 - ROYALE_CALL_CUTOFF_SECS - 1));
        assert!(!calls_open(&t, 1_010 - ROYALE_CALL_CUTOFF_SECS), "the cutoff");
        assert!(!calls_open(&t, 1_010), "the bell itself (round 3 still took this call)");
        // every round keeps time to call
        const { assert!(MIN_ROUND_SECS as i64 > ROYALE_CALL_CUTOFF_SECS) };
    }

    /// Round 4 (R4-7): a feed counts as never pushed only when it doesn't exist or is a Clashy feed holding no price; a
    /// delegated rollup feed (owned by the delegation program on Solana) counts as pushed.
    #[test]
    fn a_band_loosens_at_once_only_when_no_feed_was_pushed() {
        let key = Pubkey::new_unique();
        let (pid, sys) = (crate::ID, anchor_lang::system_program::ID);
        let unpushed = |owner: Pubkey, mut data: Vec<u8>| {
            let mut lamports = 1u64;
            feed_unpushed(&info(&key, &owner, &mut lamports, &mut data)).unwrap()
        };
        let feed = |price: u64| bytes(&PriceFeed { coin: 0, price, updated_at: 0, bump: 0 });
        assert!(unpushed(sys, vec![]), "no feed yet");
        assert!(unpushed(pid, feed(0)), "created, never pushed");
        assert!(!unpushed(pid, feed(60_000_000)), "pushed");
        assert!(!unpushed(DELEGATION_PROGRAM_ID, feed(0)), "delegated: it lives on the rollup, so it counts as pushed");
    }

    /// Round 3 (R3-1): the pool's payout arithmetic, as settle_war and claim_war apply it.
    #[test]
    fn war_payouts_only_touch_enlisted_money() {
        let (enl, rake_bps) = ([7_000_000u64, 5_000_000u64], 300u16);
        let st = enl[0].min(enl[1]);
        let (to_winner, rake) = math::split_rake(2 * st, rake_bps);
        let payout_a_wins = [to_winner + (enl[0] - st), enl[1] - st];
        assert_eq!(payout_a_wins[0] + payout_a_wins[1] + rake, enl[0] + enl[1], "every enlisted unit is paid or raked");
        assert_eq!(payout_a_wins[1], 0, "B's whole enlistment was the stake");
        assert_eq!(payout_a_wins[0], 7_000_000 + 5_000_000 - rake);
        // round 4 (R4-6): sides may enlist past the declared stake; the stake caps what is at risk and the rest comes back
        let (enl, declared) = ([90_000_000u64, 70_000_000u64], 60_000_000u64);
        let st = enl[0].min(enl[1]).min(declared);
        let (to_winner, rake) = math::split_rake(2 * st, rake_bps);
        let payout_b_wins = [enl[0] - st, to_winner + (enl[1] - st)];
        assert_eq!(payout_b_wins[0] + payout_b_wins[1] + rake, enl[0] + enl[1]);
        assert_eq!(payout_b_wins[0], 30_000_000, "A's tickets get back everything over the 60 USDC at risk");
    }
    /// (program, [(account, is_signer)], data)
    type SysIx = (Pubkey, Vec<(Pubkey, bool)>, Vec<u8>);

    /// The instructions sysvar's wire format (solana-instructions-sysvar), for scheduled_by_keeper's tests.
    fn ix_sysvar(ixs: &[SysIx], current: u16) -> Vec<u8> {
        let mut body: Vec<Vec<u8>> = Vec::new();
        for (program, metas, data) in ixs {
            let mut b = (metas.len() as u16).to_le_bytes().to_vec();
            for (k, signer) in metas {
                b.push(u8::from(*signer));
                b.extend_from_slice(k.as_ref());
            }
            b.extend_from_slice(program.as_ref());
            b.extend_from_slice(&(data.len() as u16).to_le_bytes());
            b.extend_from_slice(data);
            body.push(b);
        }
        let mut out = (ixs.len() as u16).to_le_bytes().to_vec();
        let mut at = 2 + 2 * ixs.len();
        for b in &body {
            out.extend_from_slice(&(at as u16).to_le_bytes());
            at += b.len();
        }
        for b in body {
            out.extend_from_slice(&b);
        }
        out.extend_from_slice(&current.to_le_bytes());
        out
    }

    fn scheduled(data: Vec<u8>, keeper: &Pubkey, game: &Pubkey, height: usize) -> bool {
        let key = anchor_lang::solana_program::sysvar::instructions::ID;
        let owner = anchor_lang::solana_program::sysvar::ID;
        let (mut lamports, mut data) = (0u64, data);
        let info = AccountInfo::new(&key, false, false, &mut lamports, &mut data, &owner, false, 0);
        scheduled_by_keeper(&info, keeper, game, height).unwrap()
    }

    /// Round 2 (N-3): tick_trade runs only as the keeper's scheduled task for that trade, on validator 1.1.x
    /// (ExecuteCrank) and 2.x (Hydra Trigger, then the stored instruction); a player's direct call is refused.
    #[test]
    fn only_the_keepers_scheduled_task_can_tick() {
        let (keeper, game, other, player, validator) = (Pubkey::new_unique(), Pubkey::new_unique(), Pubkey::new_unique(), Pubkey::new_unique(), Pubkey::new_unique());
        let tick = (crate::ID, vec![(keeper, false), (game, false)], vec![1, 2, 3]);
        let trigger = |crank: Pubkey| (HYDRA_EPHEMERAL_ID, vec![(crank, false), (player, true)], vec![HYDRA_TRIGGER]);
        // validator 2.x, direct replay: Trigger(keeper's crank for this game), then tick_trade at top level
        assert!(scheduled(ix_sysvar(&[trigger(hydra_crank_of(&keeper, &game)), tick.clone()], 1), &keeper, &game, 1));
        // the same inside the validator's legacy wrapper
        let wrapped = (CRANK_PROGRAM_ID, vec![(crate::ID, false), (keeper, false)], vec![9; 70]);
        assert!(scheduled(ix_sysvar(&[trigger(hydra_crank_of(&keeper, &game)), wrapped], 1), &keeper, &game, 2));
        // validator 1.1.x: ExecuteCrank signed by the validator for the keeper's crank signer
        let exec = |signer: Pubkey| (CRANK_PROGRAM_ID, vec![(validator, true), (signer, false), (crate::ID, false)], vec![7; 40]);
        assert!(scheduled(ix_sysvar(&[exec(crank_signer_of(&keeper))], 0), &keeper, &game, 2));
        // refused: the player's own call (the judge's PoC), alone or after an unrelated instruction
        assert!(!scheduled(ix_sysvar(std::slice::from_ref(&tick), 0), &keeper, &game, 1));
        assert!(!scheduled(ix_sysvar(&[(other, vec![], vec![1]), tick.clone()], 1), &keeper, &game, 1));
        // a Trigger of another task (the player's own crank, or the keeper's crank for another game)
        assert!(!scheduled(ix_sysvar(&[trigger(hydra_crank_of(&player, &game)), tick.clone()], 1), &keeper, &game, 1));
        assert!(!scheduled(ix_sysvar(&[trigger(hydra_crank_of(&keeper, &other)), tick.clone()], 1), &keeper, &game, 1));
        // a second tick after the triggered one (not the instruction Hydra checked)
        assert!(!scheduled(ix_sysvar(&[trigger(hydra_crank_of(&keeper, &game)), tick.clone(), tick.clone()], 2), &keeper, &game, 1));
        // a player's program calling tick_trade by CPI right after a Trigger
        assert!(!scheduled(ix_sysvar(&[trigger(hydra_crank_of(&keeper, &game)), (other, vec![], vec![])], 1), &keeper, &game, 2));
        // 1.1.x tasks of another authority, or without the validator's signature
        assert!(!scheduled(ix_sysvar(&[exec(crank_signer_of(&player))], 0), &keeper, &game, 2));
        let unsigned = (CRANK_PROGRAM_ID, vec![(validator, false), (crank_signer_of(&keeper), false)], vec![7; 40]);
        assert!(!scheduled(ix_sysvar(&[unsigned], 0), &keeper, &game, 2));
    }

    /// Round 2 (H-4): a new crank key is never set at once (it queues behind the timelock); a pause is immediate.
    /// Round 6 (R6-6): SOL 57.191 -> 57.188 is under one basis point, so both P&Ls round to 0. Higher against Lower must
    /// still have a winner; the same call is a tie at any price, and a knockout beats the score.
    #[test]
    fn a_quiet_minute_still_has_a_winner() {
        let duel = |entry: u64, price: u64, side: [u8; 2], lev: [u16; 2]| {
            let mut d = Duel::try_deserialize_unchecked(&mut &vec![0u8; 8 + Duel::INIT_SPACE][..]).unwrap();
            (d.entry_price, d.side, d.lev, d.status) = (entry, side, lev, duel_status::LIVE);
            assert!(score_duel(&mut d, Pubkey::default(), price, 60));
            (d.winner, d.pnl_bps, d.ko)
        };
        let (up, down) = (side::LONG, side::SHORT);
        assert_eq!(duel(57_191_000, 57_188_000, [up, down], [1, 1]), (2, [0, 0], 0));
        assert_eq!(duel(57_188_000, 57_191_000, [up, down], [1, 1]), (1, [0, 0], 0));
        // the same call, or a price that did not move at all, is still a tie
        assert_eq!(duel(57_191_000, 57_188_000, [down, down], [1, 1]).0, 3);
        assert_eq!(duel(57_191_000, 57_191_000, [up, down], [1, 1]).0, 3);
        // the same side at different leverage: the bigger position wins or loses more
        assert_eq!(duel(57_188_000, 57_189_000, [up, up], [2, 5]).0, 2);
        // +2% at 50x knocks the short out; both out at once stays a tie
        assert_eq!(duel(50_000_000, 51_000_000, [down, up], [50, 1]), (2, [-10_000, 200], 1));
        assert_eq!(duel(50_000_000, 51_000_000, [down, down], [50, 100]).0, 3);
        // a normal move decides as before
        assert_eq!(duel(50_000_000, 50_500_000, [up, down], [1, 1]), (1, [100, -100], 0));
    }

    #[test]
    fn crank_keys_wait_pauses_do_not() {
        let (cur, next, admin_next) = (Pubkey::new_unique(), Pubkey::new_unique(), Pubkey::new_unique());
        assert_eq!(crank_step(cur, cur, Pubkey::default()).unwrap(), CrankStep::Keep);
        assert_eq!(crank_step(cur, Pubkey::default(), Pubkey::default()).unwrap(), CrankStep::PauseNow);
        assert_eq!(crank_step(cur, next, Pubkey::default()).unwrap(), CrankStep::Queue);
        assert_eq!(crank_step(Pubkey::default(), next, Pubkey::default()).unwrap(), CrankStep::Queue, "un-pausing waits too");
        assert!(crank_step(cur, admin_next, admin_next).is_err(), "the incoming admin can't be the crank");
    }

    /// Round 2 (N-1): squad rules default to 3 days of captain tenure and a day of war notice until the admin sets them;
    /// a queued lowering unpacks both values.
    #[test]
    fn squad_rules_default_and_unpack() {
        let mut g = guard_with(change_kind::NONE, 0, 0);
        assert_eq!(g.squad_rules(), (DEFAULT_CAPTAIN_TENURE_SECS, DEFAULT_WAR_NOTICE_SECS));
        let mut cfg = config();
        let c = Change { kind: change_kind::SQUAD_RULES, index: 0, key: Pubkey::default(), value: (3_600u64 << 32) | 600, symbol: [0; 8], queued_at: 0, eta: 0 };
        apply_one(&c, &mut cfg, &mut g, None, None).unwrap();
        assert_eq!(g.squad_rules(), (3_600, 600));
        // a crank change naming the admin is refused even after its timelock
        let bad = Change { kind: change_kind::CRANK, index: 0, key: cfg.authority, value: 0, symbol: [0; 8], queued_at: 0, eta: 0 };
        assert!(apply_one(&bad, &mut cfg, &mut g, None, None).is_err());
    }
}
