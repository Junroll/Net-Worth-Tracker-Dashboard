use super::*;
use cash_cases::{bank, endpoint, post_at};
use manual::{Kind::*, ManualCommand as M, Owner, Record, Selection};

type A = Id<Account>;
type E = Id<Event>;
const DAY: &str = "2026-01-05";
const END: &str = "2026-01-31";

fn account(app: &mut Local, kind: Kind, name: &str, amount: i64) -> Result<A> {
    let mut form = new(kind, name);
    form.amount = Minor(amount);
    Id::parse(document::text(&send(app, Command::Create(form))?["id"])?)
}

fn draft(app: &mut Local, a: A, kind: manual::Kind, n: i64) -> Result<Record> {
    Ok(Record {
        owner: Owner::new(app.snapshot(&clock())?.detail(a)?)?,
        day: DAY.into(),
        kind,
        amount: Minor(n),
        note: String::new(),
        statement: None,
        funding: None,
    })
}
fn select(app: &mut Local, a: A, id: E) -> Result<Selection> {
    Selection::new(&app.snapshot(&clock())?, a, id)
}
fn intent(app: &Local, cmd: M) -> Result<Request<M>> {
    Request::fresh(writer::scope(&app.db)?, cmd, &clock())
}
fn run(app: &mut Local, cmd: M) -> Result<E> {
    let ack = app.execute_manual(&intent(app, cmd)?, &clock())?;
    Id::parse(document::text(&ack["id"])?)
}
fn add(app: &mut Local, a: A, kind: manual::Kind, n: i64) -> Result<E> {
    let r = draft(app, a, kind, n)?;
    run(app, M::Record(r))
}
fn reverse(app: &mut Local, a: A, id: E) -> Result<()> {
    let s = select(app, a, id)?;
    assert_eq!(run(app, M::Reverse(s))?, id);
    Ok(())
}
fn refused(app: &mut Local, req: &Request<M>, reason: &str) -> Result<()> {
    let before = image(app)?;
    assert_eq!(before.len(), 20);
    let msg = app.execute_manual(req, &clock()).unwrap_err().to_string();
    assert!(msg.contains(reason), "{msg}, expected {reason}");
    assert_eq!(image(app)?, before);
    Ok(())
}
fn deny(app: &mut Local, cmd: M, reason: &str) -> Result<()> {
    refused(app, &intent(app, cmd)?, reason)
}
fn totals(app: &mut Local, a: A, bank: A) -> Result<(i64, i64)> {
    let b = app.snapshot(&clock())?;
    Ok((
        b.detail(a)?.manual(END)?.balance.0,
        b.detail(bank)?.cash(END)?.balance.0,
    ))
}

fn projection(app: &mut Local, card: A, bank: A) -> Result<Value> {
    let b = app.snapshot(&clock())?;
    let m = b.detail(card)?.manual(END)?;
    let c = b.detail(bank)?.cash(END)?;
    let rows: Vec<_> = m
        .entries
        .iter()
        .map(|e| {
            let link = e
                .statement
                .map(|id| m.entries.iter().position(|s| s.id == id).unwrap());
            let leg = e.funding.as_ref().map(|f| {
                assert_eq!((f.account, f.holding), (bank, c.holding));
                c.entries
                    .iter()
                    .position(|p| p.leg.id == f.posting)
                    .unwrap()
            });
            json!([e.day, e.kind, e.amount, e.note, link, leg])
        })
        .collect();
    let legs: Vec<_> = c
        .entries
        .iter()
        .map(|p| json!([p.signed, p.leg.visible]))
        .collect();
    Ok(json!([
        m.balance,
        m.remaining[&m.entries[0].id],
        c.balance,
        rows,
        legs
    ]))
}

