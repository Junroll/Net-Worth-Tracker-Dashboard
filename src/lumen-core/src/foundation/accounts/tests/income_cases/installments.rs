use super::*;
use cash::{ConfirmVariable, IncomeSchedule};

fn variable(dir: &tempfile::TempDir) -> Result<(Local, Id<Task>)> {
    let (app, id) = seed(dir)?;
    app.db.execute(
        "UPDATE task SET details=json_set(details,'$.variable',json('true'))",
        [],
    )?;
    Ok((app, id))
}

fn skip(app: &mut Local, id: Id<Task>) -> Result<Request<IncomeSchedule>> {
    let (scope, cmd) = app.income_schedule(id, &late())?;
    Request::fresh(scope, cmd, &late())
}

fn payment(app: &mut Local, id: Id<Task>, actual: &str) -> Result<Request<ConfirmVariable>> {
    let (scope, cmd) = app.income_schedule(id, &late())?;
    Request::fresh(scope, cmd.confirm(Some(actual))?, &late())
}

pub(super) fn refused(
    app: &mut Local,
    reason: &str,
    run: impl FnOnce(&mut Local) -> Result<Value>,
) -> Result<()> {
    let before = image(app)?;
    let err = run(app).unwrap_err();
    assert!(err.to_string().contains(reason), "{err}, expected {reason}");
    assert_eq!(image(app)?, before);
    Ok(())
}

fn state(app: &mut Local, id: Id<Task>, revision: i64) -> Result<Value> {
    let (_, s) = app.income_schedule(id, &late())?;
    assert_eq!(s.expected.revision, revision.to_string());
    assert!(s.variable);
    let last: String = app.db.query_one(
        "SELECT json_extract(details,'$.last') FROM task WHERE id=?",
        [id],
        |r| r.get(0),
    )?;
    Ok(json!([
        balance(app)?.to_string(),
        s.expected.amount,
        s.expected.due,
        last
    ]))
}

