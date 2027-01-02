//! Typed Local commands on a reserved session. There is deliberately no
//! constructor until storage activation has its own independent review.
use super::{
    catalog::History,
    codec::*,
    writer::{self, Write},
    *,
};
pub use super::{
    codec::{
        Account, Decimal, Epoch, Event, Holding, Id, Instrument, Intent, Lineage, Minor, Pair,
        Posting, Task, Token,
    },
    writer::{Request, Scope},
};
use crate::clock::Clock;
use rusqlite::params;
use serde::Serialize;
use serde_json::{json, Value};
mod basis;
pub mod cash;
mod create;
mod edit;
pub mod manual;
mod read;
mod remove;
mod reversal;
mod trade;
pub mod valuation;
pub use basis::*;
pub use create::*;
pub use edit::*;
pub use read::*;
pub use reversal::*;
pub use trade::*;
#[cfg(test)]
mod tests;

/// A session is an internal capability. Callers cannot inject a connection.
///
/// ```compile_fail
/// use lumen_core::accounts::Local;
/// let db = rusqlite::Connection::open_in_memory().unwrap();
/// let session = Local { db };
/// ```
///
/// ```compile_fail
/// use lumen_core::accounts::Local;
/// let session = Local::open("arbitrary.sqlite");
/// ```
pub struct Local {
    db: Connection,
}

#[derive(Clone, Debug, Serialize)]
pub enum Command {
    Create(NewAccount),
    OpenPosition(Version, Position),
    Edit(Version, Changes),
    Archive(Version, bool),
    Confirm(Version),
    Delete(Version),
    RemoveHolding(Version, Id<Holding>),
    Split(Version),
    Reparent {
        from: Version,
        holding: Id<Holding>,
        to: Version,
    },
}
impl Local {
    pub fn execute(&mut self, request: &Request<Command>, clock: &impl Clock) -> Result<Value> {
        writer::run(
            &mut self.db,
            &History::shipped()?,
            clock,
            "accounts/v1",
            request,
            |w, action| {
                let book = read::load(w.db, &w.today)?;
                match action {
                    Command::Delete(v) => remove::delete(w, book.expect(v)?, None),
                    Command::RemoveHolding(v, h) => {
                        remove::delete(w, book.expect(v)?, Some(book.member(v.account, *h)?))
                    }
                    Command::Split(v) => {
                        let a = book.expect(v)?;
                        ensure!(a.portfolio, "expected portfolio");
                        remove::dependencies(w.db, a)?;
                        anyhow::bail!("split requires explicit rebinding")
                    }
                    Command::Reparent { from, holding, to } => {
                        let a = book.expect(from)?;
                        let dest = book.expect(to)?;
                        book.member(a.id, *holding)?;
                        ensure!(dest.portfolio && a.id != dest.id, "invalid destination");
                        remove::dependencies(w.db, a)?;
                        anyhow::bail!("move requires explicit rebinding")
                    }
                    Command::Edit(v, patch) => edit::edit(w, &book, book.expect(v)?, patch),
                    Command::Archive(v, closed) => edit::archive(w, book.expect(v)?, *closed),
                    Command::Create(new) => create::create(w, &book, new),
                    Command::OpenPosition(v, p) => create::add(w, book.expect(v)?, p),
                    Command::Confirm(v) => {
                        let a = book.expect(v)?;
                        let mut meta = a.meta.clone();
                        meta["checked"] = json!(w.today);
                        update(w, a, &meta)
                    }
                }
            },
        )
    }
}
fn update(w: &Write, a: &Group, meta: &Value) -> Result<Value> {
    let rev = advance(a.rev)?;
    w.db.execute(
        "UPDATE account SET meta=?,rev=?,updated_at=? WHERE id=?",
        params![meta.to_string(), rev, w.now, a.id],
    )?;
    Ok(json!({"code":"updated","kind":"account","id":a.id,"rev":rev.to_string()}))
}