#[test]
fn reference_manual() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = account(&mut app, Kind::CreditCard, "Card", 0)?;
    let b = bank(&mut app, "Bank", "USD", 50000)?;
    let bill = add(&mut app, a, Statement, 12000)?;
    add(&mut app, a, Charge, 3000)?;
    let mut pay = draft(&mut app, a, Payment, 4500)?;
    pay.note = "first".into();
    pay.statement = Some(bill);
    pay.funding = Some(endpoint(&mut app, b)?);
    let first = run(&mut app, M::Record(pay))?;
    assert_eq!(totals(&mut app, a, b)?, (10500, 45500));
    let mut bad = draft(&mut app, a, Payment, 8000)?;
    bad.statement = Some(bill);
    bad.funding = Some(endpoint(&mut app, b)?);
    deny(&mut app, M::Record(bad), "statement remainder")?;
    let s = select(&mut app, a, bill)?;
    deny(&mut app, M::Reverse(s), "unlink payments")?;
    let mut pay = draft(&mut app, a, Payment, 2500)?;
    pay.day = "2026-01-06".into();
    pay.funding = Some(endpoint(&mut app, b)?);
    let second = run(&mut app, M::Record(pay))?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    let before = projection(&mut app, a, b)?;
    assert_eq!(before[1], "7500");
    assert_eq!(totals(&mut app, a, b)?, (8000, 43000));
    let snap = app.snapshot(&clock())?;
    let previous = snap.detail(a)?.manual(DAY)?;
    assert_eq!(
        (previous.balance, previous.remaining[&bill].0),
        (Minor(10500), 7500)
    );
    assert_eq!(previous.entries.len(), 3);
    let old = select(&mut app, a, second)?;
    let req = intent(&app, M::Link(old.clone(), Some(bill)))?;
    let ack = app.execute_manual(&req, &clock())?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    let linked = projection(&mut app, a, b)?;
    assert_eq!(linked[1], "5000");
    assert_eq!(totals(&mut app, a, b)?, (8000, 43000));
    assert_eq!(
        app.snapshot(&clock())?.detail(b)?.version(),
        snap.detail(b)?.version()
    );
    deny(&mut app, M::Link(old.clone(), None), "stale")?;
    deny(&mut app, M::Reverse(old), "stale")?;
    let s = select(&mut app, a, second)?;
    run(&mut app, M::Link(s, None))?;
    assert_eq!(projection(&mut app, a, b)?, before);
    reverse(&mut app, a, second)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    let digest = image(&app)?;
    assert_eq!(ack, app.execute_manual(&req, &clock())?);
    assert_eq!(digest, image(&app)?);
    let after = projection(&mut app, a, b)?;
    assert_eq!(after[1], "7500");
    assert_eq!(totals(&mut app, a, b)?, (10500, 45500));
    assert_eq!(select(&mut app, a, first)?.event.statement, Some(bill));
    println!(
        "MANUAL {}",
        json!([before, linked, after, ["remainder", "dependent"]])
    );
    Ok(())
}

#[test]
fn allocations_follow_sequence_and_survive_valuation_and_archive() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let card = account(&mut app, Kind::CreditCard, "Card", 0)?;
    let other = account(&mut app, Kind::CreditCard, "Other", 0)?;
    let foreign = add(&mut app, other, Statement, 10000)?;
    let first = add(&mut app, card, Statement, 4000)?;
    let early = add(&mut app, card, Payment, 1000)?;
    let second = add(&mut app, card, Statement, 6000)?;
    let old = select(&mut app, card, early)?;
    for target in [second, foreign, early] {
        deny(
            &mut app,
            M::Link(old.clone(), Some(target)),
            "earlier statement",
        )?;
    }
    let mut r = draft(&mut app, card, Payment, 4000)?;
    r.statement = Some(first);
    let p = run(&mut app, M::Record(r))?;
    let v = add(&mut app, card, Valuation, 0)?;
    let snap = app.snapshot(&clock())?;
    let a = snap.detail(card)?;
    let m = a.manual(END)?;
    assert_eq!(
        (m.balance, m.remaining[&first].0, m.remaining[&second].0),
        (Minor(0), 0, 6000)
    );
    assert!(m.entries.windows(2).all(|w| w[0].sequence < w[1].sequence));
    assert_eq!(number(&app.db, "SELECT count(*) FROM posting")?, 0);
    send(&mut app, Command::Archive(a.version(), true))?;
    let invalid = draft(&mut app, card, Charge, 1)?;
    deny(&mut app, M::Record(invalid), "closed")?;
    let s = select(&mut app, card, p)?;
    run(&mut app, M::Link(s, Some(second)))?;
    let snap = app.snapshot(&clock())?;
    let m = snap.detail(card)?.manual(END)?;
    assert_eq!(
        (m.balance, m.remaining[&first].0, m.remaining[&second].0),
        (Minor(0), 4000, 2000)
    );
    reverse(&mut app, card, v)?;
    reverse(&mut app, card, p)?;
    let snap = app.snapshot(&clock())?;
    let a = snap.detail(card)?;
    let m = a.manual(END)?;
    assert_eq!(
        (m.balance, m.remaining[&first].0, m.remaining[&second].0),
        (Minor(9000), 4000, 6000)
    );
    assert_eq!(a.meta["closed"], END);
    reverse(&mut app, card, second)?;
    Ok(())
}