#[test]
fn variable_sequence() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, id) = variable(&dir)?;
    let intents = number(&app.db, "SELECT count(*) FROM intent")?;
    app.refresh_history(&late(), Due)?;
    let input = app.cached_history(&late())?.state.input_rev;
    let initial = app.snapshot(&late())?;
    let a = &initial.groups[0];
    let jan = payment(&mut app, id, "37.42")?;
    let ack = app.confirm_variable(&jan, &late())?;
    let first = state(&mut app, id, 2)?;
    assert_eq!(first, json!(["13742", "2500", "2026-02-28", DUE]));
    assert_eq!(
        app.cached_history(&late())?.state.dirty_from,
        Some(day(DUE)?)
    );
    app.refresh_history(&late(), Due)?;
    let cache = app.cached_history(&late())?;
    assert_eq!(cache.rows.worth[&day(DUE)?].cash, 13742);
    let version = app.snapshot(&late())?.detail(a.id)?.version();
    let legs = catalog::digest(&app.db, "SELECT * FROM posting ORDER BY seq")?;
    let feb = skip(&mut app, id)?;
    let skipped = app.skip_income(&feb, &late())?;
    assert_eq!(
        skipped,
        json!({"code":"updated","kind":"task","id":id,"rev":"3"})
    );
    let second = state(&mut app, id, 3)?;
    assert_eq!(second, json!(["13742", "2500", "2026-03-31", DUE]));
    assert_eq!(app.snapshot(&late())?.detail(a.id)?.version(), version);
    assert_eq!(
        catalog::digest(&app.db, "SELECT * FROM posting ORDER BY seq")?,
        legs
    );
    assert_eq!(app.cached_history(&late())?, cache);
    assert_eq!(app.refresh_history(&late(), Due)?, Refresh::Unchanged);
    let mar = payment(&mut app, id, "12.58")?;
    let last = app.confirm_variable(&mar, &late())?;
    let third = state(&mut app, id, 4)?;
    assert_eq!(third, json!(["15000", "2500", "2026-04-30", "2026-03-31"]));
    let dirty = app.cached_history(&late())?.state;
    assert_eq!(dirty.input_rev, input + 2);
    assert_eq!(dirty.dirty_from, Some(day("2026-03-31")?));
    app.refresh_history(&late(), Due)?;
    let rows = app.cached_history(&late())?.rows;
    assert_eq!(rows.worth[&day("2026-03-30")?].cash, 13742);
    assert_eq!(rows.worth[&day("2026-03-31")?].cash, 15000);
    let digest = image(&app)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(app.confirm_variable(&jan, &late())?, ack);
    assert_eq!(app.skip_income(&feb, &late())?, skipped);
    assert_eq!(app.confirm_variable(&mar, &late())?, last);
    assert_eq!(image(&app)?, digest);
    let after = app.snapshot(&late())?;
    let b = after.detail(a.id)?;
    assert_eq!(b.rev, a.rev + 2);
    assert_eq!(b.checked, a.checked);
    assert_eq!(b.funding()?.rev, a.funding()?.rev + 2);
    assert_eq!(b.funding()?.postings.len(), a.funding()?.postings.len() + 2);
    assert_eq!(number(&app.db, "SELECT count(*) FROM intent")?, intents + 3);
    assert_eq!(number(&app.db, "SELECT count(*) FROM occurrence")?, 3);
    assert_eq!(number(&app.db,"SELECT count(*) FROM occurrence WHERE due='2026-02-28' AND outcome='skipped' AND posting_id IS NULL AND successor_id IS NULL")?,1);
    assert_eq!(number(&app.db,"SELECT count(*) FROM posting p JOIN task t USING(income_token) WHERE p.day='2026-01-05' AND p.cash=2500")?,1);
    for (date, n, receipt) in [(DUE, 3742, ack), ("2026-03-31", 1258, last)] {
        let p:Id<Posting>=app.db.query_one("SELECT p.id FROM posting p JOIN occurrence o ON o.posting_id=p.id
            JOIN task t ON o.task_id=t.id AND t.income_token=p.income_token
            WHERE o.outcome='posted' AND o.successor_id IS NULL AND o.due=p.day AND p.day=? AND p.cash=?
            AND json_extract(p.annotation,'$.source')='Job' AND json_extract(p.annotation,'$.type')='Paycheck'",
            params![date,n],|r|r.get(0))?;
        assert_eq!(receipt["id"], p.to_string());
    }
    let mut changed = jan.clone();
    changed.command.actual = Minor(3743);
    refused(&mut app, "intent conflict", |a| {
        a.confirm_variable(&changed, &late())
    })?;
    let stale = Request::fresh(jan.scope, jan.command, &late())?;
    refused(&mut app, "changed", |a| a.confirm_variable(&stale, &late()))?;
    println!("CASH {}", json!([first, second, third]));
    Ok(())
}

#[test]
fn fixed_v1_digest_survives_upgrade() -> Result<()> {
    use sha2::{Digest, Sha256};
    let dir = tempfile::tempdir()?;
    let (mut app, id) = seed(&dir)?;
    let r = fresh(&mut app, id)?;
    // Freeze the original ordered command fields independently of its Serialize derive.
    let legacy = format!(
        r#"["record-income/v1",{{"scope":{},"key":"{}","command":{{"task":"{}","token":"{}","revision":"1","due":"2026-01-31","destination":{},"amount":"2500","source":"Job","kind":"Paycheck","automatic":false,"repeat":"Monthly","anchor":31}}}}]"#,
        serde_json::to_string(&r.scope)?,
        r.key,
        id,
        r.command.token,
        serde_json::to_string(&r.command.destination)?
    );
    let receipt = app.record_income(&r, &late())?;
    let stored: Vec<u8> =
        app.db
            .query_one("SELECT request FROM intent WHERE id=?", [r.key], |row| {
                row.get(0)
            })?;
    assert_eq!(stored, Sha256::digest(legacy).to_vec());
    let digest = image(&app)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(app.record_income(&r, &late())?, receipt);
    assert_eq!(image(&app)?, digest);
    Ok(())
}

