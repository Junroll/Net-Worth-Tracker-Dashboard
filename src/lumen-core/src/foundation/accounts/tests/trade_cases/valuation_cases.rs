mod history_cases;
use super::*;
use basis_cases::{imported, order, text};
use valuation::{Fx, Source, Valuation, View::*};
use Side::*;

fn daily(app: &Local, date: &str, price: &str) -> Result<()> {
    app.db.execute("INSERT INTO bar(instrument_id,provider,basis,span,slot,day,start_at,end_at,source_at,feed,origin,status,close)
        SELECT id,provider,basis,'1d',unixepoch(?1)*1000000,?1,unixepoch(?1)*1000000,
        (unixepoch(?1)+86400)*1000000,unixepoch(?1)*1000000,'unknown','legacy','legacy',?2 FROM instrument",
        params![date,price])?;
    Ok(())
}

fn past(app: &mut Local, date: &str) -> Result<Valuation> {
    app.valuation(&clock(), Completed(date))
}

fn totals(v: &Valuation) -> Option<Vec<String>> {
    v.usd.as_ref().map(|t| {
        [
            t.assets,
            t.liabilities,
            t.net_worth,
            t.available_cash,
            t.equity,
            t.crypto,
            t.invested,
        ]
        .map(text)
        .to_vec()
    })
}

fn projection(app: &mut Local) -> Result<Value> {
    let before = image(app)?;
    assert_eq!(before.len(), 20);
    let now = app.valuation(&clock(), Current)?;
    let p = &now.positions[0];
    let s = now.summaries.values().next().unwrap();
    let mut days = vec![];
    for date in [
        "2026-01-08",
        "2026-01-09",
        "2026-01-11",
        "2026-01-16",
        "2026-01-17",
        "2026-01-18",
        "2026-01-26",
    ] {
        let v = past(app, date)?;
        days.push(json!([
            v.positions[0].value.is_some(),
            v.accounts.iter().find(|a| a.currency == "CAD").unwrap().fx != Fx::Missing,
            totals(&v)
        ]));
    }
    assert_eq!(image(app)?, before);
    let holding = [
        p.book.units,
        p.current_price.unwrap(),
        p.value.unwrap(),
        p.report.cost_basis,
        p.report.purchase_price,
        p.report.realized_pnl,
        p.report.net_invested,
        p.unrealized_pnl.unwrap(),
        p.pnl_pct.unwrap(),
    ]
    .map(text);
    let summary = [
        s.total_value.unwrap(),
        s.cost_basis,
        s.realized_pnl,
        s.net_invested,
        s.total_pnl.unwrap(),
    ]
    .map(text);
    Ok(json!({
        "holding":holding,"summary":summary,
        "review":s.needs_review,"quoted":p.source==Source::Market,"days":days
    }))
}

#[test]
fn reference_valuation() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let id = portfolio(&mut app, "Fund", 12100)?;
    order(&mut app, id, 2, (Buy, "2", "10", 2000), true)?;
    order(&mut app, id, 3, (Buy, "1", "16", 1600), true)?;
    order(&mut app, id, 4, (Sell, "1", "15", 1500), true)?;
    bank(&mut app, "Bank", "CAD", 6500)?;
    let mut debt = new(Kind::Loan, "Debt");
    debt.amount = Minor(2000);
    send(&mut app, Command::Create(debt))?;
    daily(&app, "2026-01-09", "15")?;
    app.db.execute_batch(
        "INSERT INTO fx(currency,day,rate,source) VALUES
        ('CAD','2026-01-09','1.3','manual'),('CAD','2026-02-01','2','manual')",
    )?;
    daily(&app, "2026-01-18", "15")?;
    app.db.execute_batch(
        "INSERT INTO fx(currency,day,rate,source) VALUES('CAD','2026-01-26','1.3','manual')",
    )?;
    let first = projection(&mut app)?;
    assert_eq!(
        first["days"][2][2],
        json!(["180", "20", "160", "150", "30", "0", "30"])
    );
    assert_eq!(
        first["holding"],
        json!(["2", "15", "30", "24", "12", "3", "21", "6", "25"])
    );
    assert_eq!(
        json!(totals(&app.valuation(&clock(), Current)?)),
        first["days"][2][2]
    );
    drop(app);
    let mut app = open_file(&dir, false)?;
    let mut reopened = projection(&mut app)?;
    assert_eq!(first, reopened);
    reopened["fx"] = json!([
        fx_case("CAD", 20000, &[10000, 40005])?,
        fx_case("GBP", 10000, &[10000, 40005])?,
    ]);
    println!("VALUATION {reopened}");
    app.db.execute_batch(
        "INSERT INTO fx(currency,day,rate,source) VALUES('CAD','2026-01-31','2','manual')",
    )?;
    assert_eq!(
        text(app.valuation(&clock(), Current)?.usd.unwrap().assets),
        "162.5"
    );
    Ok(())
}

