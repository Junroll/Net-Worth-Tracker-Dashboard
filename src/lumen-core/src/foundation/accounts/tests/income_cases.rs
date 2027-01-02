use super::*;
use cash::{Inflow, Movement::Deposit, RecordIncome};
use cash_cases::{bank, classify, post_at};
use valuation::cache::{Mode::Due, Refresh};

const DUE: &str = "2026-01-31";
fn late() -> FixedClock {
    FixedClock("2026-04-05T17:00:00Z".parse().unwrap())
}
fn seed(dir: &tempfile::TempDir) -> Result<(Local, Id<Task>)> {
    let mut app = open_file(dir, false)?;
    let bank = bank(&mut app, "Bank", "USD", 5000)?;
    let prior = post_at(
        &mut app,
        bank,
        2500,
        Deposit(Inflow::Paycheck, Some("Job".into())),
        "2026-01-05",
    )?;
    post_at(
        &mut app,
        bank,
        2500,
        Deposit(Inflow::Gift, Some("Family".into())),
        DUE,
    )?;
    let id = Id::new(clock().now().timestamp_millis())?;
    let token = Id::<Token>::new(clock().now().timestamp_millis())?;
    app.db.execute("INSERT INTO task(id,position,kind,title,repeat,due,amount,account_id,holding_id,income_token,details)
        SELECT ?,next_seq,'income','Job','Monthly',?,2500,account_id,id,?,?
        FROM ledger,holding",params![id,DUE,token,json!({"accountForm":"bound","otherForm":"absent","paused":false,"variable":false,"auto":false,"anchor":31,"type":"Paycheck"}).to_string()])?;
    app.db
        .execute("UPDATE ledger SET next_seq=next_seq+1", [])?;
    app.db.execute(
        "UPDATE posting SET income_token=? WHERE id=?",
        params![token, prior],
    )?;
    image(&app)?;
    Ok((app, id))
}
fn fresh(app: &mut Local, id: Id<Task>) -> Result<Request<RecordIncome>> {
    let (scope, command) = app.fixed_income(id, &late())?;
    Request::fresh(scope, command, &late())
}
fn deny(app: &mut Local, r: &Request<RecordIncome>, why: &str) -> Result<()> {
    let before = image(app)?;
    let e = app.record_income(r, &late()).unwrap_err();
    assert!(e.to_string().contains(why), "{e}, expected {why}");
    assert_eq!(image(app)?, before);
    Ok(())
}
fn balance(app: &mut Local) -> Result<i64> {
    Ok(app.snapshot(&late())?.groups[0]
        .cash("2026-04-05")?
        .balance
        .0)
}
#[test]
fn reference_income() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, id) = seed(&dir)?;
    let r = fresh(&mut app, id)?;
    let before = app.snapshot(&late())?;
    let a = &before.groups[0];
    assert_eq!(balance(&mut app)?, 10000);
    let intents = number(&app.db, "SELECT count(*) FROM intent")?;
    app.refresh_history(&late(), Due)?;
    let rev = app.cached_history(&late())?.state.input_rev;
    let ack = app.record_income(&r, &late())?;
    let digest = image(&app)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(app.record_income(&r, &late())?, ack);
    assert_eq!(image(&app)?, digest);
    assert_eq!(balance(&mut app)?, 12500);
    let after = app.snapshot(&late())?;
    let b = after.detail(a.id)?;
    assert_eq!(b.rev, a.rev + 1);
    assert_eq!(b.funding()?.rev, a.funding()?.rev + 1);
    assert_eq!(b.checked, a.checked);
    assert_eq!(b.funding()?.postings.len(), a.funding()?.postings.len() + 1);
    assert_eq!(number(&app.db, "SELECT count(*) FROM intent")?, intents + 1);
    assert_eq!(number(&app.db, "SELECT count(*) FROM occurrence")?, 1);
    assert_eq!(number(&app.db,"SELECT count(*) FROM posting WHERE income_token IS NOT NULL AND day='2026-01-05' AND cash=2500")?,1);
    assert_eq!(number(&app.db,"SELECT count(*) FROM posting WHERE income_token IS NULL AND json_extract(annotation,'$.source')='Family' AND cash=2500")?,1);
    let p:Id<Posting>=app.db.query_one("SELECT p.id FROM occurrence o JOIN task t ON t.id=o.task_id JOIN posting p ON p.id=o.posting_id
        WHERE t.id=? AND t.rev=2 AND t.due='2026-02-28' AND o.due=json_extract(t.details,'$.last')
        AND o.outcome='posted' AND o.successor_id IS NULL AND p.income_token=t.income_token AND p.day=? AND p.cash=2500",params![id,DUE],|r|r.get(0))?;
    assert_eq!(ack["id"], p.to_string());
    let state = app.cached_history(&late())?.state;
    assert_eq!(state.dirty_from, Some(day(DUE)?));
    assert_eq!(state.input_rev, rev + 1);
    let mut changed = r.clone();
    changed.command.amount = Minor(99);
    deny(&mut app, &changed, "intent conflict")?;
    changed = r.clone();
    changed.scope.epoch = Id::new(clock().now().timestamp_millis())?;
    deny(&mut app, &changed, "epoch")?;
    deny(
        &mut app,
        &Request::fresh(r.scope, r.command.clone(), &late())?,
        "changed",
    )?;
    assert!(
        matches!(app.refresh_history(&late(),Due)?,Refresh::Published{cutoff:Some(d),..} if d==day(DUE)?)
    );
    let rows = app.cached_history(&late())?.rows;
    assert_eq!(rows.worth[&day("2026-01-30")?].net, 7500);
    assert_eq!(rows.worth[&day(DUE)?].net, 12500);
    let repaired = image(&app)?;
    assert_eq!(app.record_income(&r, &late())?, ack);
    assert_eq!(app.refresh_history(&late(), Due)?, Refresh::Unchanged);
    assert_eq!(image(&app)?, repaired);
    let next = fresh(&mut app, id)?;
    app.record_income(&next, &late())?;
    let march = fresh(&mut app, id)?;
    assert_eq!(march.command.due, "2026-03-31");
    assert_eq!(balance(&mut app)?, 15000);
    let statement = b.cash(DUE)?;
    let entry = statement.entries.iter().find(|e| e.leg.id == p).unwrap();
    println!(
        "CASH {}",
        json!([
            entry.leg.day,
            entry.signed,
            entry.source,
            entry.label,
            statement.balance,
            next.command.due,
            march.command.due
        ])
    );
    Ok(())
}