#[test]
fn eligibility_and_amount_boundaries() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, id) = variable(&dir)?;
    let req = skip(&mut app, id)?;
    let cmd = &req.command;
    assert!(app.fixed_income(id, &late()).is_err());
    deny(
        &mut app,
        &Request::fresh(req.scope, cmd.expected.clone(), &late())?,
        "mismatch",
    )?;
    for bad in [
        None,
        Some(""),
        Some("0"),
        Some("-1"),
        Some("0.001"),
        Some("1000000000000.01"),
    ] {
        assert!(cmd.clone().confirm(bad).is_err());
    }
    for (s, n) in [("0.01", 1), ("1000000000000", cash::LIMIT)] {
        assert_eq!(cmd.clone().confirm(Some(s))?.actual.0, n);
    }
    let pay = payment(&mut app, id, "37.42")?;
    for n in [-1, 0, cash::LIMIT + 1] {
        let mut bad = pay.clone();
        bad.command.actual = Minor(n);
        refused(&mut app, "invalid actual", |a| {
            a.confirm_variable(&bad, &late())
        })?;
    }
    let early = FixedClock("2026-01-31T02:00:00Z".parse()?);
    refused(&mut app, "future", |a| a.confirm_variable(&pay, &early))?;
    for (field, value, reason) in [
        ("paused", "true", "inactive"),
        ("endedOn", r#""2026-01-30""#, "inactive"),
        ("auto", "true", "automatic variable"),
        ("variable", "false", "mismatch"),
    ] {
        let original: String = app
            .db
            .query_one("SELECT details FROM task", [], |r| r.get(0))?;
        app.db.execute(
            "UPDATE task SET details=json_set(details,?,json(?))",
            params![format!("$.{field}"), value],
        )?;
        refused(&mut app, reason, |a| a.confirm_variable(&pay, &late()))?;
        refused(&mut app, reason, |a| a.skip_income(&req, &late()))?;
        app.db.execute("UPDATE task SET details=?", [original])?;
    }
    app.db.execute(
        "UPDATE account SET meta=json_set(meta,'$.closed','2026-01-29')",
        [],
    )?;
    refused(&mut app, "closed", |a| a.confirm_variable(&pay, &late()))?;
    Ok(())
}

#[test]
fn future_skip_calendar() -> Result<()> {
    for (mode, repeat, next) in [
        (false, "Monthly", "2028-02-29"),
        (true, "Weekly", "2028-02-07"),
    ] {
        let dir = tempfile::tempdir()?;
        let (mut app, id) = if mode { variable(&dir)? } else { seed(&dir)? };
        app.db.execute(
            "UPDATE task SET repeat=?,due='2028-01-31',details=json_set(details,'$.auto',json(?))",
            params![repeat, if mode { "false" } else { "true" }],
        )?;
        let req = skip(&mut app, id)?;
        let before = app.snapshot(&late())?.groups[0].version();
        let ack = app.skip_income(&req, &late())?;
        let digest = image(&app)?;
        drop(app);
        let mut app = open_file(&dir, false)?;
        assert_eq!(app.skip_income(&req, &late())?, ack);
        assert_eq!(image(&app)?, digest);
        assert_eq!(skip(&mut app, id)?.command.expected.due, next);
        assert_eq!(app.snapshot(&late())?.groups[0].version(), before);
        assert_eq!(
            number(
                &app.db,
                "SELECT count(*) FROM task WHERE json_type(details,'$.last') IS NULL AND rev=2"
            )?,
            1
        );
        assert_eq!(
            number(
                &app.db,
                "SELECT count(*) FROM occurrence WHERE outcome='skipped' AND due='2028-01-31'"
            )?,
            1
        );
    }
    Ok(())
}