#[test]
fn ties_per_holding_and_liquidation() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = portfolio(&mut app, "A", 0)?;
    let b = portfolio(&mut app, "B", 0)?;
    for id in [a, b] {
        order(&mut app, id, 2, (Buy, "0.125", "8.04", 101), false)?;
    }
    daily(&app, "2026-01-02", "8.08")?;
    daily(&app, "2026-01-03", "8")?;
    let earlier = past(&mut app, "2026-01-02")?;
    let p = &earlier.positions[0];
    assert_eq!(text(p.book.basis), "1.005");
    assert_eq!(text(p.report.cost_basis), "1.01");
    assert_eq!(text(p.value.unwrap()), "1.01");
    assert_eq!(text(p.unrealized_pnl.unwrap()), "0.01");
    assert_eq!(text(p.pnl_pct.unwrap()), "1");
    let s = earlier.summaries.values().next().unwrap();
    assert_eq!(s.total_holdings, 2);
    assert_eq!(text(s.cost_basis), "2.02");
    assert_eq!(text(s.total_pnl.unwrap()), "0.02");
    let loss = past(&mut app, "2026-01-03")?;
    assert_eq!(text(loss.positions[1].unrealized_pnl.unwrap()), "-0.01");
    assert_eq!(text(loss.positions[1].pnl_pct.unwrap()), "-1");
    for id in [a, b] {
        order(&mut app, id, 6, (Sell, "0.125", "8", 100), false)?;
    }
    let flat = past(&mut app, "2026-01-15")?;
    assert!(flat.usd.unwrap().invested.is_zero());
    assert_eq!(flat.positions[0].source, Source::Flat);
    assert_eq!(
        text(flat.summaries.values().next().unwrap().realized_pnl),
        "-0.02"
    );
    order(&mut app, a, 16, (Buy, "1", "9", 900), false)?;
    daily(&app, "2026-01-16", "7")?;
    let current = app.valuation(&clock(), Current)?;
    assert_eq!(text(current.positions[0].unrealized_pnl.unwrap()), "-2");
    assert_eq!(text(current.positions[0].report.realized_pnl), "-0.01");
    assert_eq!(past(&mut app, "2026-01-02")?, earlier);
    let added = order(&mut app, a, 3, (Buy, "1", "10", 1000), false)?;
    assert_eq!(
        text(past(&mut app, "2026-01-03")?.positions[0].value.unwrap()),
        "9"
    );
    erase(&mut app, added)?;
    assert_eq!(past(&mut app, "2026-01-03")?, loss);
    Ok(())
}

fn current(app: &mut Local) -> Result<valuation::PositionValue> {
    app.valuation(&clock(), Current)?
        .positions
        .pop()
        .context("position")
}

