use super::*;

pub(super) fn text(mut n: PerformanceDecimal) -> String {
    n.trim();
    n.to_standard_notation_string()
}

fn row(m: &Investment) -> Result<Value> {
    let r = m.report()?;
    assert!(m.missing.is_none());
    Ok(json!([
        text(m.units),
        text(m.basis),
        text(r.purchase_price),
        text(m.realized),
        text(m.net_invested),
        text(r.cost_basis),
        text(r.realized_pnl),
        text(r.net_invested),
        m.shortfall
    ]))
}

type Order<'a> = (Side, &'a str, &'a str, i64);
pub(super) fn order(
    app: &mut Local,
    id: A,
    d: usize,
    (side, u, p, cents): Order,
    funded: bool,
) -> Result<Id<Posting>> {
    let mut t = trade(app, id, side, u, p, cents)?;
    t.day = format!("2026-01-{d:02}");
    if funded {
        t.funding = Funding::Internal(endpoint(app, id)?.holding);
    }
    Id::parse(document::text(&post(app, t)?["id"])?)
}

fn syn(book: &Book, id: A) -> Result<&Balance> {
    book.detail(id)?.by_symbol("SYN")?.context("SYN")
}

#[test]
fn reference_basis() -> Result<()> {
    use Side::*;
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let mut ids = vec![];
    for (name, orders) in [
        (
            "Fund",
            vec![
                (Buy, "2", "10", 2000),
                (Buy, "1", "16", 1600),
                (Sell, "1", "15", 1500),
                (Sell, "2", "14", 2800),
                (Buy, "0.5", "20", 1000),
            ],
        ),
        (
            "Tie",
            vec![(Buy, "0.125", "8.04", 101), (Sell, "0.125", "8", 100)],
        ),
        (
            "Thirds",
            vec![
                (Buy, "2", "10", 2000),
                (Buy, "1", "11", 1100),
                (Sell, "1", "11", 1100),
                (Sell, "1", "9", 900),
            ],
        ),
    ] {
        let id = portfolio(&mut app, name, 10000)?;
        ids.push((id, orders.len()));
        for (i, t) in orders.into_iter().enumerate() {
            order(&mut app, id, i + 2, t, true)?;
        }
    }
    let project = |app: &mut Local| -> Result<Vec<Value>> {
        let before = image(app)?;
        let book = app.snapshot(&clock())?;
        let mut rows = vec![];
        for &(id, count) in &ids {
            let h = syn(&book, id)?;
            assert!(book.detail(id)?.funding()?.investment(None).is_err());
            assert!(h.investment(Some("2026-02-30")).is_err());
            assert_eq!(h.investment(Some("2026-01-01"))?, Investment::default());
            for d in 2..=count + 1 {
                let date = format!("2026-01-{d:02}");
                let m = h.investment(Some(&date))?;
                assert_eq!(text(m.units), h.posted_units(&date)?.as_str());
                assert_eq!(m.basis, m.net_invested + m.realized);
                rows.push(row(&m)?);
            }
            assert_eq!(rows.last(), Some(&row(&h.investment(None)?)?));
        }
        assert_eq!(image(app)?, before);
        Ok(rows)
    };
    let expected = project(&mut app)?;
    drop(app);
    let rows = project(&mut open_file(&dir, false)?)?;
    assert_eq!(rows, expected);
    for (got, want) in rows.iter().zip([
        ["2", "20", "10", "0", "20"],
        ["3", "36", "12", "0", "36"],
        ["2", "24", "12", "3", "21"],
        ["0", "0", "0", "7", "-7"],
        ["0.5", "10", "20", "7", "3"],
        ["0.125", "1.005", "8.04", "0", "1.005"],
        ["0", "0", "0", "-0.005", "0.005"],
    ]) {
        assert_eq!(&got.as_array().unwrap()[..5], want);
    }
    assert_eq!(rows[5][5], "1.01");
    assert_eq!(rows[6][6], "-0.01");
    assert_eq!(rows[10][2], "10.33333333333333333333333333");
    println!("BASIS {}", json!(rows));
    Ok(())
}

