use anchor_lang::prelude::*;

#[error_code]
pub enum ClashyError {
    #[msg("Only the config authority can do this")]
    Unauthorized,
    #[msg("Rake is above the 10% cap")]
    RakeTooHigh,
    #[msg("Coin index is out of range or not configured")]
    BadCoin,
    #[msg("Price account does not match the configured feed")]
    FeedMismatch,
    #[msg("Price account has the wrong owner or layout")]
    FeedInvalid,
    #[msg("Price is stale")]
    PriceStale,
    #[msg("Price must be positive")]
    PriceZero,
    #[msg("Stake is below the minimum")]
    StakeTooLow,
    #[msg("Duel length is out of range")]
    BadLength,
    #[msg("Leverage is out of range")]
    BadLeverage,
    #[msg("Side must be 1 (long) or 2 (short)")]
    BadSide,
    #[msg("This step is not allowed in the current status")]
    WrongStatus,
    #[msg("The challenge has expired")]
    Expired,
    #[msg("The challenge has not expired yet")]
    NotExpired,
    #[msg("You cannot join your own duel")]
    SelfJoin,
    #[msg("Not a player in this game")]
    NotPlayer,
    #[msg("Already done")]
    AlreadyDone,
    #[msg("Reveal does not match the committed hash")]
    RevealMismatch,
    #[msg("Both players must commit before revealing")]
    CommitsPending,
    #[msg("This deployment requires MagicBlock VRF for randomness")]
    VrfRequired,
    #[msg("VRF queue does not match")]
    InvalidQueue,
    #[msg("A VRF request is already in flight")]
    VrfInflight,
    #[msg("Coin pool is empty")]
    EmptyPool,
    #[msg("The game is still running")]
    StillRunning,
    #[msg("Payout account does not match")]
    PayoutMismatch,
    #[msg("Clan name is empty or too long")]
    BadName,
    #[msg("Already in a clan")]
    AlreadyInClan,
    #[msg("Not in this clan")]
    NotInClan,
    #[msg("Only the clan captain can do this")]
    NotCaptain,
    #[msg("Not enough in the clan chest")]
    ChestTooLow,
    #[msg("The chest is locked by an active war")]
    WarLocked,
    #[msg("Vote window is out of range")]
    BadVoteWindow,
    #[msg("Voting is closed")]
    VotingClosed,
    #[msg("Voting is still open and has no majority yet")]
    VotingOpen,
    #[msg("The proposal did not pass")]
    NotPassed,
    #[msg("You need a chest deposit to vote")]
    NoWeight,
    #[msg("Size must be between 1 and 100 percent")]
    BadSize,
    #[msg("A clan cannot war itself")]
    SelfWar,
    #[msg("War length is out of range")]
    BadWarLength,
    #[msg("The war has not ended")]
    WarNotOver,
    #[msg("Tournament is full")]
    TourFull,
    #[msg("Already joined")]
    AlreadyJoined,
    #[msg("Need at least two players")]
    TooFewPlayers,
    #[msg("Round is still running")]
    RoundRunning,
    #[msg("Round is over; wait for it to resolve")]
    RoundOver,
    #[msg("You are out of this tournament")]
    Eliminated,
    #[msg("Math overflow")]
    Overflow,
    #[msg("A war can stake at most half the chest")]
    WarStakeTooBig,
    #[msg("Not enough chest shares")]
    NotEnoughShares,
    #[msg("The rollup validator is not configured")]
    NoValidator,
    #[msg("Close every clan position first")]
    PositionsOpen,
    #[msg("Withdrawals wait until the clan's open votes close")]
    VoteOpen,
    #[msg("Names are 3 to 16 characters: lowercase letters, digits and underscore")]
    BadHandle,
    #[msg("Goal name is too long")]
    BadGoalName,
    #[msg("Pick one of the 20 avatars")]
    BadAvatar,
    #[msg("You are on a break you set yourself; staking opens again when it ends")]
    OnBreak,
    #[msg("This would go over the daily limit you set")]
    DailyLimit,
    #[msg("A break can be up to 30 days and cannot be shortened")]
    BadBreak,
    #[msg("Save at most 100 percent")]
    BadSaveShare,
    #[msg("Not enough USDC in your Stash")]
    StashLow,
    #[msg("Messages are 1 to 120 bytes")]
    BadMessage,
    #[msg("Only clan members can post here")]
    NotMember,
    #[msg("Unknown channel")]
    BadChannel,
    #[msg("Amount must be above zero")]
    ZeroAmount,
    #[msg("That pool is not this stock against USDC on Orca Whirlpool")]
    BadPool,
    #[msg("The swap returned less than your minimum")]
    Slippage,
    #[msg("Not enough shares")]
    NotEnoughStock,
    #[msg("Posts are 1 to 140 bytes")]
    BadPost,
    #[msg("Already liked")]
    AlreadyLiked,
    #[msg("That post is no longer on the board")]
    PostGone,
    /// Audit C1: the always-online crank key must not also be the admin (and upgrade) key.
    #[msg("The crank key must not be the admin key")]
    CrankIsAdmin,
    #[msg("Too late: the time for this step has passed")]
    StepClosed,
    #[msg("Only members with shares in the chest can propose a trade")]
    NoShares,
    #[msg("Only a captain who holds most of the chest can stake it in a war")]
    NeedsMajority,
    #[msg("The session key is not valid for this player")]
    BadSession,
    #[msg("Unknown trade kind, side or leverage")]
    BadTrade,
    #[msg("No fair odds for that call: its win chance must be between 5% and 95%")]
    BadOdds,
    #[msg("The house vault can't cover this trade's maximum win right now")]
    HouseShort,
    #[msg("Predictions aren't open on that coin")]
    NoVol,
    // ---- Dec 9 audit fixes (appended so earlier error codes keep their numbers)
    #[msg("Only the program's upgrade authority can initialize it")]
    NotUpgradeAuthority,
    #[msg("That admin change is still in its timelock")]
    Timelocked,
    #[msg("The timelock queue is full; apply or cancel a pending change first")]
    QueueFull,
    #[msg("No pending change in that slot")]
    NoChange,
    #[msg("An admin change to this game's price feed or rake takes effect before the game could end; start it after the change")]
    ChangePending,
    #[msg("The timelock must be at least two days")]
    DelayTooShort,
    #[msg("The treasury must be a USDC token account")]
    BadTreasury,
    #[msg("The price source time must move forward and be recent")]
    StaleSource,
    #[msg("The price moved more than the crank may move it in one update")]
    PriceJump,
    #[msg("The oracle price is not fully verified or its confidence band is too wide")]
    PriceUncertain,
    #[msg("Your shares are locked by a vote that is still open; release the vote once its proposal closes")]
    SharesLocked,
    #[msg("Proposing needs at least 1% of the chest's shares (or the captain)")]
    StakeTooSmall,
    #[msg("Only the proposer or the captain can cancel a proposal")]
    NotProposer,
    #[msg("That proposal is still open")]
    ProposalOpen,
    #[msg("That vote is already released")]
    VoteReleased,
    #[msg("Only that member can claim the captaincy for themselves")]
    NotSquadMember,
    #[msg("Only a member holding over half of the chest's shares can claim the captaincy")]
    NoMajority,
    #[msg("Only the pending admin can accept the admin role")]
    NotPendingAdmin,
    #[msg("A volatility of 0 (off) or at least the floor is required")]
    VolTooLow,
    #[msg("This trade's maximum win is too large a share of the house vault")]
    ExposureCap,
    #[msg("A creator needs a Clashy profile to open a Royale")]
    NoProfile,
    // ---- Dec 9 round-2 fixes (appended)
    #[msg("A new captain can't declare or accept a war until their tenure has run")]
    CaptainTenure,
    #[msg("A declared war can only be accepted after its notice period, so members can leave first")]
    WarNotice,
    #[msg("The declaring squad changed captain after the war was declared")]
    CaptainChanged,
    #[msg("One wallet can't control both sides of a war")]
    SameControl,
    #[msg("Only the crank's scheduled tick (signed by the rollup validator) can score a trade")]
    NotScheduler,
    // ---- Dec 10 round-3 fixes (appended)
    #[msg("Enlisting (or taking a ticket back) is open only while the war is declared")]
    EnlistClosed,
    #[msg("You're enlisted on the other side of this war")]
    WrongSide,
    #[msg("That would put more on this side than the war's stake")]
    EnlistOverStake,
    #[msg("Both sides need at least 1 USDC enlisted before the war can start")]
    NotEnoughEnlisted,
    #[msg("This ticket can't be claimed yet")]
    ClaimNotReady,
    #[msg("That position's price is still fresh: close it and settle the war instead")]
    PriceFresh,
    #[msg("A feed band must be between the default band and the program's maximum")]
    BadBand,
    #[msg("Only the crank (the backup scorer) can do this")]
    NotCrank,
    // ---- Dec 10 round-4 fixes (appended)
    #[msg("The captaincy can't change while the squad is in a war")]
    CaptaincyFrozen,
    #[msg("War trades are proposed, voted and executed only by members enlisted on this squad's side of the war")]
    NoTicket,
    #[msg("A war trade needs yes votes from over half of the tickets enlisted on this squad's side")]
    NoQuorum,
    #[msg("While the squad is at war only its war trades (voted by tickets) can open positions")]
    WarTradeOnly,
    #[msg("A war position is closed only at the war's end, by the crank, at a price published right after it")]
    WarBell,
    // ---- Dec 10 round-5 fixes (appended)
    #[msg("War trades stop before the war's last minute (a quarter of a short war), so every entry is priced before the bell")]
    WarLastCall,
    #[msg("A squad may hold at most 10 war positions")]
    WarPositionCap,
    #[msg("That would take the side's war positions past one full-size trade at the top leverage")]
    WarExposureCap,
    #[msg("A side can't hold a long and a short on the same coin in one war")]
    WarOppositeSide,
    #[msg("Pass every open war position of the squad (and nothing else) after the ticket and the pool")]
    WarPositionsList,
    #[msg("With two or more members enlisted on a side, a war trade needs yes votes from at least two of them")]
    NeedTwoVoters,
    #[msg("This war position has no entry price to wait for, or its entry window has passed")]
    NoEntryPending,
    #[msg("Only an old-layout record can be migrated")]
    NotMigratable,
    #[msg("This war has its bell price, so it can't be voided: close what is left (close_unmarked) and settle it")]
    WarBellRung,
}
