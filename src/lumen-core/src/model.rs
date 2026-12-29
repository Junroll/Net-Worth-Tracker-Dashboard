use crate::error::{require, ErrorKind, Result};
use chrono::NaiveDate;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Eq, PartialEq)]
pub struct Ledger {
    pub accounts: Vec<Account>,
    pub holdings: Vec<Holding>,
    pub transactions: Vec<Transaction>,
    /// All live and deleted mappings for the three projected entities.
    pub records: Vec<Record>,
}

#[derive(Debug, Eq, PartialEq)]
pub struct Account {
    pub id: i64,
    pub user_id: i64,
    pub portfolio: bool,
}

#[derive(Debug, Eq, PartialEq)]
pub struct Holding {
    pub id: i64,
    pub account_id: i64,
    pub user_id: i64,
    pub category: String,
    pub is_liability: bool,
}

impl Holding {
    /// Stored schema-1 names. The comparison drill checks these against LedgerItemType.
    pub const CATEGORIES: &'static [&'static str] = &[
        "CASH_CHECKING",
        "CASH_SAVINGS",
        "REAL_ESTATE",
        "VEHICLE",
        "EQUITY",
        "CRYPTO",
        "CUSTOM_ASSET",
        "MORTGAGE",
        "CREDIT_CARD",
        "AUTO_LOAN",
        "STUDENT_LOAN",
        "CUSTOM_LIABILITY",
    ];
}

#[derive(Debug, Eq, PartialEq)]
pub struct Transaction {
    pub id: i64,
    pub ledger_item_id: i64,
    pub date: NaiveDate,
    pub trade_type: String,
    pub shares: String,
    pub price: String,
    pub link_id: Option<String>,
}

#[derive(Debug, Eq, PartialEq)]
pub struct Record {
    pub entity: String,
    pub local_id: i64,
    pub record_id: String,
    pub revision: i64,
    pub deleted: bool,
    pub acknowledged_revision: i64,
}

impl Ledger {
    pub(crate) fn validate(&self) -> Result<()> {
        // Consume one live mapping per row. Tombstones can repeat a local key.
        let mut live = HashSet::new();
        for r in &self.records {
            require(
                r.record_id.len() == 32
                    && r.record_id
                        .bytes()
                        .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()),
            )?;
            require(r.local_id != 0)?;
            require(r.revision > 0 && (0..=r.revision).contains(&r.acknowledged_revision))?;
            if !r.deleted {
                require(live.insert((r.entity.as_str(), r.local_id)))?;
            }
        }

        let mut children = HashMap::new();
        for a in &self.accounts {
            require(a.id > 0 && a.user_id == 1 && live.remove(&("accounts", a.id)))?;
            children.insert(a.id, 0usize);
        }
        let mut items = HashMap::new();
        for h in &self.holdings {
            require(Holding::CATEGORIES.contains(&h.category.as_str()))?;
            require(h.id > 0 && h.user_id == 1 && live.remove(&("holdings", h.id)))?;
            *children
                .get_mut(&h.account_id)
                .ok_or(ErrorKind::Malformed)? += 1;
            items.insert(h.id, h);
        }
        for a in &self.accounts {
            require(a.portfolio || children[&a.id] == 1)?;
        }

        let mut pairs: HashMap<&str, Vec<&Transaction>> = HashMap::new();
        for t in &self.transactions {
            require(t.id > 0 && live.remove(&("transactions", t.id)))?;
            let item = items.get(&t.ledger_item_id).ok_or(ErrorKind::Malformed)?;
            let market = match (item.category.as_str(), t.trade_type.as_str()) {
                ("EQUITY" | "CRYPTO", "BUY" | "SELL") => true,
                ("CASH_CHECKING" | "CASH_SAVINGS", "DEPOSIT" | "WITHDRAW") => false,
                _ => return Err(ErrorKind::Malformed.into()),
            };
            require(decimal_text(&t.shares, false))?;
            require(if market {
                decimal_text(&t.price, true)
            } else {
                cash_unit(&t.price)
            })?;
            if let Some(link) = t.link_id.as_deref() {
                require(!link.is_empty() && !item.is_liability)?;
                pairs.entry(link).or_default().push(t);
            }
        }
        require(live.is_empty())?;
        for legs in pairs.values() {
            let [a, b] = legs.as_slice() else {
                return Err(ErrorKind::Malformed.into());
            };
            require(a.date == b.date && a.ledger_item_id != b.ledger_item_id)?;
            require(matches!(
                (a.trade_type.as_str(), b.trade_type.as_str()),
                ("WITHDRAW", "DEPOSIT" | "BUY")
                    | ("DEPOSIT" | "BUY", "WITHDRAW")
                    | ("SELL", "DEPOSIT")
                    | ("DEPOSIT", "SELL")
            ))?;
        }
        Ok(())
    }
}

// Accept the nonnegative finite text forms produced by Python's str(Decimal).
// No rounding, arithmetic, exponent expansion or binary conversion.
fn decimal_text(text: &str, allow_zero: bool) -> bool {
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let unsigned = text.strip_prefix('-').unwrap_or(text);
    let mut mantissa = unsigned;
    if let Some((base, exponent)) = unsigned.split_once('E') {
        if !digits(exponent.strip_prefix(['+', '-']).unwrap_or(exponent)) {
            return false;
        }
        mantissa = base;
    }
    let (whole, fraction) = mantissa.split_once('.').unwrap_or((mantissa, "0"));
    if !digits(whole) || !digits(fraction) {
        return false;
    }
    // Decimal keeps the sign of zero. Exponent digits never make a zero
    // mantissa nonzero, and a tiny nonzero mantissa never underflows here.
    if mantissa.bytes().any(|b| matches!(b, b'1'..=b'9')) {
        !text.starts_with('-')
    } else {
        allow_zero
    }
}

// The only nonzero digit must be a 1 shifted to the units place.
// Compare its position directly, even for exponents too large to expand.
fn cash_unit(text: &str) -> bool {
    let unsigned = text.strip_prefix('+').unwrap_or(text);
    let (base, power) = unsigned.split_once(['E', 'e']).unwrap_or((unsigned, "0"));
    let Ok(power) = power.parse::<i64>() else {
        return false;
    };
    let (whole, fraction) = base.split_once('.').unwrap_or((base, ""));
    let mut found = false;
    for (index, digit) in whole.bytes().chain(fraction.bytes()).enumerate() {
        match digit {
            b'0' => (),
            // String lengths are bounded by isize::MAX.
            b'1' if !found && power == (index + 1) as i64 - whole.len() as i64 => found = true,
            _ => return false,
        }
    }
    found
}
