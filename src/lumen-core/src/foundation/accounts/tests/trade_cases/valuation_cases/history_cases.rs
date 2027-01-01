mod cache_cases;
use super::*;
use chrono::{Datelike, Days};
use valuation::history::{Cause, DailyHistory, DateRange, Period::*};

fn funded(app: &mut Local) -> Result<()> {
    let id = portfolio(app, "Fund", 12100)?;
    order(app, id, 2, (Buy, "2", "10", 2000), true)?;
    order(app, id, 3, (Buy, "1", "16", 1600), true)?;
    order(app, id, 4, (Sell, "1", "15", 1500), true)?;
    bank(app, "Bank", "CAD", 6500)?;
    let mut debt = new(Kind::Loan, "Debt");
    debt.amount = Minor(2000);
    send(app, Command::Create(debt))?;
    Ok(())
}

fn wire(history: &DailyHistory) -> Value {
    let rows: Vec<_> = history
        .prefix()
        .iter()
        .map(|r| {
            let t = &r.usd;
            let native: Vec<_> = r
                .accounts
                .iter()
                .map(|a| {
                    json!([
                        a.currency,
                        text(a.balance.unwrap()),
                        text(a.cash),
                        text(a.invested.unwrap())
                    ])
                })
                .collect();
            json!([
                r.date.to_string(),
                native,
                ([
                    t.assets,
                    t.liabilities,
                    t.net_worth,
                    t.available_cash,
                    t.equity,
                    t.crypto,
                    t.invested
                ]
                .map(text))
            ])
        })
        .collect();
    json!([rows, history.complete().err().map(|g| g.date.to_string())])
}

#[test]
fn reference_history() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    funded(&mut app)?;
    for d in ["2026-01-02", "2026-01-09", "2026-01-18"] {
        daily(&app, d, "15")?;
    }
    app.db.execute_batch(
        "INSERT INTO fx(currency,day,rate,source) VALUES
       ('CAD','2026-01-01','1.3','manual'),('CAD','2026-01-09','2','manual'),
       ('CAD','2026-01-18','1.3','manual')",
    )?;
    let history = check_history(&mut app, "2026-01-01", "2026-01-18")?;
    let slice = check_history(&mut app, "2026-01-05", "2026-01-10")?;
    assert_eq!(slice.complete().unwrap(), &history.prefix()[4..10]);
    assert_eq!(history.complete().unwrap_err().date, day("2026-01-17")?);
    assert!(matches!(
        history.complete().unwrap_err().cause,
        Cause::Close(..)
    ));
    assert_eq!(history.chart(OneMonth).gap, history.complete().err());
    let current = app.valuation(&clock(), Current)?;
    assert!(history.chart_with_live(OneMonth, &current).is_err());
    assert!(slice.chart_with_live(OneMonth, &current).is_err());
    assert_eq!(history.chart(OneMonth).points.len(), 16);
    let r = &history.prefix()[3];
    assert_eq!(text(r.accounts[0].cash), "100");
    assert_eq!(text(r.accounts[0].invested.unwrap()), "30");
    assert_eq!(text(r.usd.net_worth), "160");
    let before = image(&app)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    for h in [&history, &slice] {
        let (a, b) = h.bounds();
        assert_eq!(
            &app.daily_history(&clock(), DateRange::new(&a.to_string(), &b.to_string())?)?,
            h
        );
    }
    assert_eq!(image(&app)?, before);
    println!("HISTORY {}", json!([wire(&history), wire(&slice)]));
    Ok(())
}

