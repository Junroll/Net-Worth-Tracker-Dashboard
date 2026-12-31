//! Closed snapshot readers and the unconnected Local domain.

pub mod clock;
mod error;
mod model;
pub mod planner;
mod storage;

pub use error::{ErrorKind, ReadError};
pub use model::{Account, Holding, Ledger, Record, Transaction};
pub use storage::read_snapshot;

mod foundation;
pub use foundation::accounts;
