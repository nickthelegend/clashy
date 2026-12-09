//! Reads a coin price from either a Clashy `PriceFeed` (pushed by the crank) or a MagicBlock
//! pricing-oracle account (PriceUpdateV2 layout, republished Pyth Lazer feeds).
use anchor_lang::prelude::*;
use anchor_lang::Discriminator;

use crate::constants::*;
use crate::error::ClashyError;
use crate::state::PriceFeed;

#[derive(AnchorDeserialize)]
struct PriceFeedMessage {
    _feed_id: [u8; 32],
    price: i64,
    conf: u64,
    exponent: i32,
    publish_time: i64,
}

#[derive(AnchorDeserialize)]
enum VerificationLevel {
    Partial { _num_signatures: u8 },
    Full,
}

#[derive(AnchorDeserialize)]
struct PriceUpdateV2Head {
    _write_authority: Pubkey,
    verification_level: VerificationLevel,
    message: PriceFeedMessage,
}

/// Reads an oracle account's message, refusing a partially verified update or one whose confidence band is wider than
/// MAX_CONF_BPS of the price (audit M-1). MagicBlock's oracle writes Full and a zero confidence.
fn oracle_message(data: &[u8]) -> Result<PriceFeedMessage> {
    require!(data[..8] == PRICE_UPDATE_DISCRIMINATOR[..], ClashyError::FeedInvalid);
    let mut body = &data[8..];
    let head = PriceUpdateV2Head::deserialize(&mut body).map_err(|_| error!(ClashyError::FeedInvalid))?;
    require!(matches!(head.verification_level, VerificationLevel::Full), ClashyError::PriceUncertain);
    let m = head.message;
    require!(m.price > 0, ClashyError::PriceZero);
    require!((m.conf as u128) * 10_000 <= (m.price as u128) * MAX_CONF_BPS as u128, ClashyError::PriceUncertain);
    Ok(m)
}

fn check_fresh(ts: i64, now: i64, max_age: i64) -> Result<()> {
    require!(now - ts <= max_age && ts - now <= 5, ClashyError::PriceStale);
    Ok(())
}

/// Returns the price scaled to `PRICE_SCALE`, checking identity, owner, layout and freshness.
pub fn read_price(account: &AccountInfo, expected: &Pubkey, now: i64, max_age: i64) -> Result<u64> {
    require_keys_eq!(account.key(), *expected, ClashyError::FeedMismatch);
    let data = account.try_borrow_data()?;
    require!(data.len() > 8, ClashyError::FeedInvalid);
    let (price, ts) = if account.owner == &crate::ID {
        require!(data[..8] == PriceFeed::DISCRIMINATOR[..], ClashyError::FeedInvalid);
        let feed = PriceFeed::try_deserialize(&mut &data[..]).map_err(|_| error!(ClashyError::FeedInvalid))?;
        (feed.price, feed.updated_at)
    } else if account.owner == &ORACLE_PROGRAM_ID {
        let m = oracle_message(&data)?;
        (scale(m.price as u128, oracle_exponent(m.exponent))?, m.publish_time)
    } else {
        return err!(ClashyError::FeedInvalid);
    };
    require!(price > 0, ClashyError::PriceZero);
    check_fresh(ts, now, max_age)?;
    Ok(price)
}

/// The raw price mantissa of a MagicBlock oracle feed or a Clashy feed, checked for identity, owner, layout and
/// freshness. Game trades use it: their P&L and strikes are relative, so the exponent (wrong in some oracle accounts)
/// never matters and a coin priced in millionths of a dollar keeps full precision.
pub fn read_raw(account: &AccountInfo, expected: &Pubkey, now: i64, max_age: i64) -> Result<u64> {
    read_raw_at(account, expected, now, max_age).map(|(p, _)| p)
}

