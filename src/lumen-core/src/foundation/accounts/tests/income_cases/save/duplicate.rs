use super::*;
use cash::DuplicateIncome;
use sha2::{Digest, Sha256};

pub(super) fn warning(
    app: &mut Local,
    request: &Request<SaveIncome>,
    at: &FixedClock,
) -> Result<DuplicateIncome> {
    let before = image(app)?;
    let notice = app
        .save_income(request, at)
        .unwrap_err()
        .downcast::<DuplicateIncome>()?;
    assert_eq!(notice.code, "potential_duplicate_income");
    assert_eq!(image(app)?, before);
    Ok(notice)
}

#[test]
fn automatic_after_advance() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 10000)?;
    let mut r = create(&mut app, a)?;
    r.command.form.automatic = true;
    let first = saved(&mut app, &r)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    let mut second = create(&mut app, a)?;
    second.command.form.automatic = true;
    let before = image(&app)?;
    let notice = warning(&mut app, &second, &clock())?;
    assert_eq!(notice.matches.len(), 1);
    let hit = &notice.matches[0];
    assert_eq!(hit.task, first);
    assert_eq!(hit.due, FEB);
    assert!(hit.already_posted);
    assert_eq!(hit.last.as_deref(), Some(DUE));
    assert_eq!(notice.payment_dates, [DUE]);
    assert_eq!(notice.source, "Job");
    assert_eq!(notice.currency, "USD");
    assert_eq!(notice.destination, "Bank");
    assert_eq!(notice.amount, Minor(2500));
    assert_eq!(balance(&mut app)?, 12500);
    assert_eq!(number(&app.db, "SELECT count(*) FROM task")?, 1);
    assert_eq!(number(&app.db, "SELECT count(*) FROM occurrence")?, 1);
    // Cancel without a follow-up. No lock or pending receipt survives.
    drop(notice);
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(image(&app)?, before);
    let confirmed = warning(&mut app, &second, &clock())?.confirm(&second);
    app.db.execute_batch(
        "CREATE TEMP TRIGGER abort_save BEFORE INSERT ON main.intent
        WHEN (SELECT count(*) FROM occurrence)=2 BEGIN SELECT RAISE(ABORT,'injected'); END;",
    )?;
    refused(&mut app, "injected", |a| {
        a.confirm_income_save(&confirmed, &clock())
    })?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(image(&app)?, before);
    let receipt = app.confirm_income_save(&confirmed, &clock())?;
    let other = Id::parse(document::text(&receipt["id"])?)?;
    assert_ne!(first, other);
    assert_eq!(balance(&mut app)?, 15000);
    assert_eq!(
        number(&app.db, "SELECT count(DISTINCT income_token) FROM task")?,
        2
    );
    assert_eq!(
        number(
            &app.db,
            "SELECT count(*) FROM occurrence WHERE outcome='posted'"
        )?,
        2
    );
    let committed = image(&app)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(app.confirm_income_save(&confirmed, &late())?, receipt);
    assert_eq!(image(&app)?, committed);
    reject_save(&mut app, &second, "intent conflict")?;
    for id in [first, other] {
        let pay = fresh(&mut app, id)?;
        assert_eq!(pay.command.due, FEB);
        let ack = app.record_income(&pay, &february())?;
        assert_eq!(app.record_income(&pay, &late())?, ack);
        assert_eq!(state(&mut app, id)?.schedule.expected.due, MAR);
    }
    assert_eq!(balance(&mut app)?, 20000);
    assert_eq!(
        number(
            &app.db,
            "SELECT count(*) FROM occurrence o JOIN posting p ON p.id=o.posting_id
        JOIN task t ON t.id=o.task_id AND t.income_token=p.income_token
        WHERE p.cash=2500 AND p.day=o.due AND o.due IN ('2026-01-31','2026-02-28')"
        )?,
        4
    );
    Ok(())
}

