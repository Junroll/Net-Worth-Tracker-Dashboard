//! Unpaired, visible opening facts. No implicit funding or valuation.
use super::{codec::*, writer::Write, Result};
use rusqlite::params;

pub(super) enum Opening<'a> {
    Deposit(&'a Minor),
    Buy(&'a Decimal, &'a Decimal),
}
pub(super) fn post(w: &mut Write, h: Id<Holding>, date: &str, entry: Opening) -> Result<()> {
    let id = w.allocate::<Posting>()?;
    let seq = w.ordinal()?;
    let (side, cash, units, price) = match entry {
        Opening::Deposit(n) => ("DEPOSIT", Some(n.0), None, None),
        Opening::Buy(units, price) => ("BUY", None, Some(&units.0), Some(&price.0)),
    };
    w.db.execute("INSERT INTO posting(id,holding_id,seq,day,side,cash,units,price,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
        params![id,h,seq,date,side,cash,units,price,w.now,w.now])?;
    Ok(())
}