/// `read_raw` plus the price's own publish time (the source's time, not the caller's).
pub fn read_raw_at(account: &AccountInfo, expected: &Pubkey, now: i64, max_age: i64) -> Result<(u64, i64)> {
    require_keys_eq!(account.key(), *expected, ClashyError::FeedMismatch);
    let data = account.try_borrow_data()?;
    require!(data.len() > 8, ClashyError::FeedInvalid);
    let (price, ts) = if account.owner == &crate::ID {
        require!(data[..8] == PriceFeed::DISCRIMINATOR[..], ClashyError::FeedInvalid);
        let feed = PriceFeed::try_deserialize(&mut &data[..]).map_err(|_| error!(ClashyError::FeedInvalid))?;
        (feed.price, feed.updated_at)
    } else if account.owner == &ORACLE_PROGRAM_ID {
        let m = oracle_message(&data)?;
        (m.price as u64, m.publish_time)
    } else {
        return err!(ClashyError::FeedInvalid);
    };
    require!(price > 0, ClashyError::PriceZero);
    check_fresh(ts, now, max_age)?;
    Ok((price, ts))
}

/// Audit H-4: what the crank may write into a Clashy feed. The source time must not go backwards and must be recent,
/// and the price may move at most MAX_PUSH_MOVE_BPS_PER_SEC per second since the last update (capped). A first push
/// (price 0) is free; the admin bootstraps feeds before any game can read them.
pub fn check_push(last_price: u64, last_ts: i64, price: u64, source_ts: i64, now: i64) -> Result<()> {
    require!(price > 0, ClashyError::PriceZero);
    require!(source_ts >= last_ts && source_ts <= now + 2 && now - source_ts <= MAX_PUSH_AGE, ClashyError::StaleSource);
    if last_price > 0 {
        let secs = (source_ts - last_ts).max(1) as u64;
        let allowed = (MAX_PUSH_MOVE_BPS_PER_SEC.saturating_mul(secs)).min(MAX_PUSH_MOVE_BPS) as u128;
        let moved = (price as i128 - last_price as i128).unsigned_abs();
        require!(moved * 10_000 <= allowed * last_price as u128, ClashyError::PriceJump);
    }
    Ok(())
}

/// MagicBlock's oracle writes the exponent as a positive count of decimals (+8 means value x 10^-8, checked against
/// live devnet feeds on Nov 25, 2026), while Pyth's own PriceUpdateV2 uses a negative one. A price is never quoted in
/// units of 10^8 USD, so a positive exponent is read as decimals.
fn oracle_exponent(e: i32) -> i32 {
    if e > 0 { -e } else { e }
}