#[test]
fn income_rollback_and_competition() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, id) = seed(&dir)?;
    app.refresh_history(&late(), Due)?;
    let r = fresh(&mut app, id)?;
    app.db.execute_batch(
        "CREATE TEMP TRIGGER stop BEFORE INSERT ON main.intent
        WHEN (SELECT count(*) FROM occurrence)=1 AND (SELECT rev FROM task)=2
        BEGIN SELECT RAISE(ABORT,'injected'); END;",
    )?;
    let before = image(&app)?;
    deny(&mut app, &r, "injected")?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(image(&app)?, before);
    assert_eq!(
        number(&app.db, "SELECT count(*) FROM pragma_foreign_key_check")?,
        0
    );
    assert_eq!(balance(&mut app)?, 10000);
    let mut other = open_file(&dir, false)?;
    let rival = fresh(&mut other, id)?;
    // Clock is sampled inside the reserved writer, before the first effect.
    struct Race<'a>(std::cell::RefCell<&'a mut Local>, &'a Request<RecordIncome>);
    impl Clock for Race<'_> {
        fn now(&self) -> chrono::DateTime<chrono::Utc> {
            let err = self
                .0
                .borrow_mut()
                .record_income(self.1, &late())
                .unwrap_err();
            assert_eq!(
                err.downcast_ref::<rusqlite::Error>()
                    .unwrap()
                    .sqlite_error_code(),
                Some(rusqlite::ErrorCode::DatabaseBusy)
            );
            late().now()
        }
    }
    app.record_income(&r, &Race(std::cell::RefCell::new(&mut other), &rival))?;
    deny(&mut other, &rival, "changed")?;
    assert_eq!(balance(&mut other)?, 12500);
    assert_eq!(number(&other.db, "SELECT count(*) FROM occurrence")?, 1);
    Ok(())
}

#[test]
fn income_permanent_slot() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, id) = seed(&dir)?;
    let r = fresh(&mut app, id)?;
    let ack = app.record_income(&r, &late())?;
    let p = Id::parse(document::text(&ack["id"])?)?;
    let c = classify(
        &mut app,
        r.command.destination.version.account,
        vec![p],
        Inflow::Deposit,
        None,
    )?;
    app.execute_cash(&Request::fresh(r.scope, c, &late())?, &late())?;
    assert_eq!(
        number(&app.db, "SELECT count(income_token) FROM posting")?,
        1
    );
    erase(&mut app, p)?;
    assert_eq!(balance(&mut app)?, 10000);
    assert_eq!(number(&app.db,"SELECT count(*) FROM occurrence o JOIN retired r ON r.id=o.posting_id WHERE r.kind='transactions'")?,1);
    // Even a fixture rewind with current revisions cannot resurrect this slot.
    app.db.execute(
        "UPDATE task SET due=?,details=json_remove(details,'$.last')",
        [DUE],
    )?;
    let rewind = fresh(&mut app, id)?;
    deny(&mut app, &rewind, "consumed")?;
    assert_eq!(app.record_income(&r, &late())?, ack);
    assert_eq!(balance(&mut app)?, 10000);
    Ok(())
}

