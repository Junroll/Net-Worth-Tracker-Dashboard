use super::*;
use valuation::cache::{CachedHistory, Differences, Freshness, Mode::*, Refresh::*, Rows};

fn noon(date: &str) -> FixedClock {
    FixedClock(format!("{date}T17:00:00Z").parse().unwrap())
}
fn version(app: &mut Local, id: A) -> Result<Version> {
    Ok(app.snapshot(&clock())?.detail(id)?.version())
}

// Compare every persisted field independently to fresh View::Completed calls.
// The oracle converts decimal strings through the wire codec.
fn verify(app: &mut Local, at: &FixedClock, first: &str) -> Result<CachedHistory> {
    let before = image(app)?;
    let cached = app.cached_history(at)?;
    assert_eq!(cached.freshness, Freshness::Current);
    let from = day(first)?;
    let end = at.today().pred_opt().unwrap();
    assert_eq!(cached.coverage, Some((from, end)));
    assert_eq!(cached.state.through, Some(end));
    let cents = |n| Minor::major(&text(n)).unwrap().hundredths();
    let mut count = 0;
    for date in from.iter_days().take_while(|d| *d <= end) {
        let v = app.valuation(at, Completed(&date.to_string()))?;
        let t = v.usd.unwrap();
        let w = &cached.rows.worth[&date];
        assert_eq!(
            [
                w.assets,
                w.liabilities,
                w.net,
                w.cash,
                w.invested,
                w.equities,
                w.crypto
            ],
            [
                t.assets,
                t.liabilities,
                t.net_worth,
                t.available_cash,
                t.invested,
                t.equity,
                t.crypto
            ]
            .map(cents)
        );
        for row in v.accounts {
            let a = &cached.rows.accounts[&(date, row.account.0)];
            assert_eq!((a.account, &a.currency), (row.account, &row.currency));
            assert_eq!(
                [a.balance, a.cash, a.invested],
                [row.balance.unwrap(), row.cash, row.invested.unwrap()].map(cents)
            );
            count += 1;
        }
    }
    assert_eq!(cached.rows.accounts.len(), count);
    assert_eq!(app.refresh_history(at, Due)?, Unchanged);
    assert_eq!(image(app)?, before);
    Ok(cached)
}

fn build(app: &mut Local, at: &FixedClock) -> Result<()> {
    let out = app.refresh_history(at, Due)?;
    assert!(matches!(out, Published { .. }), "{out:?}");
    Ok(())
}

