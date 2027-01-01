//! Integration with a real, verified, disposable Rust v1 file.
use super::*;
use cash::{
    Bucket, CashCommand as C, Endpoint, Inflow, Movement as M, Selection, Style, Transaction,
};
const END: &str = "2026-01-31";
const DATE: &str = "2026-01-05";
type A = Id<Account>;

pub(super) fn bank(app: &mut Local, name: &str, currency: &str, n: i64) -> Result<A> {
    let mut a = new(Kind::Checking, name);
    a.currency = currency.into();
    a.amount = Minor(n);
    Id::parse(document::text(&send(app, Command::Create(a))?["id"])?)
}
pub(super) fn endpoint(app: &mut Local, id: A) -> Result<Endpoint> {
    Endpoint::existing(app.snapshot(&clock())?.detail(id)?)
}
fn tx(app: &mut Local, id: A, amount: i64, movement: M) -> Result<Transaction> {
    Ok(Transaction {
        from: endpoint(app, id)?,
        movement,
        amount: Minor(amount),
        day: DATE.into(),
        parts: vec![],
        note: String::new(),
    })
}
fn deposit() -> M {
    M::Deposit(Inflow::Deposit, None)
}
fn transfer(app: &mut Local, a: A, b: A, n: i64, credit: Option<i64>) -> Result<Transaction> {
    let to = endpoint(app, b)?;
    tx(
        app,
        a,
        n,
        M::Transfer {
            to,
            received: credit.map(Minor),
            parts: vec![],
        },
    )
}
fn intent(app: &Local, cmd: C) -> Result<Request<C>> {
    Request::fresh(writer::scope(&app.db)?, cmd, &clock())
}
fn run(app: &mut Local, cmd: C) -> Result<Value> {
    app.execute_cash(&intent(app, cmd)?, &clock())
}
fn refused(app: &mut Local, r: &Request<C>, reason: &str) -> Result<()> {
    let before = image(app)?;
    assert_eq!(before.len(), 20);
    let error = app.execute_cash(r, &clock()).unwrap_err().to_string();
    assert!(error.contains(reason), "{error}, expected {reason}");
    assert_eq!(image(app)?, before);
    Ok(())
}
pub(super) fn deny(app: &mut Local, cmd: C, reason: &str) -> Result<()> {
    refused(app, &intent(app, cmd)?, reason)
}
pub(super) fn post_at(app: &mut Local, id: A, n: i64, m: M, date: &str) -> Result<Id<Posting>> {
    let mut t = tx(app, id, n, m)?;
    t.day = date.into();
    Id::parse(document::text(&run(app, C::Post(t))?["id"])?)
}
fn balance(app: &mut Local, id: A) -> Result<i64> {
    Ok(app.snapshot(&clock())?.detail(id)?.cash(END)?.balance.0)
}
pub(super) fn classify(
    app: &mut Local,
    id: A,
    postings: Vec<Id<Posting>>,
    kind: Inflow,
    source: Option<&str>,
) -> Result<C> {
    Ok(C::Classify {
        selection: vec![Selection::new(
            app.snapshot(&clock())?.detail(id)?,
            postings,
        )?],
        kind,
        source: source.map(String::from),
    })
}
fn style(name: &str) -> Style {
    Style {
        name: name.into(),
        icon: "car".into(),
        color: "#abc123".into(),
    }
}
pub(super) fn create(name: &str, amount: i64) -> Bucket {
    Bucket::Create {
        style: style(name),
        day: DATE.into(),
        amount: Minor(amount),
    }
}
pub(super) fn bucket(app: &mut Local, id: A, action: Bucket) -> Result<()> {
    let e = endpoint(app, id)?;
    run(app, C::Bucket(e, action))?;
    Ok(())
}

#[test]
fn valuation_backdating_and_day_end() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Cash", "USD", 10000)?;
    post_at(&mut app, a, 9000, M::Withdraw, "2026-01-10")?;
    post_at(&mut app, a, 20000, deposit(), "2026-01-15")?;
    let t = tx(&mut app, a, 1001, M::Withdraw)?;
    deny(&mut app, C::Post(t), "2026-01-10")?;
    post_at(&mut app, a, 9500, M::Valuation, DATE)?;
    assert_eq!(balance(&mut app, a)?, 20500);
    let t = tx(&mut app, a, 9500, M::Valuation)?;
    deny(&mut app, C::Post(t), "Confirm")?;
    let e = endpoint(&mut app, a)?;
    send(&mut app, Command::Confirm(e.version))?;
    assert_eq!(number(&app.db, "SELECT count(*) FROM posting")?, 4);
    // First withdrawal on Jan 10 temporarily overdraws the revised opening.
    post_at(&mut app, a, 9000, deposit(), "2026-01-10")?;
    post_at(&mut app, a, 0, M::Valuation, DATE)?;
    let book = app.snapshot(&clock())?;
    let s = book.detail(a)?.cash(END)?;
    assert_eq!(s.balance, Minor(20000));
    assert_eq!(
        s.entries.iter().map(|p| p.signed.0).collect::<Vec<_>>(),
        [10000, -500, -9500, -9000, 9000, 20000]
    );
    post_at(&mut app, a, 100, M::Valuation, DATE)?;
    assert_eq!(balance(&mut app, a)?, 20100);
    drop(app);
    assert_eq!(balance(&mut open_file(&dir, false)?, a)?, 20100);
    Ok(())
}

#[test]
fn money_clock_and_opening_boundaries() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Cash", "JPY", 0)?;
    assert!(Minor::major("0.001").is_err());
    assert!(Minor::wire("9223372036854775808", false).is_err());
    for n in [0, -1, i64::MIN, i64::MAX, 100_000_000_000_001] {
        for m in [deposit(), M::Withdraw] {
            let t = tx(&mut app, a, n, m)?;
            deny(&mut app, C::Post(t), "amount")?;
        }
    }
    for (date, reason) in [
        ("2026-02-29", "day"),
        ("2026-1-01", "day"),
        ("2026-02-01", "future"),
        ("2025-12-31", "before"),
    ] {
        let mut t = tx(&mut app, a, 1, deposit())?;
        t.day = date.into();
        deny(&mut app, C::Post(t), reason)?;
    }
    let mut t = tx(&mut app, a, 1, deposit())?;
    t.day = "2026-02-01".into();
    let before = image(&app)?;
    let r = intent(&app, C::Post(t))?;
    let late = FixedClock("2026-02-01T03:00:00Z".parse()?);
    assert!(app
        .execute_cash(&r, &late)
        .unwrap_err()
        .to_string()
        .contains("future"));
    assert_eq!(image(&app)?, before);
    post_at(&mut app, a, 1, deposit(), DATE)?;
    post_at(&mut app, a, 100_000_000_000_000, deposit(), DATE)?;
    assert_eq!(number(&app.db, "SELECT count(*) FROM posting")?, 2);
    assert_eq!(balance(&mut app, a)?, 100_000_000_000_001);
    app.db.execute(
        "UPDATE posting SET cash=? WHERE cash=1",
        [i64::MAX - 100_000_000_000_000],
    )?;
    let t = tx(&mut app, a, 1, deposit())?;
    deny(&mut app, C::Post(t), "overflow")?;
    Ok(())
}

