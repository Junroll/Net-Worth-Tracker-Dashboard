use super::*;
use crate::ErrorKind::*;
use rusqlite::{ErrorCode, MAIN_DB};
use std::{collections::BTreeMap, error::Error, ffi::OsString, path::PathBuf};
use tempfile::{tempdir, TempDir};

const SCHEMA: &str = include_str!("../../../backend/app/migrations/sql/001.sql");

fn fixture() -> (TempDir, PathBuf) {
    let dir = tempdir().unwrap();
    let path = dir.path().join("synthetic.db");
    let db = Connection::open(&path).unwrap();
    db.execute_batch(SCHEMA).unwrap();
    db.execute_batch("PRAGMA user_version=1").unwrap();
    (dir, path)
}

// Include all sidecars and the version bytes, even on malformed/locked files
// where a second SQLite open could change the evidence.
fn files(path: &Path) -> BTreeMap<OsString, Vec<u8>> {
    fs::read_dir(path.parent().unwrap())
        .unwrap()
        .map(|entry| {
            let entry = entry.unwrap();
            (entry.file_name(), fs::read(entry.path()).unwrap())
        })
        .collect()
}

fn unchanged<T>(path: &Path, check: impl FnOnce() -> T) -> T {
    let before = files(path);
    let result = check();
    let after = files(path);
    let version = |bytes: &[u8]| {
        bytes
            .get(60..64)
            .map(|v| i32::from_be_bytes(v.try_into().unwrap()))
    };
    if let Some(data) = before.get(path.file_name().unwrap()) {
        assert_eq!(version(data), version(&after[path.file_name().unwrap()]));
    }
    assert!(before == after, "snapshot directory changed");
    result
}

fn refused(path: &Path, kind: ErrorKind) {
    unchanged(path, || {
        let err = read_snapshot(path).unwrap_err();
        assert_eq!(err.kind, kind, "{err:?}")
    });
}

fn both_refused(path: &Path, kind: ErrorKind) {
    refused(path, kind);
    unchanged(path, || {
        for _ in 0..2 {
            let plan = crate::planner::plan_snapshot(path);
            assert_eq!(plan.disposition, crate::planner::Disposition::Refused(kind));
            assert!(plan.operations.is_empty());
        }
    });
}

#[test]
fn missing_empty_and_bad_files() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("private-name.db");
    both_refused(&path, Missing);
    assert!(!path.exists());
    let error = open(&path).unwrap_err();
    assert!(error.source().is_some());
    assert!(!error.to_string().contains("private-name"));
    for bytes in [vec![], vec![0; 128]] {
        fs::write(&path, bytes).unwrap();
        both_refused(&path, Malformed);
    }
}

#[test]
fn schema_gate() {
    let (_dir, path) = fixture();
    for (version, kind) in [(0, Unversioned), (2, UnsupportedSchema)] {
        Connection::open(&path)
            .unwrap()
            .pragma_update(None, "user_version", version)
            .unwrap();
        refused(&path, kind);
    }
}

#[test]
fn simultaneous_readers_and_sqlite_write_refusal() {
    let (_dir, path) = fixture();
    unchanged(&path, || {
        let first = open(&path).unwrap();
        let second = open(&path).unwrap();
        let planner = open_snapshot(&path).unwrap();
        for db in [&first, &second, &planner] {
            assert!(db.is_readonly(MAIN_DB).unwrap());
            assert_eq!(
                db.query_row("PRAGMA query_only", [], |r| r.get::<_, i64>(0))
                    .unwrap(),
                1
            );
            assert_eq!(
                db.query_row("PRAGMA trusted_schema", [], |r| r.get::<_, i64>(0))
                    .unwrap(),
                0
            );
            assert_eq!(
                db.query_row("PRAGMA busy_timeout", [], |r| r.get::<_, i64>(0))
                    .unwrap(),
                0
            );
            assert!(!db.is_autocommit());
            let error = db
                .execute("INSERT INTO users(id) VALUES(1)", [])
                .unwrap_err();
            assert_eq!(error.sqlite_error_code(), Some(ErrorCode::ReadOnly));
        }
    });
}

#[test]
fn exclusive_lock_is_busy() {
    let (_dir, path) = fixture();
    let lock = Connection::open(&path).unwrap();
    lock.execute_batch("BEGIN EXCLUSIVE").unwrap();
    both_refused(&path, Busy);
    lock.execute_batch("ROLLBACK").unwrap();
    unchanged(&path, || drop(open(&path).unwrap()));
}