#[test]
fn funding_backdate_order_and_reversal() -> Result<()> {
    use Side::*;
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    for funded in [false, true] {
        let id = portfolio(&mut app, if funded { "Internal" } else { "Outside" }, 10000)?;
        order(&mut app, id, 2, (Buy, "1", "1.004", 100), funded)?;
        let sale = order(&mut app, id, 4, (Sell, "1", "1.006", 101), funded)?;
        let book = app.snapshot(&clock())?;
        let m = syn(&book, id)?.investment(None)?;
        assert_eq!(text(m.realized), "0.002");
        assert!(m.report()?.realized_pnl.is_zero()); // cash difference is a cent
        order(&mut app, id, 3, (Buy, "1", "1.008", 101), funded)?;
        let book = app.snapshot(&clock())?;
        let h = syn(&book, id)?;
        let before = h.investment(Some("2026-01-03"))?;
        let after = h.investment(None)?;
        assert_eq!(text(after.basis), "1.006");
        assert!(after.realized.is_zero());
        order(&mut app, id, 4, (Buy, "1", "3", 300), funded)?;
        let book = app.snapshot(&clock())?;
        let m = syn(&book, id)?.investment(None)?;
        assert_eq!(
            row(&m)?,
            json!(["2", "4.006", "2.003", "0", "4.006", "4.01", "0", "4.01", false])
        );
        let last = syn(&book, id)?.postings.last().unwrap().id;
        erase(&mut app, last)?;
        erase(&mut app, sale)?;
        drop(app);
        app = open_file(&dir, false)?;
        assert_eq!(syn(&app.snapshot(&clock())?, id)?.investment(None)?, before);
    }
    Ok(())
}

#[test]
fn incomplete_snapshots_and_legacy_shortfall() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let id = portfolio(&mut app, "Old", 0)?;
    order(&mut app, id, 2, (Side::Buy, "1", "2", 200), false)?;
    order(&mut app, id, 3, (Side::Buy, "1", "3", 300), false)?;
    app.db
        .execute("UPDATE posting SET side='SELL' WHERE day='2026-01-02'", [])?;
    let current =
        || -> Result<Investment> { syn(&read::load(&app.db, END)?, id)?.investment(None) };
    let book = read::load(&app.db, END)?;
    let h = syn(&book, id)?;
    assert!(h.posted_units(END).is_err());
    assert_eq!(h.investment(Some("2026-01-01"))?, Investment::default());
    let deficit = h.investment(Some("2026-01-02"))?;
    assert_eq!(
        row(&deficit)?,
        json!(["-1", "0", "0", "2", "-2", "0", "2", "-2", true])
    );
    let covered = current()?;
    assert!(covered.shortfall && covered.units.is_zero() && covered.average.is_zero());
    assert_eq!(text(covered.basis), "3"); // Python preserves the invalid prefix for review.
    app.db.execute_batch(
        "DELETE FROM posting;
        UPDATE holding SET fallback_price='999', opened=NULL WHERE instrument_id IS NOT NULL",
    )?;
    assert_eq!(current()?, Investment::default());
    app.db.execute(
        "UPDATE holding SET snapshot_amount=2000 WHERE instrument_id IS NOT NULL",
        [],
    )?;
    let unknown = current()?;
    assert_eq!(unknown.missing, Some(SnapshotGap::Quantity));
    assert!(unknown.units.is_zero() && unknown.basis.is_zero() && !unknown.shortfall);
    app.db.execute(
        "UPDATE holding SET snapshot_units='0.25' WHERE instrument_id IS NOT NULL",
        [],
    )?;
    let partial = current()?;
    assert_eq!(partial.missing, Some(SnapshotGap::PurchasePrice));
    assert_eq!(text(partial.units), "0.25");
    assert!(partial.basis.is_zero() && partial.net_invested.is_zero());
    app.db.execute(
        "UPDATE holding SET snapshot_price='4',created_at=? WHERE instrument_id IS NOT NULL",
        ["2026-01-05T01:00:00Z"
            .parse::<chrono::DateTime<chrono::Utc>>()?
            .timestamp_micros()],
    )?;
    let book = app.snapshot(&clock())?;
    let h = syn(&book, id)?;
    assert_eq!(h.investment(Some("2026-01-03"))?, Investment::default());
    assert_eq!(text(h.investment(Some("2026-01-04"))?.basis), "1");

    app.db.execute_batch(
        "UPDATE account SET meta=json_remove(meta,'$.start');
        UPDATE holding SET created_at=NULL, snapshot_units='1',
        snapshot_price='1.00499999999999999999999999999' WHERE instrument_id IS NOT NULL",
    )?;
    let book = app.snapshot(&clock())?;
    let h = syn(&book, id)?;
    assert!(h.investment(Some(END)).is_err());
    assert_eq!(text(h.investment(None)?.report()?.cost_basis), "1");
    Ok(())
}