#[test]
fn income_preconditions() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, id) = seed(&dir)?;
    let r = fresh(&mut app, id)?;
    let early = FixedClock("2026-01-31T02:00:00Z".parse()?);
    let before = image(&app)?;
    assert!(app
        .record_income(&r, &early)
        .unwrap_err()
        .to_string()
        .contains("future"));
    assert_eq!(image(&app)?, before);
    for change in ["revision", "holding", "currency", "token", "due"] {
        let mut bad = r.clone();
        match change {
            "revision" => bad.command.revision = "2".into(),
            "holding" => bad.command.destination.version.members[0].revision = "0".into(),
            "currency" => bad.command.destination.currency = "CAD".into(),
            "token" => bad.command.token = Id::new(clock().now().timestamp_millis())?,
            _ => bad.command.due = "2026-01-30".into(),
        }
        deny(&mut app, &bad, "changed")?;
    }
    for (sql,why) in [
        ("task SET details=json_set(details,'$.paused',json('true'))","inactive"),
        ("task SET details=json_set(details,'$.variable',json('true'))","variable"),
        ("task SET details=json_set(details,'$.endedOn','2026-01-12')","inactive"),
        ("task SET details=json_set(details,'$.last',due)","processed"),
        ("task SET details=json_set(details,'$.type','Interest')","income type"),
        ("task SET details=json_remove(details,'$.anchor')","anchor"),
        ("task SET title='  Job'","source"),
        ("task SET amount=0","amount"),
        ("account SET meta=json_set(meta,'$.closed','2026-01-20')","closed"),
        ("posting SET income_token=(SELECT income_token FROM task) WHERE day='2026-01-31'","same-day income link"),
        ("posting SET annotation='{\"source\":\"job\",\"type\":\"Paycheck\"}' WHERE day='2026-01-31'","ambiguous")
    ]{
        let temp=tempfile::tempdir()?;
        let (mut local,key)=seed(&temp)?;
        let req=fresh(&mut local,key)?;
        local.db.execute(&format!("UPDATE {sql}"),[])?;
        deny(&mut local,&req,why)?;
    }
    app.db.execute("UPDATE task SET due='2025-12-31'", [])?;
    let req = fresh(&mut app, id)?;
    deny(&mut app, &req, "opening")?;
    Ok(())
}

#[test]
fn income_cadences_and_overflow() -> Result<()> {
    for (repeat, due, following) in [
        ("Weekly", DUE, "2026-02-07"),
        ("Biweekly", DUE, "2026-02-14"),
        ("Monthly", "2028-01-31", "2028-02-29"),
        ("Monthly", "2028-02-29", "2028-03-31"),
        ("Quarterly", DUE, "2026-04-30"),
        ("Semiannually", DUE, "2026-07-31"),
        ("Annually", DUE, "2027-01-31"),
    ] {
        let dir = tempfile::tempdir()?;
        let (mut app, id) = seed(&dir)?;
        app.db.execute(
            "UPDATE task SET repeat=?,due=?,details=json_set(details,'$.auto',json('true'))",
            params![repeat, due],
        )?;
        let req = fresh(&mut app, id)?;
        app.record_income(&req, &FixedClock("2028-04-01T17:00:00Z".parse()?))?;
        assert_eq!(fresh(&mut app, id)?.command.due, following);
        assert_eq!(number(&app.db, "SELECT count(*) FROM occurrence")?, 1);
    }
    let dir = tempfile::tempdir()?;
    let (mut app, id) = seed(&dir)?;
    app.db
        .execute("UPDATE task SET rev=9223372036854775807", [])?;
    let req = fresh(&mut app, id)?;
    deny(&mut app, &req, "counter exhausted")?;
    app.db.execute("UPDATE task SET rev=1", [])?;
    let mut req = fresh(&mut app, id)?;
    app.db.execute("UPDATE task SET due='9999-12-31'", [])?;
    req.command.due = "9999-12-31".into();
    let before = image(&app)?;
    let error = app
        .record_income(&req, &FixedClock("9999-12-31T17:00:00Z".parse()?))
        .unwrap_err();
    assert!(error.to_string().contains("overflow"), "{error}");
    assert_eq!(image(&app)?, before);
    Ok(())
}

mod installments;
mod lifecycle;
mod save;
