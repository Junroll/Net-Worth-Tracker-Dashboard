//! JSON belongs only to this test executable. No command or wire contract in the library.
use lumen_core::{read_snapshot, Holding};
use serde_json::{json, Value};
use std::path::Path;

fn project(path: &Path) -> Value {
    let ledger = read_snapshot(path).expect("synthetic snapshot");
    let accounts: Vec<_> = ledger
        .accounts
        .iter()
        .map(|a| {
            json!({
                "id": a.id, "user_id": a.user_id, "portfolio": a.portfolio
            })
        })
        .collect();
    let holdings: Vec<_> = ledger
        .holdings
        .iter()
        .map(|h| {
            json!({
                "id": h.id, "account_id": h.account_id, "user_id": h.user_id,
                "category": h.category, "is_liability": h.is_liability
            })
        })
        .collect();
    let transactions: Vec<_> = ledger.transactions.iter().map(|t| json!({
        "id": t.id, "ledger_item_id": t.ledger_item_id, "date": t.date.to_string(),
        "trade_type": t.trade_type, "shares": t.shares, "price": t.price, "link_id": t.link_id
    })).collect();
    let records: Vec<_> = ledger
        .records
        .iter()
        .map(|r| {
            json!({
                "entity": r.entity, "local_id": r.local_id, "record_id": r.record_id,
                "revision": r.revision, "deleted": r.deleted,
                "acknowledged_revision": r.acknowledged_revision
            })
        })
        .collect();
    json!({"accounts":accounts, "holdings":holdings, "transactions":transactions, "records":records})
}

fn main() {
    let mut args = std::env::args_os().skip(1);
    match args.next().as_deref().and_then(std::ffi::OsStr::to_str) {
        Some("--categories") => println!("{}", json!(Holding::CATEGORIES)),
        Some("--error-kind") => {
            let path = args.next().expect("explicit snapshot path");
            let err = read_snapshot(Path::new(&path)).unwrap_err();
            println!("{}", json!(format!("{:?}", err.kind)));
        }
        Some("--snapshot") => {
            let path = args.next().expect("explicit snapshot path");
            println!("{}", project(Path::new(&path)));
        }
        _ => {
            // Ordinary standalone suite also exercises a valid, pre-owner ledger.
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("empty.db");
            let db = rusqlite::Connection::open(&path).unwrap();
            db.execute_batch(include_str!("../../backend/app/migrations/sql/001.sql"))
                .unwrap();
            db.execute_batch("PRAGMA user_version=1").unwrap();
            drop(db);
            assert_eq!(
                project(&path),
                json!({"accounts":[],"holdings":[],"transactions":[],"records":[]})
            );
        }
    }
}