#[test]
fn exact_cache_rounding_and_restart() -> Result<()> {
    for (code, debt, cash, expected) in [
        ("CAD", 20000, 50005, 22063),
        ("GBP", 10000, 50005, 22063),
        ("CAD", 40005, 10000, -22063),
    ] {
        let dir = tempfile::tempdir()?;
        let mut app = open_file(&dir, false)?;
        bank(&mut app, "Bank", "CAD", cash)?;
        let mut loan = new(Kind::Loan, "Debt");
        loan.currency = code.into();
        loan.amount = Minor(debt);
        send(&mut app, Command::Create(loan))?;
        app.db.execute_batch("INSERT INTO fx(currency,day,rate,source) VALUES
            ('CAD','2026-01-01','1.36','manual'),('GBP','2026-01-01','0.68','manual');
            UPDATE worker SET dirty_from='0001-01-01',cleaned_day='2025-10-02',evaluated_day='2025-12-15',last_result='{}'")?;
        let at = noon("2026-01-06");
        build(&mut app, &at)?;
        let cached = verify(&mut app, &at, "2026-01-01")?;
        let w = &cached.rows.worth[&day("2026-01-05")?];
        assert_eq!(w.net, expected);
        if expected > 0 {
            assert_eq!([w.assets, w.liabilities], [36768, 14706]);
        }
        assert_eq!(number(&app.db,"SELECT input_rev FROM worker WHERE cleaned_day='2025-10-02' AND evaluated_day='2025-12-15' AND last_result='{}'")?,2);
        drop(app);
        assert_eq!(
            verify(&mut open_file(&dir, false)?, &at, "2026-01-01")?,
            cached
        );
    }
    Ok(())
}

#[test]
fn suffix_append_pairs_reversals_and_retry() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = portfolio(&mut app, "Fund", 10000)?;
    let b = bank(&mut app, "Bank", "USD", 3000)?;
    let at = noon("2026-01-08");
    let initial = noon("2026-01-06");
    build(&mut app, &initial)?;
    assert!(matches!(
        app.refresh_history(&at, Due)?,
        Published {
            days: 2,
            accounts: 4,
            reconciliation: None,
            ..
        }
    ));
    let original = verify(&mut app, &at, "2026-01-01")?;
    let v = version(&mut app, a)?;
    let r = request(
        &app,
        Command::Edit(
            v,
            Changes {
                name: Some("New".into()),
                include: Some(true),
                ..Default::default()
            },
        ),
    )?;
    let receipt = app.execute(&r, &clock())?;
    assert_eq!(app.execute(&r, &clock())?, receipt);
    assert_eq!(app.cached_history(&at)?, original);
    let buy = order(&mut app, a, 5, (Buy, "1", "10", 1000), true)?;
    daily(&app, "2026-01-03", "20")?;
    assert_eq!(
        app.cached_history(&at)?.state.dirty_from,
        Some(day("2026-01-05")?)
    );
    let to = endpoint(&mut app, b)?;
    let transfer = post_at(
        &mut app,
        a,
        300,
        Movement::Transfer {
            to,
            received: None,
            parts: vec![],
        },
        "2026-01-03",
    )?;
    let stale = app.cached_history(&at)?;
    assert_eq!(stale.rows, original.rows);
    assert_eq!(stale.freshness, Freshness::Pending);
    assert_eq!(stale.state.dirty_from, Some(day("2026-01-03")?));
    let count = app.db.total_changes();
    assert!(matches!(
        app.refresh_history(&at, Due)?,
        Published {
            days: 5,
            accounts: 10,
            ..
        }
    ));
    assert_eq!(app.db.total_changes() - count, 31);
    let incremental = verify(&mut app, &at, "2026-01-01")?;
    assert_eq!(
        incremental.rows.worth[&day("2026-01-02")?],
        original.rows.worth[&day("2026-01-02")?]
    );
    assert!(
        matches!(app.refresh_history(&at,Force)?,Published{reconciliation:Some(d),..} if d.total()==0)
    );
    assert_eq!(app.cached_history(&at)?.rows, incremental.rows);
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(verify(&mut app, &at, "2026-01-01")?.rows, incremental.rows);
    erase(&mut app, buy)?;
    assert_eq!(
        app.cached_history(&at)?.state.dirty_from,
        Some(day("2026-01-05")?)
    );
    erase(&mut app, transfer)?;
    assert_eq!(
        app.cached_history(&at)?.state.dirty_from,
        Some(day("2026-01-03")?)
    );
    build(&mut app, &at)?;
    assert_eq!(verify(&mut app, &at, "2026-01-01")?.rows, original.rows);
    Ok(())
}

fn correct(app: &mut Local, sql: &str, old: Option<&str>, new: Option<&str>) -> Result<()> {
    let tx = writer::reserve(&mut app.db)?;
    tx.execute_batch(sql)?;
    invalidation::changed(&tx, old, new)?;
    validate::structural(&tx)?;
    tx.commit()?;
    Ok(())
}