#[test]
fn deliberate_pairs_and_legacy_digest() -> Result<()> {
    for auto in [false, true] {
        let dir = tempfile::tempdir()?;
        let mut app = open_file(&dir, false)?;
        let a = bank(&mut app, "Bank", "USD", 10000)?;
        let mut r = create(&mut app, a)?;
        r.command.form.automatic = auto;
        if auto {
            r.command.form.date = FEB.into();
        }
        let ack = app.save_income(&r, &clock())?;
        let id = Id::parse(document::text(&ack["id"])?)?;
        let legacy = format!(
            r#"["save-income/v1",{{"scope":{},"key":"{}","command":{{"action":{{"Create":{{"ended":false}}}},"form":{{"destination":{},"source":"Job","kind":"Paycheck","amount":"2500","date":"{}","repeat":"Monthly","automatic":{},"variable":false}}}}}}]"#,
            serde_json::to_string(&r.scope)?,
            r.key,
            serde_json::to_string(&r.command.form.destination)?,
            r.command.form.date,
            auto
        );
        let digest: Vec<u8> =
            app.db
                .query_one("SELECT request FROM intent WHERE id=?", [r.key], |row| {
                    row.get(0)
                })?;
        assert_eq!(digest, Sha256::digest(legacy).to_vec());
        app.refresh_history(&late(), Due)?;
        let cache = app.cached_history(&late())?;
        let second = Request::fresh(r.scope, r.command.clone(), &clock())?;
        let notice = warning(&mut app, &second, &clock())?;
        assert!(notice.payment_dates.is_empty());
        let confirmed = notice.confirm(&second);
        app.confirm_income_save(&confirmed, &clock())?;
        let mut unchanged = edit(&mut app, id)?;
        unchanged.command.form.source = " job ".into();
        saved(&mut app, &unchanged)?;
        assert_eq!(app.cached_history(&late())?, cache);
        assert_eq!(balance(&mut app)?, 10000);
        assert_eq!(number(&app.db, "SELECT count(*) FROM occurrence")?, 0);
        let before = image(&app)?;
        drop(app);
        let mut app = open_file(&dir, false)?;
        assert_eq!(app.save_income(&r, &late())?, ack);
        assert_eq!(image(&app)?, before);
    }
    Ok(())
}

#[test]
fn independent_paydays() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 10000)?;
    let b = bank(&mut app, "Savings", "USD", 0)?;
    for (account, source, repeat) in [
        (a, "Job", "Monthly"),
        (a, "Other", "Monthly"),
        (a, "Job", "Weekly"),
        (b, "Job", "Monthly"),
    ] {
        let mut r = create(&mut app, account)?;
        r.command.form.automatic = true;
        r.command.form.source = source.into();
        r.command.form.repeat = repeat.into();
        saved(&mut app, &r)?;
    }
    let mut clamped = create(&mut app, a)?;
    clamped.command.form.date = FEB.into();
    clamped.command.form.automatic = true;
    let id = saved(&mut app, &clamped)?;
    assert_eq!(state(&mut app, id)?.schedule.expected.anchor, 28);
    let mut manual = create(&mut app, a)?;
    saved(&mut app, &manual)?;
    manual = Request::fresh(manual.scope, manual.command, &clock())?;
    manual.command.form.variable = true;
    saved(&mut app, &manual)?;
    let mut gift = create(&mut app, a)?;
    gift.command.form.kind = Inflow::Gift;
    saved(&mut app, &gift)?;
    let book = app.snapshot(&clock())?;
    assert_eq!(book.detail(a)?.cash(DUE)?.balance, Minor(17500));
    assert_eq!(book.detail(b)?.cash(DUE)?.balance, Minor(2500));
    assert_eq!(number(&app.db, "SELECT count(*) FROM occurrence")?, 4);
    Ok(())
}

#[test]
fn edit_reactivate_and_matching_set() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 10000)?;
    let mut historical = create(&mut app, a)?;
    historical.command.action = Create { ended: true };
    let old = saved(&mut app, &historical)?;
    let mut r = create(&mut app, a)?;
    let first = saved(&mut app, &r)?;
    let mut ended = create(&mut app, a)?;
    ended.command.action = Create { ended: true };
    saved(&mut app, &ended)?;
    r = Request::fresh(r.scope, r.command, &clock())?;
    r.command.form.date = FEB.into();
    let second = saved(&mut app, &r)?;
    let mut change = edit(&mut app, first)?;
    change.command.form.date = FEB.into();
    let notice = warning(&mut app, &change, &clock())?;
    assert_eq!(notice.matches.len(), 1);
    assert_eq!(notice.matches[0].task, second);
    let mut reactivate = edit(&mut app, old)?;
    reactivate.command.action = Reactivate(state(&mut app, old)?);
    reactivate.command.form.date = FEB.into();
    let previous = warning(&mut app, &reactivate, &clock())?.confirm(&reactivate);
    app.confirm_income_save(&notice.confirm(&change), &clock())?;
    refused(&mut app, "stale income review", |app| {
        app.confirm_income_save(&previous, &clock())
    })?;
    let updated = warning(&mut app, &reactivate, &clock())?;
    assert_eq!(updated.matches.len(), 2);
    app.confirm_income_save(&updated.confirm(&reactivate), &clock())?;
    assert_eq!(state(&mut app, old)?.status, IncomeStatus::Active);
    assert_eq!(balance(&mut app)?, 10000);
    Ok(())
}

