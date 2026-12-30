//! Isolated reads of closed synthetic Lumen snapshots.

pub mod clock;
mod error;
mod model;
pub mod planner;
mod storage;

pub use error::{ErrorKind, ReadError};
pub use model::{Account, Holding, Ledger, Record, Transaction};
pub use storage::read_snapshot;

// Synthetic files only. No public storage interface.
#[cfg(test)]
mod foundation;
