//! One reserved transaction and permanent compact receipt per intention.
//! No path, profile or connection constructor is exposed by the domain.
use super::{catalog::History, codec::*, *};
use crate::clock::Clock;
use rusqlite::{params, OptionalExtension, TransactionBehavior};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Serialize)]
pub struct Scope {
    pub ledger: Id<Lineage>,
    pub epoch: Id<Epoch>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Request<C> {
    pub scope: Scope,
    pub key: Id<Intent>,
    pub command: C,
}

impl<C> Request<C> {
    pub fn fresh(scope: Scope, command: C, clock: &impl Clock) -> Result<Self> {
        Ok(Self {
            scope,
            key: Id::new(clock.now().timestamp_millis())?,
            command,
        })
    }
}

pub(super) struct Write<'a> {
    pub db: &'a Connection,
    pub today: String,
    pub now: i64,
    ids: HashSet<Uuid>,
    next: i64,
}
impl Write<'_> {
    pub fn allocate<T>(&mut self) -> Result<Id<T>> {
        Id::allocate(&mut self.ids, || Id::new(self.now.div_euclid(1000)))
    }
    pub fn ordinal(&mut self) -> Result<i64> {
        let n = self.next;
        self.next = advance(n)?;
        Ok(n)
    }
}

pub(super) fn scope(db: &Connection) -> Result<Scope> {
    Ok(db.query_one("SELECT ledger_id,epoch FROM ledger", [], |r| {
        Ok(Scope {
            ledger: r.get(0)?,
            epoch: r.get(1)?,
        })
    })?)
}

// Versioned, ordered structs/enums only. No maps, floats, wall clock or
// generated entity IDs in the digest. Decimal and money codecs emit strings.
pub(super) fn run<C: Serialize>(
    db: &mut Connection,
    history: &History,
    clock: &impl Clock,
    namespace: &str,
    req: &Request<C>,
    apply: impl FnOnce(&mut Write, &C) -> Result<Value>,
) -> Result<Value> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    ensure!(
        number(&tx, "PRAGMA foreign_keys")? == 1 && number(&tx, "PRAGMA synchronous")? == 2,
        "connection policy"
    );
    ensure!(history.recognize(&tx)? == 1, "version");
    let current = scope(&tx)?;
    ensure!(
        req.scope.ledger == current.ledger && req.scope.epoch == current.epoch,
        "wrong ledger or epoch"
    );
    let mut ids = validate::structural(&tx)?;
    let digest: [u8; 32] = Sha256::digest(serde_json::to_vec(&(namespace, req))?).into();
    if let Some((epoch, prior, raw)) = tx
        .query_one(
            "SELECT epoch,request,result FROM intent WHERE id=?",
            [req.key],
            |r| {
                Ok((
                    r.get::<_, Id<Epoch>>(0)?,
                    r.get::<_, Vec<u8>>(1)?,
                    r.get::<_, String>(2)?,
                ))
            },
        )
        .optional()?
    {
        ensure!(epoch == current.epoch && prior == digest, "intent conflict");
        return document::receipt(&tx, &raw);
    }
    ids.extend([current.ledger.0, current.epoch.0]);
    each(&tx, "SELECT id,epoch FROM intent", |r| {
        ids.extend([r.get::<_, Id<Intent>>(0)?.0, r.get::<_, Id<Epoch>>(1)?.0]);
        Ok(())
    })?;
    ensure!(
        req.key.0.get_version_num() == 7
            && req.key.0.get_variant() == uuid::Variant::RFC4122
            && ids.insert(req.key.0),
        "invalid intent key"
    );
    let at = clock.now();
    let zone = tx
        .query_one("SELECT zone FROM ledger", [], |r| r.get::<_, String>(0))?
        .parse::<chrono_tz::Tz>()
        .ok()
        .context("zone")?;
    let mut w = Write {
        db: &tx,
        today: at.with_timezone(&zone).date_naive().to_string(),
        now: at.timestamp_micros(),
        ids,
        next: number(&tx, "SELECT next_seq FROM ledger")?,
    };
    let result = apply(&mut w, &req.command)?;
    let change = advance(number(&tx, "SELECT change_seq FROM ledger")?)?;
    tx.execute(
        "UPDATE ledger SET change_seq=?,next_seq=?",
        params![change, w.next],
    )?;
    // Conservative invalidation until incremental projections own these dates.
    let input = advance(number(&tx, "SELECT input_rev FROM worker")?)?;
    tx.execute("UPDATE worker SET input_rev=?,dirty_from='0001-01-01',through_day=NULL,reconciled_day=NULL,missing_from=NULL,last_result=NULL",[input])?;
    tx.execute("DELETE FROM account_day", [])?;
    tx.execute("DELETE FROM worth_day", [])?;
    tx.execute(
        "INSERT INTO intent(id,epoch,request,result) VALUES(?,?,?,?)",
        params![req.key, current.epoch, digest, result.to_string()],
    )?;
    validate::structural(&tx)?;
    tx.commit()?;
    Ok(result)
}
