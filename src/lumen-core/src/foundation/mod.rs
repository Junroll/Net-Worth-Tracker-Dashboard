//! Rust Local v1. Kept private to the crate test build pending activation review.
mod catalog;
mod codec;
mod constraints;
mod document;
mod links;
mod market;
mod market_tests;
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

// Enabled only on the thread running the ignored workload. Nested intervals
// are inclusive, so a full check already contains the per-scan timings.
thread_local! {
    static MEASURE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}
fn timed<T>(label: &str, f: impl FnOnce() -> Result<T>) -> Result<T> {
    if !MEASURE.get() {
        return f();
    }
    let start = std::time::Instant::now();
    let result = f();
    println!("timing {label} {}", start.elapsed().as_micros());
    result
}