#[test]
fn imported_openings_and_lost_reply() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 0)?;
    let b = bank(&mut app, "Travel", "CAD", 0)?;
    app.db.execute("UPDATE holding SET opening_amount=CASE WHEN currency='USD' THEN 50000 ELSE 1000 END,opened='2026-01-02'",[])?;
    let t = transfer(&mut app, a, b, 2500, Some(5000))?;
    let r = intent(&app, C::Post(t))?;
    let ack = app.execute_cash(&r, &clock())?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    let before = image(&app)?;
    assert_eq!(ack, app.execute_cash(&r, &clock())?);
    assert_eq!(image(&app)?, before);
    let book = app.snapshot(&clock())?;
    assert_eq!(book.visible_postings().len(), 3);
    let usd = book.detail(a)?.cash(END)?;
    let cad = book.detail(b)?.cash(END)?;
    assert_eq!((usd.balance.0, cad.balance.0), (47500, 6000));
    let out = usd.entries[1].leg;
    let incoming = cad.entries[1].leg;
    assert_eq!(out.sequence + 1, incoming.sequence);
    assert_eq!(out.pair, incoming.pair);
    assert_ne!(out.id, incoming.id);
    assert_eq!(out.pair.unwrap().0.get_version_num(), 7);
    assert_eq!(out.other.as_ref().unwrap().account, b);
    assert_eq!(out.other.as_ref().unwrap().cash, Some(Minor(5000)));
    assert_eq!(out.other.as_ref().unwrap().currency, "CAD");
    assert_eq!(usd.entries[0].leg.day, "2026-01-02");
    assert!(out.visible && !incoming.visible && !cad.entries[1].can_classify);
    reject(
        &mut app,
        Command::Delete(book.detail(b)?.version()),
        "external pair",
    )?;
    let mut conflict = r.clone();
    if let C::Post(t) = &mut conflict.command {
        t.note = "changed".into();
    }
    refused(&mut app, &conflict, "intent conflict")?;
    let mut epoch = r.clone();
    epoch.scope.epoch = Id::new(87)?;
    refused(&mut app, &epoch, "epoch")?;
    let t = transfer(&mut app, a, b, 2500, Some(5000))?;
    run(&mut app, C::Post(t))?;
    assert_eq!(balance(&mut app, a)?, 45000);
    assert_eq!(balance(&mut app, b)?, 11000);
    assert_eq!(number(&app.db, "SELECT count(*) FROM posting")?, 6);
    assert_eq!(
        number(&app.db, "SELECT count(opening_amount) FROM holding")?,
        0
    );
    assert_eq!(ack, app.execute_cash(&r, &clock())?);
    Ok(())
}

#[test]
fn transfer_guards_and_versions() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 50000)?;
    let b = bank(&mut app, "Travel", "CAD", 1000)?;
    let c = bank(&mut app, "Local", "USD", 0)?;
    for (to, credit, reason) in [
        (b, None, "received"),
        (b, Some(0), "received"),
        (b, Some(-1), "received"),
        (b, Some(i64::MAX), "received"),
        (a, None, "same account"),
        (c, Some(12), "received"),
    ] {
        let t = transfer(&mut app, a, to, 12, credit)?;
        deny(&mut app, C::Post(t), reason)?;
    }
    let base = transfer(&mut app, a, b, 2500, Some(5000))?;
    for dest in [true, false] {
        for i in 0..5 {
            let mut t = base.clone();
            let M::Transfer { to, .. } = &mut t.movement else {
                unreachable!()
            };
            let ep = if dest { to } else { &mut t.from };
            match i {
                0 => ep.version.revision = "0".into(),
                1 => ep.version.members[0].revision = "0".into(),
                2 => ep.version.members[0].postings[0].1 = "0".into(),
                3 => ep.holding = endpoint(&mut app, c)?.holding,
                _ => ep.currency = "EUR".into(),
            }
            deny(
                &mut app,
                C::Post(t),
                if i < 3 { "stale" } else { "membership" },
            )?;
        }
    }
    post_at(&mut app, b, 1, deposit(), DATE)?;
    deny(&mut app, C::Post(base), "stale")?;
    assert_eq!(balance(&mut app, a)?, 50000);
    app.db.execute(
        "UPDATE holding SET opened='2026-01-07' WHERE account_id=?",
        [c],
    )?;
    let t = transfer(&mut app, a, c, 1, None)?;
    deny(&mut app, C::Post(t), "before cash")?;
    for id in [b, a] {
        let v = endpoint(&mut app, id)?.version;
        send(&mut app, Command::Archive(v, true))?;
        let mut t = transfer(&mut app, c, c, 1, None)?;
        let mut closed = t.from.clone();
        closed.version = app.snapshot(&clock())?.detail(id)?.version();
        if id == b {
            t.movement = M::Transfer {
                to: closed,
                received: Some(Minor(2)),
                parts: vec![],
            }
        } else {
            t.from = closed
        }
        t.day = END.into();
        deny(&mut app, C::Post(t), "closed")?;
    }
    Ok(())
}