/// Converts `value * 10^exponent` USD into `PRICE_SCALE` (6 decimals).
fn scale(value: u128, exponent: i32) -> Result<u64> {
    let shift = exponent + 6;
    let v = if shift >= 0 {
        value.checked_mul(10u128.pow(shift as u32)).ok_or(ClashyError::Overflow)?
    } else {
        value / 10u128.pow((-shift) as u32)
    };
    u64::try_from(v).map_err(|_| error!(ClashyError::Overflow))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crank_pushes_are_bounded() {
        let now = 1_000_000;
        // first push: anything positive and recent
        assert!(check_push(0, 0, 50_000_000, now, now).is_ok());
        // 1% a second
        assert!(check_push(100_000_000, now - 1, 101_000_000, now, now).is_ok());
        assert!(check_push(100_000_000, now - 1, 101_000_001, now, now).is_err(), "over 1% in one second");
        // a spike after 2 s: 2% allowed, 5% refused
        assert!(check_push(100_000_000, now - 2, 102_000_000, now, now).is_ok());
        assert!(check_push(100_000_000, now - 2, 105_000_000, now, now).is_err());
        // capped at 10% however long the feed was quiet
        assert!(check_push(100_000_000, now - 3_600, 110_000_000, now, now).is_ok());
        assert!(check_push(100_000_000, now - 3_600, 111_000_000, now, now).is_err());
        // source time can't go back, can't be old, can't be in the future
        assert!(check_push(100_000_000, now, 100_000_000, now - 1, now).is_err());
        assert!(check_push(100_000_000, now - 20, 100_000_000, now - 11, now).is_err());
        assert!(check_push(100_000_000, now, 100_000_000, now + 3, now).is_err());
        assert!(check_push(100_000_000, now, 0, now, now).is_err());
    }

    #[test]
    fn scales_pyth_exponents() {
        // 64,123.45678901 with exponent -8 -> 64,123.456789 at 6 decimals
        assert_eq!(scale(6_412_345_678_901, -8).unwrap(), 64_123_456_789);
        assert_eq!(scale(71, 0).unwrap(), 71_000_000);
    }

    /// A real MagicBlock oracle account (SOL/USD, Pyth Lazer id 6), read from devnet-as.magicblock.app on Nov 25, 2026.
    const SOL_FEED_B64: &str = "6qEOJKzvD+gAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHGrT6EHZwPJIrf+Qz3dvg5/Vnxy9j/vI+UAog+oW6EID/DYJoBAAAAAAAAAAAAAAAIAAAAk4oGawAAAACTigZrAAAAAAAAAAAAAAAAAAAAAAAAAAAV5zpFAAAAAAA=";

    #[test]
    fn reads_a_real_magicblock_oracle_account() {
        use base64::Engine;
        let mut data = base64::engine::general_purpose::STANDARD.decode(SOL_FEED_B64).unwrap();
        let key = pubkey!("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu");
        let owner = ORACLE_PROGRAM_ID;
        let mut lamports = 1u64;
        let info = AccountInfo::new(&key, false, false, &mut lamports, &mut data, &owner, false, 0);
        let ts = 1_795_590_803i64; // the feed's publish_time
        let p = read_price(&info, &key, ts, 15).unwrap();
        assert!((60_000_000..80_000_000).contains(&p), "SOL read as {p}"); // about $68.87 at 6 decimals
        assert!(read_price(&info, &key, ts + 60, 15).is_err(), "a minute-old price must be stale");
        // game trades read the raw mantissa (exponent 8 here): the same price, unscaled
        let raw = read_raw(&info, &key, ts, 15).unwrap();
        assert_eq!(raw / 100, p, "raw {raw} is the 8-decimal mantissa of {p}");
        assert!(read_raw(&info, &key, ts + 60, 15).is_err());
        let other = pubkey!("71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr");
        assert!(read_raw(&info, &other, ts, 15).is_err(), "a feed other than the market's is refused");
        assert_eq!(read_raw_at(&info, &key, ts + 2, 3).unwrap(), (raw, ts), "the publish time comes back with the price");
    }

    #[test]
    fn refuses_partial_or_wide_oracle_prices() {
        use base64::Engine;
        let real = base64::engine::general_purpose::STANDARD.decode(SOL_FEED_B64).unwrap();
        let key = pubkey!("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu");
        let owner = ORACLE_PROGRAM_ID;
        let ts = 1_795_590_803i64;
        // a confidence band of 2% of the price
        let mut wide = real.clone();
        let price = i64::from_le_bytes(wide[73..81].try_into().unwrap());
        wide[81..89].copy_from_slice(&((price / 50) as u64).to_le_bytes());
        let mut lamports = 1u64;
        let info = AccountInfo::new(&key, false, false, &mut lamports, &mut wide, &owner, false, 0);
        assert!(read_raw(&info, &key, ts, 15).is_err(), "a 2% confidence band is refused");
        // a partially verified update (tag 0 + a signature count shifts the message by one byte)
        let mut partial = real[..40].to_vec();
        partial.extend_from_slice(&[0, 3]);
        partial.extend_from_slice(&real[41..]);
        let mut lamports2 = 1u64;
        let info = AccountInfo::new(&key, false, false, &mut lamports2, &mut partial, &owner, false, 0);
        assert!(read_raw(&info, &key, ts, 15).is_err(), "a partially verified price is refused");
    }
}