#[test]
fn missing_carry_late_repair_and_provider_switch() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    funded(&mut app)?;
    for date in ["2026-01-02", "2026-01-09", "2026-01-18"] {
        daily(&app, date, "15")?;
    }
    app.db.execute_batch("INSERT INTO fx(currency,day,rate,source) VALUES
      ('CAD','2026-01-01','1.3','manual'),('CAD','2026-01-09','2','manual'),('CAD','2026-01-18','1.3','manual')")?;
    let early = noon("2026-01-10");
    build(&mut app, &early)?;
    let good = verify(&mut app, &early, "2026-01-01")?;
    let at = noon("2026-01-19");
    let id = app.snapshot(&clock())?.groups[0].id;
    post_at(&mut app, id, 200, Movement::Withdraw, "2026-01-05")?;
    let gap = day("2026-01-17")?;
    assert_eq!(app.refresh_history(&at, Due)?, Missing(gap));
    drop(app);
    let mut app = open_file(&dir, false)?;
    let stale = app.cached_history(&at)?;
    assert_eq!(stale.rows, good.rows);
    assert_eq!(stale.state.refreshed_at, good.state.refreshed_at);
    assert_eq!(stale.state.through, good.state.through);
    assert_eq!(stale.state.dirty_from, Some(day("2026-01-05")?));
    assert_eq!(stale.state.missing_from, Some(gap));
    let tx = writer::reserve(&mut app.db)?;
    tx.execute("UPDATE bar SET day='2026-01-17',slot=slot-86400000000,start_at=start_at-86400000000,end_at=end_at-86400000000,source_at=source_at-86400000000 WHERE day='2026-01-18'",[])?;
    invalidation::changed(&tx, Some("2026-01-18"), Some("2026-01-17"))?;
    tx.commit()?;
    assert_eq!(app.refresh_history(&at, Due)?, Missing(gap)); // FX still eight days old
    correct(
        &mut app,
        "INSERT INTO fx(currency,day,rate,source) VALUES ('CAD','2026-01-17','1.3','manual')",
        None,
        Some("2026-01-17"),
    )?;
    build(&mut app, &at)?;
    let repaired = verify(&mut app, &at, "2026-01-01")?;
    assert_eq!(repaired.state.missing_from, None);
    correct(
        &mut app,
        "UPDATE bar SET close='17' WHERE day='2026-01-17'",
        Some("2026-01-17"),
        Some("2026-01-17"),
    )?;
    assert!(matches!(
        app.refresh_history(&at, Due)?,
        Published { days: 2, .. }
    ));
    assert_ne!(app.cached_history(&at)?.rows, repaired.rows);
    correct(&mut app,"UPDATE instrument SET provider='second',basis='adjusted'; UPDATE bar SET provider='second',basis='adjusted'",None,None)?;
    assert_eq!(
        app.cached_history(&at)?.state.dirty_from,
        Some(day("0001-01-01")?)
    );
    assert!(matches!(
        app.refresh_history(&at, Due)?,
        Published {
            days: 18,
            cutoff: None,
            ..
        }
    ));
    drop(app);
    verify(&mut open_file(&dir, false)?, &at, "2026-01-01")?;
    Ok(())
}

#[test]
fn imported_crypto_and_stale_failure_after_success() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, _) = imported(&dir, None)?;
    app.db.execute_batch("DELETE FROM holding WHERE instrument_id IS NULL;
        UPDATE account SET portfolio=0,account_type='Other investment',meta=json_remove(meta,'$.start');
        UPDATE instrument SET kind='CRYPTO'; UPDATE holding SET category='CRYPTO'")?;
    daily(&app, "2026-01-04", "16")?;
    daily(&app, "2026-01-06", "24")?;
    let at = noon("2026-01-07");
    assert_eq!(app.refresh_history(&at, Due)?, Missing(day("2026-01-05")?));
    let empty = app.cached_history(&at)?;
    assert_eq!(empty.rows, Rows::default());
    assert_eq!(number(&app.db, "SELECT count(*) FROM worth_day")?, 0);
    assert_eq!(
        app.race_history(&at, |_| {
            let mut other = open_file(&dir, false)?;
            other.db.execute_batch("BEGIN IMMEDIATE")?;
            daily(&other, "2026-01-05", "20")?;
            invalidation::changed(&other.db, None, Some("2026-01-05"))?;
            other.db.execute_batch("COMMIT")?;
            build(&mut other, &at)
        })?,
        Superseded
    );
    drop(app);
    let c = verify(&mut open_file(&dir, false)?, &at, "2026-01-04")?;
    assert_eq!(c.state.missing_from, None);
    assert_eq!(
        c.rows.worth.values().map(|w| w.crypto).collect::<Vec<_>>(),
        [400, 500, 600]
    );
    Ok(())
}

#[test]
fn racing_publications_epoch_source_and_fault() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let id = bank(&mut app, "Bank", "USD", 3000)?;
    let at = noon("2026-01-06");
    build(&mut app, &at)?;
    let before = image(&app)?;
    // The winning refresh writes exactly the same worker values and rows.
    assert_eq!(
        app.race_history(&at, |_| {
            let mut other = open_file(&dir, false)?;
            other.refresh_history(&at, Force)?;
            Ok(())
        })?,
        Superseded
    );
    assert_eq!(
        app.race_history(&at, |same| {
            same.refresh_history(&at, Force)?;
            Ok(())
        })?,
        Superseded
    );
    assert_eq!(image(&app)?, before);
    assert_eq!(
        app.race_history(&at, |_| {
            let mut other = open_file(&dir, false)?;
            post_at(&mut other, id, 100, Movement::Withdraw, "2026-01-03")?;
            Ok(())
        })?,
        Superseded
    );
    assert_eq!(
        app.cached_history(&at)?.state.dirty_from,
        Some(day("2026-01-03")?)
    );
    assert_eq!(
        app.race_history(&at, |a| {
            a.db.execute("UPDATE ledger SET epoch=?", [Id::<Epoch>::new(500)?])?;
            Ok(())
        })?,
        Superseded
    );
    let dirty = image(&app)?;
    app.db.execute_batch(
        "CREATE TEMP TRIGGER fail BEFORE UPDATE OF through_day ON main.worker
        WHEN (SELECT net FROM worth_day WHERE day='2026-01-03')=2900
        BEGIN SELECT RAISE(ABORT,'publication interrupted'); END",
    )?;
    assert!(app
        .refresh_history(&at, Due)
        .unwrap_err()
        .to_string()
        .contains("publication interrupted"));
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(image(&app)?, dirty);
    build(&mut app, &at)?;
    verify(&mut app, &at, "2026-01-01")?;
    let original = image(&app)?;
    assert!(app.refresh_history(&noon("2026-01-05"), Force).is_err());
    assert_eq!(image(&app)?, original);
    Ok(())
}