#[test]
fn account_scope_and_portfolio_creation() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, true)?;
    let book = app.snapshot(&clock())?;
    let fund = &book.groups[0];
    let a = book.groups[1].id;
    let missing = Endpoint {
        version: fund.version(),
        holding: None,
        currency: "USD".into(),
    };
    let mut t = tx(&mut app, a, 100, M::Withdraw)?;
    t.from = missing.clone();
    deny(&mut app, C::Post(t.clone()), "insufficient cash")?;
    t.movement = M::Valuation;
    deny(&mut app, C::Post(t.clone()), "missing")?;
    t.movement = deposit();
    t.parts = vec![(0, Minor(100))];
    deny(&mut app, C::Post(t.clone()), "portfolio")?;
    t.parts.clear();
    run(&mut app, C::Post(t.clone()))?;
    assert_eq!(balance(&mut app, fund.id)?, 100);
    deny(&mut app, C::Post(t), "stale")?;
    let e = endpoint(&mut app, fund.id)?;
    deny(&mut app, C::Bucket(e, create("Fund", 0)), "standalone")?;
    let mut t = tx(&mut app, fund.id, 1, M::Withdraw)?;
    t.from.holding = Some(fund.members[0].id);
    deny(&mut app, C::Post(t), "membership")?;
    let t = tx(&mut app, fund.id, 1, M::Withdraw)?;
    let r = intent(&app, C::Post(t))?;
    app.db.execute(
        "INSERT INTO holding(id,account_id,position,category,is_liability,currency,opening_amount)
         VALUES(randomblob(16),?,80,'CASH_SAVINGS',0,'USD',0)",
        [fund.id],
    )?;
    // An ambiguous imported group fails structural checks before it can be
    // snapshotted. Compare raw digests without bypassing the writer check.
    let hist = History::shipped()?;
    let digest = |app: &Local| -> Result<Vec<_>> {
        hist.reads
            .iter()
            .map(|q| catalog::digest(&app.db, q))
            .collect()
    };
    let before = digest(&app)?;
    assert_eq!(before.len(), 20);
    assert!(app
        .execute_cash(&r, &clock())
        .unwrap_err()
        .to_string()
        .contains("single or currency"));
    assert_eq!(digest(&app)?, before);
    Ok(())
}

#[test]
fn unknown_and_inconsistent_opening() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Imported", "USD", 0)?;
    let t = tx(&mut app, a, 200, M::Withdraw)?;
    app.db.execute_batch(
        "UPDATE holding SET opening_amount=300,opened=NULL; UPDATE account SET meta='{}'",
    )?;
    deny(&mut app, C::Post(t.clone()), "unknown cash opening")?;
    app.db.execute_batch("UPDATE account SET meta='{\"start\":\"2026-01-02\"}'; UPDATE holding SET opened='2026-01-01'")?;
    deny(&mut app, C::Post(t.clone()), "before account")?;
    app.db.execute("UPDATE holding SET opened=NULL", [])?;
    run(&mut app, C::Post(t))?;
    let book = app.snapshot(&clock())?;
    let s = book.detail(a)?.cash(END)?;
    assert_eq!(s.balance, Minor(100));
    assert_eq!(s.entries[0].leg.day, "2026-01-02");
    Ok(())
}

#[test]
fn bucket_history_splits_and_guards() -> Result<()> {
    use Bucket::*;
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 10000)?;
    bucket(&mut app, a, create("Bills", 8000))?;
    let e = endpoint(&mut app, a)?;
    for (action, reason) in [
        (create("UNALLOCATED", 0), "unique"),
        (create(" bills ", 0), "unique"),
        (create("Bad", -1), "amount"),
        (Delete(0), "unavailable"),
        (
            Create {
                style: Style {
                    icon: "book".into(),
                    ..style("Test")
                },
                day: DATE.into(),
                amount: Minor(0),
            },
            "icon",
        ),
        (
            Create {
                style: Style {
                    color: "#f".into(),
                    ..style("Test")
                },
                day: DATE.into(),
                amount: Minor(0),
            },
            "color",
        ),
        (
            Move {
                from: 0,
                to: 1,
                amount: Minor(2001),
                day: DATE.into(),
            },
            "bucket 0",
        ),
        (
            Move {
                from: 1,
                to: 1,
                amount: Minor(1),
                day: DATE.into(),
            },
            "invalid",
        ),
        (
            Move {
                from: 1,
                to: 0,
                amount: Minor(1),
                day: "2026-01-04".into(),
            },
            "bucket day",
        ),
    ] {
        deny(&mut app, C::Bucket(e.clone(), action), reason)?;
    }
    let mut t = tx(&mut app, a, 2001, M::Withdraw)?;
    t.day = "2026-01-04".into();
    deny(&mut app, C::Post(t), "bucket 0")?;
    let mut t = tx(&mut app, a, 100, deposit())?;
    for (parts, reason) in [
        (vec![(1, Minor(99))], "split amount"),
        (vec![(1, Minor(50)), (1, Minor(50))], "split"),
        (vec![(0, Minor(-1)), (1, Minor(101))], "split"),
        (vec![(2, Minor(100))], "bucket scope"),
        (vec![(1, Minor(0)), (0, Minor(100))], "split"),
    ] {
        t.parts = parts;
        deny(&mut app, C::Post(t.clone()), reason)?;
    }
    t.parts = vec![(1, Minor(100))];
    t.movement = M::Deposit(Inflow::Interest, None);
    deny(&mut app, C::Post(t), "invalid allocation")?;
    bucket(&mut app, a, create("Save", 0))?;
    bucket(
        &mut app,
        a,
        Edit {
            key: 2,
            style: style("Trip"),
            position: 0,
        },
    )?;
    bucket(
        &mut app,
        a,
        Move {
            from: 1,
            to: 2,
            day: DATE.into(),
            amount: Minor(2000),
        },
    )?;
    let book = app.snapshot(&clock())?;
    let group = book.detail(a)?;
    assert_eq!(group.meta["buckets"]["items"][0]["name"], "Trip");
    assert_eq!(group.cash(END)?.balance, Minor(10000));
    assert_eq!(book.visible_postings().len(), 1);
    bucket(&mut app, a, Archive(2))?;
    let book = app.snapshot(&clock())?;
    assert_eq!(book.detail(a)?.cash(END)?.buckets[&0], Minor(4000));
    assert_eq!(book.detail(a)?.cash(DATE)?.buckets[&2], Minor(2000));
    let mut t = tx(&mut app, a, 1, deposit())?;
    t.parts = vec![(2, Minor(1))];
    deny(&mut app, C::Post(t), "archived")?;
    bucket(&mut app, a, create("trip", 0))?;
    let e = endpoint(&mut app, a)?;
    deny(&mut app, C::Bucket(e, Restore(2)), "unique")?;
    bucket(&mut app, a, Delete(3))?;
    bucket(&mut app, a, Restore(2))?;
    bucket(&mut app, a, Delete(1))?;
    bucket(&mut app, a, create("New", 0))?;
    drop(app);
    let book = open_file(&dir, false)?.snapshot(&clock())?;
    let data = &book.detail(a)?.meta["buckets"];
    assert_eq!(data["items"][1]["key"], 4);
    assert_eq!(data["moves"].as_array().unwrap().len(), 2);
    assert_eq!(data["moves"][0]["from"], 0);
    assert_eq!(book.detail(a)?.cash(END)?.balance, Minor(10000));
    Ok(())
}