#[test]
fn imported_cost_is_independent_of_current_fallbacks() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, _) = imported(&dir, None)?;
    let p = current(&mut app)?;
    assert_eq!(p.source, Source::Snapshot);
    assert_eq!(text(p.value.unwrap()), "249.75");
    assert_eq!(p.book.missing, Some(SnapshotGap::PurchasePrice));
    assert!(p.book.basis.is_zero() && p.pnl_pct.unwrap().is_zero());
    assert!(past(&mut app, "2026-01-03")?.positions.is_empty());
    assert!(past(&mut app, "2026-01-04")?.usd.is_none());
    app.db
        .execute_batch("UPDATE holding SET fallback_price='1' WHERE instrument_id IS NOT NULL")?;
    assert_eq!(current(&mut app)?.source, Source::LegacyDefault);
    app.db
        .execute_batch("UPDATE holding SET snapshot_price='4' WHERE instrument_id IS NOT NULL")?;
    let p = current(&mut app)?;
    assert_eq!(p.source, Source::Purchase);
    assert_eq!(text(p.value.unwrap()), "1");
    app.db.execute_batch(
        "UPDATE holding SET snapshot_price=NULL, fallback_price=NULL,
        snapshot_amount=222 WHERE instrument_id IS NOT NULL",
    )?;
    let p = current(&mut app)?;
    assert_eq!(p.source, Source::StoredValue);
    assert_eq!(text(p.value.unwrap()), "2.22");
    assert!(p.current_price.is_none());
    daily(&app, "2026-01-05", "20")?;
    let p = current(&mut app)?;
    assert_eq!(p.source, Source::Market);
    assert_eq!(text(p.value.unwrap()), "5");
    assert_eq!(p.book.missing, Some(SnapshotGap::PurchasePrice));
    app.db
        .execute_batch("UPDATE holding SET snapshot_units=NULL WHERE instrument_id IS NOT NULL")?;
    let p = current(&mut app)?;
    assert_eq!(p.book.missing, Some(SnapshotGap::Quantity));
    assert_eq!(p.source, Source::StoredValue);
    assert!(past(&mut app, "2026-01-05")?.usd.is_none());
    app.db.execute_batch(
        "UPDATE holding SET snapshot_units='0' WHERE instrument_id IS NOT NULL; DELETE FROM bar",
    )?;
    assert_eq!(current(&mut app)?.source, Source::Flat);
    assert!(past(&mut app, "2026-01-05")?
        .usd
        .unwrap()
        .invested
        .is_zero());
    Ok(())
}

