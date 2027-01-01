use super::*;
use basis_cases::{order, text};
use valuation::intraday::{
    Chart, ChartTarget as TargetView, Horizon::*, Label, Quality, Unavailable, Window,
};
use Market::{Crypto, Equity};

fn when(at: &str) -> FixedClock {
    FixedClock(format!("2026-{at}:00Z").parse().unwrap())
}

fn instrument(app: &Local, symbol: &str) -> Result<Id<Instrument>> {
    Ok(app
        .db
        .query_one("SELECT id FROM instrument WHERE symbol=?", [symbol], |r| {
            r.get(0)
        })?)
}

fn fund(
    app: &mut Local,
    name: &str,
    market: Market,
    cash: i64,
    assets: &[(&str, &str)],
) -> Result<A> {
    let mut form = new(
        if market == Crypto {
            Kind::Crypto
        } else {
            Kind::Brokerage
        },
        name,
    );
    form.amount = Minor(cash);
    for &(s, units) in assets {
        let mut pos = security(s);
        pos.units = Decimal::parse(units)?;
        if let Security::Facts { kind, .. } = &mut pos.security {
            *kind = market;
        }
        form.positions.push(pos);
    }
    Id::parse(document::text(&send(app, Command::Create(form))?["id"])?)
}

fn bar(
    app: &Local,
    symbol: &str,
    at: &str,
    minutes: i64,
    open: Option<&str>,
    price: &str,
) -> Result<()> {
    let start = when(at).now().timestamp_micros();
    let n=app.db.execute("INSERT INTO bar(instrument_id,provider,basis,span,slot,day,start_at,end_at,source_at,feed,origin,status,open,close)
      SELECT id,provider,basis,?1,?2,date(?2/1000000,'unixepoch'),?2,?3,?2,'unknown','legacy','legacy',?4,?5
      FROM instrument WHERE symbol=?6",params![if minutes==5 {"5m"} else {"1h"},start,start+minutes*60_000_000,open,price,symbol])?;
    assert_eq!(n, 1);
    Ok(())
}

fn values(c: &Chart) -> Vec<String> {
    c.samples
        .iter()
        .map(|s| s.value.map(text).unwrap_or_else(|| "-".into()))
        .collect()
}

fn wire(window: Window) -> Value {
    let Some(b) = window.bounds else {
        return Value::Null;
    };
    let mut prices = json!({});
    for s in window.streams {
        let points: Vec<_> = s
            .ticks
            .iter()
            .filter_map(|q| q.price.map(|n| json!([q.at_ms, text(n)])))
            .collect();
        if !points.is_empty() {
            prices[s.symbol] = json!(points);
        }
    }
    json!([b.start_ms, b.end_ms, prices])
}

fn windows(app: &mut Local) -> Result<Value> {
    let syn = instrument(app, "SYN")?;
    let alt = instrument(app, "ALT")?;
    let coin = instrument(app, "COIN")?;
    let mut rows = Vec::new();
    for (market, ids, times) in [
        (
            Equity,
            vec![syn, alt],
            vec![
                "01-02T15:00",
                "03-09T13:00",
                "03-09T14:45",
                "11-27T17:46",
                "11-28T18:00",
            ],
        ),
        (
            Crypto,
            vec![coin],
            vec!["01-02T00:00", "11-01T17:00", "11-01T17:35"],
        ),
    ] {
        for time in times {
            for h in [Day, Week] {
                rows.push(wire(app.quote_window(&when(time), market, h, &ids)?));
            }
        }
    }
    Ok(Value::Array(rows))
}

#[test]
fn reference_intraday() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    fund(&mut app, "Fund", Equity, 0, &[("SYN", "1"), ("ALT", "2")])?;
    fund(&mut app, "Coins", Crypto, 0, &[("COIN", "1")])?;
    for (ticker, at, n, o, p) in [
        ("SYN", "03-06T14:30", 5, None, "10"),
        ("SYN", "03-06T14:35", 5, None, "11"),
        ("SYN", "03-06T20:30", 30, None, "12"),
        ("SYN", "03-09T13:30", 60, Some("13"), "14"),
        ("SYN", "03-09T13:30", 5, Some("13"), "15"),
        ("ALT", "03-09T13:35", 5, None, "20"),
        ("SYN", "03-09T14:35", 5, None, "16"),
        ("SYN", "03-09T14:40", 5, None, "17"),
        ("SYN", "11-27T14:30", 60, Some("91"), "101"),
        ("SYN", "11-27T15:30", 60, None, "105"),
        ("SYN", "11-27T17:30", 30, None, "110"),
        ("SYN", "11-27T17:35", 5, None, "108"),
        ("SYN", "11-27T17:40", 5, None, "109"),
        ("SYN", "11-27T18:05", 5, None, "999"),
        ("COIN", "10-25T16:00", 60, None, "21"),
        ("COIN", "10-31T16:55", 5, None, "22"),
        ("COIN", "10-31T17:00", 5, None, "23"),
        ("COIN", "11-01T00:00", 5, None, "24"),
        ("COIN", "11-01T16:00", 60, None, "25"),
        ("COIN", "11-01T16:55", 5, None, "26"),
        ("COIN", "11-01T17:00", 60, None, "27"),
    ] {
        bar(&app, ticker, at, n, o, p)?;
    }
    let before = image(&app)?;
    assert_eq!(before.len(), 20);
    let first = windows(&mut app)?;
    assert_eq!(first, windows(&mut app)?);
    assert_eq!(image(&app)?, before);
    drop(app);
    let mut reopened = open_file(&dir, false)?;
    assert_eq!(first, windows(&mut reopened)?);
    assert_eq!(image(&reopened)?, before);
    println!("INTRADAY {first}");
    Ok(())
}