#[test]
fn reclassify_and_preserve_history() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, true)?;
    // Seeded payment and trade together use 1051 of the 2000 cents.
    // Allocate 900 to Books so the initial Unallocated balance is valid.
    app.db.execute_batch(r#"UPDATE posting SET annotation='{"type":"Paycheck","note":"keep","source":"Test Job","parts":[[1,"900"],[0,"1100"]]}' WHERE seq=7;"#)?;
    let book = app.snapshot(&clock())?;
    let a = book.groups[1].id;
    let s = book.detail(a)?.cash(END)?;
    assert_eq!((s.balance.0, s.buckets[&0].0), (949, 49));
    assert_eq!(s.entries.iter().filter(|e| e.leg.visible).count(), 1);
    let p = s.entries[0].leg.id;
    let ep = endpoint(&mut app, a)?;
    deny(&mut app, C::Bucket(ep, Bucket::Delete(1)), "goal")?;
    for (bad, reason) in [
        (s.entries[1].leg.id, "ineligible"),
        (s.entries[2].leg.id, "ineligible"),
        (p, "duplicate"),
        (Id::new(40)?, "missing"),
    ] {
        let cmd = classify(&mut app, a, vec![p, bad], Inflow::Gift, None)?;
        deny(&mut app, cmd, reason)?;
    }
    let preserved = |app: &Local| -> Result<Vec<_>> {
        [
            "account_day",
            "worth_day",
            "worker",
            "occurrence",
            "task",
            "budget",
            "settings",
            "goal",
            "graph",
            "alert",
            "instrument",
            "fx",
            "bar",
            "manual_event",
            "retired",
        ]
        .iter()
        .map(|t| catalog::digest(&app.db, &format!("SELECT * FROM {t}")))
        .collect()
    };
    let before = preserved(&app)?;
    let cmd = classify(&mut app, a, vec![p], Inflow::Rental, None)?;
    run(&mut app, cmd.clone())?;
    deny(&mut app, cmd, "stale")?;
    assert_eq!(
        number(&app.db, "SELECT count(income_token) FROM posting")?,
        1
    );
    let cmd = classify(&mut app, a, vec![p], Inflow::Interest, None)?;
    run(&mut app, cmd)?;
    assert_eq!(
        number(&app.db, "SELECT count(income_token) FROM posting")?,
        0
    );
    assert_eq!(number(&app.db, "SELECT count(*) FROM account_day")?, 1);
    assert_eq!(number(&app.db, "SELECT count(*) FROM worth_day")?, 1);
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(preserved(&app)?, before);
    let book = app.snapshot(&clock())?;
    let s = book.detail(a)?.cash(END)?;
    assert_eq!(s.buckets[&0].0, 949);
    assert_eq!(
        s.entries[0].leg.annotation,
        Some(json!({"type":"Interest","note":"keep"}))
    );
    Ok(())
}

#[test]
fn batch_sources_and_rollback() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 0)?;
    let b = bank(&mut app, "Savings", "USD", 0)?;
    for kind in [
        Inflow::Paycheck,
        Inflow::Freelance,
        Inflow::Rental,
        Inflow::Business,
    ] {
        let t = tx(&mut app, a, 10, M::Deposit(kind, Some("  ".into())))?;
        deny(&mut app, C::Post(t), "source")?;
    }
    let p = post_at(
        &mut app,
        a,
        500,
        M::Deposit(Inflow::Paycheck, Some("  Test   Job ".into())),
        DATE,
    )?;
    let q = post_at(&mut app, b, 100, deposit(), DATE)?;
    let mut cmd = classify(&mut app, a, vec![p], Inflow::Business, None)?;
    let e = endpoint(&mut app, b)?;
    if let C::Classify { selection, .. } = &mut cmd {
        selection.push(Selection {
            endpoint: e,
            postings: vec![q],
        });
    }
    deny(&mut app, cmd.clone(), "source")?;
    if let C::Classify { source, .. } = &mut cmd {
        *source = Some("test job".into());
    }
    run(&mut app, cmd)?;
    let book = app.snapshot(&clock())?;
    for id in [a, b] {
        let s = book.detail(id)?.cash(END)?;
        assert_eq!(s.entries[0].source, "Test Job");
        assert_eq!(s.entries[0].label, "Business income");
    }
    for (kind, source, want) in [
        (Inflow::Freelance, None, "Test Job"),
        (Inflow::Gift, Some(""), ""),
        (Inflow::Other, None, ""),
    ] {
        let c = classify(&mut app, b, vec![q], kind, source)?;
        run(&mut app, c)?;
        assert_eq!(
            app.snapshot(&clock())?.detail(b)?.cash(END)?.entries[0].source,
            want
        );
    }
    bucket(&mut app, a, create("Books", 0))?;
    let mut t = tx(&mut app, a, 200, deposit())?;
    t.parts = vec![(1, Minor(200))];
    let p = Id::parse(document::text(&run(&mut app, C::Post(t))?["id"])?)?;
    bucket(&mut app, a, Bucket::Archive(1))?;
    let c = classify(&mut app, a, vec![p], Inflow::Dividend, None)?;
    deny(&mut app, c, "bucket 1")?;
    Ok(())
}