#[test]
fn debt_asset_and_proceeds_spent_later() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let debt = account(&mut app, Kind::Loan, "Loan", 100000)?;
    let b = bank(&mut app, "Bank", "USD", 0)?;
    add(&mut app, debt, Borrow, 20000)?;
    add(&mut app, debt, Payment, 30000)?;
    assert_eq!(totals(&mut app, debt, b)?, (90000, 0));
    for category in ["MORTGAGE", "AUTO_LOAN", "STUDENT_LOAN"] {
        app.db.execute(
            "UPDATE holding SET category=? WHERE account_id=?",
            params![category, debt],
        )?;
        let extra = add(&mut app, debt, Charge, 1)?;
        reverse(&mut app, debt, extra)?;
    }
    let asset = account(&mut app, Kind::MoneyOwed, "Owed", 40000)?;
    let mut r = draft(&mut app, asset, Repayment, 7500)?;
    r.funding = Some(endpoint(&mut app, b)?);
    let p = run(&mut app, M::Record(r))?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(totals(&mut app, asset, b)?, (32500, 7500));
    let s = select(&mut app, asset, p)?;
    let leg = s.event.funding.as_ref().unwrap().posting;
    let direct = removal(&mut app, leg)?;
    blocked(&mut app, &direct, "hidden posting")?;
    let cmd = cash_cases::classify(&mut app, b, vec![leg], cash::Inflow::Gift, None)?;
    cash_cases::deny(&mut app, cmd, "ineligible deposit")?;
    let spend = post_at(&mut app, b, 7500, cash::Movement::Withdraw, "2026-01-10")?;
    deny(&mut app, M::Reverse(s), "stale event or funding")?;
    let s = select(&mut app, asset, p)?;
    deny(&mut app, M::Reverse(s), "insufficient cash on 2026-01-10")?;
    erase(&mut app, spend)?;
    reverse(&mut app, asset, p)?;
    assert_eq!(totals(&mut app, asset, b)?, (40000, 0));
    let home = account(&mut app, Kind::Property, "Property", 48000)?;
    let mark = add(&mut app, home, Valuation, 0)?;
    assert_eq!(totals(&mut app, home, b)?, (0, 0));
    reverse(&mut app, home, mark)?;
    assert_eq!(totals(&mut app, home, b)?, (48000, 0));
    let snap = app.snapshot(&clock())?;
    assert_eq!(snap.detail(home)?.manual("2025-12-31")?.balance, Minor(0));
    assert_eq!(snap.detail(debt)?.members[0].opening, Some(Minor(100000)));
    Ok(())
}