#[test]
fn staggered_complete_basket_and_missing_security() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let id = fund(
        &mut app,
        "Fund",
        Equity,
        500,
        &[("SYN", "2"), ("ALT", "0.5")],
    )?;
    let syn = instrument(&app, "SYN")?;
    let at = when("01-07T16:00");
    let target = TargetView::Account(id);
    assert_eq!(
        app.investment_chart(&at, Day, target)?.unavailable,
        Some(Unavailable::NoSession)
    );
    bar(&app, "SYN", "01-07T14:30", 5, None, "10")?;
    assert_eq!(
        app.investment_chart(&at, Day, TargetView::Price(syn))?
            .unavailable,
        Some(Unavailable::InsufficientPoints)
    );
    bar(&app, "SYN", "01-07T14:40", 5, None, "11")?;
    bar(&app, "SYN", "01-07T14:45", 5, None, "12")?;
    let missing = app.investment_chart(&at, Day, target)?;
    assert_eq!(missing.unavailable, Some(Unavailable::MissingEvidence));
    assert_eq!(values(&missing), ["-", "-", "-"]);
    bar(&app, "ALT", "01-07T14:35", 5, None, "4")?;
    bar(&app, "ALT", "01-07T14:45", 5, None, "6")?;
    let before = image(&app)?;
    valuation::query_counts(&app.db)?;
    let chart = app.investment_chart(&at, Day, target)?;
    assert_eq!(valuation::query_counts(&app.db)?, [4, 0]);
    assert_eq!(chart.unavailable, None);
    assert_eq!(values(&chart), ["-", "27", "29", "32"]);
    assert_eq!(chart.samples[1].carried, [syn]);
    assert_eq!(
        chart.window.bounds.unwrap().end_ms,
        when("01-07T21:00").now().timestamp_millis()
    );
    assert_eq!(
        values(&app.investment_chart(&at, Day, TargetView::Price(syn))?),
        ["10", "11", "12"]
    );
    assert_eq!(
        values(&app.investment_chart(&at, Day, TargetView::Aggregate(Equity))?),
        values(&chart)
    );
    drop(app);
    let mut reopened = open_file(&dir, false)?;
    assert_eq!(chart, reopened.investment_chart(&at, Day, target)?);
    assert_eq!(image(&reopened)?, before);
    Ok(())
}

