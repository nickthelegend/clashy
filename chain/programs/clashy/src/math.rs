use crate::constants::*;
use crate::state::side;

/// Leveraged P&L of a position in basis points of its margin, floored at -100% (a knockout).
pub fn pnl_bps(entry: u64, price: u64, dir: u8, lev: u16) -> i64 {
    if entry == 0 {
        return 0;
    }
    // leverage is applied before dividing, so small moves at high leverage are not rounded away
    let lev_bps = ((price as i128 - entry as i128) * BPS as i128 * lev as i128) / entry as i128;
    let signed = if dir == side::SHORT { -lev_bps } else { lev_bps };
    signed.max(-(BPS as i128)).min(i64::MAX as i128) as i64
}

/// A player's exact score for a duel, before `pnl_bps` rounds it: the signed price move times the leverage. Both
/// players share the entry price, so these compare exactly.
pub fn exact_score(entry: u64, price: u64, dir: u8, lev: u16) -> i128 {
    if entry == 0 {
        return 0;
    }
    let score = (price as i128 - entry as i128) * lev as i128;
    if dir == side::SHORT { -score } else { score }
}

/// Picks a coin index from `pool_mask` (bits over `coin_count` coins) using 32 bytes of randomness.
pub fn pick_coin(randomness: &[u8; 32], pool_mask: u8, coin_count: u8) -> Option<u8> {
    let allowed: Vec<u8> = (0..coin_count.min(MAX_COINS as u8))
        .filter(|i| pool_mask & (1u8 << i) != 0)
        .collect();
    if allowed.is_empty() {
        return None;
    }
    let mut word = [0u8; 8];
    word.copy_from_slice(&randomness[..8]);
    let r = u64::from_le_bytes(word);
    Some(allowed[(r % allowed.len() as u64) as usize])
}

/// Splits a pot into (to_winners, rake) for a rake in basis points.
pub fn split_rake(pot: u64, rake_bps: u16) -> (u64, u64) {
    let rake = (pot as u128 * rake_bps as u128 / BPS as u128) as u64;
    (pot - rake, rake)
}

/// Elo update. Returns the new ratings for (a, b). `score_a` is 1.0 for a win, 0.5 tie, 0 loss,
/// passed as basis points (10000 / 5000 / 0) to stay in integers.
pub fn elo(a: i32, b: i32, score_a_bps: i32) -> (i32, i32) {
    let expected_a = expected_bps(b - a);
    // delta = K * (score - expected), rounded to the nearest point, in integers.
    let num = ELO_K * (score_a_bps - expected_a);
    let delta = if num >= 0 { (num + 5_000) / 10_000 } else { (num - 5_000) / 10_000 };
    (a + delta, b - delta)
}

/// Expected Elo score of the player rated `diff` points BELOW the opponent, in basis points:
/// 1 / (1 + 10^(diff / 400)), from a table at 50-point steps with linear interpolation (no floats on chain).
fn expected_bps(diff: i32) -> i32 {
    const T: [i32; 17] = [5000, 4285, 3599, 2974, 2403, 1924, 1510, 1172, 909, 697, 532, 404, 307, 232, 174, 131, 99];
    let d = diff.clamp(-800, 800);
    if d < 0 {
        return 10_000 - expected_bps(-d);
    }
    let i = (d / 50) as usize;
    if i >= 16 {
        return T[16];
    }
    let f = d % 50;
    T[i] + (T[i + 1] - T[i]) * f / 50
}

/// Commitment for a sealed pick: sha256(side || leverage_le || salt).
pub fn pick_preimage(duel: &anchor_lang::prelude::Pubkey, player: &anchor_lang::prelude::Pubkey, dir: u8, lev: u16, salt: &[u8; 32]) -> Vec<u8> {
    // binding the duel and the player stops the second player copying the first player's hash
    let mut v = Vec::with_capacity(99);
    v.extend_from_slice(duel.as_ref());
    v.extend_from_slice(player.as_ref());
    v.push(dir);
    v.extend_from_slice(&lev.to_le_bytes());
    v.extend_from_slice(salt);
    v
}

/// Paper P&L of a clan position in USDC base units of notional, floored at -notional.
pub fn position_pnl(notional: u64, entry: u64, price: u64, dir: u8, lev: u16) -> i64 {
    let bps = pnl_bps(entry, price, dir, lev);
    ((notional as i128 * bps as i128) / BPS as i128) as i64
}

/// Return of a clan over a war, in basis points of its starting chest.
pub fn war_return_bps(score_now: i64, score_start: i64, chest_start: u64) -> i64 {
    if chest_start == 0 {
        return 0;
    }
    (((score_now - score_start) as i128 * BPS as i128) / chest_start as i128) as i64
}