#[test]
fn exact_crypto_and_v1_extremes() -> Result<()> {
    use Side::*;
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let n = new(Kind::Crypto, "Tokens");
    let id = Id::parse(document::text(&send(&mut app, Command::Create(n))?["id"])?)?;
    let q = "1.0000000000000000000000000001";
    let mut first = trade(&mut app, id, Buy, q, "1", 100)?;
    if let Target::New(Security::Facts { kind, .. }) = &mut first.target {
        *kind = Market::Crypto;
    }
    post(&mut app, first)?;
    order(&mut app, id, 5, (Sell, q, "1", 100), false)?;
    let book = app.snapshot(&clock())?;
    assert_eq!(syn(&book, id)?.investment(None)?, Investment::default());
    order(&mut app, id, 6, (Buy, "1e-14", "1e12", 1), false)?;
    let book = app.snapshot(&clock())?;
    let m = syn(&book, id)?.investment(None)?;
    assert_eq!(text(m.average), "1000000000000");
    assert_eq!(text(m.basis), "0.01");
    // The storage range is wider than the trade form. Exercise scale 64
    // alongside a 64-place whole number and a product beyond i64 cents.
    app.db
        .execute_batch("DELETE FROM posting WHERE day='2026-01-05'")?;
    app.db.execute(
        "UPDATE posting SET units=?,price=?",
        params![Decimal::parse("1e63")?.0, Decimal::parse("1e63")?.0],
    )?;
    let book = app.snapshot(&clock())?;
    let h = syn(&book, id)?;
    assert_eq!(h.investment(None)?.report()?.cost_basis, "1e126".parse()?);
    app.db.execute(
        "INSERT INTO posting(id,holding_id,seq,day,side,units,price)
        VALUES(randomblob(16),?,100,'2026-01-07','BUY',?,'1')",
        params![h.id, Decimal::parse("1e-64")?.0],
    )?;
    app.db.execute("UPDATE ledger SET next_seq=101", [])?;
    let book = app.snapshot(&clock())?;
    let m = syn(&book, id)?.investment(None)?;
    assert_eq!(text(m.units), format!("1{0}.{0}1", "0".repeat(63)));
    Ok(())
}

#[test]
fn product_precision_and_reporting_boundaries() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let nines = format!("0.{}", "9".repeat(64));
    let id = portfolio(&mut app, "Precision", 1000)?;
    order(&mut app, id, 2, (Side::Buy, &nines, &nines, 100), true)?;
    let book = app.snapshot(&clock())?;
    let m = syn(&book, id)?.investment(None)?;
    assert_eq!(text(m.basis), format!("0.{}8", "9".repeat(63)));
    assert_eq!(text(m.report()?.purchase_price), "1");

    let id = portfolio(&mut app, "Boundary", 1000)?;
    let edge = "8.0399999999999999999999999999999999999999";
    order(&mut app, id, 2, (Side::Buy, "0.125", edge, 100), true)?;
    let book = app.snapshot(&clock())?;
    let m = syn(&book, id)?.investment(None)?;
    assert_eq!(text(m.average), edge);
    let report = m.report()?;
    assert_eq!(text(report.purchase_price), "8.04");
    assert_eq!(text(report.cost_basis), "1");
    Ok(())
}