#[test]
fn drift_month_end_and_version() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let mut n = new(Kind::Checking, "Bank");
    n.opened = "2023-08-25".into();
    n.amount = Minor(500);
    send(&mut app, Command::Create(n))?;
    let at = noon("2023-08-31");
    build(&mut app, &at)?;
    let initial = verify(&mut app, &at, "2023-08-25")?;
    assert_eq!(initial.state.next_check, Some(day("2024-02-29")?));
    let eve = noon("2024-02-28");
    assert!(matches!(
        app.refresh_history(&eve, Due)?,
        Published {
            reconciliation: None,
            ..
        }
    ));
    app.db.execute_batch(
        "DELETE FROM account_day WHERE day='2023-08-26';
        DELETE FROM worth_day WHERE day='2023-08-27';
        INSERT INTO worth_day VALUES('2023-08-20',0,0,0,0,0,0,0);
        UPDATE account_day SET cash=123 WHERE day='2023-08-29';
        UPDATE worth_day SET net=1,assets=42 WHERE day='2023-08-29'",
    )?;
    let broken = app.cached_history(&eve)?;
    assert_eq!(broken.freshness, Freshness::Incomplete);
    assert_eq!(broken.rows, Rows::default());
    let leap = noon("2024-02-29");
    let outcome = app.refresh_history(&leap, Due)?;
    assert!(matches!(
        outcome,
        Published {
            reconciliation: Some(Differences {
                missing: 2,
                extra: 1,
                changed: 2
            }),
            ..
        }
    ));
    drop(app);
    let mut app = open_file(&dir, false)?;
    let c = app.cached_history(&leap)?;
    assert_eq!(c.freshness, Freshness::Current);
    assert_eq!(c.state.discrepancies, Some(5));
    assert!(c
        .rows
        .worth
        .values()
        .all(|w| w.net == 500 && w.assets == 500));
    assert!(c.rows.accounts.values().all(|a| a.cash == 500));
    app.db.execute_batch("UPDATE worker SET calc_version=2")?;
    assert_eq!(
        app.cached_history(&leap)?.freshness,
        Freshness::Incompatible
    );
    assert!(
        matches!(app.refresh_history(&leap,Due)?,Published{reconciliation:Some(d),..} if d.total()==0)
    );
    assert_eq!(app.cached_history(&leap)?.rows, c.rows);
    app.db
        .execute_batch("UPDATE account_day SET currency='CAD'")?;
    assert!(app
        .refresh_history(&leap, Force)
        .unwrap_err()
        .to_string()
        .contains("cache currency"));
    assert_eq!(
        number(
            &app.db,
            "SELECT count(*) FROM account_day WHERE currency='USD'"
        )?,
        0
    );
    Ok(())
}

