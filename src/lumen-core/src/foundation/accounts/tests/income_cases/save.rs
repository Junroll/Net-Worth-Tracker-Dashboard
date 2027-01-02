use super::*;
mod duplicate;
use cash::{Endpoint, IncomeAction::*, IncomeForm, IncomeState, IncomeStatus, SaveIncome};
use installments::refused;

const FEB: &str = "2026-02-28";
const MAR: &str = "2026-03-31";
fn february() -> FixedClock {
    FixedClock("2026-03-01T02:00:00Z".parse().unwrap())
}
fn create(app: &mut Local, account: Id<Account>) -> Result<Request<SaveIncome>> {
    let book = app.snapshot(&clock())?;
    Request::fresh(
        book.scope,
        SaveIncome {
            action: Create { ended: false },
            form: IncomeForm {
                destination: Endpoint::historical_income(book.detail(account)?)?,
                source: " Job  ".into(),
                kind: Inflow::Paycheck,
                amount: Minor::major("25")?,
                date: DUE.into(),
                repeat: "Monthly".into(),
                automatic: false,
                variable: false,
            },
        },
        &clock(),
    )
}
fn state(app: &mut Local, id: Id<Task>) -> Result<IncomeState> {
    Ok(app.income_state(id, &late())?.1)
}
fn edit(app: &mut Local, id: Id<Task>) -> Result<Request<SaveIncome>> {
    let (scope, old) = app.income_state(id, &late())?;
    let s = &old.schedule.expected;
    let form = IncomeForm {
        destination: s.destination.clone(),
        source: s.source.clone(),
        kind: s.kind,
        amount: s.amount.clone(),
        date: s.due.clone(),
        repeat: s.repeat.clone(),
        automatic: s.automatic,
        variable: old.schedule.variable,
    };
    Request::fresh(
        scope,
        SaveIncome {
            action: Edit(old),
            form,
        },
        &clock(),
    )
}
fn saved(app: &mut Local, r: &Request<SaveIncome>) -> Result<Id<Task>> {
    let ack = app.save_income(r, &clock())?;
    Id::parse(document::text(&ack["id"])?)
}
fn reject_save(app: &mut Local, r: &Request<SaveIncome>, why: &str) -> Result<()> {
    refused(app, why, |a| a.save_income(r, &clock()))
}
fn projection(app: &mut Local, id: Id<Task>) -> Result<Value> {
    let st = state(app, id)?;
    let s = st.schedule.expected;
    Ok(json!([
        s.source,
        s.due,
        st.last,
        s.anchor,
        balance(app)?.to_string()
    ]))
}