#[test]
fn transfer_faults_contention_and_split_deletion() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 50000)?;
    let b = bank(&mut app, "Travel", "CAD", 1000)?;
    bucket(&mut app, a, create("Trip", 10000))?;
    bucket(&mut app, b, create("Trip", 500))?;
    let mut t = transfer(&mut app, a, b, 2500, Some(5000))?;
    t.parts = vec![(1, Minor(-2000)), (0, Minor(-500))];
    t.note = "travel".into();
    for (invalid, reason) in [
        (vec![(0, Minor(2500))], "split amount"),
        (vec![(2, Minor(5000))], "bucket scope"),
        (vec![(0, Minor(100)), (0, Minor(4900))], "split"),
    ] {
        if let M::Transfer { parts, .. } = &mut t.movement {
            *parts = invalid;
        }
        deny(&mut app, C::Post(t.clone()), reason)?;
    }
    if let M::Transfer { parts, .. } = &mut t.movement {
        *parts = vec![(0, Minor(1500)), (1, Minor(3500))];
    }
    let r = intent(&app, C::Post(t))?;
    app.db.execute_batch("INSERT INTO account_day(account_id,day,currency,balance,cash,invested) SELECT id,'2026-01-01','USD',50000,50000,0 FROM account WHERE name='Bank';
        INSERT INTO worth_day(day,assets,liabilities,net,cash,invested,equities,crypto) VALUES('2026-01-01',50000,0,50000,50000,0,0,0);")?;
    let mut other = open_file(&dir, false)?;
    let lock = other
        .db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    refused(&mut app, &r, "locked")?;
    lock.rollback()?;
    drop(other);
    for trigger in ["INSERT ON main.posting WHEN NEW.side='DEPOSIT' AND EXISTS(SELECT 1 FROM posting WHERE pair_id=NEW.pair_id AND side='WITHDRAW')","INSERT ON main.intent"]{
        app.db.execute_batch(&format!("CREATE TEMP TRIGGER stop BEFORE {trigger} BEGIN SELECT RAISE(ABORT,'injected'); END;"))?;
        refused(&mut app,&r,"injected")?;
        app.db.execute_batch("DROP TRIGGER temp.stop")?;
    }
    let ack = app.execute_cash(&r, &clock())?;
    let t = app.snapshot(&clock())?;
    let s = t.detail(b)?.cash(END)?;
    assert_eq!(s.buckets[&1].0, 4000);
    assert!(!s.entries[1].can_classify);
    assert_eq!(s.entries[1].note, "");
    let q = s.entries[1].leg.id;
    let cmd = classify(&mut app, b, vec![q], Inflow::Gift, None)?;
    deny(&mut app, cmd, "ineligible")?;
    let mut d = tx(&mut app, b, 100, deposit())?;
    d.parts = vec![(1, Minor(100))];
    run(&mut app, C::Post(d))?;
    bucket(&mut app, b, Bucket::Archive(1))?;
    let e = endpoint(&mut app, b)?;
    app.db.execute_batch("CREATE TEMP TRIGGER stop BEFORE UPDATE ON main.posting WHEN NEW.pair_id IS NULL BEGIN SELECT RAISE(ABORT,'second edit'); END;")?;
    deny(&mut app, C::Bucket(e, Bucket::Delete(1)), "second edit")?;
    app.db.execute_batch("DROP TRIGGER temp.stop")?;
    bucket(&mut app, b, Bucket::Delete(1))?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(app.execute_cash(&r, &clock())?, ack);
    let t = app.snapshot(&clock())?;
    let s = t.detail(b)?.cash(END)?;
    assert_eq!(s.entries[1].parts, [(0, Minor(5000))]);
    assert_eq!(s.entries[2].parts, [(0, Minor(100))]);
    assert_eq!(s.entries[1].leg.rev, 2);
    assert_eq!(s.entries[2].leg.rev, 2);
    assert_eq!(s.buckets[&0].0, 6100);
    let out = t.detail(a)?.cash(END)?;
    assert_eq!(out.entries[1].note, "travel");
    assert_eq!(
        out.entries[1].leg.other.as_ref().unwrap().parts,
        [(0, Minor(5000))]
    );
    assert_eq!(out.buckets[&1].0, 8000);
    Ok(())
}

#[test]
fn reference_cash() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 50000)?;
    let b = bank(&mut app, "Travel", "CAD", 1000)?;
    let c = bank(&mut app, "Other", "USD", 0)?;
    bucket(&mut app, a, create("Trip", 10000))?;
    bucket(&mut app, b, create("Trip", 0))?;
    let mut t = transfer(&mut app, a, b, 2500, Some(5000))?;
    t.day = "2026-01-07".into();
    t.note = "trip".into();
    t.parts = vec![(1, Minor(-2000)), (0, Minor(-500))];
    if let M::Transfer { parts, .. } = &mut t.movement {
        *parts = vec![(1, Minor(3500)), (0, Minor(1500))];
    }
    run(&mut app, C::Post(t))?;
    let mut t = transfer(&mut app, a, c, 4000, None)?;
    t.day = "2026-01-08".into();
    run(&mut app, C::Post(t))?;
    let mut t = tx(&mut app, a, 700, deposit())?;
    t.parts = vec![(0, Minor(100)), (1, Minor(600))];
    run(&mut app, C::Post(t))?;
    post_at(&mut app, a, 1200, M::Withdraw, "2026-01-09")?;
    post_at(&mut app, a, 49000, M::Valuation, "2026-01-06")?;
    let mut t = tx(&mut app, a, 8700, M::Withdraw)?;
    t.parts = vec![(1, Minor(-8700))];
    t.day = "2026-01-10".into();
    deny(&mut app, C::Post(t), "bucket 1 short on 2026-01-10")?;
    drop(app);
    let book = open_file(&dir, false)?.snapshot(&clock())?;
    let mut balances = vec![];
    let mut events = vec![];
    let mut legs = vec![];
    for (i, g) in book.groups.iter().enumerate() {
        let s = g.cash(END)?;
        balances.push(json!([s.currency, s.balance, s.buckets]));
        for e in s.entries {
            let p = e.leg;
            legs.push((&p.day, p.sequence, json!([i, p.day, e.signed, p.visible])));
            if !p.visible {
                continue;
            }
            let mut event = json!({"id":i,"date":p.day,"type":e.label,"amount":p.cash,"note":e.note,"source":e.source,"canClassify":e.can_classify});
            if !e.parts.is_empty() {
                event["parts"] = json!(e.parts)
            }
            if let Some(other) = &p.other {
                event["other"] = json!(book
                    .groups
                    .iter()
                    .position(|g| g.id == other.account)
                    .context("other")?);
                event["received"] = json!(other.cash);
                if !other.parts.is_empty() {
                    event["otherParts"] = json!(other.parts)
                }
            }
            events.push((p.sequence, event));
        }
    }
    legs.sort_by_key(|(date, seq, _)| (*date, *seq));
    events.sort_by_key(|(seq, _)| *seq);
    println!(
        "CASH {}",
        json!({"balances":balances,"legs":legs.into_iter().map(|(_,_,v)|v).collect::<Vec<_>>(),"events":events.into_iter().map(|(_,v)|v).collect::<Vec<_>>(),"shortfall":true})
    );
    Ok(())
}