#[test]
fn active_series_gaps_timing_and_confirmation() -> Result<()> {
    let mut app = fixture()?;
    // The structural fixture earmarks too much for the funded purchase.
    app.db.execute(
        "UPDATE posting SET annotation=NULL WHERE side='DEPOSIT'",
        [],
    )?;
    // A derived provisional price is useful now but not a daily close.
    let p = current(&mut app)?;
    let q = p.series.quote.unwrap();
    assert_eq!(q.status, "provisional");
    assert_eq!(q.feed, "mixed");
    assert_eq!(q.quoted_at, q.start_at);
    assert!(past(&mut app, "2026-01-05")?.usd.is_none());
    app.db.execute_batch("UPDATE bar SET basis='adjusted';
        INSERT INTO bar(instrument_id,provider,basis,span,slot,day,start_at,end_at,source_at,feed,origin,source_span,status,close)
        SELECT id,'yahoo','raw','5m',1767623400000000,'2026-01-05',1767623400000000,
        1767623700000000,1767623400000000,'yahoo','direct','5m','confirmed','900' FROM instrument")?;
    let p = current(&mut app)?;
    assert_eq!(p.source, Source::Trade("2026-01-05".into()));
    assert_eq!(text(p.current_price.unwrap()), "20.01");
    // 09:30-09:35 ET, SIP observed at 09:50. No future observations.
    app.db.execute_batch(
        "UPDATE bar SET provider='alpaca',feed='sip',close='12',observed_at=end_at+900000000
        WHERE provider='yahoo'",
    )?;
    let early = FixedClock("2026-01-05T14:49:59Z".parse()?);
    assert!(app.valuation(&early, Current)?.positions[0]
        .series
        .quote
        .is_none());
    let on_time = FixedClock("2026-01-05T14:50:00Z".parse()?);
    assert_eq!(
        app.valuation(&on_time, Current)?.positions[0]
            .series
            .quote
            .as_ref()
            .unwrap()
            .feed,
        "sip"
    );
    app.db.execute_batch("INSERT INTO bar(instrument_id,provider,basis,span,slot,day,start_at,end_at,source_at,feed,origin,source_span,status,close)
        SELECT id,provider,basis,'5m',1767623700000000,'2026-01-05',1767623700000000,
        1767624000000000,1767623700000000,'iex','direct','5m','gap',NULL FROM instrument;
        UPDATE bar SET basis='raw',status='gap',coverage=json_object('slots','ISSSSSSSSSS-'),
        open=NULL,close=NULL WHERE span='1h'")?;
    let p = current(&mut app)?;
    assert!(p.series.missing_since_quote);
    assert_eq!(text(p.current_price.unwrap()), "12");
    assert!(p.series.quote.unwrap().stale);
    // An observation starting after UTC midnight still belongs to Jan 5 in New York.
    app.db.execute_batch("INSERT INTO bar(instrument_id,provider,basis,span,slot,day,start_at,end_at,source_at,feed,origin,source_span,status,close)
        SELECT id,provider,basis,'1d',unixepoch('2026-01-05')*1000000,'2026-01-05',
        unixepoch('2026-01-06 00:00')*1000000,unixepoch('2026-01-06 01:00')*1000000,
        unixepoch('2026-01-06 00:00')*1000000,'sip','direct','1d','provisional','14' FROM instrument")?;
    assert!(past(&mut app, "2026-01-05")?.usd.is_none());
    assert_eq!(text(current(&mut app)?.current_price.unwrap()), "14");
    // Provisional, displaced and intraday evidence cannot fill the daily gap.
    assert!(check_history(&mut app, "2026-01-05", "2026-01-06")?
        .prefix()
        .is_empty());
    app.db
        .execute_batch("UPDATE bar SET status='confirmed' WHERE span='1d'")?;
    assert_eq!(text(past(&mut app, "2026-01-05")?.usd.unwrap().equity), "7");
    let repaired = check_history(&mut app, "2026-01-05", "2026-01-06")?;
    assert_eq!(text(repaired.complete().unwrap()[0].usd.equity), "7");
    Ok(())
}

#[test]
fn other_crypto_standalone_exclusions_and_closure() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, _) = imported(&dir, Some("10"))?;
    app.db.execute_batch(
        "DELETE FROM holding WHERE instrument_id IS NULL;
        UPDATE account SET portfolio=0,account_type='Other investment';
        UPDATE instrument SET kind='CRYPTO'; UPDATE holding SET category='CRYPTO'",
    )?;
    let equity = portfolio(&mut app, "Equity", 0)?;
    order(&mut app, equity, 4, (Buy, "1", "5", 500), false)?;
    daily(&app, "2026-01-09", "12")?;
    app.db.execute_batch(
        "UPDATE bar SET close='16' WHERE instrument_id IN
        (SELECT id FROM instrument WHERE kind='CRYPTO')",
    )?;
    let v = past(&mut app, "2026-01-09")?;
    assert_eq!(v.summaries.len(), 2);
    assert_eq!(
        json!(totals(&v)),
        json!(["16", "0", "16", "0", "12", "4", "16"])
    );
    let v = past(&mut app, "2026-01-10")?;
    assert!(v.usd.is_none());
    assert!(v.accounts[1].balance.is_none());
    assert_eq!(text(v.accounts[0].balance.unwrap()), "12");
    app.db.execute_batch(
        "UPDATE account SET meta=json_set(meta,'$.include',json('false'),
        '$.closed','2026-01-11') WHERE portfolio=0",
    )?;
    assert!(past(&mut app, "2026-01-10")?.usd.is_none());
    let v = past(&mut app, "2026-01-11")?;
    assert_eq!(v.positions.len(), 1);
    assert_eq!(text(v.usd.unwrap().invested), "12");
    let v = app.valuation(&clock(), Current)?;
    assert_eq!(v.positions.len(), 2);
    assert_eq!(v.accounts.len(), 1);
    assert_eq!(text(v.usd.unwrap().invested), "12");
    Ok(())
}

#[test]
fn native_cash_aggregate_fx_and_manual_asset() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = bank(&mut app, "A", "JPY", 1)?;
    let b = bank(&mut app, "B", "JPY", 1)?;
    let mut asset = new(Kind::Property, "Home");
    asset.amount = Minor(10000);
    asset.opened = "2026-01-05".into();
    send(&mut app, Command::Create(asset))?;
    let v = past(&mut app, "2026-01-04")?;
    assert_eq!(v.accounts.len(), 2);
    assert!(v.usd.is_none());
    assert_eq!(text(v.accounts[0].balance.unwrap()), "0.01");
    app.db.execute_batch(
        "INSERT INTO fx(currency,day,rate,source) VALUES
        ('JPY','2026-01-04','2','manual'),('JPY','2026-01-06','1','manual')",
    )?;
    let v = past(&mut app, "2026-01-05")?;
    assert_eq!(
        json!(totals(&v)),
        json!(["100.01", "0", "100.01", "0.01", "0", "0", "0"])
    );
    let to = endpoint(&mut app, b)?;
    post_at(
        &mut app,
        a,
        1,
        Movement::Transfer {
            to,
            received: None,
            parts: vec![],
        },
        "2026-01-06",
    )?;
    let v = past(&mut app, "2026-01-06")?;
    assert_eq!(text(v.usd.unwrap().available_cash), "0.02");
    assert!(v.accounts[0].balance.unwrap().is_zero());
    app.db.execute_batch("UPDATE account SET meta=json_set(meta,'$.include',json('false')) WHERE account_type='Checking'")?;
    let v = past(&mut app, "2026-01-22")?;
    assert!(v.accounts[0].fx == Fx::Missing);
    assert_eq!(text(v.usd.unwrap().assets), "100");
    assert!(past(&mut app, END).is_err());
    Ok(())
}

