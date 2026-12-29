use super::{history::Step, Operation};
use crate::error::{require, ErrorKind, Result};
use regex::Regex;
use rusqlite::Connection;
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::LazyLock,
};

#[derive(Clone, Debug, PartialEq, Eq)]
struct Object {
    kind: String,
    table: String,
    lines: Option<Vec<String>>,
}
type Catalog = BTreeMap<String, Object>;

// Python str.splitlines() and str.strip(). Interior spelling, including
// whitespace within a line, is part of the catalog contract.
fn normalize(sql: &str) -> Vec<String> {
    static BREAK: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"\r\n|[\n\r\x0b\x0c\x1c-\x1e\x85\u2028\u2029]").unwrap());
    let mut lines: Vec<_> = BREAK.split(sql).collect();
    if lines.last() == Some(&"") {
        lines.pop();
    }
    lines
        .into_iter()
        .map(|s| {
            s.trim_matches(|c: char| c.is_whitespace() || c == '\x1f')
                .to_owned()
        })
        .collect()
}

fn catalog(db: &Connection) -> Result<Catalog> {
    let mut query = db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema")?;
    let mut rows = query.query([])?;
    let mut objects = Catalog::new();
    while let Some(r) = rows.next()? {
        let object = Object {
            kind: r.get(0)?,
            table: r.get(2)?,
            lines: r
                .get::<_, Option<String>>(3)?
                .filter(|s| !s.is_empty())
                .as_deref()
                .map(normalize),
        };
        require(objects.insert(r.get(1)?, object).is_none())?;
    }
    Ok(objects)
}

struct Variant {
    table: &'static str,
    absent: Object,
    appended: Object,
    addition: Operation,
}
pub(super) struct Reference {
    canonical: Catalog,
    variants: Vec<Variant>,
}

// Only verified embedded history reaches this private memory database.
// The inspected connection is never passed to the reference builder.
impl Reference {
    pub fn build(steps: &[Step], version: usize) -> Result<Self> {
        let memory = Connection::open_in_memory()?;
        for step in &steps[..version] {
            for statement in &step.schema {
                memory.execute(statement.sql, [])?;
            }
        }
        let canonical = catalog(&memory)?;
        let mut variants = Vec::new();
        for addition in &steps[0].additions {
            let tokens: Vec<_> = addition
                .sql
                .trim_end_matches(';')
                .split_whitespace()
                .collect();
            let ["ALTER", "TABLE", table, "ADD", "COLUMN", column, _] = tokens.as_slice() else {
                return Err(ErrorKind::InvalidHistory.into());
            };
            memory.execute(&format!("ALTER TABLE {table} DROP COLUMN {column}"), [])?;
            let absent = catalog(&memory)?
                .remove(*table)
                .ok_or(ErrorKind::InvalidHistory)?;
            memory.execute(addition.sql, [])?;
            let appended = catalog(&memory)?
                .remove(*table)
                .ok_or(ErrorKind::InvalidHistory)?;
            variants.push(Variant {
                table,
                absent,
                appended,
                addition: addition.operation,
            });
        }
        Ok(Self {
            canonical,
            variants,
        })
    }
}

// Every historical group must be present in full until the first absent
// group. No later object may remain after that boundary.
fn suffix(expected: &mut Catalog, actual: &Catalog, first: &Step) -> Result<Vec<Operation>> {
    let features = [
        vec![
            "exchange_rate_history",
            "sqlite_autoindex_exchange_rate_history_1",
        ],
        vec![
            "ix_crypto_history_resolution",
            "ix_crypto_history_day",
            "ix_equity_history_resolution",
            "ix_equity_history_day",
        ],
        expected
            .iter()
            .filter(|(name, obj)| {
                name.starts_with("dirty_")
                    || matches!(
                        obj.table.as_str(),
                        "net_worth_history" | "account_balance_history" | "maintenance_state"
                    )
            })
            .map(|(name, _)| name.as_str())
            .collect(),
        vec!["maintenance_log"],
        vec![
            "market_refresh",
            "ix_market_refresh_received_us",
            "sqlite_autoindex_market_refresh_1",
        ],
    ];
    let mut missing = BTreeSet::new();
    for group in features {
        if missing.is_empty() && group.iter().all(|n| actual.contains_key(*n)) {
            continue;
        }
        require(group.iter().all(|n| !actual.contains_key(*n)))?;
        missing.extend(group.into_iter().map(str::to_owned));
    }
    expected.retain(|name, _| !missing.contains(name));
    let mut operations = Vec::new();
    for statement in &first.schema {
        let name = if statement.sql.starts_with("INSERT") {
            "maintenance_state"
        } else {
            statement
                .sql
                .split_whitespace()
                .nth(2)
                .and_then(|s| s.split('(').next())
                .ok_or(ErrorKind::InvalidHistory)?
        };
        if missing.contains(name) {
            operations.push(statement.operation);
        }
    }
    Ok(operations)
}

fn receipt(db: &Connection) -> Result<()> {
    let mut query = db.prepare("SELECT name,backup FROM lumen_migrations LIMIT 2")?;
    let mut rows = query.query([])?;
    let row = rows.next()?.ok_or(ErrorKind::Malformed)?;
    require(row.get::<_, String>(0)? == "cards-v1")?;
    if let Some(backup) = row.get::<_, Option<String>>(1)? {
        let body = backup
            .strip_prefix("before-cards-")
            .and_then(|s| s.strip_suffix(".db"))
            .ok_or(ErrorKind::Malformed)?;
        require(
            !body.is_empty()
                && body
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-')),
        )?;
    }
    require(rows.next()?.is_none())
}

// None denotes an eligible empty catalog. Some([]) can still need baselining.
pub(super) fn recognize(
    db: &Connection,
    version: usize,
    reference: &Reference,
    first: &Step,
) -> Result<Option<Vec<Operation>>> {
    let scalar = |sql| db.query_row(sql, [], |r| r.get::<_, i64>(0));
    require(scalar("PRAGMA application_id")? == 0)?;
    let actual = catalog(db)?;
    if actual.is_empty() && version == 0 {
        require(
            scalar("PRAGMA freelist_count")? == 0
                && scalar("PRAGMA page_count")? <= 1
                && scalar("PRAGMA schema_version")? <= 1,
        )?;
        return Ok(None);
    }
    let mut expected = reference.canonical.clone();
    let cards = actual.contains_key("lumen_migrations");
    if cards {
        // Alpha.5 metadata, never executed. Compare the table and implicit index.
        for (name, kind, sql) in [
            (
                "lumen_migrations",
                "table",
                Some("CREATE TABLE lumen_migrations (name TEXT PRIMARY KEY, backup TEXT)"),
            ),
            ("sqlite_autoindex_lumen_migrations_1", "index", None),
        ] {
            expected.insert(
                name.into(),
                Object {
                    kind: kind.into(),
                    table: "lumen_migrations".into(),
                    lines: sql.map(normalize),
                },
            );
        }
    }
    let mut pending = if version == 0 {
        suffix(&mut expected, &actual, first)?
    } else {
        vec![]
    };
    for variant in &reference.variants {
        let found = actual.get(variant.table);
        if found == Some(&variant.appended) {
            expected.insert(variant.table.into(), variant.appended.clone());
        } else if version == 0 && found == Some(&variant.absent) {
            expected.insert(variant.table.into(), variant.absent.clone());
            pending.push(variant.addition);
        }
    }
    require(actual == expected)?;
    if cards {
        receipt(db)?;
    }
    Ok(Some(pending))
}