#[test]
fn intermediate_deficits_overflow_and_unallocated() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = account(&mut app, Kind::Loan, "Loan", 5000)?;
    let b = bank(&mut app, "Bank", "USD", 10000)?;
    cash_cases::bucket(&mut app, b, cash_cases::create("Trip", 9500))?;
    let credit = add(&mut app, a, Borrow, 5000)?;
    let mut later = draft(&mut app, a, Payment, 9000)?;
    later.day = "2026-01-12".into();
    run(&mut app, M::Record(later))?;
    let mut mark = draft(&mut app, a, Valuation, 20000)?;
    mark.day = "2026-01-12".into();
    run(&mut app, M::Record(mark))?;
    let s = select(&mut app, a, credit)?;
    deny(&mut app, M::Reverse(s), "negative balance on 2026-01-12")?;
    let mut r = draft(&mut app, a, Payment, 1001)?;
    deny(
        &mut app,
        M::Record(r.clone()),
        "negative balance on 2026-01-12",
    )?;
    r.amount = Minor(501);
    r.day = "2026-01-03".into();
    r.funding = Some(endpoint(&mut app, b)?);
    deny(&mut app, M::Record(r), "bucket 0 short on 2026-01-05")?;
    let mut r = draft(&mut app, a, Payment, 5001)?;
    r.day = "2026-01-02".into();
    deny(&mut app, M::Record(r), "negative balance on 2026-01-02")?;
    let other = account(&mut app, Kind::OtherLiability, "Other", 1)?;
    app.db.execute(
        "UPDATE holding SET opening_amount=? WHERE account_id=?",
        params![i64::MAX, other],
    )?;
    let r = draft(&mut app, other, Borrow, 1)?;
    deny(&mut app, M::Record(r), "manual overflow")?;
    Ok(())
}

#[test]
fn owner_endpoint_and_input_guards() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = account(&mut app, Kind::CreditCard, "Card", 1000)?;
    let loan = account(&mut app, Kind::Loan, "Loan", 1000)?;
    let car = account(&mut app, Kind::Vehicle, "Car", 1000)?;
    let b = bank(&mut app, "Bank", "USD", 1000)?;
    let cad = bank(&mut app, "Foreign", "CAD", 1000)?;
    for (owner, k) in [
        (a, Borrow),
        (a, Repayment),
        (loan, Statement),
        (car, Payment),
        (car, Charge),
    ] {
        let r = draft(&mut app, owner, k, 1)?;
        deny(&mut app, M::Record(r), "invalid manual kind")?;
    }
    let base = draft(&mut app, a, Payment, 100)?;
    for n in [-1, 0, cash::LIMIT + 1] {
        deny(
            &mut app,
            M::Record(Record {
                amount: Minor(n),
                ..base.clone()
            }),
            "amount",
        )?;
    }
    assert!(Minor::major("0.001").is_err());
    for (d, why) in [
        ("2025-12-31", "before manual opening"),
        ("2026-02-01", "future date"),
        ("2026-01-32", "date"),
    ] {
        deny(
            &mut app,
            M::Record(Record {
                day: d.into(),
                ..base.clone()
            }),
            why,
        )?;
    }
    let mut bad = base.clone();
    bad.note = "😀".repeat(201);
    deny(&mut app, M::Record(bad), "note")?;
    let mut bad = base.clone();
    bad.owner.holding = endpoint(&mut app, b)?.holding.unwrap();
    deny(&mut app, M::Record(bad), "manual membership")?;
    let mut bad = draft(&mut app, loan, Payment, 1)?;
    bad.statement = Some(Id::new(1)?);
    deny(&mut app, M::Record(bad), "not a card payment")?;
    let mut bad = draft(&mut app, a, Charge, 1)?;
    bad.funding = Some(endpoint(&mut app, b)?);
    deny(&mut app, M::Record(bad), "unsupported funding")?;
    let mut bad = base.clone();
    bad.funding = Some(endpoint(&mut app, cad)?);
    deny(&mut app, M::Record(bad), "currency")?;
    let mut funded = base;
    let mut ep = endpoint(&mut app, b)?;
    funded.funding = Some(ep.clone());
    ep.holding = endpoint(&mut app, cad)?.holding;
    deny(
        &mut app,
        M::Record(Record {
            funding: Some(ep),
            ..funded.clone()
        }),
        "cash membership",
    )?;
    let snap = app.snapshot(&clock())?;
    assert!(Owner::new(snap.detail(b)?).is_err());
    send(&mut app, Command::Archive(snap.detail(b)?.version(), true))?;
    deny(&mut app, M::Record(funded.clone()), "stale")?;
    funded.funding.as_mut().unwrap().version = app.snapshot(&clock())?.detail(b)?.version();
    deny(&mut app, M::Record(funded), "closed")?;
    Ok(())
}

