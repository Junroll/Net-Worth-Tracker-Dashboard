use crate::error::{require, ErrorKind, Result};
use crate::{Account, Holding, Ledger, Record, Transaction};
use chrono::{Datelike, NaiveDate};
use rusqlite::{Connection, OpenFlags, Row};
use std::{
    fs,
    io::{self, Read},
    path::Path,
    time::Duration,
};

// The caller owns an isolated, quiescent snapshot throughout the read. Reject
// WAL format even without sidecars: SQLite might otherwise create WAL/SHM.
fn preflight(path: &Path) -> Result<()> {
    for suffix in ["-wal", "-shm", "-journal"] {
        let mut sidecar = path.as_os_str().to_owned();
        sidecar.push(suffix);
        match fs::symlink_metadata(sidecar) {
            Ok(_) => return Err(ErrorKind::UnsupportedSnapshot.into()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(e) => return Err(e.into()),
        }
    }
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_file() {
        return Err(ErrorKind::UnsupportedSnapshot.into());
    }
    #[cfg(unix)]
    if std::os::unix::fs::MetadataExt::nlink(&meta) != 1 {
        return Err(ErrorKind::UnsupportedSnapshot.into());
    }
    require(meta.len() >= 512)?;
    let mut header = [0; 100];
    fs::File::open(path)?.read_exact(&mut header)?;
    require(&header[..16] == b"SQLite format 3\0")?;
    if header[18..20] != [1, 1] {
        return Err(ErrorKind::UnsupportedSnapshot.into());
    }
    Ok(())
}

pub(crate) fn open_snapshot(path: &Path) -> Result<Connection> {
    preflight(path)?;
    let db =
        Connection::open_with_flags(std::path::absolute(path)?, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.busy_timeout(Duration::ZERO)?;
    db.execute_batch(
        "PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; BEGIN DEFERRED",
    )?;
    Ok(db)
}

fn open(path: &Path) -> Result<Connection> {
    let db = open_snapshot(path)?;
    match db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? {
        1 => Ok(db),
        0 => Err(ErrorKind::Unversioned.into()),
        _ => Err(ErrorKind::UnsupportedSchema.into()),
    }
}

fn flag(row: &Row<'_>, column: usize) -> Result<bool> {
    let value: i64 = row.get(column)?;
    require(matches!(value, 0 | 1))?;
    Ok(value == 1)
}

fn rows<T>(db: &Connection, sql: &str, decode: impl Fn(&Row<'_>) -> Result<T>) -> Result<Vec<T>> {
    let mut stmt = db.prepare(sql)?;
    let mut cursor = stmt.query([])?;
    let mut result = vec![];
    while let Some(row) = cursor.next()? {
        result.push(decode(row)?);
    }
    Ok(result)
}

/// Read only a caller-owned, closed, standalone schema-1 synthetic snapshot.
/// The caller must exclude writers, aliases and changes to the directory.
/// This is a partial structural check, not authorization to migrate or write.
pub fn read_snapshot(path: &Path) -> Result<Ledger> {
    let db = open(path)?;
    let count: i64 = db.query_row(
        "SELECT count(*) FROM pragma_table_list WHERE schema='main' AND type='table'
         AND name IN ('users','accounts','holdings','transactions','lumen_records')",
        [],
        |r| r.get(0),
    )?;
    require(count == 5)?;
    let owners = rows(&db, "SELECT id FROM users ORDER BY id", |r| {
        Ok(r.get::<_, i64>(0)?)
    })?;
    require(owners.is_empty() || owners == [1])?;
    let accounts = rows(
        &db,
        "SELECT id,user_id,portfolio FROM accounts ORDER BY id",
        |r| {
            Ok(Account {
                id: r.get(0)?,
                user_id: r.get(1)?,
                portfolio: flag(r, 2)?,
            })
        },
    )?;
    let holdings = rows(
        &db,
        "SELECT id,account_id,user_id,category,is_liability FROM holdings ORDER BY id",
        |r| {
            Ok(Holding {
                id: r.get(0)?,
                account_id: r.get(1)?,
                user_id: r.get(2)?,
                category: r.get(3)?,
                is_liability: flag(r, 4)?,
            })
        },
    )?;
    let transactions = rows(
        &db,
        "SELECT id,ledger_item_id,date,trade_type,shares,price,link_id FROM transactions
         ORDER BY date COLLATE BINARY,id",
        |r| {
            let raw: String = r.get(2)?;
            let date: NaiveDate = raw.parse().map_err(|_| ErrorKind::Malformed)?;
            require((1..=9999).contains(&date.year()) && date.to_string() == raw)?;
            Ok(Transaction {
                id: r.get(0)?,
                ledger_item_id: r.get(1)?,
                date,
                trade_type: r.get(3)?,
                shares: r.get(4)?,
                price: r.get(5)?,
                link_id: r.get(6)?,
            })
        },
    )?;
    // IDs are global, even if only one side of a collision is projected.
    let duplicate: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM lumen_records GROUP BY record_id HAVING count(*)>1)",
        [],
        |r| r.get(0),
    )?;
    require(!duplicate)?;
    let records = rows(
        &db,
        "SELECT entity,local_id,record_id,revision,deleted,acknowledged_revision
         FROM lumen_records WHERE entity IN ('accounts','holdings','transactions')
         ORDER BY entity,local_id,deleted,revision,acknowledged_revision,record_id",
        |r| {
            Ok(Record {
                entity: r.get(0)?,
                local_id: r.get(1)?,
                record_id: r.get(2)?,
                revision: r.get(3)?,
                deleted: flag(r, 4)?,
                acknowledged_revision: r.get(5)?,
            })
        },
    )?;
    require(!owners.is_empty() || records.is_empty())?;
    let ledger = Ledger {
        accounts,
        holdings,
        transactions,
        records,
    };
    ledger.validate()?;
    Ok(ledger)
}

#[cfg(test)]
mod tests;
