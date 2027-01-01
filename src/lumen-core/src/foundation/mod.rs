//! Local v1. Only tests can construct a session.
pub mod accounts;
mod catalog;
mod codec;
#[cfg(test)]
mod constraints;
mod document;
mod invalidation;
mod links;
mod market;
#[cfg(test)]
mod market_tests;
mod posting;
#[cfg(all(test, target_os = "linux"))]
mod profile;
#[cfg(test)]
mod structural_tests;
mod validate;
mod writer;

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
#[cfg(test)]
thread_local! {
    static MEASURE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}
#[cfg(not(test))]
fn timed<T>(_: &str, f: impl FnOnce() -> Result<T>) -> Result<T> {
    f()
}
#[cfg(test)]
fn timed<T>(label: &str, f: impl FnOnce() -> Result<T>) -> Result<T> {
    if !MEASURE.get() {
        return f();
    }
    let start = std::time::Instant::now();
    let result = f();
    println!("timing {label} {}", start.elapsed().as_micros());
    result
}