#[test]
fn archived_residual_and_receipt_namespace() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 5000)?;
    bucket(&mut app, a, create("Trip", 1000))?;
    let mut t = tx(&mut app, a, 500, M::Withdraw)?;
    t.parts = vec![(1, Minor(-500))];
    let r = intent(&app, C::Post(t))?;
    let v = endpoint(&mut app, a)?.version;
    let other = Request {
        scope: r.scope,
        key: r.key,
        command: Command::Confirm(v),
    };
    app.execute(&other, &clock())?;
    refused(&mut app, &r, "intent conflict")?;
    bucket(&mut app, a, Bucket::Archive(1))?;
    // A structurally valid historical sweep can still leave a residual.
    app.db.execute(
        "UPDATE account SET meta=json_set(meta,'$.buckets.moves[1].amount','900')",
        [],
    )?;
    let t = tx(&mut app, a, 1, deposit())?;
    deny(&mut app, C::Post(t), "archived balance")?;
    Ok(())
}

#[test]
fn incoming_transfer_preserves_review_and_missing_annotation() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "From", "USD", 100)?;
    let b = bank(&mut app, "To", "USD", 0)?;
    app.db.execute(
        "UPDATE account SET meta=json_remove(meta,'$.checked') WHERE id=?",
        [b],
    )?;
    app.db.execute(
        "UPDATE holding SET updated_at=1767312000000000 WHERE account_id=?",
        [b],
    )?;
    let before = app.snapshot(&clock())?;
    let t = transfer(&mut app, a, b, 10, None)?;
    run(&mut app, C::Post(t))?;
    let book = app.snapshot(&clock())?;
    let dest = book.detail(b)?;
    assert_eq!(dest.checked, before.detail(b)?.checked);
    assert_eq!(dest.meta, before.detail(b)?.meta);
    let s = dest.cash(END)?;
    assert_eq!(s.entries[0].leg.annotation, None);
    assert_eq!(s.entries[0].signed, Minor(10));
    assert_eq!(s.entries.len(), 1);
    Ok(())
}

#[test]
fn archived_deposit_gift() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "History", "USD", 0)?;
    bucket(&mut app, a, create("Trip", 0))?;
    let mut t = tx(&mut app, a, 500, deposit())?;
    t.note = "birthday".into();
    t.parts = vec![(1, Minor(300)), (0, Minor(200))];
    let p = Id::parse(document::text(&run(&mut app, C::Post(t))?["id"])?)?;
    let v = endpoint(&mut app, a)?.version;
    send(&mut app, Command::Archive(v, true))?;
    let before = app.snapshot(&clock())?;
    let original = before.detail(a)?;
    assert_eq!(original.meta["closed"], END);
    let old = original.cash(END)?;
    assert!(old.entries[0].can_classify);
    assert_eq!(old.entries[0].label, "Deposit");
    let cmd = classify(&mut app, a, vec![p], Inflow::Gift, None)?;
    let request = intent(&app, cmd)?;
    let ack = app.execute_cash(&request, &clock())?;
    drop(app);

    let mut app = open_file(&dir, false)?;
    let committed = image(&app)?;
    assert_eq!(app.execute_cash(&request, &clock())?, ack);
    assert_eq!(image(&app)?, committed);
    let book = app.snapshot(&clock())?;
    let g = book.detail(a)?;
    assert_eq!(g.meta, original.meta);
    assert_eq!(g.members.len(), 1);
    let s = g.cash(END)?;
    assert_eq!(s.holding, old.holding);
    assert_eq!(s.balance, Minor(500));
    assert_eq!(s.buckets, old.buckets);
    assert_eq!(s.entries.len(), 1);
    let e = &s.entries[0];
    assert_eq!(e.leg.id, p);
    assert_eq!(e.leg.sequence, old.entries[0].leg.sequence);
    assert_eq!(e.leg.rev, old.entries[0].leg.rev + 1);
    assert_eq!(e.leg.day, DATE);
    assert_eq!(e.signed, Minor(500));
    assert_eq!(e.parts, [(1, Minor(300)), (0, Minor(200))]);
    assert_eq!((e.label, e.note, e.source), ("Gift", "birthday", ""));
    assert!(e.can_classify);
    let event = json!({"id":0, "date":e.leg.day, "type":e.label, "amount":e.signed,
                       "note":e.note, "source":e.source, "canClassify":e.can_classify, "parts":e.parts});
    println!(
        "CASH {}",
        json!({"closed":g.meta["closed"],"balance":s.balance,"event":event})
    );
    Ok(())
}

#[test]
fn archived_deposit_mixed_batch() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Open", "USD", 0)?;
    let b = bank(&mut app, "History", "USD", 0)?;
    let p = post_at(&mut app, a, 200, deposit(), DATE)?;
    bucket(&mut app, b, create("Trip", 0))?;
    let mut t = tx(&mut app, b, 500, deposit())?;
    t.parts = vec![(1, Minor(500))];
    let q = Id::parse(document::text(&run(&mut app, C::Post(t))?["id"])?)?;
    bucket(
        &mut app,
        b,
        Bucket::Move {
            from: 1,
            to: 0,
            day: END.into(),
            amount: Minor(100),
        },
    )?;
    let before = app.snapshot(&clock())?;
    let first = Selection::new(before.detail(a)?, vec![p])?;
    let stale = Selection::new(before.detail(b)?, vec![q])?;
    send(
        &mut app,
        Command::Archive(before.detail(b)?.version(), true),
    )?;
    let batch = |last, kind| C::Classify {
        selection: vec![first.clone(), last],
        kind,
        source: None,
    };
    // The open account is edited first. Each refusal must roll back that edit too.
    deny(&mut app, batch(stale, Inflow::Gift), "stale")?;
    let book = app.snapshot(&clock())?;
    let last = Selection::new(book.detail(b)?, vec![q])?;
    for i in 0..3 {
        let mut bad = last.clone();
        match i {
            0 => bad.endpoint.holding = None,
            1 => bad.endpoint.holding = first.endpoint.holding,
            _ => bad.endpoint.currency = "CAD".into(),
        }
        deny(&mut app, batch(bad, Inflow::Gift), "membership")?;
    }
    let cmd = classify(&mut app, b, vec![q], Inflow::Paycheck, None)?;
    deny(&mut app, cmd, "source")?;
    deny(
        &mut app,
        batch(last.clone(), Inflow::Interest),
        "bucket 1 short",
    )?;
    run(&mut app, batch(last, Inflow::Gift))?;
    let after = app.snapshot(&clock())?;
    for id in [a, b] {
        let g = after.detail(id)?;
        assert_eq!(g.meta, book.detail(id)?.meta);
        assert_eq!(g.cash(END)?.entries[0].label, "Gift");
    }
    Ok(())
}