#[test]
fn invalid_rate_and_range_fail_closed() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    bank(&mut app, "Bank", "CAD", 6500)?;
    app.db.execute(
        "INSERT INTO fx(currency,day,rate,source) VALUES('CAD','2026-01-04',?,'manual')",
        ["9".repeat(65)],
    )?;
    let v = past(&mut app, "2026-01-05")?;
    assert!(matches!(v.accounts[0].fx, Fx::Invalid { .. }));
    assert_eq!(text(v.accounts[0].balance.unwrap()), "65");
    assert!(v.usd.is_none());
    assert!(app.snapshot(&clock()).is_err());
    let range = valuation::history::DateRange::new("2026-01-05", "2026-01-06")?;
    let invalid = app.daily_history(&clock(), range)?;
    assert!(matches!(
        invalid.complete().unwrap_err().cause,
        valuation::history::Cause::InvalidFx(..)
    ));
    app.db
        .execute("UPDATE fx SET rate='0.000000000000000001'", [])?;
    let before = image(&app)?;
    assert!(app
        .daily_history(&clock(), range)
        .unwrap_err()
        .to_string()
        .contains("money range"));
    assert_eq!(image(&app)?, before);
    assert!(past(&mut app, "2026-01-05")
        .unwrap_err()
        .to_string()
        .contains("money range"));
    Ok(())
}

#[test]
fn venue_currency_and_clock_boundaries() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    for name in ["A", "B", "C"] {
        let id = portfolio(&mut app, name, 0)?;
        let mut t = buy(&mut app, id)?;
        if let Target::New(Security::Facts { venue, .. }) = &mut t.target {
            *venue = name.into();
        }
        post(&mut app, t)?;
    }
    app.db.execute_batch(
        "UPDATE instrument SET currency='CAD' WHERE venue='C';
        UPDATE holding SET currency='CAD' WHERE account_id=(SELECT id FROM account WHERE name='C');
        INSERT INTO fx(currency,day,rate,source) VALUES('CAD','2026-01-05','2','manual')",
    )?;
    daily(&app, "2026-01-05", "10")?;
    app.db.execute_batch("UPDATE bar SET close=(SELECT CASE venue WHEN 'A' THEN '10' WHEN 'B' THEN '20' ELSE '40' END FROM instrument WHERE id=instrument_id)")?;
    let v = past(&mut app, "2026-01-05")?;
    assert_eq!(v.summaries.len(), 2);
    assert_eq!(text(v.usd.unwrap().equity), "25");
    assert_eq!(
        text(
            check_history(&mut app, "2026-01-05", "2026-01-06")?
                .complete()
                .unwrap()[1]
                .usd
                .equity
        ),
        "25"
    );
    assert_eq!(
        text(
            v.summaries[&("EQUITY".into(), "CAD".into())]
                .total_value
                .unwrap()
        ),
        "20"
    );
    let early = FixedClock("2026-01-05T04:59:59Z".parse()?);
    assert!(app.valuation(&early, Current)?.positions.is_empty());
    daily(&app, "2026-02-01", "90")?;
    assert_eq!(text(current(&mut app)?.current_price.unwrap()), "40");
    Ok(())
}