#[test]
fn midweek_buy_and_session_reset() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let id = portfolio(&mut app, "Fund", 10000)?;
    order(&mut app, id, 5, (Side::Buy, "1", "10", 1000), true)?;
    order(&mut app, id, 7, (Side::Buy, "1", "20", 2000), true)?;
    for (at, price) in [("01-06T14:30", "15"), ("01-06T14:35", "16")] {
        bar(&app, "SYN", at, 5, None, price)?;
    }
    bar(&app, "SYN", "01-06T14:30", 60, Some("14"), "16")?;
    let target = TargetView::Account(id);
    let before = when("01-07T14:00");
    // Tuesday's 1D quotes reprice Wednesday's 2 units and USD 70, while
    // weekly Tuesday observations use only 1 unit and USD 90.
    assert_eq!(
        values(&app.investment_chart(&before, Day, target)?),
        ["100", "102"]
    );
    assert_eq!(
        values(&app.investment_chart(&before, Week, target)?),
        ["104", "106"]
    );
    let at = when("01-07T17:00");
    let stale = app.investment_chart(&at, Day, TargetView::Aggregate(Equity))?;
    assert_eq!(stale.unavailable, Some(Unavailable::StaleSession));
    fund(&mut app, "Alt", Equity, 0, &[("ALT", "1")])?;
    bar(&app, "ALT", "01-06T14:30", 60, Some("10"), "11")?;
    bar(&app, "SYN", "01-07T14:30", 60, Some("12"), "13")?;
    bar(&app, "ALT", "01-07T15:30", 60, None, "14")?;
    valuation::query_counts(&app.db)?;
    let weekly = app.investment_chart(&at, Week, TargetView::Aggregate(Equity))?;
    assert_eq!(valuation::query_counts(&app.db)?, [4, 0]);
    assert_eq!(values(&weekly), ["114", "117", "-", "-", "110"]);
    assert_eq!(weekly.samples[2].missing, [instrument(&app, "ALT")?]);
    Ok(())
}

#[test]
fn repeated_symbols_exclusions_closure_and_currency() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = fund(&mut app, "A", Equity, 0, &[("SYN", "0.125")])?;
    let b = fund(&mut app, "B", Equity, 100, &[("SYN", "0.125")])?;
    app.db.execute(
        "UPDATE account SET meta=json_set(meta,'$.include',json('false')) WHERE id=?",
        [b],
    )?;
    bar(&app, "SYN", "01-05T14:30", 5, None, "8.04")?;
    bar(&app, "SYN", "01-05T14:35", 5, None, "8")?;
    let at = when("01-05T16:00");
    let all = TargetView::Aggregate(Equity);
    assert_eq!(
        values(&app.investment_chart(&at, Day, TargetView::Account(a))?),
        ["1.01", "1"]
    );
    assert_eq!(values(&app.investment_chart(&at, Day, all)?), ["3.01", "3"]);
    app.db.execute(
        "UPDATE account SET meta=json_set(meta,'$.closed','2026-01-05') WHERE id=?",
        [b],
    )?;
    assert_eq!(values(&app.investment_chart(&at, Day, all)?), ["1.01", "1"]);
    assert_eq!(
        app.investment_chart(&at, Day, TargetView::Account(b))?
            .unavailable,
        Some(Unavailable::NoActiveAccount)
    );
    fund(&mut app, "Foreign", Equity, 0, &[("FX", "1")])?;
    app.db.execute_batch("UPDATE instrument SET currency='CAD' WHERE symbol='FX';
        UPDATE holding SET currency='CAD' WHERE account_id=(SELECT id FROM account WHERE name='Foreign')")?;
    assert_eq!(
        app.investment_chart(&at, Day, all)?.unavailable,
        Some(Unavailable::MixedCurrencies)
    );
    Ok(())
}

