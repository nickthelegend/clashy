use anchor_lang::prelude::*;

use crate::constants::*;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default, InitSpace)]
pub struct Coin {
    /// Price account for this coin: a Clashy `PriceFeed` (crank-pushed) or a MagicBlock oracle account.
    pub feed: Pubkey,
    pub symbol: [u8; 8],
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub authority: Pubkey,
    pub treasury: Pubkey,
    /// Pushes prices into Clashy feeds (a keeper reading a public price API).
    pub crank: Pubkey,
    pub rake_bps: u16,
    /// When true (devnet / mainnet), coins are rolled only by MagicBlock VRF.
    /// When false (local stack without a VRF oracle), a two-party commit-reveal roll is allowed.
    pub vrf_required: bool,
    pub coin_count: u8,
    pub coins: [Coin; MAX_COINS],
    pub bump: u8,
    /// The MagicBlock VRF oracle queue coin rolls go to: the base queue on devnet and mainnet, or
    /// MagicBlock's test queue on a local stack running their `vrf-oracle`.
    pub vrf_queue: Pubkey,
    /// The MagicBlock rollup validator duels and tournaments may be delegated to (set by the admin).
    pub er_validator: Pubkey,
    /// The stake currency: every stake, chest, war pot and entry is this SPL mint (USDC).
    pub usdc_mint: Pubkey,
    /// Bump of the `auth` PDA that owns every vault token account.
    pub auth_bump: u8,
}

/// The keeper PDA (seeds [KEEPER_SEED]). Delegated to the rollup once by the admin, with SOL for Magic Action fees.
#[account]
#[derive(InitSpace)]
pub struct Keeper {
    pub bump: u8,
    /// Ticks run by MagicBlock cranks (duel checks and Royale rounds), for the explorer and the README.
    pub ticks: u64,
    /// Games the keeper finished and sent home with a settlement Magic Action.
    pub finished: u64,
}

/// One player's pick for a private duel. It lives in MagicBlock's Private Ephemeral Rollup (TEE): while the duel is
/// being set up only that player can read it; start_private_duel copies both picks into the duel and makes them public.
#[account]
#[derive(InitSpace)]
pub struct Pick {
    pub duel: Pubkey,
    pub player: Pubkey,
    pub side: u8,
    pub lev: u16,
    pub locked: bool,
    pub bump: u8,
}