#[test]
fn archived_deposit_selection_cannot_fund() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Open", "USD", 1000)?;
    let b = bank(&mut app, "History", "USD", 0)?;
    let p = post_at(&mut app, b, 500, deposit(), DATE)?;
    let t = transfer(&mut app, a, b, 100, None)?;
    run(&mut app, C::Post(t))?;
    let v = endpoint(&mut app, b)?.version;
    send(&mut app, Command::Archive(v, true))?;
    let book = app.snapshot(&clock())?;
    let archived = book.detail(b)?;
    assert!(Endpoint::existing(archived).is_err());
    let e = Selection::new(archived, vec![p])?.endpoint;
    let incoming = archived.cash(END)?.entries[1].leg.id;
    let cmd = classify(&mut app, b, vec![incoming], Inflow::Gift, None)?;
    deny(&mut app, cmd, "ineligible")?;
    for movement in [
        deposit(),
        M::Withdraw,
        M::Valuation,
        M::Transfer {
            to: endpoint(&mut app, a)?,
            received: None,
            parts: vec![],
        },
    ] {
        let mut t = tx(&mut app, a, 100, movement)?;
        t.from = e.clone();
        deny(&mut app, C::Post(t), "closed")?;
    }
    let t = tx(
        &mut app,
        a,
        100,
        M::Transfer {
            to: e.clone(),
            received: None,
            parts: vec![],
        },
    )?;
    deny(&mut app, C::Post(t), "closed")?;
    deny(&mut app, C::Bucket(e, create("Trip", 0)), "closed")?;
    Ok(())
}

#[test]
fn reference_reversal() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Bank", "USD", 50000)?;
    let b = bank(&mut app, "Travel", "CAD", 1000)?;
    bucket(&mut app, a, create("Trip", 10000))?;
    bucket(&mut app, b, create("Trip", 0))?;
    let mut t = transfer(&mut app, a, b, 2500, Some(5000))?;
    t.day = "2026-01-07".into();
    t.parts = vec![(1, Minor(-2000)), (0, Minor(-500))];
    if let M::Transfer { parts, .. } = &mut t.movement {
        *parts = vec![(1, Minor(3500)), (0, Minor(1500))];
    }
    let id = Id::parse(document::text(&run(&mut app, C::Post(t))?["id"])?)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    let project = |book: &Book| -> Result<Value> {
        let x = book.detail(a)?.cash(END)?;
        let y = book.detail(b)?.cash(END)?;
        Ok(json!([
            [x.balance, x.buckets[&0], x.buckets[&1]],
            [y.balance, y.buckets[&0], y.buckets[&1]],
            [
                x.entries.len() + y.entries.len(),
                book.visible_postings().len()
            ]
        ]))
    };
    let book = app.snapshot(&clock())?;
    let before = project(&book)?;
    assert_eq!(
        before,
        json!([["47500", "39500", "8000"], ["6000", "2500", "3500"], [4, 3]])
    );
    let src = book.detail(a)?.cash(END)?;
    let dst = book.detail(b)?.cash(END)?;
    let (x, y) = (&src.entries[1], &dst.entries[1]);
    assert!(x.leg.visible && !y.leg.visible);
    assert_eq!((x.signed.0, y.signed.0), (-2500, 5000));
    assert_eq!(x.leg.other.as_ref().unwrap().posting, y.leg.id);
    assert_eq!(y.leg.other.as_ref().unwrap().posting, id);
    let hidden = removal(&mut app, y.leg.id)?;
    blocked(&mut app, &hidden, "hidden posting")?;
    let stale = removal(&mut app, id)?;
    let spend = post_at(&mut app, b, 2000, M::Withdraw, "2026-01-08")?;
    let refill = post_at(&mut app, b, 2000, deposit(), "2026-01-09")?;
    let v = endpoint(&mut app, b)?.version;
    send(&mut app, Command::Archive(v, true))?;
    blocked(&mut app, &stale, "stale group")?;
    let req = removal(&mut app, id)?;
    blocked(&mut app, &req, "insufficient cash on 2026-01-08")?;
    erase(&mut app, spend)?;
    erase(&mut app, refill)?;
    erase(&mut app, id)?;
    drop(app);
    let book = open_file(&dir, false)?.snapshot(&clock())?;
    assert_eq!(book.detail(b)?.meta["closed"], END);
    assert!(book.detail(b)?.funding().is_err());
    let after = project(&book)?;
    assert_eq!(
        after,
        json!([["50000", "40000", "10000"], ["1000", "1000", "0"], [2, 2]])
    );
    println!(
        "CASH {}",
        json!({"before":before,"after":after,"shortfall":true})
    );
    Ok(())
}

#[test]
fn reversal_reentry_and_lost_replies() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Cash", "USD", 50000)?;
    let mut t = tx(&mut app, a, 7700, deposit())?;
    t.note = "mistake".into();
    let creation = intent(&app, C::Post(t))?;
    let created = app.execute_cash(&creation, &clock())?;
    let id = Id::parse(document::text(&created["id"])?)?;
    let stale = removal(&mut app, id)?;
    let edit = classify(&mut app, a, vec![id], Inflow::Gift, Some("Family"))?;
    let correction = intent(&app, edit)?;
    let corrected = app.execute_cash(&correction, &clock())?;
    blocked(&mut app, &stale, "stale")?;
    let req = removal(&mut app, id)?;
    let deleted = app.remove_posting(&req, &clock())?;
    assert_eq!(
        deleted,
        json!({"code":"deleted","id":id,"kind":"posting","rev":"3"})
    );
    let replacement = post_at(&mut app, a, 1100, deposit(), DATE)?;
    assert_ne!(id, replacement);
    drop(app);
    let mut app = open_file(&dir, false)?;
    let before = image(&app)?;
    assert_eq!(created, app.execute_cash(&creation, &clock())?);
    assert_eq!(corrected, app.execute_cash(&correction, &clock())?);
    assert_eq!(deleted, app.remove_posting(&req, &clock())?);
    assert_eq!(image(&app)?, before);
    let mut changed = req.clone();
    changed.command.target.posting = replacement;
    blocked(&mut app, &changed, "intent conflict")?;
    let mut fresh = Request::fresh(req.scope, req.command.clone(), &clock())?;
    blocked(&mut app, &fresh, "stale")?;
    fresh.command.target.version = endpoint(&mut app, a)?.version;
    blocked(&mut app, &fresh, "posting unavailable")?;
    let book = app.snapshot(&clock())?;
    let s = book.detail(a)?.cash(END)?;
    assert_eq!(s.balance, Minor(51100));
    let entry = &s.entries[1];
    assert_eq!(entry.leg.id, replacement);
    assert_eq!((entry.label, entry.note, entry.source), ("Deposit", "", ""));
    assert!(entry.parts.is_empty() && entry.can_classify);
    Ok(())
}

