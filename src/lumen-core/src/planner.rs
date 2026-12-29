//! Diagnostic migration plans for isolated, closed synthetic snapshots.
//! No live ownership, full validation, recovery or execution capability.
mod catalog;
mod classification;
mod history;

use crate::{error::Result, storage::open_snapshot, ErrorKind};
use history::{Assets, SHIPPED};
use std::{path::Path, sync::LazyLock};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Disposition {
    Initialize,
    Baseline,
    Upgrade,
    Current,
    Refused(ErrorKind),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Operation {
    /// One-based index in the named, pinned SQL file.
    Statement {
        asset: &'static str,
        ordinal: usize,
    },
    Classify {
        accounts: usize,
    },
    MarkVersion(usize),
}

#[derive(Debug, PartialEq, Eq)]
pub struct Plan {
    pub observed: Option<i32>,
    pub target: usize,
    pub disposition: Disposition,
    pub operations: Vec<Operation>,
    #[cfg(test)]
    changes: Vec<(i64, &'static str)>,
}

// Cache only immutable reference metadata. No connections or inspected
// catalog entries survive a call.
struct History {
    steps: Vec<history::Step>,
    references: Vec<catalog::Reference>,
}

impl History {
    fn load(assets: Assets) -> Result<Self> {
        let steps = history::parse(assets)?;
        let references = (1..=steps.len())
            .map(|v| catalog::Reference::build(&steps, v))
            .collect::<Result<_>>()?;
        Ok(Self { steps, references })
    }
}

/// The caller must exclude writers, aliases and directory changes throughout.
/// Refusals contain no partial work. A current catalog says nothing about the
/// validity of postings. Never persist a plan as authority to execute.
pub fn plan_snapshot(path: &Path) -> Plan {
    static HISTORY: LazyLock<Option<History>> = LazyLock::new(|| History::load(SHIPPED).ok());
    match HISTORY.as_ref() {
        Some(history) => inspect(path, history),
        None => Plan::refused(None, SHIPPED.len(), ErrorKind::InvalidHistory),
    }
}

impl Plan {
    fn refused(observed: Option<i32>, target: usize, reason: ErrorKind) -> Self {
        Self {
            observed,
            target,
            disposition: Disposition::Refused(reason),
            operations: vec![],
            #[cfg(test)]
            changes: vec![],
        }
    }
}

fn inspect(path: &Path, history: &History) -> Plan {
    let mut observed = None;
    let steps = &history.steps;
    let target = steps.len();
    let result = (|| -> Result<Plan> {
        let db = open_snapshot(path)?;
        let marker: i32 = db.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        observed = Some(marker);
        let version = usize::try_from(marker).map_err(|_| ErrorKind::UnsupportedSchema)?;
        if version > target {
            return Err(ErrorKind::UnsupportedSchema.into());
        }
        let reference = &history.references[version.saturating_sub(1)];
        let pending = catalog::recognize(&db, version, reference, &steps[0])?;
        let disposition = match &pending {
            None => Disposition::Initialize,
            Some(_) if version == target => Disposition::Current,
            Some(work) if version == 0 && work.is_empty() => Disposition::Baseline,
            Some(_) => Disposition::Upgrade,
        };
        let changes = if version == 0 && pending.is_some() {
            classification::planned(&db)?
        } else {
            vec![]
        };
        let mut operations = Vec::new();
        for (index, step) in steps.iter().enumerate().skip(version) {
            if let (0, Some(work)) = (index, &pending) {
                operations.extend_from_slice(work);
            } else {
                operations.extend(step.schema.iter().map(|s| s.operation));
            }
            if index == 0 {
                operations.push(Operation::Classify {
                    accounts: changes.len(),
                });
            }
            operations.push(Operation::MarkVersion(index + 1));
        }
        Ok(Plan {
            observed,
            target,
            disposition,
            operations,
            #[cfg(test)]
            changes,
        })
    })();
    result.unwrap_or_else(|error| Plan::refused(observed, target, error.kind))
}

#[cfg(test)]
mod tests;