#[test]
fn backdating_liquidation_and_transfer_reversal() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = portfolio(&mut app, "A", 10000)?;
    let b = portfolio(&mut app, "B", 10000)?;
    for id in [a, b] {
        order(&mut app, id, 2, (Buy, "2", "10", 2000), true)?;
        order(&mut app, id, 5, (Sell, "2", "15", 3000), true)?;
    }
    daily(&app, "2026-01-02", "12")?;
    let to = endpoint(&mut app, b)?;
    let transfer = post_at(
        &mut app,
        a,
        1500,
        Movement::Transfer {
            to,
            received: None,
            parts: vec![],
        },
        "2026-01-03",
    )?;
    let before = check_history(&mut app, "2026-01-04", "2026-01-11")?;
    assert_eq!(text(before.complete().unwrap()[7].usd.invested), "0");
    let added = order(&mut app, a, 3, (Buy, "1", "10", 1000), true)?;
    let after = check_history(&mut app, "2026-01-04", "2026-01-11")?;
    let rows = &after.prefix()[0].accounts;
    assert_eq!([text(rows[0].cash), text(rows[1].cash)], ["55", "95"]);
    assert_eq!(
        [
            text(rows[0].invested.unwrap()),
            text(rows[1].invested.unwrap())
        ],
        ["36", "24"]
    );
    assert_eq!(after.complete().unwrap_err().date, day("2026-01-10")?);
    erase(&mut app, added)?;
    assert_eq!(check_history(&mut app, "2026-01-04", "2026-01-11")?, before);
    erase(&mut app, transfer)?;
    let restored = check_history(&mut app, "2026-01-04", "2026-01-04")?;
    assert!(restored.prefix()[0]
        .accounts
        .iter()
        .all(|a| text(a.cash) == "80"));
    Ok(())
}

#[test]
fn imported_crypto_first_gap_repair_and_closure() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, _) = imported(&dir, None)?;
    app.db.execute_batch("UPDATE account SET account_type='Other investment';
        UPDATE instrument SET kind='CRYPTO'; UPDATE holding SET category='CRYPTO' WHERE instrument_id IS NOT NULL")?;
    daily(&app, "2026-01-05", "20")?;
    let gap = check_history(&mut app, "2026-01-03", "2026-01-06")?;
    assert_eq!(gap.complete().unwrap_err().date, day("2026-01-04")?);
    assert!(gap.prefix()[0].usd.invested.is_zero());
    daily(&app, "2026-01-04", "16")?;
    app.db
        .execute_batch("UPDATE bar SET observed_at=unixepoch('2026-01-15')*1000000")?;
    let early = FixedClock("2026-01-14T17:00:00Z".parse()?);
    assert_eq!(
        app.daily_history(&early, DateRange::new("2026-01-04", "2026-01-04")?)?
            .complete()
            .unwrap_err()
            .date,
        day("2026-01-04")?
    );
    let repaired = check_history(&mut app, "2026-01-03", "2026-01-06")?;
    assert_eq!(text(repaired.prefix()[1].usd.crypto), "4");
    assert_eq!(text(repaired.prefix()[2].usd.crypto), "5");
    assert_eq!(repaired.complete().unwrap_err().date, day("2026-01-06")?);
    app.db.execute_batch(
        "UPDATE account SET meta=json_set(meta,'$.include',json('false'),'$.closed','2026-01-07')",
    )?;
    let excluded = check_history(&mut app, "2026-01-05", "2026-01-06")?;
    assert!(excluded.prefix()[0].usd.assets.is_zero());
    assert_eq!(text(excluded.prefix()[0].accounts[0].balance.unwrap()), "5");
    assert!(matches!(
        excluded.complete().unwrap_err().cause,
        Cause::Close(..)
    ));
    assert!(check_history(&mut app, "2026-01-07", "2026-01-07")?
        .complete()
        .unwrap()[0]
        .accounts
        .is_empty());
    app.db.execute_batch("UPDATE holding SET snapshot_units=NULL,snapshot_amount=4200 WHERE instrument_id IS NOT NULL")?;
    assert!(matches!(
        check_history(&mut app, "2026-01-03", "2026-01-04")?
            .complete()
            .unwrap_err()
            .cause,
        Cause::Quantity(_)
    ));
    Ok(())
}

#[test]
fn fx_horizon_and_exclusions() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    bank(&mut app, "Bank", "CAD", 6500)?;
    app.db.execute_batch(
        "INSERT INTO fx(currency,day,rate,source) VALUES
        ('CAD','2026-01-03','1.3','manual'),('CAD','2026-01-12','2','manual')",
    )?;
    app.db.execute_batch(
        "UPDATE fx SET observed_at=unixepoch('2026-01-20')*1000000 WHERE day='2026-01-03'",
    )?;
    let early = FixedClock("2026-01-19T12:00:00Z".parse()?);
    let late = app.daily_history(&early, DateRange::new("2026-01-10", "2026-01-12")?)?;
    assert_eq!(late.complete().unwrap_err().date, day("2026-01-10")?);
    let h = check_history(&mut app, "2026-01-10", "2026-01-12")?;
    assert_eq!(text(h.prefix()[0].usd.assets), "50");
    assert_eq!(
        h.complete().unwrap_err().cause,
        Cause::MissingFx("CAD".into())
    );
    assert_eq!(h.complete().unwrap_err().date, day("2026-01-11")?);
    app.db
        .execute_batch("UPDATE account SET meta=json_set(meta,'$.include',json('false'))")?;
    let h = check_history(&mut app, "2026-01-10", "2026-01-12")?;
    assert!(h
        .complete()
        .unwrap()
        .iter()
        .all(|r| r.usd.assets.is_zero() && text(r.accounts[0].cash) == "65"));
    Ok(())
}