#[test]
fn eligibility_replacements_and_forming_tail() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    fund(&mut app, "Fund", Equity, 0, &[("SYN", "1")])?;
    let id = instrument(&app, "SYN")?;
    let at = when("01-05T15:02");
    for (m, p) in [
        ("14:30", "10"),
        ("14:35", "20"),
        ("14:40", "30"),
        ("14:45", "40"),
        ("14:50", "50"),
        ("14:55", "60"),
        ("15:00", "70"),
        ("15:05", "80"),
    ] {
        bar(&app, "SYN", &format!("01-05T{m}"), 5, None, p)?;
    }
    bar(&app, "SYN", "01-05T14:30", 60, Some("9"), "555")?;
    app.db.execute_batch(
        "UPDATE bar SET provider='inactive' WHERE close='20';
        UPDATE bar SET basis='adjusted' WHERE close='30';
        UPDATE bar SET source_at=unixepoch('2026-01-05 15:02')*1000000+1 WHERE close='40';
        UPDATE bar SET observed_at=unixepoch('2026-01-05 15:02')*1000000+1 WHERE close='50';
        UPDATE bar SET changes=1,prior=json_object(
        'day',day,'start_at',CAST(start_at AS TEXT),'end_at',CAST(end_at AS TEXT),
        'source_at',CAST(source_at AS TEXT),'observed_at',null,'feed',feed,'origin',origin,
        'source_span',null,'status',status,'coverage',null,'source_rev',null,'open',null,
        'close',close,'reason','replaced'),status='gap',close=null WHERE close='60'",
    )?;
    let before = image(&app)?;
    let one = app.investment_chart(&at, Day, TargetView::Price(id))?;
    assert_eq!(values(&one), ["10", "-"]);
    assert_eq!(one.window.streams[0].ticks[1].quality, Quality::Gap);
    let week = app.investment_chart(&at, Week, TargetView::Price(id))?;
    assert_eq!(values(&week), ["9", "-"]);
    assert_eq!(week.window.streams[0].ticks[0].label, Label::SessionOpen);
    assert_eq!(image(&app)?, before);
    // A provisional close needs an actual receipt to be displayed mid-bar.
    app.db.execute_batch("UPDATE instrument SET provider='yahoo';
        UPDATE bar SET provider='yahoo' WHERE provider='Test';
        UPDATE bar SET feed='yahoo',origin='direct',source_span='5m',status='provisional' WHERE close='70'")?;
    assert_eq!(
        values(&app.investment_chart(&at, Day, TargetView::Price(id))?),
        ["10", "-"]
    );
    app.db.execute(
        "UPDATE bar SET observed_at=? WHERE close='70'",
        [at.now().timestamp_micros()],
    )?;
    let live = app.investment_chart(&at, Week, TargetView::Price(id))?;
    assert_eq!(values(&live), ["9", "70"]);
    let tail = live.window.streams[0].ticks.last().unwrap();
    assert!(tail.forming && live.samples[1].provisional);
    assert_eq!(tail.at_ms, at.now().timestamp_millis());
    assert_eq!(tail.label, Label::Tail);
    let completed = app.quote_window(&when("01-05T15:30"), Equity, Week, &[id])?;
    assert_eq!(completed.streams[0].ticks.len(), 2);
    assert_eq!(completed.streams[0].ticks[1].label, Label::HourEnd);
    assert_eq!(text(completed.streams[0].ticks[1].price.unwrap()), "555");
    Ok(())
}