pub(super) fn imported(dir: &tempfile::TempDir, price: Option<&str>) -> Result<(Local, A)> {
    let mut app = open_file(dir, false)?;
    let id = portfolio(&mut app, "Imported", 0)?;
    app.db.execute_batch(
        "UPDATE ledger SET next_seq=101;
        INSERT INTO instrument(id,kind,symbol,venue,currency,zone,provider,basis)
        VALUES(randomblob(16),'EQUITY','SYN','Synthetic','USD','UTC','Test','raw')",
    )?;
    let created = "2026-01-05T01:00:00Z"
        .parse::<chrono::DateTime<chrono::Utc>>()?
        .timestamp_micros();
    app.db.execute(
        "INSERT INTO holding(id,account_id,position,category,is_liability,currency,
        instrument_id,created_at,snapshot_units,snapshot_price,fallback_price)
        SELECT randomblob(16),?,100,'EQUITY',0,'USD',id,?,'0.25',?,'999' FROM instrument",
        params![id, created, price],
    )?;
    drop(app);
    Ok((open_file(dir, false)?, id))
}

fn history(h: &Balance) -> Result<Vec<Investment>> {
    ["2026-01-03", "2026-01-04", "2026-01-05", "2026-01-06"]
        .into_iter()
        .map(|d| h.investment(Some(d)))
        .collect()
}

#[test]
fn imported_missing_cost_rolls_back() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, id) = imported(&dir, None)?;
    let before = history(syn(&app.snapshot(&clock())?, id)?)?;
    assert_eq!(before[0], Investment::default());
    assert_eq!(before[1].missing, Some(SnapshotGap::PurchasePrice));
    assert_eq!(text(before[1].units), "0.25");
    assert!(before[1].report()?.cost_basis.is_zero());
    let original = image(&app)?;
    for (side, qty, cents, funded) in [
        (Side::Buy, "1", 1000, false),
        (Side::Sell, "0.25", 250, true),
    ] {
        let mut t = trade(&mut app, id, side, qty, "10", cents)?;
        t.day = "2026-01-06".into();
        if funded {
            t.funding = Funding::Internal(endpoint(&mut app, id)?.holding);
        }
        reject_trade(&mut app, t, "missing snapshot purchase price")?;
    }
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(image(&app)?, original);
    assert_eq!(history(syn(&app.snapshot(&clock())?, id)?)?, before);
    Ok(())
}