fn faults(app: &mut Local, req: &Request<M>, mid: &str) -> Result<()> {
    app.db.execute_batch(
        "INSERT INTO account_day(account_id,day,currency,balance,cash,invested)
        SELECT id,'2026-01-01','USD',50000,50000,0 FROM account WHERE name='Bank';
        INSERT INTO worth_day VALUES('2026-01-01',50000,0,50000,50000,0,0,0)",
    )?;
    for trigger in [mid, "INSERT ON main.intent"] {
        app.db.execute_batch(&format!(
            "CREATE TEMP TRIGGER stop BEFORE {trigger}
            BEGIN SELECT RAISE(ABORT,'injected'); END"
        ))?;
        refused(app, req, "injected")?;
        app.db.execute_batch("DROP TRIGGER temp.stop")?;
    }
    Ok(())
}

#[test]
fn funded_atomicity_replacement_and_lost_replies() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = account(&mut app, Kind::CreditCard, "Card", 10000)?;
    let b = bank(&mut app, "Bank", "USD", 50000)?;
    app.db.execute(
        "UPDATE account SET meta=json_set(meta,'$.checked','2026-01-02')",
        [],
    )?;
    let mut r = draft(&mut app, a, Payment, 5000)?;
    r.funding = Some(endpoint(&mut app, b)?);
    let req = intent(&app, M::Record(r))?;
    faults(&mut app,&req,"INSERT ON main.manual_event WHEN EXISTS(SELECT 1 FROM posting WHERE id=NEW.cash_posting_id)")?;
    let created = app.execute_manual(&req, &clock())?;
    let id = Id::parse(document::text(&created["id"])?)?;
    assert_eq!(
        number(
            &app.db,
            "SELECT (SELECT count(*) FROM worth_day)+(SELECT count(*) FROM account_day)"
        )?,
        0
    );
    let snap = app.snapshot(&clock())?;
    assert_eq!(snap.detail(a)?.checked, END);
    assert_eq!(snap.detail(b)?.checked, "2026-01-02");
    let s = select(&mut app, a, id)?;
    let leg = s.event.funding.as_ref().unwrap().posting;
    let direct = removal(&mut app, leg)?;
    blocked(&mut app, &direct, "hidden posting")?;
    let mut bad = s.clone();
    bad.event.funding.as_mut().unwrap().posting = snap.detail(b)?.members[0].postings[0].id;
    deny(&mut app, M::Reverse(bad), "stale event")?;
    let stale = intent(&app, M::Reverse(s))?;
    // The unrelated USD 77 deposit from the Python deletion blocker must survive.
    let other = post_at(
        &mut app,
        b,
        7700,
        cash::Movement::Deposit(cash::Inflow::Deposit, None),
        DAY,
    )?;
    refused(&mut app, &stale, "stale event")?;
    for owner in [a, b] {
        let v = app.snapshot(&clock())?.detail(owner)?.version();
        send(&mut app, Command::Archive(v, true))?;
    }
    let s = select(&mut app, a, id)?;
    let remove = intent(&app, M::Reverse(s))?;
    faults(
        &mut app,
        &remove,
        "DELETE ON main.posting WHEN NOT EXISTS(SELECT 1 FROM manual_event)",
    )?;
    let deleted = app.execute_manual(&remove, &clock())?;
    assert_eq!(number(&app.db, "SELECT count(*) FROM retired")?, 2);
    assert_eq!(
        app.db.query_one(
            "SELECT last_rev FROM retired WHERE kind='manual_event' AND id=?",
            [id],
            |r| r.get::<_, i64>(0)
        )?,
        3
    );
    assert_eq!(
        app.db.query_one(
            "SELECT last_rev FROM retired WHERE kind='transactions' AND id=?",
            [leg],
            |r| r.get::<_, i64>(0)
        )?,
        2
    );
    drop(app);
    let mut app = open_file(&dir, false)?;
    let after = image(&app)?;
    assert_eq!(created, app.execute_manual(&req, &clock())?);
    assert_eq!(deleted, app.execute_manual(&remove, &clock())?);
    assert_eq!(after, image(&app)?);
    let snap = app.snapshot(&clock())?;
    assert_eq!(snap.detail(a)?.meta["closed"], END);
    assert_eq!(snap.visible_postings().last().unwrap().2.id, other);
    assert_eq!(totals(&mut app, a, b)?, (10000, 57700));
    let mut conflict = req.clone();
    conflict.command = remove.command.clone();
    refused(&mut app, &conflict, "intent conflict")?;
    let mut fresh = remove.clone();
    fresh.key = Id::new(1)?;
    refused(&mut app, &fresh, "stale")?;
    app.db
        .execute("UPDATE ledger SET epoch=?", [Id::<Epoch>::new(2)?])?;
    refused(&mut app, &req, "epoch")?;
    Ok(())
}