#[test]
fn bounds_empty_preopening_and_dst() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    for start in ["2026-02-29", "2026-1-01", "2026-01-03"] {
        assert!(DateRange::new(start, "2026-01-02").is_err());
    }
    let empty = check_history(&mut app, "2024-02-28", "2024-03-01")?;
    assert_eq!(empty.complete().unwrap().len(), 3);
    assert!(empty.chart(FifteenYears).points.is_empty());
    bank(&mut app, "Bank", "USD", 0)?;
    let h = check_history(&mut app, "2025-12-31", "2026-01-01")?;
    assert!(h.prefix()[0].accounts.is_empty());
    assert!(h.prefix()[1].accounts[0].balance.unwrap().is_zero());
    assert_eq!(h.chart(FiveYears).points.len(), 1);
    assert!(h.chart(FiveYears).baseline.is_none());
    let before = image(&app)?;
    for (date, early, midnight) in [
        ("2026-03-08", "2026-03-09T03:59:59Z", "2026-03-09T04:00:00Z"),
        ("2026-11-01", "2026-11-02T04:59:59Z", "2026-11-02T05:00:00Z"),
    ] {
        let range = DateRange::new(date, date)?;
        assert!(app
            .daily_history(&FixedClock(early.parse()?), range)
            .is_err());
        let h = app.daily_history(&FixedClock(midnight.parse()?), range)?;
        assert_eq!(h.complete().unwrap().len(), 1);
        assert_eq!(h.today(), day(date)? + Days::new(1));
    }
    assert!(app
        .daily_history(&clock(), DateRange::new("2026-01-01", END)?)
        .is_err());
    assert_eq!(image(&app)?, before);
    Ok(())
}

#[test]
fn calendar_samples_include_partial_closes_once() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let mut b = new(Kind::Checking, "Bank");
    b.opened = "2023-12-29".into();
    b.amount = Minor(1000);
    let id = Id::parse(document::text(&send(&mut app, Command::Create(b))?["id"])?)?;
    post_at(&mut app, id, 100, Movement::Withdraw, "2024-02-29")?;
    let at = FixedClock("2024-03-06T12:00:00Z".parse()?);
    let h = app.daily_history(&at, DateRange::new("2023-12-29", "2024-03-05")?)?;
    assert_eq!(h.chart(OneMonth).points.len(), 30);
    let current = app.valuation(&at, Current)?;
    let chart = h.chart_with_live(OneMonth, &current)?;
    assert_eq!(chart.live.unwrap().date, day("2024-03-06")?);
    assert_eq!(chart.points.last().unwrap().date, day("2024-03-05")?);
    assert!(h
        .chart_with_live(OneMonth, &app.valuation(&clock(), Current)?)
        .is_err());
    assert_eq!(h.chart(OneMonth).baseline.unwrap().date, day("2024-02-05")?);
    assert_eq!(h.chart(YearToDate).points.len(), 65);
    assert_eq!(YearToDate.anchor(day("2024-01-01")?), day("2023-12-31")?);
    for (period, days) in [
        (SixMonths, 183),
        (OneYear, 365),
        (FiveYears, 1825),
        (FifteenYears, 5475),
    ] {
        let c = h.chart(period);
        assert_eq!(c.anchor, h.today() - Days::new(days));
        assert!(c.baseline.is_none());
    }
    let monthly = h.chart(FifteenYears);
    assert_eq!(
        monthly
            .points
            .iter()
            .map(|r| r.date.to_string())
            .collect::<Vec<_>>(),
        [
            "2023-12-29",
            "2023-12-31",
            "2024-01-31",
            "2024-02-29",
            "2024-03-05"
        ]
    );
    assert_eq!(text(monthly.points[2].usd.assets), "10");
    assert_eq!(text(monthly.points[3].usd.assets), "9");
    let weekly = h.chart(FiveYears);
    assert_eq!(weekly.points.len(), 12);
    assert_eq!(weekly.points[1].date, day("2023-12-31")?);
    assert_eq!(weekly.points[10].date, day("2024-03-03")?);
    assert_eq!(weekly.points[11].date, day("2024-03-05")?);
    let sunday = app.daily_history(&at, DateRange::new("2023-12-31", "2024-01-07")?)?;
    assert_eq!(sunday.chart(FiveYears).points.len(), 2);
    assert_eq!(h.complete().unwrap().len(), 68);
    Ok(())
}