#[test]
fn common_session_holidays_and_gap_only_stream() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    fund(&mut app, "Fund", Equity, 0, &[("SYN", "2"), ("ALT", "1")])?;
    let a = instrument(&app, "SYN")?;
    let b = instrument(&app, "ALT")?;
    for at in [
        "04-01T13:30",
        "04-02T13:30",
        "04-03T13:30",
        "04-04T13:30",
        "07-03T13:30",
        "11-26T14:30",
    ] {
        bar(&app, "SYN", at, 5, None, "10")?;
    }
    bar(&app, "ALT", "04-02T13:35", 5, None, "15")?;
    app.db.execute_batch(
        "UPDATE bar SET status='gap',close=NULL WHERE day='2026-04-02' AND close='10'",
    )?;
    let at = when("11-26T17:00");
    for ids in [[a, b, a], [b, a, b]] {
        let raw = app.quote_window(&at, Equity, Day, &ids)?;
        assert_eq!(raw.streams.len(), 2);
        assert!(!raw.stale_session);
        assert_eq!(
            raw.bounds.unwrap().start_ms,
            when("04-02T13:30").now().timestamp_millis()
        );
        let gap = raw.streams.iter().find(|s| s.instrument == a).unwrap();
        assert_eq!(gap.ticks.len(), 1);
        assert_eq!(gap.ticks[0].quality, Quality::Gap);
    }
    assert_eq!(
        app.quote_window(&at, Equity, Day, &[a])?
            .bounds
            .unwrap()
            .start_ms,
        when("04-01T13:30").now().timestamp_millis()
    );
    assert!(app.quote_window(&at, Crypto, Day, &[a]).is_err());
    Ok(())
}

#[test]
fn crypto_eastern_positions_and_distinct_live_mark() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let account = fund(&mut app, "Crypto", Crypto, 10000, &[("SYN", "0.5")])?;
    order(&mut app, account, 7, (Side::Buy, "1", "20", 2000), true)?;
    for (at, price) in [
        ("01-06T23:00", "10"),
        ("01-07T03:00", "12"),
        ("01-07T04:00", "14"),
        ("01-07T05:00", "16"),
    ] {
        bar(&app, "SYN", at, 60, None, price)?;
    }
    bar(&app, "SYN", "01-07T00:00", 5, None, "10")?;
    bar(&app, "SYN", "01-07T05:05", 5, None, "18")?;
    let at = when("01-07T05:12");
    let target = TargetView::Account(account);
    let before = image(&app)?;
    let c = app.investment_chart(&at, Week, target)?;
    assert_eq!(values(&c), ["105", "106", "101", "107"]);
    assert_eq!(c.samples[0].day, day("2026-01-06")?);
    assert_eq!(c.samples[2].day, day("2026-01-07")?);
    assert!(c.samples[3].live);
    assert_eq!(c.window.streams[0].ticks.len(), 3);
    let one = app.investment_chart(&at, Day, target)?;
    assert_eq!(values(&one), ["95", "107"]);
    assert_eq!(
        one.samples[0].at_ms,
        when("01-07T00:00").now().timestamp_millis()
    );
    let exact = app.investment_chart(&when("01-07T05:00"), Week, target)?;
    assert_eq!(values(&exact), ["105", "106", "101"]);
    assert!(exact.window.streams[0].live.is_none());
    assert_eq!(
        values(&app.investment_chart(&when("01-07T05:20"), Week, target)?),
        ["105", "106", "101"]
    );
    assert_eq!(image(&app)?, before);
    Ok(())
}

#[test]
fn undated_current_only_and_missing_quantity() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let (mut app, id) = basis_cases::imported(&dir, Some("4"))?;
    app.db.execute_batch(
        "DELETE FROM holding WHERE instrument_id IS NULL;
        UPDATE account SET portfolio=0,meta=json_remove(meta,'$.start');
        UPDATE holding SET created_at=NULL",
    )?;
    bar(&app, "SYN", "01-05T14:30", 5, None, "12")?;
    bar(&app, "SYN", "01-05T14:35", 5, None, "16")?;
    let at = when("01-05T16:00");
    let target = TargetView::Account(id);
    let before = image(&app)?;
    assert_eq!(values(&app.investment_chart(&at, Day, target)?), ["3", "4"]);
    assert!(app
        .investment_chart(&at, Week, target)
        .unwrap_err()
        .to_string()
        .contains("undated security"));
    assert_eq!(image(&app)?, before);
    app.db
        .execute_batch("UPDATE holding SET snapshot_units=NULL, snapshot_amount=700")?;
    assert_eq!(values(&app.investment_chart(&at, Day, target)?), ["-", "-"]);
    Ok(())
}

