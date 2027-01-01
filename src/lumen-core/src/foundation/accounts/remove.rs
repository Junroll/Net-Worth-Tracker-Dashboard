//! Live links block destruction. Historical consumers retain the exact UUID.
//! Whole-account deletion and individual reversals share terminal revisions.
use super::*;

pub(super) fn dependencies(db: &Connection, a: &Group) -> Result<()> {
    each(
        db,
        "SELECT tracking FROM goal WHERE tracking IS NOT NULL",
        |row| {
            let tracking = document::decode(db, &row.get::<_, String>(0)?)?;
            if let Some(links) = tracking["links"].as_array() {
                for link in links {
                    ensure!(
                        Id::parse(document::text(&link["accountId"])?)? != a.id,
                        "linked goal or bucket"
                    );
                }
            }
            Ok(())
        },
    )?;
    for (reason,sql) in [
        ("goal holding","SELECT EXISTS(SELECT 1 FROM goal g JOIN holding h ON h.id=g.holding_id WHERE h.account_id=?1)"),
        ("linked task","SELECT EXISTS(SELECT 1 FROM task t LEFT JOIN holding h ON h.id=t.holding_id
          WHERE t.account_id=?1 OR t.other_id=?1 OR h.account_id=?1)"),
        ("linked payment","SELECT EXISTS(SELECT 1 FROM manual_event m JOIN posting p ON p.id=m.cash_posting_id
          JOIN holding h ON h.id=m.holding_id JOIN holding k ON k.id=p.holding_id WHERE h.account_id=?1 OR k.account_id=?1)"),
        ("external pair","SELECT EXISTS(SELECT 1 FROM posting p JOIN posting q ON p.pair_id=q.pair_id
          JOIN holding h ON h.id=p.holding_id JOIN holding k ON k.id=q.holding_id WHERE h.account_id=?1 AND k.account_id<>?1)"),
        ("unresolved income","SELECT EXISTS(SELECT 1 FROM posting p JOIN holding h ON h.id=p.holding_id
          WHERE h.account_id=?1 AND p.income_token IS NOT NULL AND NOT EXISTS(SELECT 1 FROM task WHERE income_token=p.income_token)
          AND NOT EXISTS(SELECT 1 FROM retired WHERE income_token=p.income_token))"),
    ]{
        ensure!(!db.query_one(sql,[a.id],|r|r.get::<_,bool>(0))?,"{reason}");
    }
    // Opaque metadata has no declared foreign keys. An exact UUID in a
    // nested key or value may be a binding. Block deletion, never rewrite
    // the document or compare display names and numeric aliases.
    let mut ids = std::collections::HashSet::from([a.id.0]);
    for h in &a.members {
        ids.insert(h.id.0);
        ids.extend(h.postings.iter().map(|leg| leg.id.0));
    }
    let mut events = db.prepare(
        "SELECT m.id FROM manual_event m JOIN holding h ON h.id=m.holding_id WHERE h.account_id=?",
    )?;
    for event in events.query_map([a.id], |r| r.get::<_, Id<Event>>(0))? {
        ids.insert(event?.0);
    }
    metadata(db, &ids)
}

pub(super) fn metadata(db: &Connection, ids: &std::collections::HashSet<uuid::Uuid>) -> Result<()> {
    let matches = |s: &str| uuid::Uuid::parse_str(s.trim()).is_ok_and(|id| ids.contains(&id));
    each(
        db,
        "SELECT j.key,j.atom FROM holding h, json_tree(h.attrs,'$.metadata') j
            WHERE h.attrs IS NOT NULL",
        |r| {
            for index in 0..2 {
                if let rusqlite::types::ValueRef::Text(s) = r.get_ref(index)? {
                    ensure!(!matches(std::str::from_utf8(s)?), "unresolved metadata");
                }
            }
            Ok(())
        },
    )
}

pub(super) fn delete(w: &Write, a: &Group, only: Option<&Balance>) -> Result<Value> {
    if let Some(h) = only {
        ensure!(
            a.portfolio && h.instrument.is_some(),
            "cannot detach single or funding cash"
        );
        ensure!(
            h.postings.is_empty()
                && h.snapshot_amount.is_none()
                && h.snapshot_price.is_none()
                && h.snapshot_units.is_none(),
            "holding has history"
        );
    }
    let db = w.db;
    dependencies(db, a)?;

    if let Some(h) = only {
        let rev = remove_child(db, h)?;
        let after = read::load(db, &w.today)?;
        let new = after.detail(a.id)?.first_day();
        if new != a.first_day() {
            invalidation::changed(db, Some(a.first_day()), Some(new))?;
        }
        db.execute(
            "UPDATE account SET rev=?,updated_at=? WHERE id=?",
            params![advance(a.rev)?, w.now, a.id],
        )?;
        return Ok(json!({"code":"deleted","id":h.id,"kind":"holding","rev":rev.to_string()}));
    }
    invalidation::incompatible(db, a.id, a.first_day())?;
    for h in &a.members {
        remove_child(db, h)?;
    }
    let rev = advance(a.rev)?;
    db.execute(
        "INSERT INTO retired(id,kind,last_rev) VALUES(?,'accounts',?)",
        params![a.id, rev],
    )?;
    db.execute("DELETE FROM account WHERE id=?", [a.id])?;
    Ok(json!({"code":"deleted","id":a.id,"kind":"account","rev":rev.to_string()}))
}

fn remove_child(db: &Connection, h: &Balance) -> Result<i64> {
    let terminal = advance(h.rev)?;
    // Events share their holding's revision. Remove payments before statements.
    db.execute("INSERT INTO retired(id,kind,last_rev) SELECT id,'manual_event',? FROM manual_event WHERE holding_id=?",params![terminal,h.id])?;
    db.execute(
        "DELETE FROM manual_event WHERE holding_id=? AND statement_id IS NOT NULL",
        [h.id],
    )?;
    db.execute("DELETE FROM manual_event WHERE holding_id=?", [h.id])?;
    for leg in &h.postings {
        retire_posting(db, leg)?;
    }
    db.execute("DELETE FROM posting WHERE holding_id=?", [h.id])?;
    retire_holding(db, h)
}

pub(super) fn retire_posting(db: &Connection, leg: &Leg) -> Result<i64> {
    let terminal = advance(leg.rev)?;
    db.execute(
        "INSERT INTO retired(id,kind,last_rev) VALUES(?,'transactions',?)",
        params![leg.id, terminal],
    )?;
    Ok(terminal)
}

pub(super) fn retire_holding(db: &Connection, h: &Balance) -> Result<i64> {
    let terminal = advance(h.rev)?;
    db.execute(
        "INSERT INTO retired(id,kind,last_rev) VALUES(?,'holdings',?)",
        params![h.id, terminal],
    )?;
    db.execute(
        "UPDATE alert SET retired_id=holding_id,holding_id=NULL WHERE holding_id=?",
        [h.id],
    )?;
    db.execute("DELETE FROM holding WHERE id=?", [h.id])?;
    Ok(terminal)
}