#[test]
fn committed_wal_and_closed_wal_format_are_rejected() {
    let (_dir, path) = fixture();
    let db = Connection::open(&path).unwrap();
    db.execute_batch("PRAGMA journal_mode=WAL; INSERT INTO users(id) VALUES(1)")
        .unwrap();
    assert!(path.with_extension("db-wal").metadata().unwrap().len() > 32);
    both_refused(&path, UnsupportedSnapshot);
    drop(db);
    assert_eq!(files(&path).len(), 1);
    both_refused(&path, UnsupportedSnapshot);
}

#[test]
fn orphan_sidecars_are_never_removed() {
    for ext in ["db-wal", "db-shm", "db-journal"] {
        let (_dir, path) = fixture();
        fs::write(path.with_extension(ext), b"preserve").unwrap();
        both_refused(&path, UnsupportedSnapshot);
    }
}

// A separate small ordering probe, independent of the shared Python sequence.
fn populated() -> (TempDir, PathBuf) {
    let (dir, path) = fixture();
    Connection::open(&path)
        .unwrap()
        .execute_batch(
            "
        INSERT INTO users(id) VALUES(1);
        INSERT INTO accounts(id,user_id,name,portfolio) VALUES(1,1,'Synthetic',1);
        INSERT INTO holdings(id,account_id,user_id,category,value,current_price,is_liability)
        VALUES(1,1,1,'EQUITY',0,0,0), (2,1,1,'CASH_CHECKING',0,0,0);
        INSERT INTO transactions(id,ledger_item_id,date,trade_type,shares,price,link_id)
        VALUES(10,1,'2026-03-08','BUY','0.123456789012345678900','1.00',NULL),
              (2,1,'2026-03-08','BUY','1E-9','0.00',NULL),
              (11,2,'2026-03-07','DEPOSIT','2.00','1',NULL);",
        )
        .unwrap();
    (dir, path)
}

#[test]
fn repeat_reads_preserve_decimal_text_and_numeric_ties() {
    let (_dir, path) = populated();
    unchanged(&path, || {
        let ledger = read_snapshot(&path).unwrap();
        assert_eq!(ledger, read_snapshot(&path).unwrap());
        let tx = ledger.transactions;
        assert_eq!(tx.iter().map(|t| t.id).collect::<Vec<_>>(), [11, 2, 10]);
        assert_eq!(tx[2].date.to_string(), "2026-03-08");
        assert_eq!(tx[2].shares, "0.123456789012345678900");
        assert_eq!(tx[2].price, "1.00");
        assert_eq!(tx[1].shares, "1E-9");
        assert!(tx[0].link_id.is_none());
    });
}

fn rejects_damage(changes: &[&str]) {
    for sql in changes {
        let (_dir, path) = populated();
        let db = Connection::open(&path).unwrap();
        db.execute_batch("PRAGMA foreign_keys=OFF").unwrap();
        db.execute_batch(sql).unwrap();
        drop(db);
        refused(&path, Malformed);
    }
}

#[test]
fn missing_or_substituted_structure() {
    rejects_damage(&[
        "DROP TABLE transactions",
        "ALTER TABLE transactions RENAME COLUMN price TO other",
        "ALTER TABLE users RENAME TO original; CREATE VIEW users AS SELECT id FROM original",
    ]);
}

#[test]
fn dangling_references_and_wrong_owners() {
    rejects_damage(&[
        "UPDATE holdings SET account_id=99",
        "UPDATE transactions SET ledger_item_id=99",
        "UPDATE accounts SET user_id=2",
        "UPDATE holdings SET user_id=NULL",
        "DELETE FROM users",
        "UPDATE accounts SET portfolio=0",
    ]);
}

#[test]
fn invalid_postings_and_pairs() {
    rejects_damage(&[
        "UPDATE transactions SET shares='NaN'",
        "UPDATE transactions SET price='1E+'",
        "UPDATE transactions SET shares=x'1234'",
        "UPDATE transactions SET date='2026-02-29'",
        "UPDATE transactions SET link_id='one' WHERE id=11",
        "UPDATE transactions SET link_id='three'",
        "UPDATE transactions SET link_id='same-holding' WHERE id IN (2,10)",
        "UPDATE transactions SET link_id='bad-side',date='2026-03-08' WHERE id IN (2,11)",
        "UPDATE transactions SET link_id='bad-date' WHERE id IN (2,11);
         UPDATE transactions SET trade_type='WITHDRAW' WHERE id=11",
    ]);
}