#[test]
fn fifteen_year_history() -> Result<()> {
    use std::time::Instant;
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    long_history(&mut app)?;
    let before = image(&app)?;
    let range = DateRange::new("2011-01-01", "2025-12-31")?;
    let at = FixedClock("2026-01-01T17:00:00Z".parse()?);
    let start = Instant::now();
    let history = app.read_book(
        &at,
        validate::Rates::CheckAtLookup,
        |db, book, today, now| {
            let setup = start.elapsed();
            valuation::query_counts(db)?;
            let timer = Instant::now();
            let h =
                valuation::history::reconstruct(db, &book, today, now.timestamp_micros(), range)?;
            let elapsed = timer.elapsed();
            let queries = valuation::query_counts(db)?;
            assert_eq!(queries, [1, 1]);
            let n = number(db, "SELECT count(*) FROM posting")?;
            println!(
                "15 years: recognition/validation/book {setup:?}, range {elapsed:?}, \
             postings {n}, bar/FX runs {queries:?}"
            );
            Ok(h)
        },
    )?;
    let rows = history.complete().unwrap();
    assert_eq!(rows.len(), 5479);
    assert_eq!(rows.iter().map(|r| r.accounts.len()).sum::<usize>(), 16437);
    assert_eq!(text(rows.last().unwrap().usd.equity), "82");
    for p in [
        OneMonth,
        SixMonths,
        YearToDate,
        OneYear,
        FiveYears,
        FifteenYears,
    ] {
        let chart = history.chart(p);
        assert_eq!(chart.baseline.unwrap().date, chart.anchor);
        assert!(chart.points.windows(2).all(|w| w[0].date < w[1].date));
        assert_eq!(chart.points.last().unwrap().date, day("2025-12-31")?);
        if p == FifteenYears {
            assert!(chart.points[1..]
                .iter()
                .all(|r| (r.date + Days::new(1)).day() == 1));
        }
    }
    assert_eq!(image(&app)?, before);
    Ok(())
}

fn long_history(app: &mut Local) -> Result<()> {
    funded(app)?;
    app.db.execute_batch("
        UPDATE account SET meta=json_set(meta,'$.start','2011-01-01');
        UPDATE holding SET opened=replace(opened,'2026-','2011-');
        UPDATE posting SET day=replace(day,'2026-','2011-');
        UPDATE ledger SET next_seq=10000;
        WITH RECURSIVE days(d,n) AS (VALUES('2011-01-01',1)
           UNION ALL SELECT date(d,'+7 days'),n+1 FROM days WHERE d<'2025-12-25')
        INSERT INTO posting(id,holding_id,seq,day,side,cash)
          SELECT randomblob(16),id,100+n,d,'DEPOSIT',130 FROM days,holding WHERE currency='CAD';
        WITH RECURSIVE days(d) AS (VALUES('2011-01-01')
           UNION ALL SELECT date(d,'+1 day') FROM days WHERE d<'2025-12-31')
        INSERT INTO bar(instrument_id,provider,basis,span,slot,day,start_at,end_at,source_at,feed,origin,status,close)
          SELECT id,provider,basis,'1d',unixepoch(d)*1000000,d,unixepoch(d)*1000000,
          (unixepoch(d)+86400)*1000000,unixepoch(d)*1000000,'unknown','legacy','legacy',
          CAST(10+CAST(strftime('%d',d) AS INTEGER) AS TEXT) FROM instrument,days;
        INSERT INTO fx(currency,day,rate,source) SELECT 'CAD',day,'1.3','manual' FROM bar;")?;
    Ok(())
}
