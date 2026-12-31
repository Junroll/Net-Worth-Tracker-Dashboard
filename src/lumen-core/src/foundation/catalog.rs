#[cfg(test)]
use super::codec::*;
use super::*;
#[cfg(test)]
use crate::clock::Clock;
use rusqlite::types::ValueRef;
#[cfg(test)]
use rusqlite::TransactionBehavior;
use sha2::{Digest, Sha256};
pub(super) const APP: i64 = 0x4C554D52;
pub(super) const SHIPPED: &[&[(&str, &str)]] =
    include!(concat!(env!("OUT_DIR"), "/rust_history.rs"));
pub(super) fn digest(c: &Connection, q: &str) -> Result<(u64, [u8; 32])> {
    let mut hash = Sha256::new();
    let mut count = 0;
    each(c, q, |r| {
        count += 1;
        for i in 0..r.as_ref().column_count() {
            let v = r.get_ref(i)?;
            match v {
                ValueRef::Null => hash.update([0]),
                ValueRef::Integer(n) => {
                    hash.update([1]);
                    hash.update(n.to_be_bytes())
                }
                ValueRef::Text(b) | ValueRef::Blob(b) => {
                    hash.update([if matches!(v, ValueRef::Text(_)) { 2 } else { 3 }]);
                    hash.update((b.len() as u64).to_be_bytes());
                    hash.update(b)
                }
                ValueRef::Real(_) => anyhow::bail!("unexpected REAL"),
            }
        }
        Ok(())
    })?;
    Ok((count, hash.finalize().into()))
}
pub(super) fn fingerprint(c: &Connection) -> Result<[u8; 32]> {
    Ok(digest(
        c,
        "SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name",
    )?
    .1)
}
fn ddl(c: &Connection, sql: &str) -> Result<()> {
    ensure!(!c.is_autocommit(), "transaction required");
    let mut pending = String::new();
    for line in sql.lines() {
        pending.push_str(line);
        pending.push('\n');
        if line.ends_with(';') {
            let stmt = pending.trim();
            ensure!(
                ["CREATE TABLE ", "CREATE INDEX ", "CREATE UNIQUE INDEX "]
                    .iter()
                    .any(|s| stmt.starts_with(s)),
                "unsupported DDL"
            );
            c.execute(stmt, [])?;
            ensure!(!c.is_autocommit(), "lost transaction");
            pending.clear();
        }
    }
    ensure!(pending.trim().is_empty(), "incomplete DDL");
    Ok(())
}

pub(super) struct History {
    steps: Vec<(String, [u8; 32])>,
    #[cfg(test)]
    pub reads: Vec<String>,
}
impl History {
    pub fn shipped() -> Result<Self> {
        Self::build(SHIPPED)
    }
    pub fn build(files: &[&[(&str, &str)]]) -> Result<Self> {
        let mut reference = memory()?;
        ensure!(
            !files.is_empty()
                && rusqlite::version_number() >= 3037000
                && number(&reference, "SELECT json_valid('{}')")? == 1,
            "history prerequisites"
        );
        let mut steps = Vec::new();
        for (i, group) in files.iter().enumerate() {
            ensure!(
                group.len() == 1 && group[0].0 == format!("{:03}.sql", i + 1),
                "migration inventory"
            );
            let sql = group[0].1;
            if i == 0 {
                ensure!(sql == SHIPPED[0][0].1, "untrusted baseline")
            } else {
                ensure!(
                    sql.lines()
                        .all(|s| s.starts_with("CREATE INDEX ")
                            || s.starts_with("CREATE UNIQUE INDEX ")),
                    "new data semantics require review"
                )
            }
            let tx = reference.transaction()?;
            ddl(&tx, sql)?;
            tx.commit()?;
            let fp = fingerprint(&reference)?;
            ensure!(
                steps.last().is_none_or(|(_, prior)| *prior != fp),
                "empty transition"
            );
            steps.push((sql.to_owned(), fp));
        }
        // Generate named-column projections from trusted reference metadata only.
        #[cfg(test)]
        let reads = {
            let mut reads = Vec::new();
            each(
                &reference,
                "SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name",
                |r| {
                    let name: String = r.get(0)?;
                    let (columns,pk):(String,String)=reference.query_one("SELECT group_concat(name,',' ORDER BY cid),group_concat(name,',' ORDER BY pk) FILTER (WHERE pk>0) FROM pragma_table_info(?)",[&name],|r|Ok((r.get(0)?,r.get(1)?)))?;
                    reads.push(format!("SELECT {columns} FROM {name} ORDER BY {pk}"));
                    Ok(())
                },
            )?;
            reads
        };
        Ok(Self {
            steps,
            #[cfg(test)]
            reads,
        })
    }
    pub fn latest(&self) -> usize {
        self.steps.len()
    }
    #[cfg(test)]
    pub fn apply(&self, c: &Connection, v: usize) -> Result<()> {
        ensure!(
            v > 0 && number(c, "PRAGMA user_version")? == v as i64 - 1,
            "noncontiguous step"
        );
        let (sql, expected) = self.steps.get(v - 1).context("unsupported step")?;
        ddl(c, sql)?;
        ensure!(&fingerprint(c)? == expected, "transition catalog");
        Ok(())
    }
    fn catalog_version(&self, c: &Connection) -> Result<usize> {
        ensure!(
            number(c, "PRAGMA application_id")? == APP,
            "foreign or Python ledger"
        );
        let v = usize::try_from(number(c, "PRAGMA user_version")?)?;
        ensure!(v > 0 && v <= self.latest(), "unsupported Rust version");
        ensure!(fingerprint(c)? == self.steps[v - 1].1, "catalog drift");
        ensure!(number(c,"SELECT count(*) FROM ledger WHERE family='lumen.local.rust' AND owner=1 AND money_policy=1")?==1&&number(c,"SELECT count(*) FROM worker")?==1,"family or seed");
        Ok(v)
    }
    pub fn recognize(&self, c: &Connection) -> Result<usize> {
        let v = timed("catalog", || self.catalog_version(c))?;
        ensure!(
            timed("integrity", || Ok(c.query_one(
                "PRAGMA integrity_check",
                [],
                |r| r.get::<_, String>(0)
            )?))?
                == "ok",
            "integrity"
        );
        ensure!(
            timed("catalog_fk", || number(
                c,
                "SELECT count(*) FROM pragma_foreign_key_check"
            ))? == 0,
            "foreign keys"
        );
        Ok(v)
    }
    #[cfg(test)]
    pub fn initialize(&self, c: &mut Connection, clock: &impl Clock) -> Result<()> {
        let tx = c.transaction_with_behavior(TransactionBehavior::Exclusive)?;
        ensure!(
            number(&tx, "SELECT count(*) FROM sqlite_schema")? == 0
                && number(&tx, "PRAGMA application_id")? == 0,
            "nonempty"
        );
        self.apply(&tx, 1)?;
        let ms = clock.now().timestamp_millis();
        tx.execute(
            "INSERT INTO ledger(one,family,ledger_id,epoch) VALUES(1,'lumen.local.rust',?,?)",
            rusqlite::params![Id::<Lineage>::new(ms)?, Id::<Epoch>::new(ms)?],
        )?;
        tx.execute("INSERT INTO worker(one) VALUES(1)", [])?;
        tx.pragma_update(None, "application_id", APP)?;
        tx.pragma_update(None, "user_version", 1)?;
        self.recognize(&tx)?;
        tx.commit()?;
        Ok(())
    }
}
