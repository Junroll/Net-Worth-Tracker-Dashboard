//! Rust Local v1. Kept private to the crate test build pending activation review.
mod catalog;
mod codec;
mod constraints;
mod document;
mod links;
mod market;
#[cfg(target_os = "linux")]
mod profile;
mod structural_tests;
mod validate;

use anyhow::{ensure, Context, Result};
use rusqlite::{Connection, Row};
fn number(c: &Connection, q: &str) -> Result<i64> {
    Ok(c.query_one(q, [], |r| r.get(0))?)
}
fn each(c: &Connection, q: &str, mut f: impl FnMut(&Row) -> Result<()>) -> Result<()> {
    let mut stmt = c.prepare(q)?;
    let mut rows = stmt.query([])?;
    while let Some(r) = rows.next()? {
        f(r)?;
    }
    Ok(())
}
fn configure(c: Connection) -> Result<Connection> {
    c.busy_timeout(std::time::Duration::ZERO)?;
    c.execute_batch("PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL;")?;
    ensure!(
        number(&c, "PRAGMA foreign_keys")? == 1 && number(&c, "PRAGMA synchronous")? == 2,
        "connection policy"
    );
    Ok(c)
}
fn memory() -> Result<Connection> {
    configure(Connection::open_in_memory()?)
}