#[test]
fn inconsistent_or_ambiguous_tracking() {
    rejects_damage(&[
        "DELETE FROM lumen_records WHERE entity='accounts'",
        "UPDATE lumen_records SET revision=0",
        "UPDATE lumen_records SET acknowledged_revision=revision+1",
        "UPDATE lumen_records SET deleted=2",
        "UPDATE lumen_records SET record_id='bad' WHERE entity='accounts'",
        "INSERT INTO lumen_records(entity,local_id) VALUES('transactions',99)",
        "DROP INDEX lumen_live_record;
         INSERT INTO lumen_records(entity,local_id) VALUES('accounts',1)",
        "ALTER TABLE lumen_records RENAME TO old;
         CREATE TABLE lumen_records AS SELECT * FROM old;
         INSERT INTO lumen_records SELECT record_id,'goals',1,2,1,0 FROM old LIMIT 1",
    ]);
}

#[test]
fn repeated_tombstones_do_not_replace_live_rows() {
    let (_dir, path) = populated();
    Connection::open(&path)
        .unwrap()
        .execute_batch(
            "
        INSERT INTO lumen_records(entity,local_id,revision,deleted)
        VALUES('transactions',10,2,1), ('transactions',10,2,1)",
        )
        .unwrap();
    unchanged(&path, || {
        let ledger = read_snapshot(&path).unwrap();
        assert_eq!(ledger.records.iter().filter(|r| r.deleted).count(), 2);
        assert_eq!(ledger.transactions.len(), 3);
    });
}

#[test]
fn storage_diagnostics_stay_private() {
    let err = crate::ReadError::from(io::Error::new(
        io::ErrorKind::PermissionDenied,
        "private-path",
    ));
    assert_eq!(err.kind, Storage);
    assert_eq!(err.source().unwrap().to_string(), "private-path");
    assert!(!err.to_string().contains("private-path"));
}

#[test]
fn corrupt_page_after_valid_header() {
    let (_dir, path) = populated();
    let mut data = fs::read(&path).unwrap();
    data[100] = 0xff;
    fs::write(&path, data).unwrap();
    both_refused(&path, Malformed);
}

#[test]
fn signed_zero_market_prices_preserve_their_spelling() {
    let (_dir, path) = populated();
    for category in ["EQUITY", "CRYPTO"] {
        for price in ["-0", "-0.00", "-0E-12", "-0E+8", "0.000", "1E-9999"] {
            let db = Connection::open(&path).unwrap();
            db.execute("UPDATE holdings SET category=? WHERE id=1", [category])
                .unwrap();
            db.execute("UPDATE transactions SET price=? WHERE id=10", [price])
                .unwrap();
            drop(db);
            unchanged(&path, || {
                let ledger = read_snapshot(&path).unwrap();
                assert_eq!(ledger.transactions[2].price, price);
            });
        }
    }
}

#[test]
fn signed_zero_exception_is_limited_to_market_prices() {
    rejects_damage(&[
        "UPDATE transactions SET price='-0.00' WHERE id=11",
        "UPDATE transactions SET price='0' WHERE id=11",
        "UPDATE transactions SET shares='0' WHERE id=2",
        "UPDATE transactions SET shares='0E+12' WHERE id=2",
        "UPDATE transactions SET shares='-0.00' WHERE id=2",
        "UPDATE transactions SET shares='-0E-12' WHERE id=2",
        "UPDATE transactions SET shares='-1' WHERE id=2",
        "UPDATE transactions SET price='-0.01' WHERE id=2",
        "UPDATE transactions SET price='-1E-9999' WHERE id=2",
        "UPDATE transactions SET price='-0.0001E-9999' WHERE id=2",
    ]);
}

#[test]
fn signed_zero_still_requires_valid_decimal_syntax() {
    let (_dir, path) = populated();
    for price in [
        "-NaN",
        "-Infinity",
        "--0",
        "-.0",
        "-0.",
        "-0..0",
        "-0E",
        "-0E-",
        "-0E++2",
        "-0E1E2",
        "-0e1",
        "-0 0",
        "-0E1.0",
        "-0x0",
        "-0\0",
    ] {
        Connection::open(&path)
            .unwrap()
            .execute("UPDATE transactions SET price=? WHERE id=2", [price])
            .unwrap();
        refused(&path, Malformed);
    }
}

#[test]
fn standalone_holding_category_is_checked_without_postings() {
    let (_dir, path) = fixture();
    Connection::open(&path)
        .unwrap()
        .execute_batch(
            "
        INSERT INTO users(id) VALUES(1);
        INSERT INTO accounts(id,user_id,name,portfolio) VALUES(1,1,'Synthetic',0);
        INSERT INTO holdings(id,account_id,user_id,category,value,current_price,is_liability)
        VALUES(1,1,1,'VEHICLE',0,0,0);",
        )
        .unwrap();
    unchanged(&path, || {
        let ledger = read_snapshot(&path).unwrap();
        assert!(ledger.transactions.is_empty());
        assert_eq!(ledger.holdings[0].category, "VEHICLE");
    });
    for invalid in ["BOGUS", "", "vehicle", "VEHICLE "] {
        Connection::open(&path)
            .unwrap()
            .execute("UPDATE holdings SET category=? WHERE id=1", [invalid])
            .unwrap();
        refused(&path, Malformed);
    }
}