/// Outcome of one Royale round for a call (1 up, 2 down, 0 none) given the move.
/// A flat round is safe for everyone who called; no call always loses a life.
pub fn royale_call_ok(call: u8, start: u64, end: u64) -> bool {
    match call {
        1 => end >= start,
        2 => end <= start,
        _ => false,
    }
}

/// Shares minted for a deposit of `amount` into a chest worth `chest` with `shares` outstanding.
/// The first deposit (or any into an empty chest with no shares) mints 1:1.
pub fn shares_for_deposit(amount: u64, chest: u64, shares: u64) -> Option<u64> {
    if shares == 0 || chest == 0 {
        return if shares == 0 { Some(amount) } else { None };
    }
    u64::try_from(amount as u128 * shares as u128 / chest as u128).ok()
}

/// USDC base units paid for redeeming `redeem` of `shares` outstanding from a chest worth `chest`.
pub fn payout_for_shares(redeem: u64, chest: u64, shares: u64) -> u64 {
    if shares == 0 {
        return 0;
    }
    (redeem as u128 * chest as u128 / shares as u128) as u64
}

/// Whether a finished duel record may be closed: settled or cancelled, no VRF callback pending, and kept `keep` seconds
/// past the latest of its bell, its challenge expiry and its match time (an aborted or cancelled duel may have no bell).
pub fn duel_closable(status_done: bool, vrf_pending: bool, end_ts: i64, expires_at: i64, matched_at: i64, now: i64, keep: i64) -> bool {
    status_done && !vrf_pending && now > end_ts.max(expires_at).max(matched_at).saturating_add(keep)
}

// ------------------------------------------------------------------ game trades (Nov 27)
/// The standard normal CDF at z = 0.0, 0.1, ..., 4.0, in parts per million.
const PHI_PPM: [i64; 41] = [
    500_000, 539_828, 579_260, 617_911, 655_422, 691_462, 725_747, 758_036, 788_145, 815_940, 841_345, 864_334, 884_930,
    903_200, 919_243, 933_193, 945_201, 955_435, 964_070, 971_283, 977_250, 982_136, 986_097, 989_276, 991_802, 993_790,
    995_339, 996_533, 997_445, 998_134, 998_650, 999_032, 999_313, 999_517, 999_663, 999_767, 999_841, 999_892, 999_928,
    999_952, 999_968,
];

/// Phi(z) in ppm for z given in thousandths, interpolated linearly between the table's 0.1 steps.
pub fn phi_ppm(z_milli: i64) -> i64 {
    if z_milli < 0 {
        return 1_000_000 - phi_ppm(-z_milli);
    }
    let i = (z_milli / 100) as usize;
    if i >= 40 {
        return PHI_PPM[40];
    }
    let f = z_milli % 100;
    PHI_PPM[i] + (PHI_PPM[i + 1] - PHI_PPM[i]) * f / 100
}

pub fn isqrt(n: u64) -> u64 {
    if n < 2 {
        return n;
    }
    let mut x = (n as f64).sqrt() as u64;
    while x * x > n {
        x -= 1;
    }
    while (x + 1) * (x + 1) <= n {
        x += 1;
    }
    x
}

/// The standard deviation of a `len_secs` return in bps, from the 60-second volatility (random walk: grows with sqrt(t)).
pub fn sigma_bps(vol_60s_bps: u32, len_secs: u32) -> u64 {
    // vol * sqrt(len / 60), in integer math: vol * sqrt(len * 1e6 / 60) / 1000
    vol_60s_bps as u64 * isqrt(len_secs as u64 * 1_000_000 / 60) / 1_000
}

/// Win probability (ppm) of a prediction, with no drift. ABOVE: the price ends above entry + offset. INSIDE: it ends
/// within entry +/- band. `yes` false is the other side.
pub fn win_ppm(kind: u8, yes: bool, offset_bps: i32, band_bps: u32, sigma: u64) -> Option<u64> {
    if sigma == 0 {
        return None;
    }
    let s = sigma as i64;
    let p_yes = match kind {
        crate::state::trade_kind::ABOVE => phi_ppm(-(offset_bps as i64) * 1_000 / s),
        crate::state::trade_kind::INSIDE => 2 * phi_ppm(band_bps as i64 * 1_000 / s) - 1_000_000,
        _ => return None,
    };
    let p = if yes { p_yes } else { 1_000_000 - p_yes };
    Some(p.clamp(0, 1_000_000) as u64)
}

/// A prediction's payout on a win in bps of the stake: the fair 1/p less the house edge, capped. None when the win
/// chance is outside 5%..95%.
pub fn prediction_mult_bps(p_ppm: u64, edge_bps: u16, cap_bps: u32) -> Option<u32> {
    if !(MIN_WIN_PPM..=MAX_WIN_PPM).contains(&p_ppm) {
        return None;
    }
    let fair = 10_000u64 * 1_000_000 / p_ppm;
    let m = fair * (10_000 - edge_bps as u64) / 10_000;
    Some(m.min(cap_bps as u64).max(10_000) as u32)
}