#[test]
fn same_end_tie_late_receipt_and_legacy_shortfall() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let id = portfolio(&mut app, "A", 0)?;
    order(&mut app, id, 2, (Buy, "1", "2", 200), false)?;
    order(&mut app, id, 3, (Buy, "1", "3", 300), false)?;
    daily(&app, "2026-01-09", "12")?;
    app.db.execute_batch("UPDATE instrument SET provider='yahoo';
        UPDATE bar SET provider='yahoo',feed='yahoo',observed_at=end_at+3600000000;
        INSERT INTO bar(instrument_id,provider,basis,span,slot,day,start_at,end_at,source_at,feed,origin,source_span,status,close)
        SELECT instrument_id,provider,basis,'5m',end_at-300000000,day,end_at-300000000,end_at,
        end_at-300000000,feed,'direct','5m','confirmed','13' FROM bar")?;
    let p = current(&mut app)?;
    assert_eq!(text(p.value.unwrap()), "26");
    assert_eq!(
        text(past(&mut app, "2026-01-09")?.usd.unwrap().equity),
        "24"
    );
    app.db.execute_batch(
        "UPDATE bar SET origin='direct',source_span='1d',status='confirmed' WHERE span='1d';
        UPDATE posting SET side='SELL' WHERE day='2026-01-02'",
    )?;
    let v = app.valuation(&clock(), Current)?;
    let p = &v.positions[0];
    assert_eq!(p.series.quote.as_ref().unwrap().span, "1d");
    assert!(p.book.shortfall && p.needs_review() && p.value.unwrap().is_zero());
    assert!(v.summaries.values().next().unwrap().needs_review);
    Ok(())
}

#[test]
fn undated_standalone_cannot_disappear_from_history() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, _) = imported(&dir, Some("4"))?;
    app.db.execute_batch(
        "DELETE FROM holding WHERE instrument_id IS NULL;
        UPDATE account SET portfolio=0,meta=json_remove(meta,'$.start');
        UPDATE holding SET created_at=NULL",
    )?;
    assert_eq!(text(current(&mut app)?.book.basis), "1");
    assert_eq!(
        past(&mut app, "2026-01-05").unwrap_err().to_string(),
        "undated security snapshot"
    );
    Ok(())
}

fn fx_case(currency: &str, loan: i64, cash: &[i64]) -> Result<Value> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    for (i, &n) in cash.iter().enumerate() {
        bank(&mut app, &format!("Bank {i}"), "CAD", n)?;
    }
    let mut debt = new(Kind::Loan, "Debt");
    debt.currency = currency.into();
    debt.amount = Minor(loan);
    send(&mut app, Command::Create(debt))?;
    app.db.execute_batch(
        "INSERT INTO fx(currency,day,rate,source) VALUES ('CAD','2026-01-05','1.36','manual')",
    )?;
    if currency == "GBP" {
        app.db.execute_batch(
            "INSERT INTO fx(currency,day,rate,source) VALUES ('GBP','2026-01-05','0.68','manual')",
        )?;
    }
    let before = image(&app)?;
    let read = |app: &mut Local| -> Result<Value> {
        let completed = totals(&past(app, "2026-01-05")?).unwrap();
        let window = app.daily_history(
            &clock(),
            valuation::history::DateRange::new("2026-01-05", "2026-01-06")?,
        )?;
        for row in window.complete().unwrap() {
            assert_eq!(row.usd, past(app, &row.date.to_string())?.usd.unwrap());
        }
        let now = FixedClock("2026-01-05T17:00:00Z".parse()?);
        assert_eq!(totals(&app.valuation(&now, Current)?).unwrap(), completed);
        assert_eq!(image(app)?, before);
        Ok(json!(completed))
    };
    let first = read(&mut app)?;
    drop(app);
    assert_eq!(read(&mut open_file(&dir, false)?)?, first);
    Ok(first)
}

#[test]
fn fx_half_cent_partitions() -> Result<()> {
    let expected = json!(["367.68", "147.06", "220.63", "367.68", "0", "0", "0"]);
    for (currency, loan) in [("CAD", 20000), ("GBP", 10000)] {
        for cash in [&[10000, 40005][..], &[40005, 10000], &[50005]] {
            assert_eq!(fx_case(currency, loan, cash)?, expected);
        }
    }
    Ok(())
}

#[test]
fn fx_half_cent_boundaries() -> Result<()> {
    assert_eq!(fx_case("CAD", 40005, &[10000])?[2], "-220.63");
    assert_eq!(fx_case("CAD", 20000, &[50004])?[2], "220.62");
    assert_eq!(fx_case("CAD", 20000, &[50006])?[2], "220.63");
    let split = fx_case("CAD", 10000, &[10000, 20005])?;
    assert_eq!(split[0], "220.63");
    assert_eq!(split[3], "220.63");
    Ok(())
}