#[test]
fn save_monthly() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 10000)?;
    let mut r = create(&mut app, a)?;
    r.command.form.automatic = true;
    app.refresh_history(&late(), Due)?;
    let ack = app.save_income(&r, &clock())?;
    let id = Id::parse(document::text(&ack["id"])?)?;
    assert_eq!(ack["rev"], "1");
    assert_eq!(
        app.cached_history(&late())?.state.dirty_from,
        Some(day(DUE)?)
    );
    drop(app);
    let mut app = open_file(&dir, false)?;
    let first = projection(&mut app, id)?;
    assert_eq!(first, json!(["Job", FEB, DUE, 31, "12500"]));
    assert_eq!(app.save_income(&r, &late())?, ack);
    let mut change = edit(&mut app, id)?;
    change.command.form.source = "New   Job".into();
    let updated = app.save_income(&change, &february())?;
    assert_eq!(updated["rev"], "2");
    drop(app);
    let mut app = open_file(&dir, false)?;
    let second = projection(&mut app, id)?;
    assert_eq!(second, json!(["New Job", MAR, FEB, 31, "15000"]));
    println!("CASH {}", json!([first, second]));
    assert_eq!(number(&app.db,"SELECT count(*) FROM occurrence o JOIN posting p ON o.posting_id=p.id
        JOIN task t ON t.id=o.task_id AND t.income_token=p.income_token WHERE p.day=o.due AND p.cash=2500
        AND json_extract(p.annotation,'$.source')=CASE p.day WHEN '2026-01-31' THEN 'Job' ELSE 'New Job' END")?,2);
    let before = image(&app)?;
    r.command.form.source = "Job".into();
    assert_eq!(app.save_income(&r, &late())?, ack);
    assert_eq!(app.save_income(&change, &late())?, updated);
    assert_eq!(image(&app)?, before);
    r.command.form.variable = true;
    reject_save(&mut app, &r, "intent conflict")?;
    r.scope.epoch = Id::new(clock().now().timestamp_millis())?;
    reject_save(&mut app, &r, "epoch")?;
    let mut cadence = edit(&mut app, id)?;
    cadence.command.form.repeat = "Quarterly".into();
    saved(&mut app, &cadence)?;
    let mut pay = fresh(&mut app, id)?;
    app.record_income(&pay, &late())?;
    pay.command.amount = Minor(1);
    deny(&mut app, &pay, "intent conflict")?;
    Ok(())
}

#[test]
fn overdue() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 10000)?;
    let r = create(&mut app, a)?;
    let id = saved(&mut app, &r)?;
    let mut change = edit(&mut app, id)?;
    change.command.form.automatic = true;
    app.refresh_history(&late(), Due)?;
    let rev = app.cached_history(&late())?.state.input_rev;
    let before = image(&app)?;
    app.db.execute_batch(
        "CREATE TEMP TRIGGER stop BEFORE INSERT ON main.occurrence
        WHEN (SELECT count(*) FROM occurrence)=1 AND NEW.due='2026-02-28'
        BEGIN SELECT RAISE(ABORT,'injected'); END;",
    )?;
    refused(&mut app, "injected", |app| {
        app.save_income(&change, &late())
    })?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(image(&app)?, before);
    let ack = app.save_income(&change, &late())?;
    assert_eq!(ack["rev"], "2");
    let cache = app.cached_history(&late())?.state;
    assert_eq!(cache.input_rev, rev + 3);
    assert_eq!(cache.dirty_from, Some(day(DUE)?));
    let digest = image(&app)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(ack, app.save_income(&change, &late())?);
    assert_eq!(digest, image(&app)?);
    let result = projection(&mut app, id)?;
    assert_eq!(result, json!(["Job", "2026-04-30", MAR, 31, "17500"]));
    println!("CASH {result}");
    let book = app.snapshot(&late())?;
    let group = book.detail(a)?;
    for (date, n) in [(DUE, 12500), (FEB, 15000), (MAR, 17500)] {
        let cash = group.cash(date)?;
        assert_eq!(cash.balance, Minor(n));
        assert_eq!(cash.buckets[&0], Minor(n));
        assert_eq!(app.db.query_one("SELECT p.cash FROM occurrence o JOIN posting p ON p.id=o.posting_id
            JOIN task t ON t.id=o.task_id AND t.income_token=p.income_token WHERE o.due=? AND o.due=p.day",
            [date],|r|r.get::<_,i64>(0))?,2500);
    }
    Ok(())
}

