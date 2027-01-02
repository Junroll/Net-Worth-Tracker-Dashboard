use super::*;
use cash::{EndIncome, IncomeState, IncomeStatus::*};
use installments::refused;

fn march() -> FixedClock {
    // April in UTC, March 31 in New York.
    FixedClock("2026-04-01T02:00:00Z".parse().unwrap())
}
fn current(app: &mut Local, id: Id<Task>) -> Result<Request<IncomeState>> {
    let (scope, state) = app.income_state(id, &late())?;
    Request::fresh(scope, state, &late())
}
fn end(app: &mut Local, id: Id<Task>, date: &str) -> Result<Request<EndIncome>> {
    let r = current(app, id)?;
    Request::fresh(
        r.scope,
        EndIncome {
            expected: r.command,
            ended_on: date.into(),
        },
        &late(),
    )
}
fn setup(dir: &tempfile::TempDir, auto: bool, variable: bool) -> Result<(Local, Id<Task>)> {
    let (mut app, id) = seed(dir)?;
    app.db.execute(
        "UPDATE task SET details=json_set(details,'$.auto',json(?),'$.variable',json(?))",
        params![auto.to_string(), variable.to_string()],
    )?;
    app.refresh_history(&late(), Due)?;
    Ok((app, id))
}
fn projection(app: &mut Local, id: Id<Task>) -> Result<Value> {
    let state = current(app, id)?.command;
    let s = state.schedule.expected;
    let ended = match state.status {
        Ended(ref date) => Some(date),
        _ => None,
    };
    Ok(json!([
        s.due,
        state.last,
        state.status == Paused,
        s.automatic,
        ended,
        balance(app)?.to_string()
    ]))
}