#[test]
fn inclusion_closure_currency_and_last_removal() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let at = noon("2026-01-08");
    build(&mut app, &at)?;
    assert_eq!(app.cached_history(&at)?.coverage, None);
    let id = bank(&mut app, "Early", "USD", 100)?;
    let mut n = new(Kind::Checking, "Later");
    n.opened = "2026-01-04".into();
    n.amount = Minor(500);
    let late = Id::parse(document::text(&send(&mut app, Command::Create(n))?["id"])?)?;
    build(&mut app, &at)?;
    let v = version(&mut app, late)?;
    send(
        &mut app,
        Command::Edit(
            v,
            Changes {
                include: Some(false),
                ..Default::default()
            },
        ),
    )?;
    assert_eq!(
        app.cached_history(&at)?.state.dirty_from,
        Some(day("2026-01-04")?)
    );
    build(&mut app, &at)?;
    let v = version(&mut app, late)?;
    let close = request(&app, Command::Archive(v, true))?;
    app.execute(&close, &noon("2026-01-06"))?;
    let cut = app.cached_history(&at)?;
    assert_eq!(cut.state.dirty_from, Some(day("2026-01-06")?));
    assert_eq!(cut.coverage, Some((day("2026-01-01")?, day("2026-01-05")?)));
    build(&mut app, &at)?;
    let closed = verify(&mut app, &at, "2026-01-01")?;
    assert_eq!(closed.rows.accounts.len(), 9);
    assert!(closed.rows.worth.values().all(|w| w.net == 100));
    let v = version(&mut app, late)?;
    send(&mut app, Command::Archive(v, false))?;
    build(&mut app, &at)?;
    let tx = writer::reserve(&mut app.db)?;
    invalidation::incompatible(&tx, late, "2026-01-04")?;
    tx.execute(
        "UPDATE holding SET currency='CAD' WHERE account_id=?",
        [late],
    )?;
    validate::structural(&tx)?;
    tx.commit()?;
    let prefix = app.cached_history(&at)?;
    assert_eq!(prefix.state.through, Some(day("2026-01-03")?));
    assert_eq!(prefix.rows.worth.len(), 3);
    build(&mut app, &at)?;
    verify(&mut app, &at, "2026-01-01")?;
    let v = version(&mut app, id)?;
    send(&mut app, Command::Delete(v))?;
    assert_eq!(app.cached_history(&at)?.coverage, None);
    build(&mut app, &at)?;
    verify(&mut app, &at, "2026-01-04")?;
    let v = version(&mut app, late)?;
    send(&mut app, Command::Delete(v))?;
    build(&mut app, &at)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(app.cached_history(&at)?.rows, Rows::default());
    assert_eq!(app.refresh_history(&at, Due)?, Unchanged);
    Ok(())
}

#[test]
fn ledger_midnight_and_future_work() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let mut form = new(Kind::Checking, "Bank");
    form.opened = "2026-03-08".into();
    let late = FixedClock("2026-03-09T03:59:59Z".parse()?);
    let midnight = FixedClock("2026-03-09T04:00:00Z".parse()?);
    let r = request(&app, Command::Create(form))?;
    app.execute(&r, &late)?;
    build(&mut app, &late)?;
    let empty = app.cached_history(&late)?;
    assert_eq!(empty.coverage, None);
    assert_eq!(empty.state.dirty_from, Some(day("2026-03-08")?));
    assert_eq!(app.refresh_history(&late, Due)?, Unchanged);
    build(&mut app, &midnight)?;
    verify(&mut app, &midnight, "2026-03-08")?;
    correct(
        &mut app,
        "INSERT INTO fx(currency,day,rate,source) VALUES ('CAD','2026-04-20','1.3','manual')",
        None,
        Some("2026-04-20"),
    )?;
    let tomorrow = noon("2026-03-10");
    build(&mut app, &tomorrow)?;
    assert_eq!(
        app.cached_history(&tomorrow)?.state.dirty_from,
        Some(day("2026-04-20")?)
    );
    let local = FixedClock("2026-03-11T01:00:00Z".parse()?);
    correct(&mut app, "UPDATE ledger SET zone='UTC'", None, None)?;
    build(&mut app, &local)?;
    assert_eq!(app.cached_history(&local)?.as_of, day("2026-03-10")?);
    Ok(())
}

