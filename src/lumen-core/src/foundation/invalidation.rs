//! One call per valuation-changing command inside its reserved transaction.
//! For bars and FX pass both effective labels on replacement, one on insert
//! or removal. A provider/basis switch without a proven bound passes neither.
use super::{codec::*, *};
use rusqlite::params;

pub(super) const FULL: &str = "0001-01-01";

pub(super) fn changed(db: &Connection, old: Option<&str>, new: Option<&str>) -> Result<()> {
    ensure!(!db.is_autocommit(), "invalidation outside writer");
    for d in old.into_iter().chain(new) {
        day(d)?;
    }
    let start = old.into_iter().chain(new).min().unwrap_or(FULL);
    let rev = advance(number(db, "SELECT input_rev FROM worker")?)?;
    db.execute(
        "UPDATE worker SET input_rev=?1,dirty_from=min(coalesce(dirty_from,?2),?2)",
        params![rev, start],
    )?;
    // Rows without a successful watermark have no publication to preserve.
    if number(db, "SELECT through_day IS NULL FROM worker")? == 1 {
        db.execute("DELETE FROM account_day", [])?;
        db.execute("DELETE FROM worth_day", [])?;
    }
    Ok(())
}

// Before removing an account or changing its currency, discard whole days,
// including the corresponding totals. Its previous opening might have moved.
pub(super) fn incompatible(db: &Connection, id: Id<Account>, opening: &str) -> Result<()> {
    let first: Option<String> = db.query_one(
        "SELECT min(day) FROM account_day WHERE account_id=?",
        [id],
        |r| r.get(0),
    )?;
    changed(db, first.as_deref(), Some(opening))?;
    let start = first.as_deref().map_or(opening, |s| s.min(opening));
    db.execute("DELETE FROM account_day WHERE day>=?", [start])?;
    db.execute("DELETE FROM worth_day WHERE day>=?", [start])?;
    db.execute(
        "UPDATE worker SET through_day=(SELECT max(day) FROM worth_day) WHERE through_day>=?",
        [start],
    )?;
    Ok(())
}