#[test]
fn all_stored_categories_are_readable_without_postings() {
    let (_dir, path) = fixture();
    let db = Connection::open(&path).unwrap();
    db.execute_batch(
        "INSERT INTO users(id) VALUES(1);
        INSERT INTO accounts(id,user_id,name,portfolio) VALUES(1,1,'Synthetic',1);",
    )
    .unwrap();
    for category in Holding::CATEGORIES {
        db.execute(
            "INSERT INTO holdings(account_id,user_id,category,value,current_price,is_liability)
                    VALUES(1,1,?,0,0,0)",
            [category],
        )
        .unwrap();
    }
    drop(db);
    unchanged(&path, || {
        let ledger = read_snapshot(&path).unwrap();
        let categories: Vec<_> = ledger
            .holdings
            .iter()
            .map(|h| h.category.as_str())
            .collect();
        assert_eq!(categories, Holding::CATEGORIES);
    });
}

#[test]
fn cash_price_is_exactly_one() {
    let (_dir, path) = populated();
    for category in ["CASH_CHECKING", "CASH_SAVINGS"] {
        for side in ["DEPOSIT", "WITHDRAW"] {
            let db = Connection::open(&path).unwrap();
            db.execute("UPDATE holdings SET category=? WHERE id=2", [category])
                .unwrap();
            db.execute("UPDATE transactions SET trade_type=? WHERE id=11", [side])
                .unwrap();
            drop(db);
            for (valid, prices) in [
                (
                    false,
                    &[
                        "2",
                        "0",
                        "-0",
                        "-0E-12",
                        "-1",
                        "1E",
                        "1E+-1",
                        "1E9999999999999999999999999",
                        "1E-9999999999999999999999999",
                        "0.999999999999999999999999999999",
                        "1.000000000000000000000000000001",
                    ][..],
                ),
                (
                    true,
                    &["1", "1.00", "10E-1", "0.0100E+2", "1E-0", "100.00E-0002"][..],
                ),
            ] {
                for price in prices {
                    Connection::open(&path)
                        .unwrap()
                        .execute("UPDATE transactions SET price=? WHERE id=11", [price])
                        .unwrap();
                    if valid {
                        unchanged(&path, || {
                            assert_eq!(&read_snapshot(&path).unwrap().transactions[0].price, price)
                        });
                    } else {
                        refused(&path, Malformed);
                    }
                }
            }
        }
    }
}

#[test]
fn interrupted_or_ambiguous_inputs() {
    let (_dir, path) = fixture();
    fs::write(path.with_extension("db-journal"), b"interrupted").unwrap();
    fs::write(path.with_extension("db-wal"), b"ambiguous").unwrap();
    both_refused(&path, UnsupportedSnapshot);
    let dir = tempdir().unwrap();
    let absent = dir.path().join("absent.db");
    fs::write(absent.with_extension("db-shm"), b"orphan").unwrap();
    both_refused(&absent, UnsupportedSnapshot);
    assert!(!absent.exists());
}

#[cfg(unix)]
#[test]
fn refuse_linked_snapshots() {
    let (_dir, path) = fixture();
    let alias = path.with_extension("link");
    std::os::unix::fs::symlink(&path, &alias).unwrap();
    both_refused(&alias, UnsupportedSnapshot);
    fs::hard_link(&path, path.with_extension("hard")).unwrap();
    both_refused(&path, UnsupportedSnapshot);
}

#[cfg(unix)]
#[test]
fn inaccessible_snapshot_does_not_disclose_path() {
    use std::os::unix::fs::PermissionsExt;
    let (_dir, path) = fixture();
    unchanged(&path, || {
        let original = fs::metadata(&path).unwrap().permissions();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o000)).unwrap();
        // Privileged test runners may still have access.
        if let Err(err) = fs::File::open(&path) {
            assert_eq!(err.kind(), io::ErrorKind::PermissionDenied);
            let plan = crate::planner::plan_snapshot(&path);
            assert_eq!(
                plan.disposition,
                crate::planner::Disposition::Refused(Storage)
            );
            assert!(!format!("{plan:?}").contains("synthetic.db"));
        }
        fs::set_permissions(&path, original).unwrap();
    });
}