#[test]
fn reversal_pair_selection_split_and_faults() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "From", "USD", 2000)?;
    let b = bank(&mut app, "To", "USD", 0)?;
    bucket(&mut app, a, create("Trip", 500))?;
    bucket(&mut app, b, create("Trip", 0))?;
    let mut t = transfer(&mut app, a, b, 700, None)?;
    t.parts = vec![(1, Minor(-500)), (0, Minor(-200))];
    if let M::Transfer { parts, .. } = &mut t.movement {
        *parts = vec![(1, Minor(100)), (0, Minor(600))];
    }
    let id = Id::parse(document::text(&run(&mut app, C::Post(t))?["id"])?)?;
    let r = removal(&mut app, id)?;
    let mut bad = r.clone();
    bad.scope.epoch = Id::new(1)?;
    blocked(&mut app, &bad, "wrong ledger or epoch")?;
    bad = r.clone();
    bad.scope.ledger = Id::new(2)?;
    blocked(&mut app, &bad, "wrong ledger or epoch")?;
    bad = r.clone();
    bad.command.target.holding = endpoint(&mut app, b)?.holding.unwrap();
    blocked(&mut app, &bad, "wrong parent")?;
    bad = r.clone();
    bad.command.linked = None;
    blocked(&mut app, &bad, "missing counterpart")?;
    bad = r.clone();
    bad.command.linked.as_mut().unwrap().0 = Id::new(3)?;
    blocked(&mut app, &bad, "wrong counterpart")?;
    bad = r.clone();
    bad.command.linked.as_mut().unwrap().1.version.members[0].postings[0].1 = "2".into();
    blocked(&mut app, &bad, "stale")?;
    app.db.execute(
        "INSERT INTO account_day VALUES(?,'2026-01-05','USD',1300,1300,0)",
        [a],
    )?;
    app.db.execute(
        "INSERT INTO worth_day VALUES('2026-01-05',2000,0,2000,2000,0,0,0)",
        [],
    )?;
    reversal_faults(&mut app, &r)?;
    app.remove_posting(&r, &clock())?;
    assert_eq!(number(&app.db, "SELECT count(*) FROM account_day")?, 0);
    assert_eq!(number(&app.db, "SELECT count(*) FROM worth_day")?, 0);
    let book = app.snapshot(&clock())?;
    let x = book.detail(a)?.cash(END)?;
    let y = book.detail(b)?.cash(END)?;
    assert_eq!((x.buckets[&0].0, x.buckets[&1].0), (1500, 500));
    assert_eq!((y.buckets[&0].0, y.buckets[&1].0), (0, 0));
    assert!(y.entries.is_empty());
    assert_eq!(book.detail(b)?.funding()?.opening, Some(Minor(0)));
    Ok(())
}

#[test]
fn reversal_opening_valuation_and_bucket_history() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "Cash", "USD", 1000)?;
    let opening = app.snapshot(&clock())?.detail(a)?.funding()?.postings[0].id;
    let valuation = post_at(&mut app, a, 2000, M::Valuation, DATE)?;
    bucket(&mut app, a, create("Trip", 1000))?;
    let spent = post_at(&mut app, a, 500, M::Withdraw, "2026-01-06")?;
    post_at(&mut app, a, 500, deposit(), "2026-01-07")?;
    let r = removal(&mut app, valuation)?;
    blocked(&mut app, &r, "bucket 0 short on 2026-01-06")?;
    // A later deposit cannot repair yesterday, but same-day cash can.
    post_at(&mut app, a, 500, deposit(), "2026-01-06")?;
    erase(&mut app, valuation)?;
    erase(&mut app, spent)?;
    let mut t = tx(&mut app, a, 500, M::Withdraw)?;
    t.parts = vec![(1, Minor(-500))];
    let split = Id::parse(document::text(&run(&mut app, C::Post(t))?["id"])?)?;
    bucket(&mut app, a, Bucket::Archive(1))?;
    let r = removal(&mut app, split)?;
    blocked(&mut app, &r, "archived balance")?;
    let r = removal(&mut app, opening)?;
    blocked(&mut app, &r, "2026-01-05")?;
    let b = bank(&mut app, "Opening", "USD", 250)?;
    let first = app.snapshot(&clock())?.detail(b)?.funding()?.postings[0].id;
    erase(&mut app, first)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(balance(&mut app, b)?, 0);
    post_at(&mut app, b, 123, deposit(), DATE)?;
    assert_eq!(balance(&mut app, b)?, 123);
    Ok(())
}

#[test]
fn reversal_payment_and_income_ownership() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, true)?;
    let b = app.snapshot(&clock())?;
    let a = &b.groups[1];
    let legs = &a.funding()?.postings;
    let manual = removal(&mut app, legs[2].id)?;
    blocked(&mut app, &manual, "hidden posting")?;
    let history = |app: &Local| -> Result<Vec<_>> {
        ["manual_event", "task", "occurrence", "budget", "goal"]
            .iter()
            .map(|t| catalog::digest(&app.db, &format!("SELECT * FROM {t}")))
            .collect()
    };
    let before = history(&app)?;
    post_at(&mut app, a.id, 2000, deposit(), DATE)?;
    let income = legs[0].id;
    app.db.execute(
        "UPDATE posting SET income_token=randomblob(16) WHERE id=?",
        [income],
    )?;
    let r = removal(&mut app, income)?;
    blocked(&mut app, &r, "unresolved income")?;
    app.db.execute("UPDATE posting SET income_token=(SELECT income_token FROM task WHERE kind='income') WHERE id=?",[income])?;
    erase(&mut app, income)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(history(&app)?, before);
    assert_eq!(balance(&mut app, a.id)?, 949);
    assert_eq!(number(&app.db,"SELECT count(*) FROM occurrence o JOIN retired r ON o.posting_id=r.id WHERE r.kind='transactions' AND last_rev=2")?,1);
    // The original (task, due) remains consumed, even with a different outcome.
    assert_eq!(
        app.db.execute(
            "INSERT OR IGNORE INTO occurrence(task_id,due,outcome)
        SELECT task_id,due,'skipped' FROM occurrence WHERE posting_id=?",
            [income]
        )?,
        0
    );
    assert_eq!(history(&app)?, before);
    Ok(())
}