/// Clashy-owned price feed. Delegated to the ER and updated about every second by the crank;
/// the crank commits it back to Solana periodically so base-layer reads stay fresh.
#[account]
#[derive(InitSpace)]
pub struct PriceFeed {
    pub coin: u8,
    pub price: u64,
    pub updated_at: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Player {
    pub owner: Pubkey,
    pub rating: i32,
    pub rp: u32,
    pub wins: u32,
    pub losses: u32,
    pub streak: u16,
    pub best_streak: u16,
    pub clan: Pubkey,
    pub bump: u8,
}

pub mod duel_status {
    pub const OPEN: u8 = 0;
    pub const MATCHED: u8 = 1;
    pub const ROLLED: u8 = 2;
    pub const LIVE: u8 = 3;
    pub const FINISHED: u8 = 4;
    pub const SETTLED: u8 = 5;
    pub const CANCELLED: u8 = 6;
}

pub mod side {
    pub const LONG: u8 = 1;
    pub const SHORT: u8 = 2;
}

/// A 1v1 knockout duel. Stakes sit in the `vault` PDA on Solana; the duel itself is
/// delegated to the ER while it is live.
#[account]
#[derive(InitSpace)]
pub struct Duel {
    pub creator: Pubkey,
    pub joiner: Pubkey,
    pub nonce: u64,
    pub stake: u64,
    pub status: u8,
    /// Bitmask over config coins the roll may pick.
    pub pool_mask: u8,
    pub coin: u8,
    pub len_secs: u32,
    pub expires_at: i64,
    pub vrf_pending: bool,
    pub randomness: [u8; 32],
    /// Commit-reveal seeds for the local roll (unused when VRF rolls).
    pub seed_hash: [[u8; 32]; 2],
    pub seed: [[u8; 32]; 2],
    pub seeds_revealed: u8,
    /// Sealed picks: sha256(side || leverage_le || salt).
    pub pick_hash: [[u8; 32]; 2],
    pub picks_committed: u8,
    pub side: [u8; 2],
    pub lev: [u16; 2],
    pub picks_revealed: u8,
    pub entry_price: u64,
    pub exit_price: u64,
    pub start_ts: i64,
    pub end_ts: i64,
    /// Leveraged P&L in basis points of stake, per player.
    pub pnl_bps: [i64; 2],
    pub ko: u8,
    /// 0 none, 1 creator, 2 joiner, 3 tie.
    pub winner: u8,
    pub bump: u8,
    pub vault_bump: u8,
    /// When the joiner matched; after DUEL_SETUP_SECS a duel stuck before the rollup can be aborted.
    pub matched_at: i64,
    /// Paid the rent for the duel and its vault (the sponsor); gets the vault's rent back when it closes.
    pub rent_payer: Pubkey,
}

#[account]
#[derive(InitSpace)]
pub struct Clan {
    pub name: [u8; CLAN_NAME_LEN],
    pub captain: Pubkey,
    pub crest: u8,
    pub members: u32,
    /// USDC base units in the chest vault: members' deposits, minus war stakes lost, plus war pots won.
    pub chest: u64,
    /// Total chest shares held by members. A share is worth `chest / shares` USDC base units.
    pub shares: u64,
    /// Realized paper P&L of the clan's voted trades, in USDC base units of notional.
    pub score_pnl: i64,
    pub proposals: u64,
    pub positions_open: u16,
    /// Proposals still open. Withdrawals wait until they close, so one deposit cannot vote twice.
    pub open_votes: u16,
    pub wins: u32,
    pub losses: u32,
    pub war: Pubkey,
    pub bump: u8,
    pub chest_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Member {
    pub clan: Pubkey,
    pub wallet: Pubkey,
    /// USDC base units this member put in, net of withdrawals (cost basis, for display).
    pub deposit: u64,
    /// Chest shares: withdrawals pay `shares * chest / clan.shares`, and votes weigh by shares.
    pub shares: u64,
    pub joined_at: i64,
    pub bump: u8,
    /// Paid the member account's rent; gets it back when the member leaves.
    pub rent_payer: Pubkey,
}

pub mod proposal_status {
    /// Open, voted by chest shares (the squad's normal governance).
    pub const OPEN: u8 = 0;
    pub const EXECUTED: u8 = 1;
    pub const REJECTED: u8 = 2;
    /// Round 4 (R4-1/R4-2): an open war trade, proposed during a live war and voted by war-ticket weight on the squad's
    /// side. Its deadline is at most the war's end, so it can never be voted or executed outside that war.
    pub const WAR_OPEN: u8 = 3;
}

#[account]
#[derive(InitSpace)]
pub struct Proposal {
    pub clan: Pubkey,
    pub id: u64,
    pub proposer: Pubkey,
    pub coin: u8,
    pub side: u8,
    pub lev: u16,
    pub size_bps: u16,
    pub yes: u64,
    pub no: u64,
    pub deadline: i64,
    pub status: u8,
    pub bump: u8,
    /// Round 5 (R3-9): paid the proposal's rent; gets it back when it is closed (close_proposal). Records made before
    /// round 5 are 32 bytes shorter until migrate_record adds this field.
    pub rent_payer: Pubkey,
}

#[account]
#[derive(InitSpace)]
pub struct Vote {
    pub proposal: Pubkey,
    pub voter: Pubkey,
    pub yes: bool,
    pub weight: u64,
    pub bump: u8,
    /// Round 5 (R3-9): paid the vote's rent; gets it back when it is closed (close_vote).
    pub rent_payer: Pubkey,
}

#[account]
#[derive(InitSpace)]
pub struct ClanPosition {
    pub clan: Pubkey,
    pub proposal: u64,
    pub coin: u8,
    pub side: u8,
    pub lev: u16,
    pub notional: u64,
    pub entry_price: u64,
    pub exit_price: u64,
    pub opened_at: i64,
    pub closed_at: i64,
    pub pnl: i64,
    pub open: bool,
    pub bump: u8,
    /// Round 5 (R3-9): paid the position's rent; gets it back when it is closed (close_clan_position).
    pub rent_payer: Pubkey,
}

/// Round 5 (R3-9): the account sizes of the three squad records before `rent_payer` was appended. migrate_record grows a
/// record of this size to the current one.
pub const OLD_PROPOSAL_LEN: usize = 8 + Proposal::INIT_SPACE - 32;
pub const OLD_VOTE_LEN: usize = 8 + Vote::INIT_SPACE - 32;
pub const OLD_POSITION_LEN: usize = 8 + ClanPosition::INIT_SPACE - 32;

pub mod war_status {
    pub const DECLARED: u8 = 0;
    pub const LIVE: u8 = 1;
    pub const SETTLED: u8 = 2;
    pub const CANCELLED: u8 = 3;
}

#[account]
#[derive(InitSpace)]
pub struct War {
    pub clan_a: Pubkey,
    pub clan_b: Pubkey,
    pub nonce: u64,
    pub stake: u64,
    pub duration: i64,
    pub start_ts: i64,
    pub end_ts: i64,
    pub base_a: i64,
    pub base_b: i64,
    pub chest_a: u64,
    pub chest_b: u64,
    /// Return in basis points of the starting chest, recorded at settlement.
    pub return_bps: [i64; 2],
    pub status: u8,
    /// 0 none, 1 clan A, 2 clan B, 3 tie. While the war is live: WAR_BELL_RUNG once a price from its bell window was shown.
    pub winner: u8,
    pub bump: u8,
    pub vault_bump: u8,
    /// Paid the war vault's rent; gets it back when the vault closes.
    pub rent_payer: Pubkey,
}

pub mod tour_status {
    pub const OPEN: u8 = 0;
    pub const LIVE: u8 = 1;
    pub const FINISHED: u8 = 2;
    pub const SETTLED: u8 = 3;
    pub const CANCELLED: u8 = 4;
}

/// An on-chain Royale: escrowed entries, up/down calls each round on the ER, last one standing.
#[account]
#[derive(InitSpace)]
pub struct Tournament {
    pub creator: Pubkey,
    pub nonce: u64,
    pub entry: u64,
    pub coin: u8,
    pub vrf_pending: bool,
    pub max_players: u8,
    pub count: u8,
    pub players: [Pubkey; MAX_TOUR_PLAYERS],
    pub lives: [u8; MAX_TOUR_PLAYERS],
    /// 0 no call, 1 up, 2 down, for the current round.
    pub calls: [u8; MAX_TOUR_PLAYERS],
    pub start_lives: u8,
    pub alive: u8,
    pub round: u16,
    pub max_rounds: u16,
    pub round_secs: u32,
    pub round_price: u64,
    pub round_started_at: i64,
    pub status: u8,
    pub bump: u8,
    pub vault_bump: u8,
    /// Lobby opened; after TOUR_LOBBY_SECS anyone can cancel an unstarted tournament (full refunds).
    pub created_at: i64,
    /// Paid the tournament vault's rent; gets it back when the vault closes.
    pub rent_payer: Pubkey,
}

/// A player's public face and the controls they set on themselves. Every stake checks it on chain:
/// the break, the daily limit, and the day streak.
#[account]
#[derive(InitSpace)]
pub struct Profile {
    pub owner: Pubkey,
    pub name: [u8; NAME_LEN],
    pub avatar: u8,
    /// Most USDC (base units) this player can stake in one UTC day. Lowering applies at once.
    pub daily_limit: u64,
    /// A raise waits LIMIT_RAISE_DELAY before it applies (0 when none is pending).
    pub pending_limit: u64,
    pub pending_at: i64,
    /// UTC day index of `staked_today`.
    pub day: i64,
    pub staked_today: u64,
    /// No staking until this time (a break the player took).
    pub break_until: i64,
    /// Days in a row with at least one stake or save, and the best run.
    pub last_active_day: i64,
    pub day_streak: u16,
    pub best_day_streak: u16,
    /// Share of each win the app moves to the Stash, in basis points (the player's own setting).
    pub save_bps: u16,
    /// Round each payment up to this step and save the difference (USDC base units; 0 = off).
    pub roundup_step: u64,
    pub created_at: i64,
    pub bump: u8,
    /// Order in which profiles were made (from the registry).
    pub number: u32,
}

#[account]
#[derive(InitSpace)]
pub struct Registry {
    pub profiles: u32,
    pub bump: u8,
}

/// Shares of one tokenized stock bought through the Stash, with what they cost. The shares
/// themselves sit in the player's own token account; this records the cost basis on chain so
/// a position's profit can be shown without trusting the app.
#[account]
#[derive(InitSpace)]
pub struct Holding {
    pub owner: Pubkey,
    pub mint: Pubkey,
    /// Raw token units bought and not yet sold through the Stash.
    pub shares: u64,
    /// USDC base units paid for those shares (reduced pro rata on sells).
    pub cost: u64,
    pub bought: u64,
    pub sold_usdc: u64,
    pub realized: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Handle {
    pub owner: Pubkey,
    pub bump: u8,
}

pub mod save_kind {
    pub const MANUAL: u8 = 0;
    pub const ROUNDUP: u8 = 1;
    pub const WIN: u8 = 2;
}

/// The savings jar: USDC in a vault only its owner can take out, with a goal and a record of where
/// the money came from (put in, round-ups on payments, slices of wins).
#[account]
#[derive(InitSpace)]
pub struct Stash {
    pub owner: Pubkey,
    pub goal: u64,
    pub goal_name: [u8; GOAL_NAME_LEN],
    pub saved_manual: u64,
    pub saved_roundup: u64,
    pub saved_wins: u64,
    pub withdrawn: u64,
    pub saves: u32,
    pub opened_at: i64,
    pub bump: u8,
    pub vault_bump: u8,
    pub rent_payer: Pubkey,
}

pub mod msg_kind {
    pub const TEXT: u8 = 0;
    /// `refkey` is an open duel: the app shows it as a card with Accept.
    pub const CHALLENGE: u8 = 1;
    /// `refkey` is a settled duel the author is sharing.
    pub const RESULT: u8 = 2;
}

#[zero_copy]
#[repr(C)]
pub struct ChatMsg {
    pub author: Pubkey,
    pub refkey: Pubkey,
    pub ts: i64,
    pub kind: u8,
    pub len: u8,
    pub text: [u8; CHAT_TEXT],
    pub _pad: [u8; 6],
}

/// One clan channel: the last CHAT_MSGS messages in a ring. Delegated to the MagicBlock rollup, so
/// posting is instant and costs the player nothing; members of the clan only.
#[account(zero_copy)]
#[repr(C)]
pub struct Channel {
    pub clan: Pubkey,
    /// Messages ever posted; the newest sits at (count - 1) % CHAT_MSGS.
    pub count: u64,
    pub id: u8,
    pub bump: u8,
    pub _pad: [u8; 6],
    pub msgs: [ChatMsg; CHAT_MSGS],
}

pub mod post_kind {
    pub const TEXT: u8 = 0;
    /// `refkey` is a stock mint: the post shows the author's live position in it.
    pub const CALL: u8 = 1;
    /// `refkey` is a settled duel.
    pub const DUEL: u8 = 2;
}

#[zero_copy]
#[repr(C)]
pub struct Post {
    pub seq: u64,
    pub ts: i64,
    /// Seq of the post this replies to (u64::MAX when it is not a reply).
    pub reply_to: u64,
    pub author: Pubkey,
    pub refkey: Pubkey,
    pub likes: u32,
    pub replies: u16,
    pub kind: u8,
    pub len: u8,
    pub text: [u8; POST_TEXT],
    /// One bit per profile number: who liked it.
    pub liked: [u8; LIKE_BITS / 8],
    pub _pad: [u8; 4],
}

/// The public calls feed: the last BOARD_POSTS posts in a ring, live on the MagicBlock rollup.
#[account(zero_copy)]
#[repr(C)]
pub struct Board {
    pub count: u64,
    pub id: u8,
    pub bump: u8,
    pub _pad: [u8; 6],
    pub posts: [Post; BOARD_POSTS],
}

// ------------------------------------------------------------------ game trades (Nov 27)
/// House settings for game trades (seeds [DESK_SEED]). The house vault is the token account at [HOUSE_SEED].
#[account]
#[derive(InitSpace)]
pub struct Desk {
    pub bump: u8,
    pub house_bump: u8,
    /// The house edge: taken from a perp's profit, and priced into a prediction's multiplier.
    pub edge_bps: u16,
    /// The most a prediction may pay, in bps of its stake (e.g. 100_000 = 10x).
    pub max_mult_bps: u32,
    pub market_count: u8,
    /// The price account of each market (a MagicBlock oracle feed or a Clashy feed); a trade names its market by index.
    pub markets: [Pubkey; MAX_MARKETS],
    /// Per market: the standard deviation of its 60-second return, in bps. 0 means no predictions on that market.
    pub vol_bps: [u32; MAX_MARKETS],
    /// USDC the house has locked in open trades (their maximum win).
    pub cover_locked: u64,
    pub open_trades: u32,
    pub trades: u64,
}

pub mod trade_kind {
    /// Long or short with leverage; P&L capped at plus or minus 100% of the stake.
    pub const PERP: u8 = 0;
    /// Yes (side LONG) or no (side SHORT) on "the price ends above entry + offset".
    pub const ABOVE: u8 = 1;
    /// Yes (side LONG) or no (side SHORT) on "the price ends inside entry +/- band".
    pub const INSIDE: u8 = 2;
}

pub mod trade_status {
    pub const OPEN: u8 = 0;
    pub const LIVE: u8 = 1;
    pub const FINISHED: u8 = 2;
    pub const SETTLED: u8 = 3;
    pub const CANCELLED: u8 = 4;
}

/// One game round's real position (seeds [GTRADE_SEED, player, nonce]); its vault holds the stake plus the house cover.
#[account]
#[derive(InitSpace)]
pub struct GameTrade {
    pub player: Pubkey,
    pub nonce: u64,
    /// Which game opened it (an index in the app's catalog), for the receipt and stats.
    pub game: u16,
    pub kind: u8,
    /// Index into the desk's markets.
    pub market: u8,
    pub side: u8,
    pub lev: u16,
    pub offset_bps: i32,
    pub band_bps: u32,
    pub stake: u64,
    /// What the house locked into the vault: the trade's maximum win.
    pub cover: u64,
    /// Prediction payout on a win, in bps of the stake (0 for perps).
    pub mult_bps: u32,
    pub len_secs: u32,
    pub status: u8,
    /// Prices are the feed's raw mantissa (only relative moves matter, so a micro-priced coin keeps full precision);
    /// the app scales them for display with the market's exponent.
    pub entry_price: u64,
    pub exit_price: u64,
    pub strike_lo: u64,
    pub strike_hi: u64,
    pub opened_at: i64,
    pub start_ts: i64,
    pub end_ts: i64,
    pub pnl_bps: i64,
    /// What the player is paid at settlement (after the fee).
    pub payout: u64,
    pub fee: u64,
    pub ko: bool,
    pub voided: bool,
    pub bump: u8,
    pub vault_bump: u8,
    pub rent_payer: Pubkey,
}

// ------------------------------------------------------------------ admin timelock (Dec 9 audit, H-3)
pub mod change_kind {
    pub const NONE: u8 = 0;
    /// `index` = coin, `key` = its new price account, `symbol` = its symbol.
    pub const COIN_FEED: u8 = 1;
    /// `index` = desk market, `key` = its new price account, `value` = its volatility.
    pub const MARKET_FEED: u8 = 2;
    /// `key` = the rollup validator new delegations go to.
    pub const VALIDATOR: u8 = 3;
    /// `value` = the new (higher) rake in bps.
    pub const RAKE: u8 = 4;
    /// `key` = the new treasury USDC account.
    pub const TREASURY: u8 = 5;
    /// Turning the VRF requirement off (commit-reveal rolls allowed again).
    pub const VRF_OFF: u8 = 6;
    /// `value` = the new timelock in seconds.
    pub const DELAY: u8 = 7;
    /// `value` = the desk's new (higher) edge in bps.
    pub const EDGE: u8 = 8;
    /// `key` = the new crank key (audit N-2/N-5, round 2: a crank swap waits out the timelock; pausing it is immediate).
    pub const CRANK: u8 = 9;
    /// `value` = (captain tenure secs << 32) | war notice secs, lowered (audit N-1, round 2).
    pub const SQUAD_RULES: u8 = 10;
    /// `index` = coin, `value` = (bps per second << 32) | cap bps: a looser crank band for that coin's feeds (round 3, R3-4).
    pub const BAND: u8 = 11;
}

/// A queued admin change. It can be applied by anyone once `eta` has passed, or cancelled by the admin before that.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Default, InitSpace)]
pub struct Change {
    pub kind: u8,
    pub index: u8,
    pub key: Pubkey,
    pub value: u64,
    pub symbol: [u8; 8],
    pub queued_at: i64,
    pub eta: i64,
}

/// The admin guard (seeds [GUARD_SEED]): the timelock queue and the two-step admin handover. A separate account so the
/// live Config keeps its layout.
#[account]
#[derive(InitSpace)]
pub struct Guard {
    pub bump: u8,
    /// Seconds a queued change waits (at least MIN_TIMELOCK_SECS; raising the rake waits RAKE_TIMELOCK_SECS).
    pub delay: i64,
    /// Set by the admin, accepted by that key (for example a Squads multisig vault).
    pub pending_admin: Pubkey,
    pub changes: [Change; MAX_CHANGES],
    pub seq: u64,
    /// Audit N-1 (round 2): squad rules. Until `squad_rules_set` the defaults apply (DEFAULT_CAPTAIN_TENURE_SECS,
    /// DEFAULT_WAR_NOTICE_SECS); the admin may set them once, then raise them at once or lower them through the timelock.
    pub squad_rules_set: bool,
    pub captain_tenure_secs: i64,
    pub war_notice_secs: i64,
}

impl Guard {
    /// (captain tenure, war notice) in seconds.
    pub fn squad_rules(&self) -> (i64, i64) {
        if self.squad_rules_set {
            (self.captain_tenure_secs, self.war_notice_secs)
        } else {
            (DEFAULT_CAPTAIN_TENURE_SECS, DEFAULT_WAR_NOTICE_SECS)
        }
    }
}

/// A squad's captaincy record (seeds [SQUAD_SEED, clan], audit N-1 round 2): written whenever the captaincy changes hands
/// by claim or transfer. A squad without one is still led by its founder, whose tenure runs from the founding.
#[account]
#[derive(InitSpace)]
pub struct SquadTerm {
    pub clan: Pubkey,
    pub captain: Pubkey,
    /// When `captain` took the role.
    pub since: i64,
    pub bump: u8,
    pub rent_payer: Pubkey,
}

/// A member's vote lock in one squad (seeds [VOTE_LOCK_SEED, clan, wallet]). Until `locked_until` that member's own
/// shares can't be withdrawn (so one deposit can't vote twice); nobody else's are affected (audit H-1).
#[account]
#[derive(InitSpace)]
pub struct VoteLock {
    pub clan: Pubkey,
    pub wallet: Pubkey,
    /// The latest voting deadline among this member's votes. Votes can't be cast after a deadline, so once it has passed
    /// the member's shares can't be counted twice and are free to withdraw.
    pub locked_until: i64,
    pub bump: u8,
    pub rent_payer: Pubkey,
}

// ------------------------------------------------------------------ round 3 (Dec 10): opt-in wars, crank bands
pub mod pool_state {
    /// The war is declared: members of both squads may enlist or take their ticket back.
    pub const OPEN: u8 = 0;
    /// The war is live: tickets are locked until it settles (or is voided).
    pub const LIVE: u8 = 1;
    /// Settled: each side's tickets share that side's payout.
    pub const SETTLED: u8 = 2;
    /// Cancelled or voided: every ticket gets its own amount back.
    pub const REFUND: u8 = 3;
}

/// A war's money (seeds [WAR_POOL_SEED, war], audit R3-1): only what members of each squad chose to enlist is at stake,
/// never the rest of either chest. Self-contained so tickets can be claimed after the War record is closed.
#[account]
#[derive(InitSpace)]
pub struct WarPool {
    pub war: Pubkey,
    pub state: u8,
    /// USDC enlisted per side (0 = squad A, 1 = squad B). Fixed once the war is live.
    pub enlisted: [u64; 2],
    /// Tickets not yet claimed, per side.
    pub tickets: [u32; 2],
    /// After settlement: what each side's tickets share (the winner's pot minus rake, plus any amount over the stake).
    pub payout: [u64; 2],
    /// Paid out so far per side (the last ticket of a side takes the rest, so rounding never strands money).
    pub paid: [u64; 2],
    /// The stake each side actually put at risk: min of the two sides' enlisted amounts (set at acceptance).
    pub stake: u64,
    pub vault_bump: u8,
    pub bump: u8,
    /// Paid the pool's and the vault's rent; gets both back when the last ticket is claimed.
    pub rent_payer: Pubkey,
}

/// One member's enlistment in a war (seeds [WAR_TICKET_SEED, war, wallet]): USDC they moved out of their squad's chest
/// into the war vault by burning their own chest shares.
#[account]
#[derive(InitSpace)]
pub struct WarTicket {
    pub war: Pubkey,
    pub wallet: Pubkey,
    /// 0 = squad A, 1 = squad B.
    pub side: u8,
    pub amount: u64,
    pub bump: u8,
    pub rent_payer: Pubkey,
}

/// A looser move band for one coin's crank feeds (seeds [BAND_SEED, coin], audit R3-4). Without one, the crank may move
/// a feed at most DEFAULT_BAND_BPS_PER_SEC a second (capped at DEFAULT_BAND_CAP_BPS); a band can only loosen that, up to
/// the program's maximum, and loosening an existing feed waits out the timelock.
#[account]
#[derive(InitSpace)]
pub struct FeedBand {
    pub coin: u8,
    pub bps_per_sec: u16,
    pub cap_bps: u16,
    pub bump: u8,
}

/// Round 5 (R3-9): where `Proposal.status` sits (discriminator, clan, id, proposer, coin, side, lev, size_bps, yes, no,
/// deadline), the same in the old and the current layout.
pub const PROPOSAL_STATUS_OFFSET: usize = 8 + 32 + 8 + 32 + 1 + 1 + 2 + 2 + 8 + 8 + 8;
