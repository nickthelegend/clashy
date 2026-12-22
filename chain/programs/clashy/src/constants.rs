use anchor_lang::prelude::*;

pub const CONFIG_SEED: &[u8] = b"config";
pub const FEED_SEED: &[u8] = b"feed";
/// Never-delegated Solana copy of a coin feed (see `init_base_feed`).
pub const BASE_FEED_SEED: &[u8] = b"bfeed";
pub const PLAYER_SEED: &[u8] = b"player";
pub const DUEL_SEED: &[u8] = b"duel";
pub const VAULT_SEED: &[u8] = b"vault";
pub const CLAN_SEED: &[u8] = b"clan";
pub const MEMBER_SEED: &[u8] = b"member";
pub const CHEST_SEED: &[u8] = b"chest";
pub const PROPOSAL_SEED: &[u8] = b"proposal";
pub const VOTE_SEED: &[u8] = b"vote";
pub const POSITION_SEED: &[u8] = b"position";
pub const WAR_SEED: &[u8] = b"war";
pub const TOUR_SEED: &[u8] = b"tour";
/// The one PDA that owns every vault token account (duel and tournament escrows, war pots, clan chests).
pub const AUTH_SEED: &[u8] = b"auth";
/// A player's public profile: handle, avatar, their own spending limits and day streak.
pub const PROFILE_SEED: &[u8] = b"profile";
/// Reserves a handle so two players cannot take the same name.
pub const HANDLE_SEED: &[u8] = b"handle";
/// A player's savings jar (the Stash) and its USDC vault.
pub const STASH_SEED: &[u8] = b"stash";
pub const STASH_VAULT_SEED: &[u8] = b"stashv";
/// A clan chat channel (a ring buffer of recent messages, live on the MagicBlock rollup).
pub const CHANNEL_SEED: &[u8] = b"chan";

/// Prices are stored as integer USD with 6 decimals.
pub const PRICE_SCALE: u64 = 1_000_000;
pub const BPS: i64 = 10_000;
pub const MAX_RAKE_BPS: u16 = 1_000;
pub const MAX_COINS: usize = 8;
pub const NO_COIN: u8 = 255;

/// Stakes are USDC base units (6 decimals): 1_000_000 = 1 USDC.
pub const MIN_STAKE: u64 = 1_000_000; // 1 USDC
pub const MIN_DUEL_SECS: u32 = 30;
/// Up to a day: quick 60 s duels and slow market duels on tokenized stocks.
pub const MAX_DUEL_SECS: u32 = 86_400;
pub const MAX_LEVERAGE: u16 = 100;
pub const MAX_CHALLENGE_SECS: i64 = 7 * 86_400;
/// A matched duel must reach the rollup within this; otherwise anyone can abort it (refund or forfeit).
pub const DUEL_SETUP_SECS: i64 = 600;
/// After picks close, both players get this long to reveal (audit: no forfeit while a reveal is still possible).
pub const DUEL_REVEAL_SECS: i64 = 300;
/// A live duel or Royale round nobody could finish this long after its bell can be voided by anyone (audit M-H2):
/// the duel refunds both stakes; the Royale ends with its current leaders.
pub const VOID_GRACE_SECS: i64 = 120;
/// A settled or cancelled duel stays on chain this long (match pages, history and the weekly cup read it), then anyone
/// can close it and its rent goes back to whoever paid it (the sponsor).
pub const DUEL_KEEP_SECS: i64 = 14 * 86_400;
/// An unstarted tournament lobby can be cancelled by anyone after this.
pub const TOUR_LOBBY_SECS: i64 = 3_600;
/// A proposal the captain never executes can be closed by anyone this long after its deadline.
pub const EXECUTE_GRACE_SECS: i64 = 3_600;

/// A feed read inside the rollup must be this fresh (the crank pushes about every second; MagicBlock's oracle several
/// times a second). Audit M-1 (Dec 9): was 15 s, which let a caller pick among 15 s of prices.
pub const MAX_ER_PRICE_AGE: i64 = 5;
/// A feed read on Solana (base feed or oracle) must be this fresh; the crank writes base feeds every ~5 s. Was 30 s.
pub const MAX_BASE_PRICE_AGE: i64 = 15;
/// Game trades are against the house, so their prices must be fresher still.
pub const MAX_TRADE_PRICE_AGE: i64 = 3;
/// Audit C-1: a game trade is scored by the first crank tick at or after its bell. If no tick could read a fresh price
/// within this long after the bell, the trade is voided (full refund) instead of being scored at a later price.
pub const BELL_WINDOW_SECS: i64 = 5;
/// An oracle price whose confidence band is wider than this (in bps of the price) is refused.
pub const MAX_CONF_BPS: u64 = 100;