#[test]
fn populated_v1_and_changed_link_evidence() -> Result<()> {
    let mut app = fixture()?;
    let before = image(&app)?;
    let b = app.snapshot(&clock())?;
    let a = &b.groups[2];
    let m = a.manual(END)?;
    let [bill, p] = m.entries else { unreachable!() };
    assert_eq!(m.remaining[&bill.id], Minor(0));
    assert_eq!(a.manual("2026-01-04")?.balance, Minor(50));
    assert_eq!(p.note, None);
    assert_eq!(p.statement, Some(bill.id));
    let original = Selection::new(&b, a.id, p.id)?;
    assert_eq!(before, image(&app)?);
    app.db.execute(
        "UPDATE manual_event SET statement_id=NULL WHERE id=?",
        [p.id],
    )?;
    deny(&mut app, M::Reverse(original.clone()), "stale event")?;
    app.db.execute(
        "UPDATE manual_event SET statement_id=? WHERE id=?",
        params![bill.id, p.id],
    )?;
    let cmd = intent(&app, M::Reverse(original))?;
    let leg = p.funding.as_ref().unwrap().posting;
    for change in ["cash=51", "day='2026-01-06'", "side='DEPOSIT'"] {
        app.db
            .execute(&format!("UPDATE posting SET {change} WHERE id=?"), [leg])?;
        let error = app.execute_manual(&cmd, &clock()).unwrap_err();
        assert_eq!(error.to_string(), "manual");
        app.db.execute(
            "UPDATE posting SET cash=50,day='2026-01-05',side='WITHDRAW' WHERE id=?",
            [leg],
        )?;
        assert_eq!(image(&app)?, before);
    }
    Ok(())
}

#[test]
fn funding_dates_metadata_and_identical_payments() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = account(&mut app, Kind::CreditCard, "Card", 0)?;
    let mut form = new(Kind::Brokerage, "Portfolio");
    form.opened = "2026-01-04".into();
    form.amount = Minor(20000);
    let b = Id::parse(document::text(
        &send(&mut app, Command::Create(form))?["id"],
    )?)?;
    let bill = add(&mut app, a, Statement, 10000)?;
    let mut pay = draft(&mut app, a, Payment, 5000)?;
    pay.funding = Some(endpoint(&mut app, b)?);
    pay.day = "2026-01-03".into();
    deny(&mut app, M::Record(pay.clone()), "before account opening")?;
    pay.day = DAY.into();
    pay.statement = Some(bill);
    let first = run(&mut app, M::Record(pay))?;
    let mut pay = draft(&mut app, a, Payment, 5000)?;
    pay.funding = Some(endpoint(&mut app, b)?);
    pay.statement = Some(bill);
    let second = run(&mut app, M::Record(pay))?;
    let s = select(&mut app, a, second)?;
    let first_leg = select(&mut app, a, first)?.event.funding.unwrap().posting;
    let mut wrong = s.clone();
    wrong.event.funding.as_mut().unwrap().posting = first_leg;
    deny(&mut app, M::Reverse(wrong), "stale event")?;
    let snap = app.snapshot(&clock())?;
    assert_eq!(snap.detail(a)?.manual(END)?.remaining[&bill], Minor(0));
    app.db.execute("UPDATE holding SET attrs=json_set(attrs,'$.metadata',json_object('ref',?)) WHERE account_id=?",params![second.to_string(),a])?;
    deny(&mut app, M::Reverse(s.clone()), "unresolved metadata")?;
    app.db.execute(
        "UPDATE holding SET attrs=json_remove(attrs,'$.metadata') WHERE account_id=?",
        [a],
    )?;
    run(&mut app, M::Reverse(s))?;
    let snap = app.snapshot(&clock())?;
    assert_eq!(snap.detail(a)?.manual(END)?.remaining[&bill], Minor(5000));
    assert_eq!(snap.detail(b)?.cash(END)?.entries[1].leg.id, first_leg);
    assert_eq!(totals(&mut app, a, b)?, (5000, 15000));
    Ok(())
}