#[test]
fn history_and_corrections() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let old = bank(&mut app, "Old", "USD", 0)?;
    let bank_id = bank(&mut app, "Bank", "USD", 10000)?;
    let version = app.snapshot(&clock())?.detail(old)?.version();
    send(&mut app, Command::Archive(version, true))?;
    app.refresh_history(&late(), Due)?;
    let cache = app.cached_history(&late())?;
    let mut r = create(&mut app, old)?;
    reject_save(&mut app, &r, "closed")?;
    r.command.action = Create { ended: true };
    r.command.form.date = "2021-04-01".into();
    let id = saved(&mut app, &r)?;
    let historical = state(&mut app, id)?;
    let token = historical.schedule.expected.token;
    assert_eq!(historical.status, IncomeStatus::Ended("2021-04-01".into()));
    assert_eq!(
        historical.schedule.expected.destination,
        r.command.form.destination
    );
    let mut active = edit(&mut app, id)?;
    reject_save(&mut app, &active, "transition")?;
    active.command.action = Reactivate(historical);
    active.command.form.date = DUE.into();
    reject_save(&mut app, &active, "closed")?;
    active.command.form.destination = cash_cases::endpoint(&mut app, bank_id)?;
    active.command.form.variable = true;
    saved(&mut app, &active)?;
    assert_eq!(app.cached_history(&late())?, cache);
    assert_eq!(number(&app.db, "SELECT count(*) FROM occurrence")?, 0);
    let current = state(&mut app, id)?;
    assert_eq!(current.schedule.expected.token, token);
    let payment = Request::fresh(r.scope, current.schedule.confirm(Some("37.42"))?, &clock())?;
    app.confirm_variable(&payment, &clock())?;
    let skip = Request::fresh(r.scope, state(&mut app, id)?.schedule, &clock())?;
    app.skip_income(&skip, &clock())?;
    let mut rewind = edit(&mut app, id)?;
    for date in [DUE, "2026-02-15", FEB] {
        rewind.command.form.date = date.into();
        reject_save(
            &mut app,
            &rewind,
            if date == DUE {
                "income date"
            } else {
                "consumed"
            },
        )?;
    }
    rewind.command.form.date = "2026-03-02".into();
    saved(&mut app, &rewind)?;
    assert_eq!(state(&mut app, id)?.schedule.expected.anchor, 2);
    let end = Request::fresh(
        r.scope,
        cash::EndIncome {
            expected: state(&mut app, id)?,
            ended_on: "2026-01-01".into(),
        },
        &clock(),
    )?;
    app.end_income(&end, &clock())?;
    let mut again = edit(&mut app, id)?;
    again.command.action = Reactivate(state(&mut app, id)?);
    again.command.form.date = FEB.into();
    reject_save(&mut app, &again, "consumed")?;
    again.command.form.date = MAR.into();
    again.command.form.source = "Second Job".into();
    again.command.form.amount = Minor(3100);
    let next_bank = bank(&mut app, "New", "USD", 0)?;
    again.command.form.destination = cash_cases::endpoint(&mut app, next_bank)?;
    saved(&mut app, &again)?;
    let after = state(&mut app, id)?;
    assert_eq!(after.last.as_deref(), Some(DUE));
    assert_eq!(after.schedule.expected.token, token);
    assert_eq!(number(&app.db, "SELECT count(*) FROM occurrence")?, 2);
    assert_eq!(number(&app.db,"SELECT count(*) FROM posting p JOIN task t USING(income_token)
        JOIN occurrence o ON o.posting_id=p.id WHERE p.holding_id<>t.holding_id AND p.cash=3742 AND json_extract(p.annotation,'$.source')='Job'
        AND t.title='Second Job' AND t.amount=3100")?,1);
    Ok(())
}

#[test]
fn duplicate_race_and_paused_edit() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 10000)?;
    post_at(
        &mut app,
        a,
        100,
        Deposit(Inflow::Gift, Some("First Job".into())),
        "2026-01-02",
    )?;
    let mut r = create(&mut app, a)?;
    r.command.form.source = " first   JOB ".into();
    let mut rival = create(&mut app, a)?;
    rival.command.form.source = "First Job".into();
    assert_ne!(r.key, rival.key);
    let mut other = open_file(&dir, false)?;
    struct Race<'a>(std::cell::RefCell<&'a mut Local>, &'a Request<SaveIncome>);
    impl Clock for Race<'_> {
        fn now(&self) -> chrono::DateTime<chrono::Utc> {
            let err = self
                .0
                .borrow_mut()
                .save_income(self.1, &clock())
                .unwrap_err();
            assert_eq!(
                err.downcast_ref::<rusqlite::Error>()
                    .unwrap()
                    .sqlite_error_code(),
                Some(rusqlite::ErrorCode::DatabaseBusy)
            );
            clock().now()
        }
    }
    let ack = app.save_income(&r, &Race(std::cell::RefCell::new(&mut other), &rival))?;
    let pending = duplicate::warning(&mut other, &rival, &clock())?;
    let id = Id::parse(document::text(&ack["id"])?)?;
    let current = state(&mut app, id)?;
    assert_eq!(current.schedule.expected.source, "First Job");
    app.pause_income(&Request::fresh(r.scope, current, &clock())?, &clock())?;
    let obsolete = pending.confirm(&rival);
    refused(&mut other, "stale income review", |app| {
        app.confirm_income_save(&obsolete, &clock())
    })?;
    let paused = duplicate::warning(&mut other, &rival, &clock())?;
    assert_eq!(paused.matches[0].status, IncomeStatus::Paused);
    assert_eq!(paused.matches[0].revision, "2");
    let mut update = edit(&mut app, id)?;
    update.command.form.automatic = true;
    let stale = edit(&mut app, id)?;
    saved(&mut app, &update)?;
    reject_save(&mut app, &stale, "changed")?;
    assert_eq!(state(&mut app, id)?.status, IncomeStatus::Paused);
    let Edit(expected) = update.command.action else {
        unreachable!()
    };
    update.command.action = Reactivate(expected);
    reject_save(&mut app, &update, "intent conflict")?;
    rival.command.form.amount = Minor(2501);
    saved(&mut app, &rival)?;
    assert_eq!(number(&app.db, "SELECT count(*) FROM task")?, 2);
    assert_eq!(number(&app.db, "SELECT count(*) FROM occurrence")?, 0);
    Ok(())
}