#[test]
fn fifteen_year_cache() -> Result<()> {
    use std::time::Instant;
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    long_history(&mut app)?;
    let at = noon("2026-01-01");
    let measure = |app: &mut Local, label: &str, work: bool, expected: u64| -> Result<()> {
        valuation::query_counts(&app.db)?;
        let changes = app.db.total_changes();
        let start = Instant::now();
        if work {
            build(app, &at)?;
        } else {
            let cache = app.cached_history(&at)?;
            assert_eq!(cache.freshness, Freshness::Current);
            assert_eq!(
                (cache.rows.worth.len(), cache.rows.accounts.len()),
                (5479, 16437)
            );
        }
        let elapsed = start.elapsed();
        let writes = app.db.total_changes() - changes;
        let queries = valuation::query_counts(&app.db)?;
        println!("cache {label} {elapsed:?}, changed rows {writes}, bar/FX runs {queries:?}");
        assert_eq!(writes, expected);
        assert_eq!(queries, if work { [1, 1] } else { [0, 0] });
        Ok(())
    };
    measure(&mut app, "build", true, 21918)?;
    let start = Instant::now();
    History::shipped()?.recognize(&app.db)?;
    validate::structural(&app.db)?;
    println!(
        "cache recognition and strict validation {:?}",
        start.elapsed()
    );
    measure(&mut app, "warm", false, 0)?;
    correct(
        &mut app,
        "UPDATE fx SET rate='1.4' WHERE day='2025-12-28'",
        Some("2025-12-28"),
        Some("2025-12-28"),
    )?;
    measure(&mut app, "four days", true, 33)?;
    let repaired = app.cached_history(&at)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(app.cached_history(&at)?, repaired);
    assert!(
        matches!(app.refresh_history(&at,Force)?,Published{reconciliation:Some(d),..} if d.total()==0)
    );
    assert_eq!(app.cached_history(&at)?.rows, repaired.rows);
    Ok(())
}

#[test]
fn reference_cache() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let mut n = new(Kind::Checking, "Bank");
    n.opened = "2026-01-19".into();
    n.amount = Minor(10000);
    let id = Id::parse(document::text(&send(&mut app, Command::Create(n))?["id"])?)?;
    build(&mut app, &clock())?;
    assert_eq!(app.refresh_history(&clock(), Due)?, Unchanged);
    for date in ["2026-01-27", "2026-01-23", "2026-01-28"] {
        post_at(
            &mut app,
            id,
            500,
            Movement::Deposit(Inflow::Deposit, None),
            date,
        )?;
    }
    let dirty = app.cached_history(&clock())?.state.dirty_from.unwrap();
    build(&mut app, &clock())?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    let cache = verify(&mut app, &clock(), "2026-01-19")?;
    let values: Vec<_> = cache
        .rows
        .worth
        .iter()
        .map(|(d, w)| {
            let a = &cache.rows.accounts[&(*d, id.0)];
            json!([
                d.to_string(),
                a.currency,
                a.balance,
                a.cash,
                a.invested,
                w.assets,
                w.liabilities,
                w.net,
                w.cash,
                w.invested,
                w.equities,
                w.crypto
            ])
        })
        .collect();
    app.db
        .execute("UPDATE worth_day SET net=1 WHERE day='2026-01-22'", [])?;
    let next = cache.state.next_check.unwrap().to_string();
    build(&mut app, &noon(&next))?;
    let full = app.cached_history(&noon(&next))?;
    println!(
        "CACHE {}",
        json!([
            dirty.to_string(),
            values,
            next,
            full.state.discrepancies,
            full.rows.worth[&day("2026-01-22")?].net
        ])
    );
    Ok(())
}

#[test]
fn receipt_clock_race_and_newly_eligible_carry() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    bank(&mut app, "Bank", "CAD", 6500)?;
    app.db.execute_batch(
        "INSERT INTO fx(currency,day,rate,source,observed_at) VALUES
      ('CAD','2026-01-01','1.3','manual',unixepoch('2026-01-06 16:00')*1000000),
      ('CAD','2026-01-03','2','manual',unixepoch('2026-01-06 18:00')*1000000)",
    )?;
    let early = FixedClock("2026-01-06T15:00:00Z".parse()?);
    let at = noon("2026-01-06");
    let later = FixedClock("2026-01-06T19:00:00Z".parse()?);
    // Identical source, revision and worker. The first clock cannot see
    // either rate. The winner uses a later clock on the same ledger day.
    let source = |a: &Local| -> Result<Vec<_>> {
        ["ledger", "intent", "account", "holding", "posting", "fx"]
            .iter()
            .map(|t| catalog::digest(&a.db, &format!("SELECT * FROM {t}")))
            .collect()
    };
    let original = source(&app)?;
    assert_eq!(
        app.race_history(&early, |_| build(&mut open_file(&dir, false)?, &at))?,
        Superseded
    );
    let good = verify(&mut app, &at, "2026-01-01")?;
    assert_eq!(good.state.missing_from, None);
    assert_eq!(good.rows.worth[&day("2026-01-03")?].net, 5000);
    let late = app.cached_history(&later)?;
    assert_eq!(late.pending_from, Some(day("2026-01-03")?));
    assert_eq!(late.freshness, Freshness::Pending);
    assert!(matches!(
        app.refresh_history(&later, Due)?,
        Published { days: 3, .. }
    ));
    assert_eq!(source(&app)?, original);
    let final_rows = verify(&mut app, &later, "2026-01-01")?;
    assert_eq!(final_rows.rows.worth[&day("2026-01-03")?].net, 3250);
    assert_eq!(final_rows.state.input_rev, good.state.input_rev);
    Ok(())
}