/// A perp's settlement: (payout to the player, fee to the treasury). P&L is capped at +/-100% of the stake and the
/// fee is the edge on profit only.
pub fn perp_payout(stake: u64, pnl_bps: i64, edge_bps: u16) -> (u64, u64) {
    let pnl = pnl_bps.clamp(-BPS, BPS);
    let gross = (stake as i128 * (BPS + pnl) as i128 / BPS as i128) as u64;
    let profit = gross.saturating_sub(stake);
    let fee = profit * edge_bps as u64 / BPS as u64;
    (gross - fee, fee)
}

/// A prediction's settlement: 1 = won, 0 = lost, 2 = push (the price ended exactly on an ABOVE strike).
pub fn prediction_outcome(kind: u8, yes: bool, exit: u64, lo: u64, hi: u64) -> u8 {
    let hit = match kind {
        crate::state::trade_kind::ABOVE => {
            if exit == lo {
                return 2;
            }
            exit > lo
        }
        _ => exit >= lo && exit <= hi,
    };
    if hit == yes { 1 } else { 0 }
}

/// A price moved by `bps` (may be negative).
pub fn shift_price(price: u64, bps: i64) -> u64 {
    (price as i128 * (BPS + bps) as i128 / BPS as i128).max(0) as u64
}

#[cfg(test)]
mod trade_tests {
    use super::*;
    use crate::state::trade_kind;

    #[test]
    fn phi_matches_the_normal_table() {
        assert_eq!(phi_ppm(0), 500_000);
        assert_eq!(phi_ppm(1_000), 841_345);
        assert_eq!(phi_ppm(-1_000), 158_655);
        assert_eq!(phi_ppm(1_960), 974_863); // exact 975_002; linear between the 1.9 and 2.0 rows
        assert_eq!(phi_ppm(9_000), 999_968);
    }

    #[test]
    fn sigma_grows_with_the_square_root_of_time() {
        assert_eq!(sigma_bps(20, 60), 20);
        assert_eq!(sigma_bps(20, 240), 40);
        assert_eq!(sigma_bps(20, 15), 10);
    }

    #[test]
    fn up_or_down_at_entry_pays_twice_less_the_edge() {
        let p = win_ppm(trade_kind::ABOVE, true, 0, 0, 20).unwrap();
        assert_eq!(p, 500_000);
        assert_eq!(prediction_mult_bps(p, 300, 100_000), Some(19_400));
        assert_eq!(win_ppm(trade_kind::ABOVE, false, 0, 0, 20), Some(500_000));
    }

    #[test]
    fn far_strikes_pay_more_and_impossible_ones_are_refused() {
        // one sigma above entry: about 15.9% to win
        let p = win_ppm(trade_kind::ABOVE, true, 20, 0, 20).unwrap();
        assert_eq!(p, 158_655);
        let m = prediction_mult_bps(p, 300, 100_000).unwrap();
        assert!(m > 60_000 && m < 62_000, "{m}");
        // the other side of a far strike is a near-certainty: refused, not offered at even money
        let p_no = win_ppm(trade_kind::ABOVE, false, -60, 0, 20).unwrap();
        assert!(prediction_mult_bps(p_no, 300, 100_000).is_none());
        // inside +/- 1 sigma: about 68%
        let pin = win_ppm(trade_kind::INSIDE, true, 0, 20, 20).unwrap();
        assert_eq!(pin, 682_690);
        assert!(win_ppm(trade_kind::ABOVE, true, 0, 0, 0).is_none());
    }

    #[test]
    fn perp_payout_caps_pnl_and_charges_the_edge_on_profit() {
        assert_eq!(perp_payout(10_000_000, 2_500, 300), (12_425_000, 75_000));
        assert_eq!(perp_payout(10_000_000, -2_500, 300), (7_500_000, 0));
        assert_eq!(perp_payout(10_000_000, 50_000, 300), (19_700_000, 300_000));
        assert_eq!(perp_payout(10_000_000, -50_000, 300), (0, 0));
    }

