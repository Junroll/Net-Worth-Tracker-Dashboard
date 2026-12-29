use super::*;
use crate::read_snapshot;
use rusqlite::Connection;
use serde_json::{json, Value};
use std::fs;
use tempfile::tempdir;

#[test]
fn reject_incomplete_or_compound_assets() {
    assert!(History::load(&[]).is_err());
    const INCOMPLETE: Assets = &[SHIPPED[0], &[("002.sql", "CREATE TABLE t(id)")]];
    const COMPOUND: Assets = &[
        SHIPPED[0],
        &[("002.sql", "CREATE TABLE t(id); CREATE TABLE u(id);")],
    ];
    assert!(History::load(INCOMPLETE).is_err());
    assert!(History::load(COMPOUND).is_err());
}

#[test]
fn skipped_steps_from_every_marker() {
    const SECOND: &str = "CREATE INDEX second ON accounts(bank);";
    const THIRD: &str = "CREATE INDEX third ON accounts(account_type);";
    const FUTURE: Assets = &[SHIPPED[0], &[("002.sql", SECOND)], &[("003.sql", THIRD)]];
    let future = History::load(FUTURE).unwrap();
    let dir = tempdir().unwrap();
    let two = Operation::Statement {
        asset: "002.sql",
        ordinal: 1,
    };
    let three = Operation::Statement {
        asset: "003.sql",
        ordinal: 1,
    };
    use Operation::{Classify, MarkVersion};
    for (marker, expected) in [
        (
            0,
            vec![
                Classify { accounts: 0 },
                MarkVersion(1),
                two,
                MarkVersion(2),
                three,
                MarkVersion(3),
            ],
        ),
        (1, vec![two, MarkVersion(2), three, MarkVersion(3)]),
        (2, vec![three, MarkVersion(3)]),
        (3, vec![]),
    ] {
        let path = dir.path().join(marker.to_string());
        let db = Connection::open(&path).unwrap();
        db.execute_batch(SHIPPED[0][0].1).unwrap();
        if marker >= 2 {
            db.execute(SECOND, []).unwrap();
        }
        if marker == 3 {
            db.execute(THIRD, []).unwrap();
        }
        db.pragma_update(None, "user_version", marker).unwrap();
        drop(db);
        let before = fs::read(&path).unwrap();
        for _ in 0..2 {
            let plan = inspect(&path, &future);
            assert_eq!((plan.observed, plan.target), (Some(marker), 3));
            assert_eq!(plan.operations, expected);
            assert_eq!(
                plan.disposition,
                match marker {
                    0 => Disposition::Baseline,
                    3 => Disposition::Current,
                    _ => Disposition::Upgrade,
                }
            );
            assert!(before == fs::read(&path).unwrap());
        }
    }
}

#[test]
fn initialize_once_or_baseline_without_ddl() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("input");
    Connection::open(&path)
        .unwrap()
        .execute_batch("VACUUM")
        .unwrap();
    let empty = plan_snapshot(&path);
    assert_eq!(empty.disposition, Disposition::Initialize);
    let schema = history::parse(SHIPPED).unwrap().remove(0).schema;
    assert_eq!(empty.operations.len(), schema.len() + 2);
    assert_eq!(
        schema
            .iter()
            .filter(|s| s.sql.starts_with("INSERT"))
            .count(),
        1
    );
    for (index, s) in schema.iter().enumerate() {
        assert_eq!(s.operation, empty.operations[index]);
    }
    let db = Connection::open(&path).unwrap();
    db.execute_batch(SHIPPED[0][0].1).unwrap();
    db.execute_batch(
        "INSERT INTO accounts(id,name,portfolio,account_type) VALUES
        (9,'IRA',1,NULL),(2,'Cash',1,'529 Plan'),(5,'Fund',1,'Brokerage');",
    )
    .unwrap();
    drop(db);
    let plan = plan_snapshot(&path);
    assert_eq!(plan.disposition, Disposition::Baseline);
    assert_eq!(
        plan.operations,
        [
            Operation::Classify { accounts: 2 },
            Operation::MarkVersion(1)
        ]
    );
    assert_eq!(plan.changes, [(2, "Education"), (9, "Retirement")]);
    assert_eq!(
        read_snapshot(&path).unwrap_err().kind,
        ErrorKind::Unversioned
    );
}

#[test]
fn current_marker_does_not_bypass_recognition() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("current");
    let db = Connection::open(&path).unwrap();
    db.execute_batch(SHIPPED[0][0].1).unwrap();
    db.execute_batch("PRAGMA user_version=1").unwrap();
    drop(db);
    for _ in 0..2 {
        let plan = plan_snapshot(&path);
        assert_eq!(plan.disposition, Disposition::Current);
        assert!(plan.operations.is_empty());
    }
    Connection::open(&path)
        .unwrap()
        .execute_batch("DROP INDEX lumen_live_record")
        .unwrap();
    let plan = plan_snapshot(&path);
    assert_eq!(plan.disposition, Disposition::Refused(ErrorKind::Malformed));
    assert!(plan.operations.is_empty());
}

fn project(path: &Path, cash: bool) -> Value {
    let plan = plan_snapshot(path);
    let operations: Vec<_> = plan
        .operations
        .iter()
        .map(|op| match op {
            Operation::Statement { asset, ordinal } => json!({"asset":asset,"statement":ordinal}),
            Operation::Classify { accounts } => json!({"classify":accounts}),
            Operation::MarkVersion(n) => json!({"version":n}),
        })
        .collect();
    let mut result = json!({"observed":plan.observed,"target":plan.target,
        "disposition":format!("{:?}",plan.disposition),"operations":operations,
        "changes":plan.changes});
    if cash {
        result["data"] = match read_snapshot(path) {
            Ok(ledger) => json!(ledger.transactions.last().unwrap().price),
            Err(err) => json!(format!("{:?}", err.kind)),
        };
    }
    result
}

// Only the unit-test build contains row diagnostics. Accept a batch of
// explicit paths from the isolated Python drill, never a profile location.
#[test]
fn synthetic_batch() {
    let Some(batch) = std::env::var_os("LUMEN_SYNTHETIC_PLAN_CASES") else {
        let dir = tempdir().unwrap();
        let path = dir.path().join("absent");
        assert_eq!(project(&path, false)["disposition"], "Refused(Missing)");
        assert!(!path.exists());
        return;
    };
    let cases: Vec<(std::path::PathBuf, bool)> =
        serde_json::from_slice(&fs::read(batch).unwrap()).unwrap();
    let results: Vec<_> = cases
        .iter()
        .map(|(path, cash)| project(path, *cash))
        .collect();
    println!("LUMEN_PLANS={}", json!(results));
}