#[test]
fn undated_import_cannot_hide_behind_clock() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, _) = imported(&dir, None)?;
    app.db.execute_batch("DELETE FROM holding WHERE instrument_id IS NULL;
        UPDATE account SET portfolio=0,account_type='Other investment',meta=json_remove(meta,'$.start'),created_at=NULL;
        UPDATE holding SET created_at=NULL")?;
    let before = image(&app)?;
    assert!(app
        .refresh_history(&clock(), Due)
        .unwrap_err()
        .to_string()
        .contains("undated"));
    assert_eq!(image(&app)?, before);
    Ok(())
}

#[test]
fn zero_unit_conversion_removes_obsolete_opening() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, id) = imported(&dir, None)?;
    app.db.execute_batch("DELETE FROM holding WHERE instrument_id IS NULL;
        UPDATE account SET portfolio=0,account_type='Other investment',meta=json_remove(meta,'$.start');
        UPDATE holding SET snapshot_units='0'")?;
    let at = noon("2026-01-08");
    build(&mut app, &at)?;
    verify(&mut app, &at, "2026-01-04")?;
    daily(&app, "2026-01-06", "15")?;
    order(&mut app, id, 6, (Buy, "1", "10", 1000), false)?;
    assert_eq!(
        app.cached_history(&at)?.state.dirty_from,
        Some(day("2026-01-04")?)
    );
    build(&mut app, &at)?;
    drop(app);
    verify(&mut open_file(&dir, false)?, &at, "2026-01-05")?;
    Ok(())
}

#[test]
fn integrated_funded_reversal_and_restart() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let fund = portfolio(&mut app, "Fund", 10000)?;
    let cash = bank(&mut app, "Cash", "USD", 3000)?;
    let cad = bank(&mut app, "Bank", "CAD", 6500)?;
    let mut loan = new(Kind::Loan, "Debt");
    loan.amount = Minor(2000);
    send(&mut app, Command::Create(loan))?;
    order(&mut app, fund, 2, (Buy, "0.5", "10", 500), true)?;
    order(&mut app, fund, 3, (Buy, "0.25", "16", 400), true)?;
    let to = endpoint(&mut app, cash)?;
    post_at(
        &mut app,
        fund,
        1000,
        Movement::Transfer {
            to,
            received: None,
            parts: vec![],
        },
        "2026-01-04",
    )?;
    let mut sale = trade(&mut app, fund, Sell, "0.25", "16", 400)?;
    sale.funding = Funding::Internal(endpoint(&mut app, fund)?.holding);
    let request = intent(&app, sale)?;
    let reply = app.execute_trade(&request, &clock())?;
    let id = Id::parse(document::text(&reply["id"])?)?;
    correct(
        &mut app,
        "INSERT INTO fx(currency,day,rate,source) VALUES
        ('CAD','2026-01-01','1.3','manual'),('CAD','2026-01-08','1.3','manual');
        INSERT INTO bar(instrument_id,provider,basis,span,slot,day,start_at,end_at,source_at,feed,origin,status,close)
        SELECT id,provider,basis,'1d',ts,d,ts,ts+86400000000,ts,'unknown','legacy','legacy',price FROM instrument CROSS JOIN
        (SELECT '2026-01-02' d,unixepoch('2026-01-02')*1000000 ts,'15' price
         UNION ALL SELECT '2026-01-08',unixepoch('2026-01-08')*1000000,'18')",
        None,
        Some("2026-01-01"),
    )?;
    let at = noon("2026-01-08");
    build(&mut app, &at)?;
    let bad = trade(&mut app, fund, Sell, "1", "16", 1600)?;
    let before = image(&app)?;
    reject_trade(&mut app, bad, "insufficient units")?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(app.execute_trade(&request, &clock())?, reply);
    assert_eq!(image(&app)?, before);

    // $9 for 0.75 shares. The sale releases $3 basis and returns $4.
    let check = |app: &mut Local, sold: bool| -> Result<Rows> {
        let (fund_cash, invested, net, live, book) = if sold {
            (8500, 750, 16250, "164", ["0.5", "6", "1"])
        } else {
            (8100, 1125, 16225, "164.5", ["0.75", "9", "0"])
        };
        let rows = verify(app, &at, "2026-01-01")?.rows;
        let d = day("2026-01-07")?;
        for (date, from, dest) in [
            ("2026-01-03", 9100, 3000),
            ("2026-01-04", 8100, 4000),
            ("2026-01-07", fund_cash, 4000),
        ] {
            assert_eq!(rows.accounts[&(day(date)?, fund.0)].cash, from);
            assert_eq!(rows.accounts[&(day(date)?, cash.0)].balance, dest);
        }
        assert_eq!(rows.accounts[&(d, cad.0)].balance, 6500);
        let w = &rows.worth[&d];
        assert_eq!(
            [w.cash, w.liabilities, w.invested, w.net],
            [fund_cash + 9000, 2000, invested, net]
        );
        let history = check_history(app, "2026-01-01", "2026-01-07")?;
        assert_eq!(
            Minor::major(&text(history.complete().unwrap()[6].usd.net_worth))?.hundredths(),
            net
        );
        let now = app.valuation(&noon("2026-01-09"), Current)?;
        let p = &now.positions[0];
        assert_eq!(text(p.current_price.unwrap()), "18");
        assert_eq!(
            [p.book.units, p.report.cost_basis, p.report.realized_pnl].map(text),
            book
        );
        assert_eq!(text(now.usd.unwrap().net_worth), live);
        Ok(rows)
    };
    check(&mut app, true)?;
    erase(&mut app, id)?;
    assert_eq!(
        app.cached_history(&at)?.pending_from,
        Some(day("2026-01-05")?)
    );
    build(&mut app, &at)?;
    let repaired = check(&mut app, false)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(app.execute_trade(&request, &clock())?, reply);
    assert_eq!(check(&mut app, false)?, repaired);
    assert!(
        matches!(app.refresh_history(&at,Force)?,Published{reconciliation:Some(d),..} if d.total()==0)
    );
    assert_eq!(app.cached_history(&at)?.rows, repaired);
    Ok(())
}