#[test]
fn actual_controls_ambiguity_and_slot_verification() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, id) = variable(&dir)?;
    app.db.execute(
        "UPDATE posting SET annotation='{\"source\":\"job\",\"type\":\"Paycheck\"}' WHERE day=?",
        [DUE],
    )?;
    let pay = payment(&mut app, id, "37.42")?;
    app.db
        .execute("UPDATE posting SET cash=3742 WHERE day=?", [DUE])?;
    refused(&mut app, "ambiguous", |a| a.confirm_variable(&pay, &late()))?;
    app.db
        .execute("UPDATE posting SET cash=2500 WHERE day=?", [DUE])?;
    // Simulate a leg that incorrectly used the estimate after insertion.
    app.db.execute_batch(
        "CREATE TEMP TRIGGER wrong AFTER INSERT ON main.posting
        BEGIN UPDATE posting SET cash=2500 WHERE id=new.id; END",
    )?;
    refused(&mut app, "posting mismatch", |a| {
        a.confirm_variable(&pay, &late())
    })?;
    app.db.execute_batch("DROP TRIGGER temp.wrong")?;
    app.confirm_variable(&pay, &late())?;
    assert_eq!(balance(&mut app)?, 13742);
    Ok(())
}

#[test]
fn competing_actions_rollback_and_rewind() -> Result<()> {
    // Sample the second writer during the winner's reserved clock read.
    struct Race<F>(std::cell::RefCell<F>);
    impl<F: FnMut() -> Result<Value>> Clock for Race<F> {
        fn now(&self) -> chrono::DateTime<chrono::Utc> {
            let error = self.0.borrow_mut()().unwrap_err();
            assert_eq!(
                error
                    .downcast_ref::<rusqlite::Error>()
                    .unwrap()
                    .sqlite_error_code(),
                Some(rusqlite::ErrorCode::DatabaseBusy)
            );
            late().now()
        }
    }
    for skip_first in [false, true] {
        let dir = tempfile::tempdir()?;
        let (mut app, id) = variable(&dir)?;
        app.refresh_history(&late(), Due)?;
        let pay = payment(&mut app, id, "37.42")?;
        let pass = skip(&mut app, id)?;
        let before = image(&app)?;
        app.db.execute_batch(
            "CREATE TEMP TRIGGER stop BEFORE INSERT ON main.intent
            WHEN (SELECT rev FROM task)=2 AND (SELECT count(*) FROM occurrence)=1
            BEGIN SELECT RAISE(ABORT,'injected'); END;",
        )?;
        refused(&mut app, "injected", |a| {
            if skip_first {
                a.skip_income(&pass, &late())
            } else {
                a.confirm_variable(&pay, &late())
            }
        })?;
        drop(app);
        let mut app = open_file(&dir, false)?;
        assert_eq!(image(&app)?, before);
        let mut other = open_file(&dir, false)?;
        let loser = |a: &mut Local| {
            if skip_first {
                a.confirm_variable(&pay, &late())
            } else {
                a.skip_income(&pass, &late())
            }
        };
        let race = Race(std::cell::RefCell::new(|| loser(&mut other)));
        let ack = if skip_first {
            app.skip_income(&pass, &race)?
        } else {
            app.confirm_variable(&pay, &race)?
        };
        refused(&mut other, "changed", loser)?;
        assert_eq!(balance(&mut app)?, if skip_first { 10000 } else { 13742 });
        assert_eq!(number(&app.db, "SELECT count(*) FROM occurrence")?, 1);
        assert_eq!(skip(&mut app, id)?.command.expected.due, "2026-02-28");
        if skip_first {
            let mut collision = pay.clone();
            collision.key = pass.key;
            refused(&mut app, "intent conflict", |a| {
                a.confirm_variable(&collision, &late())
            })?;
        } else {
            erase(&mut app, Id::parse(document::text(&ack["id"])?)?)?;
        }
        app.db.execute(
            "UPDATE task SET due=?,details=json_remove(details,'$.last')",
            [DUE],
        )?;
        drop(other);
        drop(app);
        let mut app = open_file(&dir, false)?;
        let again = payment(&mut app, id, "20")?;
        let rewind = skip(&mut app, id)?;
        refused(&mut app, "consumed", |a| {
            a.confirm_variable(&again, &late())
        })?;
        refused(&mut app, "consumed", |a| a.skip_income(&rewind, &late()))?;
        assert_eq!(balance(&mut app)?, 10000);
    }
    Ok(())
}