#[test]
fn midnight_daily_price_does_not_enter_crypto_or_replace_a_gap() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let id = fund(&mut app, "Other", Crypto, 0, &[("SYN", "2")])?;
    app.db
        .execute_batch("UPDATE account SET account_type='Other investment'")?;
    app.db.execute_batch("INSERT INTO bar(instrument_id,provider,basis,span,slot,day,start_at,end_at,source_at,feed,origin,status,close)
        SELECT id,provider,basis,'1d',unixepoch('2026-01-05')*1000000,'2026-01-05',
        unixepoch('2026-01-05')*1000000,unixepoch('2026-01-06')*1000000,
        unixepoch('2026-01-05')*1000000,'unknown','legacy','legacy','999' FROM instrument")?;
    let at = when("01-06T00:00");
    let target = TargetView::Account(id);
    assert!(app.investment_chart(&at, Day, target)?.samples.is_empty());
    bar(&app, "SYN", "01-05T00:00", 5, None, "10")?;
    bar(&app, "SYN", "01-05T00:05", 5, None, "11")?;
    let c = app.investment_chart(&at, Day, target)?;
    assert_eq!(values(&c), ["20", "22"]);
    assert_eq!(c.window.streams[0].ticks[0].market_day, day("2026-01-05")?);
    assert_eq!(c.samples[0].day, day("2026-01-04")?);
    app.db
        .execute_batch("UPDATE bar SET status='gap',close=NULL WHERE span='5m' AND close='10'")?;
    assert_eq!(
        values(&app.investment_chart(&at, Day, target)?),
        ["-", "22"]
    );
    Ok(())
}

#[test]
fn weekly_account_requires_its_own_second_point() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = fund(&mut app, "A", Equity, 0, &[("SYN", "1")])?;
    fund(&mut app, "B", Equity, 0, &[("ALT", "1")])?;
    let at = when("01-07T17:00");
    let target = TargetView::Account(a);
    bar(&app, "SYN", "01-07T14:30", 60, None, "15")?;
    let first = app.investment_chart(&at, Week, target)?;
    assert_eq!(values(&first), ["15"]);
    assert_eq!(first.unavailable, Some(Unavailable::InsufficientPoints));
    bar(&app, "ALT", "01-07T15:30", 60, None, "25")?;
    let after = app.investment_chart(&at, Week, target)?;
    assert_eq!(after.samples, first.samples);
    assert_eq!(after.unavailable, first.unavailable);
    bar(&app, "SYN", "01-07T15:30", 60, None, "16")?;
    let complete = app.investment_chart(&at, Week, target)?;
    assert_eq!(values(&complete), ["15", "16"]);
    assert_eq!(complete.unavailable, None);
    Ok(())
}

#[test]
fn weekly_crypto_live_is_target_specific() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = fund(&mut app, "A", Crypto, 0, &[("SYN", "1")])?;
    let b = fund(&mut app, "B", Crypto, 0, &[("ALT", "1")])?;
    let at = when("01-07T05:12");
    for symbol in ["SYN", "ALT"] {
        bar(&app, symbol, "01-07T03:00", 60, None, "12")?;
        bar(&app, symbol, "01-07T04:00", 60, None, "14")?;
    }
    let first = app.investment_chart(&at, Week, TargetView::Account(a))?;
    assert_eq!(values(&first), ["12", "14"]);
    assert_eq!(first.unavailable, None);
    bar(&app, "ALT", "01-07T05:05", 5, None, "18")?;
    let other = app.investment_chart(&at, Week, TargetView::Account(b))?;
    assert_eq!(values(&other), ["12", "14", "18"]);
    assert!(other.samples[2].live);
    let all = app.investment_chart(&at, Week, TargetView::Aggregate(Crypto))?;
    assert_eq!(values(&all), ["24", "28", "-"]);
    assert!(all.samples[2].live);
    assert_eq!(all.samples[2].missing, [instrument(&app, "SYN")?]);
    let after = app.investment_chart(&at, Week, TargetView::Account(a))?;
    assert_eq!(after.samples, first.samples);
    assert_eq!(after.unavailable, first.unavailable);
    Ok(())
}