#[test]
fn review_cannot_authorize_another_save() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 10000)?;
    let b = bank(&mut app, "Other", "USD", 0)?;
    let mut r = create(&mut app, a)?;
    r.command.form.automatic = true;
    r.command.form.date = FEB.into();
    saved(&mut app, &r)?;
    let second = Request::fresh(r.scope, r.command, &clock())?;
    let confirmed = warning(&mut app, &second, &clock())?.confirm(&second);
    refused(&mut app, "stale income review", |app| {
        app.confirm_income_save(&confirmed, &february())
    })?;
    for field in ["date", "amount", "destination", "key", "source", "epoch"] {
        let mut bad = confirmed.clone();
        let f = &mut bad.command.save.form;
        match field {
            "date" => f.date = DUE.into(),
            "amount" => f.amount = Minor(2501),
            "destination" => f.destination = cash_cases::endpoint(&mut app, b)?,
            "key" => bad.key = Id::new(clock().now().timestamp_millis())?,
            "source" => f.source = "JOB".into(),
            _ => bad.scope.epoch = Id::new(clock().now().timestamp_millis())?,
        }
        refused(
            &mut app,
            if field == "epoch" {
                "epoch"
            } else {
                "stale income review"
            },
            |app| app.confirm_income_save(&bad, &clock()),
        )?;
    }
    let now = warning(&mut app, &second, &february())?;
    assert_eq!(now.payment_dates, [FEB]);
    app.confirm_income_save(&now.confirm(&second), &february())?;
    assert_eq!(balance(&mut app)?, 12500);
    Ok(())
}

#[test]
fn review_never_waives_ambiguous_deposit() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 10000)?;
    let mut r = create(&mut app, a)?;
    r.command.form.automatic = true;
    saved(&mut app, &r)?;
    post_at(
        &mut app,
        a,
        2500,
        Deposit(Inflow::Paycheck, Some("Job".into())),
        DUE,
    )?;
    let mut second = create(&mut app, a)?;
    second.command.form.automatic = true;
    let confirmed = warning(&mut app, &second, &clock())?.confirm(&second);
    refused(&mut app, "ambiguous same-day income", |app| {
        app.confirm_income_save(&confirmed, &clock())
    })?;
    assert_eq!(number(&app.db, "SELECT count(*) FROM task")?, 1);
    Ok(())
}

#[test]
fn overdue_review_lists_only_this_saves_payments() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 10000)?;
    let mut future = create(&mut app, a)?;
    future.command.form.date = FEB.into();
    future.command.form.automatic = true;
    let first = saved(&mut app, &future)?;
    let mut manual = create(&mut app, a)?;
    manual.command.form.date = FEB.into();
    let second = saved(&mut app, &manual)?;
    let mut change = edit(&mut app, second)?;
    change.command.form.automatic = true;
    let early = warning(&mut app, &change, &february())?;
    assert_eq!(early.payment_dates, [FEB]);
    let obsolete = early.confirm(&change);
    refused(&mut app, "stale income review", |app| {
        app.confirm_income_save(&obsolete, &late())
    })?;
    let current = warning(&mut app, &change, &late())?;
    assert_eq!(current.payment_dates, [FEB, "2026-03-28"]);
    app.confirm_income_save(&current.confirm(&change), &late())?;
    assert_eq!(balance(&mut app)?, 15000);
    assert_eq!(state(&mut app, first)?.schedule.expected.due, FEB);
    assert_eq!(state(&mut app, second)?.schedule.expected.due, "2026-04-28");
    Ok(())
}