#[test]
fn resume_monthly() -> Result<()> {
    for (auto, variable, april) in [
        (false, false, false),
        (false, true, false),
        (true, false, false),
        (true, false, true),
    ] {
        let dir = tempfile::tempdir()?;
        let (mut app, id) = setup(&dir, auto, variable)?;
        let pause = current(&mut app, id)?;
        let original = &pause.command.schedule.expected;
        let before = app.cached_history(&late())?;
        let intents = number(&app.db, "SELECT count(*) FROM intent")?;
        let paused = app.pause_income(&pause, &clock())?;
        let first = projection(&mut app, id)?;
        let resume = current(&mut app, id)?;
        let mut expected = pause.command.clone();
        expected.status = Paused;
        expected.schedule.expected.revision = "2".into();
        assert_eq!(resume.command, expected);
        assert_eq!(app.cached_history(&late())?, before);
        assert_eq!(number(&app.db, "SELECT count(*) FROM occurrence")?, 0);
        assert!(app.income_schedule(id, &late()).is_err());
        refused(&mut app, "transition", |a| a.pause_income(&resume, &late()))?;
        let skip = Request::fresh(resume.scope, resume.command.schedule.clone(), &late())?;
        refused(&mut app, "inactive", |a| a.skip_income(&skip, &late()))?;
        if variable {
            let pay = Request::fresh(resume.scope, skip.command.confirm(Some("32"))?, &late())?;
            refused(&mut app, "inactive", |a| a.confirm_variable(&pay, &late()))?;
        }
        let at = if april { late() } else { march() };
        let ack = app.resume_income(&resume, &at)?;
        let posted = auto && !april;
        let active = current(&mut app, id)?.command;
        let s = &active.schedule.expected;
        assert_eq!(active.status, Active);
        assert_eq!(s.revision, "3");
        assert_eq!(s.anchor, 31);
        assert_eq!(s.amount, Minor(2500));
        assert_eq!(
            s.due,
            if posted || april {
                "2026-04-30"
            } else {
                "2026-03-31"
            }
        );
        assert_eq!(active.last.as_deref(), posted.then_some("2026-03-31"));
        assert_eq!(balance(&mut app)?, if posted { 12500 } else { 10000 });
        let skipped=app.db.prepare("SELECT due FROM occurrence WHERE outcome='skipped' AND posting_id IS NULL AND successor_id IS NULL ORDER BY due")?.query_map([],|r|r.get::<_,String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
        assert_eq!(
            skipped,
            [DUE, "2026-02-28", "2026-03-31"][..if april { 3 } else { 2 }]
        );
        assert_eq!(number(&app.db, "SELECT count(*) FROM intent")?, intents + 2);
        assert_eq!(
            number(&app.db, "SELECT count(*) FROM occurrence")?,
            skipped.len() as i64 + i64::from(posted)
        );
        let cache = app.cached_history(&late())?;
        if posted {
            assert_eq!(number(&app.db,"SELECT count(*) FROM occurrence o JOIN posting p ON p.id=o.posting_id
                JOIN task t ON o.task_id=t.id AND p.income_token=t.income_token
                WHERE o.due='2026-03-31' AND p.cash=2500 AND json_extract(p.annotation,'$.source')='Job'")?,1);
            assert_eq!(cache.state.input_rev, before.state.input_rev + 1);
            assert_eq!(cache.state.dirty_from, Some(day("2026-03-31")?));
            let version = &s.destination.version;
            assert_eq!(
                version.revision.parse::<i64>()?,
                original.destination.version.revision.parse::<i64>()? + 1
            );
            assert_eq!(
                version.members[0].revision.parse::<i64>()?,
                original.destination.version.members[0]
                    .revision
                    .parse::<i64>()?
                    + 1
            );
            app.refresh_history(&late(), Due)?;
            assert_eq!(
                app.cached_history(&late())?.rows.worth[&day("2026-03-31")?].cash,
                12500
            );
        } else {
            assert_eq!(cache, before);
            assert_eq!(s.destination, original.destination);
        }
        let digest = image(&app)?;
        drop(app);
        let mut app = open_file(&dir, false)?;
        assert_eq!(app.pause_income(&pause, &late())?, paused);
        assert_eq!(app.resume_income(&resume, &late())?, ack);
        assert_eq!(image(&app)?, digest);
        if posted {
            let second = projection(&mut app, id)?;
            let stop = end(&mut app, id, "2026-01-01")?;
            app.end_income(&stop, &late())?;
            assert_eq!(app.resume_income(&resume, &late())?, ack);
            println!("CASH {}", json!([first, second, projection(&mut app, id)?]));
        }
    }
    Ok(())
}

#[test]
fn calendar_and_consumed_dates() -> Result<()> {
    for (due, repeat, instant, remaining, count) in [
        (
            "2026-05-31",
            "Monthly",
            "2026-04-05T17:00:00Z",
            "2026-05-31",
            0,
        ),
        (
            "2028-01-31",
            "Monthly",
            "2028-03-01T17:00:00Z",
            "2028-03-31",
            2,
        ),
        (DUE, "Biweekly", "2026-02-28T17:00:00Z", "2026-02-28", 2),
        (DUE, "Weekly", "2036-01-29T17:00:00Z", "2036-02-02", 522),
    ] {
        let dir = tempfile::tempdir()?;
        let (mut app, id) = setup(&dir, false, false)?;
        app.db.execute(
            "UPDATE task SET due=?, repeat=?,details=json_set(details,'$.last','2026-01-05')",
            params![due, repeat],
        )?;
        let pause = current(&mut app, id)?;
        app.pause_income(&pause, &clock())?;
        let resume = current(&mut app, id)?;
        app.resume_income(&resume, &FixedClock(instant.parse()?))?;
        let active = current(&mut app, id)?;
        assert_eq!(active.command.schedule.expected.due, remaining);
        assert_eq!(active.command.last.as_deref(), Some("2026-01-05"));
        assert_eq!(number(&app.db, "SELECT count(*) FROM occurrence")?, count);
        if count > 0 {
            app.pause_income(&active, &late())?;
            app.db.execute("UPDATE task SET due=?", [due])?;
            let rewind = current(&mut app, id)?;
            refused(&mut app, "consumed", |a| a.resume_income(&rewind, &late()))?;
        }
    }
    Ok(())
}

#[test]
fn ending_preserves_history_and_releases_archive() -> Result<()> {
    for paused in [false, true] {
        let dir = tempfile::tempdir()?;
        let (mut app, id) = setup(&dir, true, false)?;
        let pay = fresh(&mut app, id)?;
        app.record_income(&pay, &clock())?;
        let active = current(&mut app, id)?;
        let version = active.command.schedule.expected.destination.version.clone();
        let archive = Command::Archive(version, true);
        reject(&mut app, archive.clone(), "active income schedule")?;
        if paused {
            app.pause_income(&active, &late())?;
            reject(&mut app, archive.clone(), "active income schedule")?;
        }
        app.refresh_history(&late(), Due)?;
        for date in ["1899-12-31", "2026-04-06", "2026-02-29"] {
            let bad = end(&mut app, id, date)?;
            refused(&mut app, "income end date", |a| a.end_income(&bad, &late()))?;
        }
        let stop = end(&mut app, id, "1900-01-01")?;
        let history = |a: &Local| -> Result<_> {
            Ok((
                catalog::digest(&a.db, "SELECT * FROM posting ORDER BY seq")?,
                catalog::digest(&a.db, "SELECT * FROM occurrence ORDER BY due")?,
            ))
        };
        let links = history(&app)?;
        let cache = app.cached_history(&late())?;
        let ack = app.end_income(&stop, &late())?;
        let ended = current(&mut app, id)?;
        let mut want = stop.command.expected.clone();
        want.status = Ended("1900-01-01".into());
        want.schedule.expected.automatic = false;
        want.schedule.expected.revision = if paused { "4" } else { "3" }.into();
        assert_eq!(ended.command, want);
        assert_eq!(ended.command.last.as_deref(), Some(DUE));
        assert_eq!(number(&app.db,"SELECT count(*) FROM task WHERE json_extract(details,'$.paused')=0 AND json_extract(details,'$.auto')=0")?,1);
        assert_eq!(balance(&mut app)?, 12500);
        assert_eq!(app.cached_history(&late())?, cache);
        assert_eq!(history(&app)?, links);
        let again = end(&mut app, id, DUE)?;
        refused(&mut app, "transition", |a| a.end_income(&again, &late()))?;
        refused(&mut app, "transition", |a| a.pause_income(&ended, &late()))?;
        refused(&mut app, "transition", |a| a.resume_income(&ended, &late()))?;
        let skip = Request::fresh(ended.scope, ended.command.schedule.clone(), &late())?;
        refused(&mut app, "inactive", |a| a.skip_income(&skip, &late()))?;
        deny(
            &mut app,
            &Request::fresh(ended.scope, skip.command.expected, &late())?,
            "inactive",
        )?;
        send(&mut app, archive)?;
        drop(app);
        let mut app = open_file(&dir, false)?;
        let archived = current(&mut app, id)?;
        assert_eq!(archived.command.status, want.status);
        assert_eq!(
            archived.command.schedule.expected.destination.holding,
            want.schedule.expected.destination.holding
        );
        assert!(app.fixed_income(id, &late()).is_err());
        let digest = image(&app)?;
        assert_eq!(app.end_income(&stop, &late())?, ack);
        assert_eq!(image(&app)?, digest);
        assert_eq!(history(&app)?, links);
    }
    Ok(())
}

#[test]
fn resume_is_atomic() -> Result<()> {
    for auto in [false, true] {
        let dir = tempfile::tempdir()?;
        let (mut app, id) = setup(&dir, auto, false)?;
        let pause = current(&mut app, id)?;
        app.pause_income(&pause, &clock())?;
        let r = current(&mut app, id)?;
        let before = image(&app)?;
        app.db.execute_batch("CREATE TEMP TRIGGER stop BEFORE INSERT ON main.intent
            WHEN (SELECT count(*) FROM occurrence WHERE outcome='skipped')=2
            AND (SELECT count(*) FROM occurrence WHERE outcome='posted')=(SELECT json_extract(details,'$.auto') FROM task)
            BEGIN SELECT RAISE(ABORT,'injected'); END")?;
        refused(&mut app, "injected", |a| a.resume_income(&r, &march()))?;
        drop(app);
        let mut app = open_file(&dir, false)?;
        assert_eq!(image(&app)?, before);
        if auto {
            app.db.execute("UPDATE posting SET day='2026-03-31',annotation='{\"source\":\"Job\",\"type\":\"Paycheck\"}' WHERE day=?",[DUE])?;
            refused(&mut app, "ambiguous", |a| a.resume_income(&r, &march()))?;
            assert_eq!(current(&mut app, id)?.command.status, Paused);
            assert_eq!(number(&app.db, "SELECT count(*) FROM occurrence")?, 0);
        }
    }
    Ok(())
}

#[test]
fn competing_pause_and_installment() -> Result<()> {
    // The clock is called after BEGIN IMMEDIATE. The loser tries on a
    // second connection before commit and then retries after commit.
    struct Race<F>(std::cell::RefCell<Option<F>>);
    impl<F: FnOnce() -> Result<Value>> Clock for Race<F> {
        fn now(&self) -> chrono::DateTime<chrono::Utc> {
            let error = self.0.borrow_mut().take().expect("only one clock read")().unwrap_err();
            assert_eq!(
                error
                    .downcast_ref::<rusqlite::Error>()
                    .unwrap()
                    .sqlite_error_code(),
                Some(rusqlite::ErrorCode::DatabaseBusy)
            );
            clock().now()
        }
    }
    for pause_first in [false, true] {
        for skip in [false, true] {
            let dir = tempfile::tempdir()?;
            let (mut app, id) = setup(&dir, false, false)?;
            let mut other = open_file(&dir, false)?;
            let pause = current(&mut app, id)?;
            let pay = fresh(&mut app, id)?;
            let pass = Request::fresh(pause.scope, pause.command.schedule.clone(), &clock())?;
            let run = |a: &mut Local| {
                if pause_first {
                    if skip {
                        a.skip_income(&pass, &clock())
                    } else {
                        a.record_income(&pay, &clock())
                    }
                } else {
                    a.pause_income(&pause, &clock())
                }
            };
            let race = Race(std::cell::RefCell::new(Some(|| run(&mut other))));
            if pause_first {
                app.pause_income(&pause, &race)?;
            } else if skip {
                app.skip_income(&pass, &race)?;
            } else {
                app.record_income(&pay, &race)?;
            }
            assert!(race.0.borrow().is_none());

            refused(
                &mut other,
                if pause_first { "inactive" } else { "changed" },
                run,
            )?;
            assert_eq!(
                balance(&mut other)?,
                if !pause_first && !skip { 12500 } else { 10000 }
            );
            assert_eq!(
                number(&other.db, "SELECT count(*) FROM occurrence")?,
                i64::from(!pause_first)
            );
            assert_eq!(
                current(&mut other, id)?.command.status,
                if pause_first { Paused } else { Active }
            );
        }
    }
    Ok(())
}

#[test]
fn lifecycle_intents_and_same_due_revision() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, id) = setup(&dir, false, false)?;
    let pause = current(&mut app, id)?;
    let stale = current(&mut app, id)?;
    let mut wrong = pause.clone();
    wrong.scope.epoch = Id::new(late().now().timestamp_millis())?;
    refused(&mut app, "epoch", |a| a.pause_income(&wrong, &clock()))?;
    refused(&mut app, "transition", |a| {
        a.resume_income(&pause, &clock())
    })?;
    let ack = app.pause_income(&pause, &clock())?;
    refused(&mut app, "intent conflict", |a| {
        a.resume_income(&pause, &clock())
    })?;
    let r = current(&mut app, id)?;
    app.resume_income(&r, &clock())?;
    // Active again with identical due, mode and destination.
    assert_eq!(current(&mut app, id)?.command.schedule.expected.due, DUE);
    refused(&mut app, "changed", |a| a.pause_income(&stale, &clock()))?;
    let before = image(&app)?;
    assert_eq!(app.pause_income(&pause, &late())?, ack);
    assert_eq!(image(&app)?, before);
    let mut stop = end(&mut app, id, "2026-04-01")?;
    refused(&mut app, "end date", |a| a.end_income(&stop, &march()))?;
    stop.command.ended_on = "2026-03-31".into();
    app.end_income(&stop, &march())?;
    stop.command.ended_on = DUE.into();
    refused(&mut app, "intent conflict", |a| {
        a.end_income(&stop, &march())
    })?;
    Ok(())
}