#[test]
fn weekly_aggregate_shares_symbols_but_ignores_closed_accounts() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    fund(&mut app, "A", Equity, 0, &[("SYN", "1")])?;
    fund(&mut app, "B", Equity, 100, &[("SYN", "2")])?;
    let closed = fund(&mut app, "Closed", Equity, 0, &[("ALT", "1")])?;
    app.db.execute(
        "UPDATE account SET meta=json_set(meta,'$.closed','2026-01-06') WHERE id=?",
        [closed],
    )?;
    bar(&app, "SYN", "01-07T14:30", 60, None, "15")?;
    bar(&app, "ALT", "01-07T15:30", 60, None, "25")?;
    let at = when("01-07T17:00");
    let all = app.investment_chart(&at, Week, TargetView::Aggregate(Equity))?;
    assert_eq!(values(&all), ["46"]);
    assert_eq!(all.unavailable, Some(Unavailable::InsufficientPoints));
    let alt = instrument(&app, "ALT")?;
    assert_eq!(
        values(&app.investment_chart(&at, Week, TargetView::Price(alt))?),
        ["25"]
    );
    Ok(())
}

#[test]
fn weekly_events_follow_dated_units_and_cash() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = fund(&mut app, "A", Equity, 10000, &[("ALT", "1")])?;
    order(&mut app, a, 6, (Side::Buy, "1", "10", 1000), true)?;
    order(&mut app, a, 7, (Side::Sell, "1", "20", 2000), true)?;
    let at = when("01-07T18:00");
    let target = TargetView::Account(a);
    bar(&app, "ALT", "01-07T14:30", 60, None, "25")?;
    for d in [5, 7] {
        bar(&app, "SYN", &format!("01-0{d}T15:30"), 60, None, "30")?;
    }
    let one = app.investment_chart(&at, Week, target)?;
    assert_eq!(values(&one), ["135"]);
    assert_eq!(one.unavailable, Some(Unavailable::InsufficientPoints));
    bar(&app, "ALT", "01-05T14:30", 60, None, "20")?;
    bar(&app, "SYN", "01-06T14:30", 60, None, "12")?;
    bar(&app, "ALT", "01-06T15:30", 60, None, "22")?;
    let chart = app.investment_chart(&at, Week, target)?;
    assert_eq!(values(&chart), ["120", "-", "124", "135"]);
    assert_eq!(chart.unavailable, None);
    assert_eq!(chart.samples[1].missing, [instrument(&app, "ALT")?]);
    assert_eq!(chart.samples[2].carried, [instrument(&app, "SYN")?]);
    Ok(())
}

#[test]
fn weekly_crypto_can_carry_evidence_from_before_purchase() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = fund(&mut app, "A", Crypto, 10000, &[("ALT", "1")])?;
    let mut buy = trade(&mut app, a, Side::Buy, "1", "10", 1000)?;
    buy.day = "2026-01-07".into();
    buy.funding = Funding::Internal(endpoint(&mut app, a)?.holding);
    if let Target::New(Security::Facts { kind, .. }) = &mut buy.target {
        *kind = Crypto;
    }
    post(&mut app, buy)?;
    // SYN closes before New York midnight. ALT closes at and after midnight.
    bar(&app, "SYN", "01-07T03:00", 60, None, "12")?;
    bar(&app, "ALT", "01-07T04:00", 60, None, "14")?;
    bar(&app, "ALT", "01-07T05:00", 60, None, "15")?;
    let chart = app.investment_chart(&when("01-07T06:12"), Week, TargetView::Account(a))?;
    assert_eq!(values(&chart), ["116", "117"]);
    assert_eq!(chart.unavailable, None);
    assert_eq!(chart.samples[0].carried, [instrument(&app, "SYN")?]);
    Ok(())
}