#[test]
fn history_linked_payment_valuation_and_repayment() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let card = account(&mut app, Kind::CreditCard, "Card", 0)?;
    let mut owed = new(Kind::MoneyOwed, "Owed");
    owed.amount = Minor(40000);
    owed.include = true;
    let asset = Id::parse(document::text(
        &send(&mut app, Command::Create(owed))?["id"],
    )?)?;
    let cash = bank(&mut app, "Bank", "USD", 50000)?;
    let bill = add(&mut app, card, Statement, 12000)?;
    add(&mut app, card, Charge, 3000)?;
    add(&mut app, asset, Valuation, 25000)?;
    let mut repayment = draft(&mut app, asset, Repayment, 7500)?;
    repayment.funding = Some(endpoint(&mut app, cash)?);
    run(&mut app, M::Record(repayment))?;
    let mut payment = draft(&mut app, card, Payment, 4500)?;
    payment.statement = Some(bill);
    payment.funding = Some(endpoint(&mut app, cash)?);
    let id = run(&mut app, M::Record(payment))?;
    let history = check_history(&mut app, "2026-01-04", "2026-01-07")?;
    let rows = history.complete().unwrap();
    assert_eq!(rows[0].usd.assets, PerformanceDecimal::from(900));
    let t = &rows[1].usd;
    assert_eq!(t.available_cash, PerformanceDecimal::from(530));
    assert_eq!(t.liabilities, PerformanceDecimal::from(105));
    assert_eq!(t.net_worth, PerformanceDecimal::from(600));
    assert_eq!(
        check_history(&mut app, "2026-01-06", "2026-01-07")?.prefix(),
        &rows[2..]
    );
    reverse(&mut app, card, id)?;
    let after = check_history(&mut app, "2026-01-05", "2026-01-06")?;
    let t = &after.complete().unwrap()[0].usd;
    assert_eq!(t.available_cash, PerformanceDecimal::from(575));
    assert_eq!(t.liabilities, PerformanceDecimal::from(150));
    assert_eq!(t.net_worth, PerformanceDecimal::from(600));
    Ok(())
}

#[test]
fn manual_cache_record_link_and_reversal() -> Result<()> {
    use valuation::cache::{Mode::Due, Refresh};
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let card = account(&mut app, Kind::CreditCard, "Card", 0)?;
    let cash = bank(&mut app, "Bank", "USD", 50000)?;
    let s = add(&mut app, card, Statement, 10000)?;
    app.refresh_history(&clock(), Due)?;
    let before = app.cached_history(&clock())?;
    let mut r = draft(&mut app, card, Payment, 5000)?;
    r.day = "2026-01-10".into();
    r.funding = Some(endpoint(&mut app, cash)?);
    let p = run(&mut app, M::Record(r))?;
    assert_eq!(
        app.cached_history(&clock())?.state.dirty_from,
        Some(day("2026-01-10")?)
    );
    assert!(matches!(
        app.refresh_history(&clock(), Due)?,
        Refresh::Published { days: 21, .. }
    ));
    let after = app.cached_history(&clock())?;
    assert_eq!(after.rows.worth[&day("2026-01-10")?].liabilities, 5000);
    let selection = select(&mut app, card, p)?;
    run(&mut app, M::Link(selection, Some(s)))?;
    assert_eq!(app.cached_history(&clock())?, after);
    reverse(&mut app, card, p)?;
    assert_eq!(
        app.cached_history(&clock())?.state.dirty_from,
        Some(day("2026-01-10")?)
    );
    app.refresh_history(&clock(), Due)?;
    drop(app);
    assert_eq!(
        open_file(&dir, false)?.cached_history(&clock())?.rows,
        before.rows
    );
    Ok(())
}