#[test]
fn imported_history_survives_conversion_retry_and_reversal() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, id) = imported(&dir, Some("4"))?;
    let original = app.snapshot(&clock())?;
    let h = syn(&original, id)?;
    let before = history(h)?;
    assert_eq!(before[0], Investment::default());
    for m in &before[1..] {
        assert_eq!(
            row(m)?,
            json!(["0.25", "1", "4", "0", "1", "1", "0", "1", false])
        );
    }
    // Rebuild both the membership version and intent on each attempt.
    let reject_early = |app: &mut Local| {
        let mut early = trade(app, id, Side::Buy, "1", "10", 1000)?;
        early.day = "2026-01-03".into();
        reject_trade(app, early, "before holding opening")
    };
    reject_early(&mut app)?;
    // Oversale is detected after the opening and snapshot cleanup.
    let oversale = trade(&mut app, id, Side::Sell, "1", "10", 1000)?;
    reject_trade(&mut app, oversale, "insufficient units")?;
    let mut t = trade(&mut app, id, Side::Buy, "1", "10", 1000)?;
    t.day = "2026-01-06".into();
    let request = intent(&app, t)?;
    let receipt = app.execute_trade(&request, &clock())?;
    let first = Id::parse(document::text(&receipt["id"])?)?;
    let book = app.snapshot(&clock())?;
    reject_early(&mut app)?;
    let converted = syn(&book, id)?;
    assert_eq!((converted.id, converted.instrument), (h.id, h.instrument));
    assert!(
        converted.snapshot_units.is_none()
            && converted.snapshot_price.is_none()
            && converted.snapshot_amount.is_none()
    );
    let after = history(converted)?;
    assert_eq!(before[..3], after[..3]);
    assert_eq!(
        row(&after[3])?,
        json!(["1.25", "11", "8.8", "0", "11", "11", "0", "11", false])
    );
    drop(app);
    let mut app = open_file(&dir, false)?;
    reject_early(&mut app)?;
    let reopened = app.snapshot(&clock())?;
    assert_eq!(syn(&reopened, id)?.opened.as_deref(), Some("2026-01-04"));
    let saved = image(&app)?;
    assert_eq!(app.execute_trade(&request, &clock())?, receipt);
    assert_eq!(image(&app)?, saved);
    assert_eq!(history(syn(&app.snapshot(&clock())?, id)?)?, after);
    let second = order(&mut app, id, 7, (Side::Buy, "1", "2", 200), false)?;
    let book = app.snapshot(&clock())?;
    let h = syn(&book, id)?;
    assert_eq!(h.postings.len(), 3);
    assert_eq!(history(h)?, after);
    erase(&mut app, second)?;
    erase(&mut app, first)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    let book = app.snapshot(&clock())?;
    let h = syn(&book, id)?;
    assert_eq!(h.postings.len(), 1);
    assert_eq!(h.postings[0].day, "2026-01-04");
    assert_eq!(history(h)?, before);
    assert_eq!(h.opened.as_deref(), Some("2026-01-04"));
    reject_early(&mut app)?;
    order(&mut app, id, 4, (Side::Buy, "1", "10", 1000), false)?;
    Ok(())
}

#[test]
fn imported_opening_precedence_and_zero_cost() -> Result<()> {
    for (opened, day) in [(Some("2026-01-05"), 5), (None, 1)] {
        let dir = tempfile::tempdir()?;
        let (mut app, id) = imported(&dir, Some("0"))?;
        app.db.execute(
            "UPDATE holding SET opened=?1,
            created_at=CASE WHEN ?1 IS NULL THEN NULL ELSE created_at END
            WHERE instrument_id IS NOT NULL",
            [opened],
        )?;
        order(&mut app, id, day, (Side::Sell, "0.25", "10", 250), false)?;
        let b = app.snapshot(&clock())?;
        let h = syn(&b, id)?;
        let [opening, sale] = &h.postings[..] else {
            panic!("expected opening and sale")
        };
        assert_eq!(opening.day, format!("2026-01-{day:02}"));
        assert_eq!(h.opened.as_ref(), Some(&opening.day));
        assert_eq!(opening.day, sale.day);
        assert!(opening.sequence < sale.sequence);
        assert_eq!(opening.price, Some(Decimal::parse("0")?));
        assert_eq!(text(h.investment(None)?.realized), "2.5");
    }
    Ok(())
}

#[test]
fn imported_conflicting_and_unknown_dates() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, id) = imported(&dir, Some("4"))?;
    app.db.execute(
        "UPDATE account SET meta=json_set(meta,'$.start','2026-01-05')",
        [],
    )?;
    let t = buy(&mut app, id)?;
    reject_trade(&mut app, t, "holding before account opening")?;
    app.db.execute_batch(
        "UPDATE account SET meta=json_remove(meta,'$.start');
        UPDATE holding SET created_at=NULL WHERE instrument_id IS NOT NULL",
    )?;
    let b = app.snapshot(&clock())?;
    let h = syn(&b, id)?;
    assert_eq!(text(h.investment(None)?.basis), "1");
    assert!(h.investment(Some(END)).is_err());
    let t = buy(&mut app, id)?;
    reject_trade(&mut app, t, "unknown security opening date")?;
    app.db.execute(
        "UPDATE holding SET snapshot_units=NULL,snapshot_price=NULL
        WHERE instrument_id IS NOT NULL",
        [],
    )?;
    let t = buy(&mut app, id)?;
    post(&mut app, t)?;
    assert_eq!(syn(&app.snapshot(&clock())?, id)?.postings.len(), 1);
    Ok(())
}