/// Audit H-4: what the crank may do to a Clashy feed. Its source time must strictly move forward (one price per feed per
/// second), be at most this old and at most MAX_PUSH_AHEAD_SECS ahead of the chain clock,
pub const MAX_PUSH_AGE: i64 = 10;
pub const MAX_PUSH_AHEAD_SECS: i64 = 2;
/// and the price may move at most this much per second of source time since the last update (in bps), capped at
/// MAX_PUSH_MOVE_BPS. The band is per second of elapsed source time, never per push: N pushes inside one second share
/// one second's budget (round 2 found +21.8% from 20 pushes at the same source time).
pub const MAX_PUSH_MOVE_BPS_PER_SEC: u64 = 100;
pub const MAX_PUSH_MOVE_BPS: u64 = 1_000;

/// Audit H-3: the timelock on admin changes that could touch a game (price feeds, desk markets, rollup validator,
/// treasury, turning VRF off). Longer than any duel, Royale or trade can live, so a change queued now never touches a
/// game that is already live, and start instructions refuse a game that a pending change would reach.
pub const GUARD_SEED: &[u8] = b"guard";
pub const MIN_TIMELOCK_SECS: i64 = 2 * 86_400;
/// Raising the rake waits longer than the longest clan war, because wars pay rake when they settle.
pub const RAKE_TIMELOCK_SECS: i64 = 15 * 86_400;
pub const MAX_CHANGES: usize = 8;
/// Slack added to a game's longest life when checking it against pending changes (settle Magic Action, clock skew).
pub const SETTLE_SLACK_SECS: i64 = 300;

pub const ELO_START: i32 = 1_000;
pub const ELO_K: i32 = 32;
pub const RP_WIN: u32 = 25;
pub const RP_LOSS: u32 = 15;

pub const CLAN_NAME_LEN: usize = 24;
pub const MAX_CLAN_LEV: u16 = 20;
pub const MIN_VOTE_SECS: i64 = 30;
/// Audit H-1: a vote locks only the voter's own shares, until its proposal closes; windows are at most 3 days.
pub const MAX_VOTE_SECS: i64 = 3 * 86_400;
/// A member's vote lock (open votes per member and squad).
pub const VOTE_LOCK_SEED: &[u8] = b"vlock";
/// Proposing needs at least this share of the chest (in bps of all shares), unless you are the captain.
pub const MIN_PROPOSE_BPS: u64 = 100;
/// Audit M-3: a declared war must be accepted within this (after its notice); after it anyone can cancel it.
pub const WAR_ACCEPT_SECS: i64 = 86_400;
/// Audit N-1 (round 2): a squad's captaincy record ([SQUAD_SEED, clan]: who is captain and since when).
pub const SQUAD_SEED: &[u8] = b"squad";
/// Audit N-1: a captain who took the role by claim or transfer can't declare or accept a war for this long (members see
/// the new captain and can withdraw first). The admin may set other values once at setup (set_squad_rules); lowering
/// them later waits out the timelock.
pub const DEFAULT_CAPTAIN_TENURE_SECS: i64 = 3 * 86_400;
/// Audit N-1: a declared war can be accepted only this long after it was declared. Until it is accepted nothing is
/// staked and nobody's withdrawals are frozen, so members of both squads can leave first.
pub const DEFAULT_WAR_NOTICE_SECS: i64 = 86_400;
/// Upper bounds for set_squad_rules.
pub const MAX_CAPTAIN_TENURE_SECS: i64 = 30 * 86_400;
pub const MAX_WAR_NOTICE_SECS: i64 = 7 * 86_400;
pub const MIN_WAR_SECS: i64 = 60;
pub const MAX_WAR_SECS: i64 = 14 * 86_400;

pub const MAX_TOUR_PLAYERS: usize = 16;
pub const MIN_ROUND_SECS: u32 = 5;
pub const MAX_ROUND_SECS: u32 = 600;
pub const MAX_ROUNDS: u16 = 100;

