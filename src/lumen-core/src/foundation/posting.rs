//! Append a single immutable financial leg. The caller owns the reservation,
//! pair, affected holding revisions and end-of-day checks.
use super::{codec::*, writer::Write, Result};
use rusqlite::params;
use serde_json::Value;

pub(super) enum Opening<'a> {
    Deposit(&'a Minor),
    Buy(&'a Decimal, &'a Decimal),
}
pub(super) fn post(w: &mut Write, h: Id<Holding>, date: &str, entry: Opening) -> Result<()> {
    match entry {
        Opening::Deposit(n) => {
            cash(w, h, date, n.0, None, None)?;
        }
        Opening::Buy(units, price) => {
            let id = w.allocate::<Posting>()?;
            let seq = w.ordinal()?;
            w.db.execute("INSERT INTO posting(id,holding_id,seq,day,side,units,price,created_at,updated_at) VALUES(?,?,?,?,'BUY',?,?,?,?)",
              params![id,h,seq,date,units.0,price.0,w.now,w.now])?;
        }
    }
    Ok(())
}
pub(super) fn cash(
    w: &mut Write,
    h: Id<Holding>,
    date: &str,
    signed: i64,
    pair: Option<Id<Pair>>,
    info: Option<&Value>,
) -> Result<Id<Posting>> {
    let id = w.allocate::<Posting>()?;
    let seq = w.ordinal()?;
    let side = if signed > 0 { "DEPOSIT" } else { "WITHDRAW" };
    let amount = signed
        .checked_abs()
        .ok_or_else(|| anyhow::anyhow!("cash overflow"))?;
    w.db.execute("INSERT INTO posting(id,holding_id,seq,day,side,cash,pair_id,annotation,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
        params![id,h,seq,date,side,amount,pair,info.map(Value::to_string),w.now,w.now])?;
    Ok(id)
}