    #[test]
    fn prediction_outcomes() {
        assert_eq!(prediction_outcome(trade_kind::ABOVE, true, 101, 100, 100), 1);
        assert_eq!(prediction_outcome(trade_kind::ABOVE, false, 101, 100, 100), 0);
        assert_eq!(prediction_outcome(trade_kind::ABOVE, true, 100, 100, 100), 2);
        assert_eq!(prediction_outcome(trade_kind::INSIDE, true, 100, 99, 101), 1);
        assert_eq!(prediction_outcome(trade_kind::INSIDE, false, 102, 99, 101), 1);
        assert_eq!(shift_price(1_000_000, -50), 995_000);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn duel_closes_only_after_the_keep_window() {
        let keep = 14 * 86_400;
        // settled at t=1000 (bell), challenge expired earlier
        assert!(!duel_closable(true, false, 1_000, 500, 400, 1_000 + keep, keep), "not before the window ends");
        assert!(duel_closable(true, false, 1_000, 500, 400, 1_001 + keep, keep));
        // a cancelled open challenge has no bell: the window runs from its expiry
        assert!(!duel_closable(true, false, 0, 9_000, 0, 1_001 + keep, keep));
        assert!(duel_closable(true, false, 0, 9_000, 0, 9_001 + keep, keep));
        // never while live, never with a VRF callback in flight
        assert!(!duel_closable(false, false, 1_000, 500, 400, i64::MAX, keep));
        assert!(!duel_closable(true, true, 1_000, 500, 400, i64::MAX, keep));
        // no overflow at the edges
        assert!(!duel_closable(true, false, i64::MAX, 0, 0, i64::MAX, keep));
    }

    #[test]
    fn chest_shares_are_pro_rata() {
        // two members put in 2 and 1 SOL: 3 SOL, 3e9 shares
        let s1 = shares_for_deposit(2_000_000_000, 0, 0).unwrap();
        let s2 = shares_for_deposit(1_000_000_000, 2_000_000_000, s1).unwrap();
        assert_eq!((s1, s2), (2_000_000_000, 1_000_000_000));
        // the clan loses a 0.6 SOL war stake: chest 2.4 SOL; each gets 80% back, in any order
        let chest = 2_400_000_000;
        let total = s1 + s2;
        let p2 = payout_for_shares(s2, chest, total);
        assert_eq!(p2, 800_000_000);
        assert_eq!(payout_for_shares(s1, chest - p2, total - s2), 1_600_000_000);
        // a new member after a win pays the higher share price
        let s3 = shares_for_deposit(1_200_000_000, 3_600_000_000, 3_000_000_000).unwrap();
        assert_eq!(s3, 1_000_000_000);
        // an empty chest with shares left cannot take deposits (old shares would dilute them)
        assert_eq!(shares_for_deposit(1, 0, 5), None);
    }

    #[test]
    fn pnl_long_and_short() {
        // 1% up at 50x = +50% = 5000 bps for a long, -5000 for a short
        assert_eq!(pnl_bps(100_000_000, 101_000_000, side::LONG, 50), 5_000);
        assert_eq!(pnl_bps(100_000_000, 101_000_000, side::SHORT, 50), -5_000);
    }

    #[test]
    fn pnl_keeps_small_moves_at_high_leverage() {
        // BTC 65,022.78 -> 65,025.25 is 0.38 bp; at 50x that is 18 bp, not 0
        assert_eq!(pnl_bps(65_022_780_000, 65_025_250_000, side::LONG, 50), 18);
        assert_eq!(pnl_bps(65_022_780_000, 65_025_250_000, side::SHORT, 50), -18);
    }

    #[test]
    fn pnl_floors_at_knockout() {
        assert_eq!(pnl_bps(100_000_000, 90_000_000, side::LONG, 100), -10_000);
    }

    #[test]
    fn pick_coin_respects_mask() {
        let r = [7u8; 32];
        for _ in 0..4 {
            let c = pick_coin(&r, 0b0000_0101, 3).unwrap();
            assert!(c == 0 || c == 2);
        }
        assert_eq!(pick_coin(&r, 0, 3), None);
        assert_eq!(pick_coin(&r, 0b1000_0000, 3), None, "bit beyond coin_count is ignored");
    }

    #[test]
    fn rake_split() {
        assert_eq!(split_rake(2_000_000, 300), (1_940_000, 60_000));
        assert_eq!(split_rake(2_000_000, 0), (2_000_000, 0));
    }

    #[test]
    fn elo_moves_symmetrically() {
        let (a, b) = elo(1000, 1000, 10_000);
        assert_eq!((a, b), (1016, 984));
        let (a, b) = elo(1000, 1000, 5_000);
        assert_eq!((a, b), (1000, 1000));
    }

    #[test]
    fn war_return() {
        assert_eq!(war_return_bps(500, 0, 10_000), 500);
        assert_eq!(war_return_bps(-200, 100, 10_000), -300);
    }

    #[test]
    fn royale_calls() {
        assert!(royale_call_ok(1, 100, 101));
        assert!(!royale_call_ok(1, 100, 99));
        assert!(royale_call_ok(2, 100, 99));
        assert!(royale_call_ok(2, 100, 100), "flat is safe for a caller");
        assert!(!royale_call_ok(0, 100, 101), "no call loses a life");
    }
}