#[test]
fn later_ambiguity() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 10000)?;
    let r = create(&mut app, a)?;
    let id = saved(&mut app, &r)?;
    let tx = cash::Transaction {
        from: r.command.form.destination.clone(),
        day: FEB.into(),
        movement: Deposit(Inflow::Paycheck, Some("Job".into())),
        amount: Minor(2500),
        parts: vec![],
        note: String::new(),
    };
    app.execute_cash(
        &Request::fresh(r.scope, cash::CashCommand::Post(tx), &late())?,
        &late(),
    )?;
    let mut change = edit(&mut app, id)?;
    change.command.form.automatic = true;
    let digest = image(&app)?;
    refused(&mut app, "ambiguous", |a| a.save_income(&change, &late()))?;
    drop(app);
    assert_eq!(image(&open_file(&dir, false)?)?, digest);
    Ok(())
}

#[test]
fn form_bounds() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 10000)?;
    let mut r = create(&mut app, a)?;
    assert!(Minor::major("1.001").is_err());
    for (field, why) in [
        ("blank", "source"),
        ("long", "length"),
        ("type", "type"),
        ("variable", "variable"),
        ("zero", "amount"),
        ("large", "amount"),
        ("daily", "cadence"),
        ("past", "income date"),
        ("range", "income date"),
        ("invalid", "date"),
        ("destination", "destination"),
        ("stale", "stale"),
        ("future end", "end date"),
        ("auto end", "end date"),
    ] {
        let mut bad = r.clone();
        let f = &mut bad.command.form;
        match field {
            "blank" => f.source = " \t ".into(),
            "long" => f.source = " ".repeat(101),
            "type" => f.kind = Inflow::Interest,
            "variable" => {
                f.automatic = true;
                f.variable = true;
            }
            "zero" => f.amount = Minor(0),
            "large" => f.amount = Minor(cash::LIMIT + 1),
            "daily" => f.repeat = "Daily".into(),
            "past" => f.date = "2026-01-30".into(),
            "range" => f.date = "9998-01-01".into(),
            "invalid" => f.date = "2026-02-30".into(),
            "destination" => f.destination.holding = None,
            "stale" => f.destination.version.revision = "0".into(),
            _ => {
                bad.command.action = Create { ended: true };
                f.automatic = field == "auto end";
                if !f.automatic {
                    f.date = FEB.into();
                }
            }
        }
        reject_save(&mut app, &bad, why)?;
    }
    r.command.form.date = FEB.into();
    r.command.form.automatic = true;
    let id = saved(&mut app, &r)?;
    assert_eq!(number(&app.db, "SELECT count(*) FROM occurrence")?, 0);
    let mut distinct = create(&mut app, a)?;
    distinct.command.form.source = "JOB".into();
    let second = saved(&mut app, &distinct)?;
    assert_eq!(state(&mut app, second)?.schedule.expected.source, "Job");
    let mut collision = edit(&mut app, id)?;
    collision.command.form.date = DUE.into();
    // A manual and automatic schedule may share a payday.
    saved(&mut app, &collision)?;
    assert_eq!(balance(&mut app)?, 12500);
    Ok(())
}

#[test]
fn retained_date_and_destination_versions() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 10000)?;
    let mut r = create(&mut app, a)?;
    r.command.form.automatic = true;
    let id = saved(&mut app, &r)?;
    let mut cadence = edit(&mut app, id)?;
    cadence.command.form.repeat = "Quarterly".into();
    saved(&mut app, &cadence)?;
    assert_eq!(state(&mut app, id)?.schedule.expected.anchor, 28);
    let mut n = new(Kind::Checking, "Later");
    n.opened = "2026-03-01".into();
    let ack = app.execute(&request(&app, Command::Create(n))?, &late())?;
    let b = Id::parse(document::text(&ack["id"])?)?;
    let mut change = edit(&mut app, id)?;
    change.command.form.destination = Endpoint::existing(app.snapshot(&late())?.detail(b)?)?;
    refused(&mut app, "opening", |app| app.save_income(&change, &late()))?;
    change.command.form.date = "2026-04-06".into();
    let mut stale = change.clone();
    stale.command.form.destination.version.members[0].revision = "0".into();
    refused(&mut app, "stale", |app| app.save_income(&stale, &late()))?;
    post_at(&mut app, a, 100, Deposit(Inflow::Gift, None), DUE)?;
    refused(&mut app, "changed", |app| app.save_income(&change, &late()))?;
    Ok(())
}