#[test]
fn integrated_fx_eligibility_and_gap() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let usd = bank(&mut app, "Cash", "USD", 3000)?;
    bank(&mut app, "Bank", "CAD", 6500)?;
    let first = "2026-01-01";
    correct(
        &mut app,
        "INSERT INTO fx(currency,day,rate,source,observed_at) VALUES
        ('CAD','2026-01-01','1.3','manual',NULL),
        ('CAD','2026-01-03','2','manual',unixepoch('2026-01-08 18:00')*1000000)",
        None,
        Some(first),
    )?;
    let early = noon("2026-01-08");
    build(&mut app, &early)?;
    let third = day("2026-01-03")?;
    assert_eq!(app.cached_history(&early)?.rows.worth[&third].net, 8000);
    post_at(&mut app, usd, 100, Movement::Withdraw, "2026-01-06")?;
    let at = FixedClock("2026-01-08T19:00:00Z".parse()?);
    assert_eq!(app.cached_history(&at)?.pending_from, Some(third));
    assert!(
        matches!(app.refresh_history(&at,Due)?,Published{cutoff:Some(d),days:5,..} if d==third)
    );
    let good = verify(&mut app, &at, first)?.rows;
    assert_eq!(good.worth[&third].net, 6250);
    assert_eq!(good.worth[&day("2026-01-06")?].net, 6150);
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(verify(&mut app, &at, first)?.rows, good);
    assert!(
        matches!(app.refresh_history(&at,Force)?,Published{reconciliation:Some(d),..} if d.total()==0)
    );
    correct(&mut app, "DELETE FROM fx", Some(first), None)?;
    assert_eq!(app.refresh_history(&at, Force)?, Missing(day(first)?));
    drop(app);
    let mut app = open_file(&dir, false)?;
    let stale = app.cached_history(&at)?;
    assert_eq!(stale.freshness, Freshness::Pending);
    assert_eq!(stale.rows, good);
    correct(
        &mut app,
        "INSERT INTO fx(currency,day,rate,source) VALUES ('CAD','2026-01-01','1.25','manual')",
        None,
        Some(first),
    )?;
    build(&mut app, &at)?;
    let fixed = verify(&mut app, &at, first)?;
    assert_eq!(fixed.state.missing_from, None);
    for (d, w) in fixed.rows.worth {
        assert_eq!(w.net, if d.day() < 6 { 8200 } else { 8100 });
    }
    Ok(())
}