/// MagicBlock real-time pricing oracle (republishes Pyth Lazer feeds), readable inside the ER.
pub const ORACLE_PROGRAM_ID: Pubkey = pubkey!("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd");
/// Discriminator of the oracle's PriceUpdateV2-layout accounts.
pub const PRICE_UPDATE_DISCRIMINATOR: [u8; 8] = [234, 161, 14, 36, 172, 239, 15, 232];
/// MagicBlock VRF base-layer queue with live oracles on devnet and mainnet (the default `Config::vrf_queue`).
pub const VRF_BASE_QUEUE: Pubkey = pubkey!("Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh");
/// MagicBlock VRF program: owns every oracle queue.
pub const VRF_PROGRAM_ID: Pubkey = pubkey!("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
/// The keeper: a program PDA delegated to the rollup. It signs the commits that MagicBlock cranks trigger (a scheduled
/// instruction carries no wallet signature) and pays for the Magic Actions that settle games on Solana.
pub const KEEPER_SEED: &[u8] = b"keeper";
/// Escrow index of every Magic Action we schedule (`ActionArgs::new`'s default).
pub const ACTION_ESCROW_INDEX: u8 = 255;
/// Compute units requested for a settlement Magic Action (priced at 0.05 lamports a unit: 15,000 lamports).
pub const SETTLE_ACTION_CU: u32 = 300_000;
/// A MagicBlock crank checks a live duel or Royale this often.
pub const TICK_MILLIS: i64 = 1_000;
/// A player's sealed pick for a private duel, kept inside MagicBlock's TEE rollup: [PICK_SEED, duel, player].
pub const PICK_SEED: &[u8] = b"pick";
/// MagicBlock permission program PDA seed: [b"permission:", account].
pub const PERMISSION_SEED: &[u8] = b"permission:";
pub const ATA_PROGRAM_ID: Pubkey = pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
/// MagicBlock delegation program: owns delegated accounts on Solana while they live in a rollup.
pub const DELEGATION_PROGRAM_ID: Pubkey = pubkey!("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");

/// Handles: 3 to 16 characters, lowercase letters, digits and underscore.
pub const NAME_LEN: usize = 16;
pub const MIN_NAME_LEN: usize = 3;
pub const AVATARS: u8 = 20;
/// A new profile's daily stake limit (the player can lower it any time; raising it waits a day).
pub const DEFAULT_DAILY_LIMIT: u64 = 50_000_000; // 50 USDC
pub const LIMIT_RAISE_DELAY: i64 = 86_400;
/// A self-imposed break can be at most this long, and cannot be shortened once taken.
pub const MAX_BREAK_SECS: i64 = 30 * 86_400;
pub const DAY_SECS: i64 = 86_400;
pub const GOAL_NAME_LEN: usize = 24;
/// Chat: messages kept per channel and the longest message.
pub const CHAT_MSGS: usize = 24;
pub const CHAT_TEXT: usize = 120;
pub const MAX_CHANNELS: u8 = 4;

/// Counts profiles; each profile gets a number (used for one-like-per-player on feed posts).
pub const REGISTRY_SEED: &[u8] = b"registry";
/// A player's position in one tokenized stock: shares bought through the Stash and their USDC cost.
pub const HOLDING_SEED: &[u8] = b"hold";
/// The public calls feed (a ring of recent posts, live on the MagicBlock rollup).
pub const BOARD_SEED: &[u8] = b"board";
pub const BOARD_POSTS: usize = 24;
pub const POST_TEXT: usize = 140;
/// Players who can like posts: one bit each (profile numbers below this).
pub const LIKE_BITS: usize = 1024;
/// Protocol fee on every Stash stock trade (buy and sell through Orca), in basis points: 0.5%, paid to the treasury.
pub const STASH_FEE_BPS: u64 = 50;
/// Orca Whirlpool: the AMM the Stash buys and sells tokenized stocks through.
pub const WHIRLPOOL_PROGRAM_ID: Pubkey = pubkey!("whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc");
pub const MEMO_PROGRAM_ID: Pubkey = pubkey!("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
/// Whirlpool `swap_v2` instruction discriminator: sha256("global:swap_v2")[..8].
pub const WHIRLPOOL_SWAP_V2: [u8; 8] = [43, 4, 237, 11, 26, 201, 30, 98];
pub const MIN_SQRT_PRICE_X64: u128 = 4295048016;
pub const MAX_SQRT_PRICE_X64: u128 = 79226673515401279992447579055;

// ------------------------------------------------------------------ game trades (Nov 27)
/// The desk PDA: house settings and the house vault that covers every game trade.
pub const DESK_SEED: &[u8] = b"desk";
/// The house USDC vault (owned by `auth`); every open trade locks its maximum win from here.
pub const HOUSE_SEED: &[u8] = b"house";
pub const GTRADE_SEED: &[u8] = b"gtrade";
pub const GTRADE_VAULT_SEED: &[u8] = b"gtvault";
pub const MIN_TRADE_SECS: u32 = 10;
pub const MAX_TRADE_SECS: u32 = 3_600;
/// A trade that was opened but never started on the rollup can be cancelled (both sides refunded) after this.
pub const TRADE_SETUP_SECS: i64 = 120;
/// Prediction odds are only offered between 5% and 95% win probability (in parts per million).
pub const MIN_WIN_PPM: u64 = 50_000;
pub const MAX_WIN_PPM: u64 = 950_000;
pub const MAX_EDGE_BPS: u16 = 1_000;
pub const MAX_MULT_CAP_BPS: u32 = 200_000;
/** Markets the desk can trade: MagicBlock oracle feeds and Clashy crank feeds, set by the admin. */
pub const MAX_MARKETS: usize = 48;
/// The lowest 60-second volatility (bps) a market may be priced with; 0 still means predictions are off.
pub const MIN_VOL_BPS: u32 = 5;
/// One trade's maximum win may be at most this share (bps) of the house vault, so one lucky trade can't empty it.
pub const MAX_COVER_BPS: u64 = 1_000;
/// Settled and cancelled trades, wars and Royales stay readable this long, then anyone can close them (rent to the payer).
pub const TRADE_KEEP_SECS: i64 = 86_400;

// ------------------------------------------------------------------ round 3 (Dec 10 contracts judge)
/// R3-1: a war's pool and each member's ticket. Wars stake only what members enlist.
pub const WAR_POOL_SEED: &[u8] = b"wpool";
pub const WAR_TICKET_SEED: &[u8] = b"wticket";
/// R3-2 / R3-5: a game is scored at its bell only with a price published within this many seconds after the bell, read by
/// the scheduled tick within BELL_WINDOW_SECS. Whoever triggers the tick can't wait for a better later price.
pub const BELL_PRICE_SECS: i64 = 2;
/// R3-6: a cranked game's entry is the first price a scheduled tick reads that was published at least this long after
/// the start request, so whoever starts it can't pick the entry price they just saw.
pub const ENTRY_DELAY_SECS: i64 = 1;
/// R3-6: no entry price within this long after the start request: the game is voided (full refund).
pub const ENTRY_WINDOW_SECS: i64 = 5;
/// R3-4: per-coin crank bands ([BAND_SEED, coin]). The default is the floor of every band: about 50x a large-cap stock's
/// typical one-second move, a quarter of the old 1%/s.
pub const BAND_SEED: &[u8] = b"band";
pub const DEFAULT_BAND_BPS_PER_SEC: u64 = 25;
pub const DEFAULT_BAND_CAP_BPS: u64 = 300;

// ------------------------------------------------------------------ round 4 (Dec 10 contracts judge)
/// R4-3: a war position still open at the war's end is marked by the crank at a base price published within this many
/// seconds after the end (the crank pushes base feeds every ~5 s and pushes at once at a war's end), and only within
/// VOID_GRACE_SECS of the end. Round 6 (R6-1): a position nobody could mark in that time closes at its coin's last price
/// (close_unmarked); the war voids (every ticket refunded) only if no coin at all had a price in the bell window.
pub const WAR_BELL_PRICE_SECS: i64 = 10;
/// R4-8: a Royale round stops taking calls this long before its bell, so a call never sees the price that scores it.
pub const ROYALE_CALL_CUTOFF_SECS: i64 = 2;

// ------------------------------------------------------------------ round 5 (Dec 10 contracts judge)
/// R5-1: a war trade enters at a base price published after its execution: at least ENTRY_DELAY_SECS and at most this
/// long after it, marked by the crank (mark_war_entries). A position with no entry by the war's end is closed flat.
pub const WAR_ENTRY_PRICE_SECS: i64 = 10;
/// R5-1: war trades stop this long before the bell (a quarter of the war, for wars under four minutes), so an entry is
/// never published inside the mark window and every trade has time to run.
pub const WAR_LAST_CALL_SECS: i64 = 60;
/// R5-1: once a war trade has its ticket majority it must be executed within this long, or it lapses: a side can't hold
/// an approved long and an approved short as an option and pick one later.
pub const WAR_EXECUTE_SECS: i64 = 120;
/// R5-1 / R5-3: at most this many war positions per side, so the crank's bell mark always fits a few transactions.
pub const WAR_MAX_POSITIONS: u16 = 10;
/// R5-1: a side's war positions together may carry at most this much exposure (notional x leverage) per unit of its
/// war capital: one full-size trade at the top leverage, never a stack of them.
pub const WAR_MAX_EXPOSURE_X: u64 = MAX_CLAN_LEV as u64;
/// R5-3: the most positions one mark_war_entries / mark_war_bell call takes (each is a position and its coin's feed).
pub const WAR_MARK_BATCH: usize = 8;
/// Round 6 (R6-1): War.winner of a live war whose bell price was shown on chain (ring_war_bell): it can no longer be voided.
pub const WAR_BELL_RUNG: u8 = 4;
/// Round 6 (R6-1): after this long even a war with its bell price refunds, so an unreadable feed can't lock the stakes.
pub const WAR_STUCK_SECS: i64 = 3 * 86_400;
