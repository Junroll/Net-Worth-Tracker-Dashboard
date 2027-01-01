mod basis_cases;
mod intraday_cases;
mod valuation_cases;
use super::*;
use cash::{Inflow, Movement};
use cash_cases::{bank, bucket, classify, create, deny, endpoint, post_at};

const END: &str = "2026-01-31";
type A = Id<Account>;

fn portfolio(app: &mut Local, name: &str, amount: i64) -> Result<A> {
    let mut n = new(Kind::Brokerage, name);
    n.amount = Minor(amount);
    Id::parse(document::text(&send(app, Command::Create(n))?["id"])?)
}
fn trade(
    app: &mut Local,
    id: A,
    side: Side,
    units: &str,
    price: &str,
    cents: i64,
) -> Result<Trade> {
    let b = app.snapshot(&clock())?;
    let a = b.detail(id)?;
    let target = match a.by_symbol("SYN")? {
        Some(h) => Target::Existing(h.id),
        None => Target::New(security("SYN").security),
    };
    Ok(Trade {
        version: a.version(),
        symbol: " syn ".into(),
        currency: "USD".into(),
        target,
        side,
        units: Decimal::parse(units)?,
        price: Decimal::parse(price)?,
        amount: Minor(cents),
        day: "2026-01-05".into(),
        note: "order".into(),
        funding: Funding::Unfunded,
    })
}
fn buy(app: &mut Local, id: A) -> Result<Trade> {
    trade(app, id, Side::Buy, "0.5", "20.10", 1005)
}
fn intent(app: &Local, t: Trade) -> Result<Request<Trade>> {
    Request::fresh(writer::scope(&app.db)?, t, &clock())
}
fn post(app: &mut Local, t: Trade) -> Result<Value> {
    app.execute_trade(&intent(app, t)?, &clock())
}
fn refused(app: &mut Local, r: &Request<Trade>, why: &str) -> Result<()> {
    let before = image(app)?;
    assert_eq!(before.len(), 20);
    let err = app.execute_trade(r, &clock()).unwrap_err().to_string();
    assert!(err.contains(why), "{err}, expected {why}");
    assert_eq!(image(app)?, before);
    Ok(())
}
fn reject_trade(app: &mut Local, t: Trade, why: &str) -> Result<()> {
    refused(app, &intent(app, t)?, why)
}

#[test]
fn exact_settlement() -> Result<()> {
    for (u, p, n) in [
        ("0.125", "8.04", 101),
        ("0.125", "8.0399999999999999999999999999999999999999", 100),
        ("0.125", "8.0400000000000000000000000000000000000001", 101),
        ("0.000123456789", "81456.789123", 1006),
        ("1e-12", "5000000000", 1),
        ("1000000000000", "1", 100000000000000),
        ("1", "0.995", 100),
    ] {
        assert_eq!(
            settlement(&Decimal::parse(u)?, &Decimal::parse(p)?)?,
            Minor(n)
        );
    }
    for (u, p) in [
        ("0", "1"),
        ("1", "0"),
        ("1", "0.004999"),
        ("1000000000001", "0.01"),
        ("0.1", "1000000000000.01"),
        ("1000000000000", "1.01"),
        ("1e12", "1e12"),
    ] {
        assert!(settlement(&Decimal::parse(u)?, &Decimal::parse(p)?).is_err());
    }
    assert!(Decimal::parse("1e-65").is_err());
    Ok(())
}

#[test]
fn reference_trades() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let id = portfolio(&mut app, "Fund", 10000)?;
    let funding = Funding::Internal(endpoint(&mut app, id)?.holding);
    let mut t = buy(&mut app, id)?;
    t.funding = funding.clone();
    let r = intent(&app, t)?;
    let receipt = app.execute_trade(&r, &clock())?;
    let b = app.snapshot(&clock())?;
    assert_eq!(b.detail(id)?.cash(END)?.balance, Minor(8995));
    assert_eq!(b.detail(id)?.rev, 2);
    let mut sale = trade(&mut app, id, Side::Sell, "0.2", "25", 500)?;
    sale.day = "2026-01-06".into();
    sale.funding = funding;
    post(&mut app, sale.clone())?;
    sale.version = app.snapshot(&clock())?.detail(id)?.version();
    sale.amount = Minor(501);
    reject_trade(&mut app, sale.clone(), "total mismatch")?;
    sale.units = Decimal::parse("0.4")?;
    sale.amount = Minor(1000);
    reject_trade(&mut app, sale, "insufficient units on 2026-01-06")?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    let state = image(&app)?;
    assert_eq!(app.execute_trade(&r, &clock())?, receipt);
    assert_eq!(state, image(&app)?);
    let mut conflict = r.clone();
    conflict.command.funding = Funding::Unfunded;
    refused(&mut app, &conflict, "intent conflict")?;
    let b = app.snapshot(&clock())?;
    let a = b.detail(id)?;
    let h = a.by_symbol("SYN")?.unwrap();
    let cash = a.cash(END)?;
    assert_eq!((a.rev, h.rev, a.funding()?.rev), (3, 2, 3));
    assert_eq!(h.posted_units("2026-01-05")?.as_str(), "0.5");
    assert_eq!(h.posted_units(END)?.as_str(), "0.3");
    assert_eq!(cash.balance, Minor(9495));
    assert_eq!(cash.entries.len(), 3);
    assert_eq!(h.postings.len(), 2);
    assert_eq!(b.visible_postings().len(), 3);
    let mut trades = vec![];
    for (i, (p, e)) in h.postings.iter().zip(&cash.entries[1..]).enumerate() {
        let c = e.leg;
        assert!(p.visible && !c.visible && !e.can_classify && e.label != "Transfer");
        assert!(p.pair.is_some() && p.pair == c.pair && p.day == c.day && p.sequence < c.sequence);
        let other = p.other.as_ref().unwrap();
        let back = c.other.as_ref().unwrap();
        assert_eq!(
            (other.posting, other.holding, other.account),
            (c.id, cash.holding, id)
        );
        assert_eq!((back.posting, back.holding, back.account), (p.id, h.id, id));
        assert_eq!(other.cash, c.cash);
        assert!(back.cash.is_none());
        let units = p.units.as_ref().unwrap();
        let price = p.price.as_ref().unwrap();
        assert_eq!(c.cash, Some(settlement(units, price)?));
        assert_eq!(
            (units.as_str(), price.as_str(), e.signed.0),
            [("0.5", "20.1", -1005), ("0.2", "25", 500)][i]
        );
        trades.push(json!([
            p.day,
            p.side,
            units,
            price,
            p.annotation.as_ref().unwrap()["note"],
            p.visible,
            c.side,
            e.signed,
            c.visible,
            other.account == id
        ]));
    }
    let cmd = classify(
        &mut app,
        id,
        vec![cash.entries[2].leg.id],
        Inflow::Gift,
        None,
    )?;
    deny(&mut app, cmd, "ineligible deposit")?;
    let buy_id = h.postings[0].id;
    let sale_id = h.postings[1].id;
    let first = removal(&mut app, buy_id)?;
    blocked(&mut app, &first, "insufficient units on 2026-01-06")?;
    for e in &cash.entries[1..] {
        let hidden = removal(&mut app, e.leg.id)?;
        blocked(&mut app, &hidden, "hidden posting")?;
    }
    erase(&mut app, sale_id)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    let middle = app.snapshot(&clock())?;
    let fund = middle.detail(id)?;
    let position = fund.by_symbol("SYN")?.unwrap();
    assert_eq!(position.posted_units(END)?.as_str(), "0.5");
    assert_eq!(fund.cash(END)?.balance, Minor(8995));
    assert_eq!(position.postings[0].id, buy_id);
    assert_eq!((fund.rev, position.rev, fund.funding()?.rev), (4, 3, 4));
    let last = removal(&mut app, buy_id)?;
    let ack = app.remove_posting(&last, &clock())?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    let state = image(&app)?;
    assert_eq!(app.execute_trade(&r, &clock())?, receipt);
    assert_eq!(app.remove_posting(&last, &clock())?, ack);
    assert_eq!(image(&app)?, state);
    let end = app.snapshot(&clock())?;
    let final_group = end.detail(id)?;
    assert_eq!(final_group.members.len(), 1);
    assert_eq!(final_group.cash(END)?.balance, Minor(10000));
    assert_eq!(
        number(
            &app.db,
            "SELECT count(*) FROM retired WHERE kind='transactions' AND last_rev=2"
        )?,
        4
    );
    assert_eq!(
        number(
            &app.db,
            "SELECT count(*) FROM retired WHERE kind='holdings' AND last_rev=4"
        )?,
        1
    );
    let reversed = json!([
        [
            fund.cash(END)?.balance,
            position.posted_units(END)?,
            middle.visible_postings().len()
        ],
        [
            final_group.cash(END)?.balance,
            final_group.by_symbol("SYN")?.is_some(),
            end.visible_postings().len()
        ]
    ]);
    println!(
        "TRADES {}",
        json!({"symbol":h.symbol,"kind":h.category,"quantity":h.posted_units(END)?,
        "cash":cash.balance,"visible":b.visible_postings().iter().map(|(_,_,p)|&p.side).collect::<Vec<_>>(),
        "trades":trades,"refused":["total","units","remove buy"],"reversed":reversed})
    );
    Ok(())
}

#[test]
fn external_funding_replay_and_atomic_retry() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let id = portfolio(&mut app, "Fund", 0)?;
    let source = bank(&mut app, "Checking", "USD", 10000)?;
    // $10.05 fits on Jan 5, but leaves the Jan 10 withdrawal five cents short.
    post_at(&mut app, source, 9000, Movement::Withdraw, "2026-01-10")?;
    let mut t = buy(&mut app, id)?;
    t.funding = Funding::Other(endpoint(&mut app, source)?);
    reject_trade(&mut app, t.clone(), "insufficient cash on 2026-01-10")?;
    post_at(
        &mut app,
        source,
        10000,
        Movement::Deposit(Inflow::Deposit, None),
        "2026-01-10",
    )?;
    reject_trade(&mut app, t.clone(), "stale")?;
    app.db.execute_batch("UPDATE account SET meta=json_set(meta,'$.checked','2026-01-03') WHERE name='Checking';
        INSERT INTO account_day(account_id,day,currency,balance,cash,invested) SELECT id,'2026-01-01','USD',10000,10000,0 FROM account WHERE name='Checking';
        INSERT INTO worth_day(day,assets,liabilities,net,cash,invested,equities,crypto) VALUES('2026-01-01',10000,0,10000,10000,0,0,0)")?;
    t.funding = Funding::Other(endpoint(&mut app, source)?);
    let r = intent(&app, t)?;
    let before = image(&app)?;
    for trigger in ["INSERT ON main.posting WHEN NEW.side='WITHDRAW' AND EXISTS(SELECT 1 FROM posting WHERE pair_id=NEW.pair_id AND side='BUY')","INSERT ON main.intent"] {
        app.db.execute_batch(&format!("CREATE TEMP TRIGGER stop BEFORE {trigger} BEGIN SELECT RAISE(ABORT,'injected'); END"))?;
        refused(&mut app,&r,"injected")?;
        app.db.execute_batch("DROP TRIGGER temp.stop")?;
    }
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(image(&app)?, before);
    let input = number(&app.db, "SELECT input_rev FROM worker")?;
    let receipt = app.execute_trade(&r, &clock())?;
    assert_eq!(number(&app.db, "SELECT input_rev FROM worker")?, input + 1);
    assert_eq!(number(&app.db, "SELECT count(*) FROM worth_day")?, 0);
    assert_eq!(number(&app.db, "SELECT count(*) FROM account_day")?, 0);
    let mut sale = trade(&mut app, id, Side::Sell, "0.5", "25", 1250)?;
    sale.funding = Funding::Other(endpoint(&mut app, source)?);
    post(&mut app, sale)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    let before = image(&app)?;
    assert_eq!(app.execute_trade(&r, &clock())?, receipt);
    assert_eq!(image(&app)?, before);
    let b = app.snapshot(&clock())?;
    let a = b.detail(id)?;
    let bank = b.detail(source)?;
    let h = a.by_symbol("SYN")?.unwrap();
    assert_eq!(h.posted_units(END)?.as_str(), "0");
    assert_eq!(a.cash(END)?.balance, Minor(0));
    assert_eq!(bank.cash(END)?.balance, Minor(11245));
    assert_eq!((&a.checked[..], &bank.checked[..]), (END, "2026-01-03"));
    for p in &h.postings {
        let other = p.other.as_ref().unwrap();
        assert_eq!(other.account, source);
        let cash = bank
            .funding()?
            .postings
            .iter()
            .find(|c| c.id == other.posting)
            .unwrap();
        assert_eq!(cash.other.as_ref().unwrap().posting, p.id);
        assert!(!cash.visible);
    }
    Ok(())
}

#[test]
fn later_unallocated_shortage_and_same_day_recovery() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let id = portfolio(&mut app, "Fund", 0)?;
    let source = bank(&mut app, "Cash", "USD", 10000)?;
    bucket(&mut app, source, create("Trip", 8000))?;
    post_at(&mut app, source, 1000, Movement::Withdraw, "2026-01-10")?;
    let mut t = buy(&mut app, id)?;
    t.funding = Funding::Other(endpoint(&mut app, source)?);
    reject_trade(&mut app, t.clone(), "bucket 0 short on 2026-01-10")?;
    post_at(
        &mut app,
        source,
        5,
        Movement::Deposit(Inflow::Deposit, None),
        "2026-01-10",
    )?;
    t.funding = Funding::Other(endpoint(&mut app, source)?);
    post(&mut app, t)?;
    let b = app.snapshot(&clock())?;
    let s = b.detail(source)?.cash(END)?;
    assert_eq!((s.balance, s.buckets[&0].clone()), (Minor(8000), Minor(0)));
    Ok(())
}

#[test]
fn same_symbol_separate_accounts_and_unfunded_ordering() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = portfolio(&mut app, "Crypto", 0)?;
    let b = portfolio(&mut app, "Two", 0)?;
    for id in [a, b] {
        let t = buy(&mut app, id)?;
        post(&mut app, t)?;
    }
    let book = app.snapshot(&clock())?;
    let first = book.detail(a)?.by_symbol("SYN")?.unwrap();
    let second = book.detail(b)?.by_symbol("SYN")?.unwrap();
    assert_ne!(first.id, second.id);
    assert_eq!(first.instrument, second.instrument);
    let mut sale = trade(&mut app, a, Side::Sell, "0.4", "25", 1000)?;
    sale.target = Target::Existing(second.id);
    reject_trade(&mut app, sale.clone(), "wrong security")?;
    sale.target = Target::Existing(first.id);
    sale.day = "2026-01-15".into();
    post(&mut app, sale)?;
    let mut t = trade(&mut app, a, Side::Sell, "0.2", "25", 500)?;
    t.day = "2026-01-10".into();
    reject_trade(&mut app, t.clone(), "insufficient units on 2026-01-15")?;
    // A later buy on the same date cannot rescue an earlier oversale.
    let mut extra = buy(&mut app, a)?;
    extra.day = "2026-01-15".into();
    post(&mut app, extra)?;
    t.version = app.snapshot(&clock())?.detail(a)?.version();
    reject_trade(&mut app, t, "insufficient units on 2026-01-15")?;
    drop(app);
    let book = open_file(&dir, false)?.snapshot(&clock())?;
    for (id, units) in [(a, "0.6"), (b, "0.5")] {
        let h = book.detail(id)?.by_symbol("SYN")?.unwrap();
        assert_eq!(h.posted_units(END)?.as_str(), units);
        assert!(h
            .postings
            .iter()
            .all(|p| p.visible && p.pair.is_none() && p.other.is_none()));
        assert!(book.detail(id)?.cash(END)?.entries.is_empty());
    }
    Ok(())
}

#[test]
fn crypto_and_missing_internal_cash() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let mut n = new(Kind::Crypto, "Brokerage");
    let mut p = security("SYN");
    if let Security::Facts { kind, .. } = &mut p.security {
        *kind = Market::Crypto;
    }
    n.positions.push(p);
    let id = Id::parse(document::text(&send(&mut app, Command::Create(n))?["id"])?)?;
    app.db
        .execute("DELETE FROM holding WHERE category='CASH_CHECKING'", [])?;
    let mut t = trade(
        &mut app,
        id,
        Side::Buy,
        "0.000123456789",
        "81456.789123",
        1006,
    )?;
    t.funding = Funding::Internal(None);
    reject_trade(&mut app, t.clone(), "insufficient cash")?;
    let mut sale = trade(&mut app, id, Side::Sell, "0.125", "100", 1250)?;
    sale.funding = Funding::Internal(None);
    post(&mut app, sale)?;
    t.version = app.snapshot(&clock())?.detail(id)?.version();
    reject_trade(&mut app, t.clone(), "unexpected cash")?;
    t.funding = Funding::Internal(endpoint(&mut app, id)?.holding);
    post(&mut app, t)?;
    drop(app);
    let b = open_file(&dir, false)?.snapshot(&clock())?;
    let a = b.detail(id)?;
    let h = a.by_symbol("SYN")?.unwrap();
    assert_eq!(h.category, "CRYPTO");
    assert_eq!(h.posted_units(END)?.as_str(), "0.000123456789");
    assert_eq!(
        h.postings[2].price.as_ref().unwrap().as_str(),
        "81456.789123"
    );
    assert_eq!(a.cash(END)?.balance, Minor(244));
    assert_eq!(a.funding()?.opened.as_deref(), Some("2026-01-05"));
    Ok(())
}

#[test]
fn reject_wrong_scope_dates_endpoints_and_archives() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let id = portfolio(&mut app, "Fund", 10000)?;
    let usd = bank(&mut app, "Cash", "USD", 10000)?;
    let cad = bank(&mut app, "Travel", "CAD", 10000)?;
    let t = buy(&mut app, id)?;
    let mut r = intent(&app, t.clone())?;
    r.scope.epoch = Id::new(1)?;
    refused(&mut app, &r, "wrong ledger or epoch")?;
    for (day, why) in [
        ("2026-01-32", "invalid trade day"),
        ("2026-02-01", "future"),
        ("2025-12-31", "before account"),
    ] {
        reject_trade(
            &mut app,
            Trade {
                day: day.into(),
                ..t.clone()
            },
            why,
        )?;
    }
    for (change, why) in [
        (
            Trade {
                symbol: "BAD!".into(),
                ..t.clone()
            },
            "invalid symbol",
        ),
        (
            Trade {
                currency: "CAD".into(),
                ..t.clone()
            },
            "trade currency",
        ),
        (
            Trade {
                note: "a".repeat(201),
                ..t.clone()
            },
            "note",
        ),
        (
            Trade {
                side: Side::Sell,
                ..t.clone()
            },
            "grouped buy",
        ),
        (
            Trade {
                target: Target::New(security("DIFF").security),
                ..t.clone()
            },
            "symbol mismatch",
        ),
        (
            Trade {
                amount: Minor(0),
                price: Decimal::parse("0.001")?,
                ..t.clone()
            },
            "settlement",
        ),
        (
            Trade {
                price: Decimal::parse("1e12")?,
                units: Decimal::parse("1e12")?,
                ..t.clone()
            },
            "overflow",
        ),
    ] {
        reject_trade(&mut app, change, why)?;
    }
    let invalid = buy(&mut app, usd)?;
    reject_trade(&mut app, invalid, "investment account")?;
    let internal = endpoint(&mut app, id)?;
    let mut e = endpoint(&mut app, usd)?;
    let foreign = e.holding;
    e.holding = internal.holding;
    for (funding, why) in [
        (Funding::Other(internal), "invalid other"),
        (Funding::Other(endpoint(&mut app, cad)?), "currency"),
        (Funding::Other(e), "membership or currency"),
        (Funding::Internal(foreign), "membership or currency"),
    ] {
        reject_trade(
            &mut app,
            Trade {
                funding,
                ..t.clone()
            },
            why,
        )?;
    }
    let mut e = endpoint(&mut app, usd)?;
    app.db.execute(
        "UPDATE holding SET opened='2026-01-10' WHERE id=?",
        [foreign],
    )?;
    reject_trade(
        &mut app,
        Trade {
            funding: Funding::Other(e.clone()),
            ..t.clone()
        },
        "before cash opening",
    )?;
    app.db.execute(
        "UPDATE holding SET opened='2026-01-01' WHERE id=?",
        [foreign],
    )?;
    send(&mut app, Command::Archive(e.version, true))?;
    e.version = app.snapshot(&clock())?.detail(usd)?.version();
    reject_trade(
        &mut app,
        Trade {
            funding: Funding::Other(e),
            ..t.clone()
        },
        "closed",
    )?;
    send(&mut app, Command::Archive(t.version.clone(), true))?;
    reject_trade(&mut app, t, "stale")?;
    let closed = buy(&mut app, id)?;
    reject_trade(&mut app, closed, "closed")?;
    Ok(())
}

#[test]
fn standalone_snapshot_and_ambiguous_venue() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let id = portfolio(&mut app, "Grouped", 0)?;
    let t = buy(&mut app, id)?;
    post(&mut app, t)?;
    let mut early = buy(&mut app, id)?;
    early.day = "2026-01-04".into();
    reject_trade(&mut app, early, "before holding opening")?;
    let cash = bank(&mut app, "Bank", "USD", 0)?;
    app.db.execute_batch("UPDATE ledger SET next_seq=100;
        INSERT INTO account(id,position,name,portfolio,account_type) VALUES(randomblob(16),20,'Solo',0,'Brokerage');
        INSERT INTO holding(id,account_id,position,category,is_liability,currency,instrument_id,opened,snapshot_amount)
          SELECT randomblob(16),a.id,21,'EQUITY',0,'USD',i.id,'2026-01-01',222 FROM account a,instrument i WHERE a.position=20;
        INSERT INTO instrument(id,kind,symbol,venue,currency,zone,provider,basis)
          VALUES(randomblob(16),'EQUITY','SYN','Another','USD','UTC','test','raw');
        INSERT INTO holding(id,account_id,position,category,is_liability,currency,instrument_id)
          SELECT randomblob(16),a.id,22,'EQUITY',0,'USD',i.id FROM account a,instrument i WHERE a.name='Grouped' AND i.venue='Another'")?;
    let b = app.snapshot(&clock())?;
    let solo = b.groups.iter().find(|a| a.name == "Solo").unwrap();
    let mut t = trade(&mut app, solo.id, Side::Sell, "0.5", "20.1", 1005)?;
    reject_trade(
        &mut app,
        Trade {
            version: b.detail(id)?.version(),
            ..t.clone()
        },
        "ambiguous symbol",
    )?;
    reject_trade(
        &mut app,
        Trade {
            symbol: "NEW".into(),
            target: Target::New(security("NEW").security),
            side: Side::Buy,
            ..t.clone()
        },
        "grouped buy",
    )?;
    reject_trade(&mut app, t.clone(), "incomplete security snapshot")?;
    app.db.execute(
        "UPDATE holding SET snapshot_units='0.5',snapshot_price='4.44' WHERE position=21",
        [],
    )?;
    let original = app.snapshot(&clock())?;
    let snapshot = &original.detail(solo.id)?.members[0];
    assert_eq!(
        snapshot.investment(Some("2025-12-31"))?,
        Investment::default()
    );
    let initial = snapshot.investment(Some("2026-01-01"))?;
    assert_eq!(initial.basis, "2.22".parse()?);
    t.funding = Funding::Other(endpoint(&mut app, cash)?);
    post(&mut app, t)?;
    drop(app);
    let b = open_file(&dir, false)?.snapshot(&clock())?;
    let h = &b.detail(solo.id)?.members[0];
    assert_eq!(h.postings.len(), 2);
    assert_eq!(h.postings[0].price.as_ref().unwrap().as_str(), "4.44");
    assert_eq!(h.investment(Some("2026-01-04"))?, initial);
    let closed = h.investment(None)?;
    assert!(closed.units.is_zero() && closed.basis.is_zero());
    assert_eq!(closed.realized, "7.83".parse()?);
    assert_eq!(h.posted_units("2026-01-04")?.as_str(), "0.5");
    assert_eq!(h.posted_units(END)?.as_str(), "0");
    assert_eq!(b.detail(cash)?.cash(END)?.balance, Minor(1005));
    Ok(())
}

#[test]
fn offline_crypto_buy_checks_market_and_preserves_exact_inputs() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let mut n = new(Kind::Crypto, "Fund");
    n.amount = Minor(101);
    n.visible = false;
    n.include = false;
    n.label = "Cold storage".into();
    let id = Id::parse(document::text(&send(&mut app, Command::Create(n))?["id"])?)?;
    let mut t = trade(&mut app, id, Side::Buy, "0.125", "8.04", 101)?;
    t.funding = Funding::Internal(endpoint(&mut app, id)?.holding);
    reject_trade(&mut app, t.clone(), "incompatible market")?;
    if let Target::New(Security::Facts { kind, .. }) = &mut t.target {
        *kind = Market::Crypto;
    }
    t.note = "exact half".into();
    post(&mut app, t)?;
    drop(app);
    let b = open_file(&dir, false)?.snapshot(&clock())?;
    let a = b.detail(id)?;
    assert!(!a.included() && !a.visible());
    assert_eq!(a.label(), "Cold storage");
    let h = a.by_symbol("SYN")?.unwrap();
    assert_eq!(h.category, "CRYPTO");
    assert_eq!(h.postings.len(), 1);
    let p = &h.postings[0];
    assert_eq!(p.annotation.as_ref().unwrap()["note"], "exact half");
    assert_eq!(p.other.as_ref().unwrap().cash, Some(Minor(101)));
    assert_eq!(p.price.as_ref().unwrap().as_str(), "8.04");
    assert_eq!(h.posted_units(END)?.as_str(), "0.125");
    assert_eq!(a.cash(END)?.balance, Minor(0));
    Ok(())
}

#[test]
fn other_investment_existing_crypto() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let mut n = new(Kind::Crypto, "Fund");
    n.amount = Minor(8995);
    let mut p = security("SYN");
    if let Security::Facts { kind, .. } = &mut p.security {
        *kind = Market::Crypto;
    }
    p.units = Decimal::parse("0.5")?;
    p.price = Decimal::parse("20.10")?;
    n.positions.push(p);
    let id = Id::parse(document::text(&send(&mut app, Command::Create(n))?["id"])?)?;
    let original = app.snapshot(&clock())?;
    let h = original.detail(id)?.by_symbol("SYN")?.unwrap();
    // Synthetic imported combination. No claim about form creation.
    app.db.execute(
        "UPDATE account SET account_type='Other investment' WHERE id=?",
        [id],
    )?;
    drop(app);

    let mut app = open_file(&dir, false)?;
    let mut sale = trade(&mut app, id, Side::Sell, "0.2", "25", 500)?;
    let cash = endpoint(&mut app, id)?.holding.unwrap();
    sale.funding = Funding::Internal(Some(cash));
    post(&mut app, sale)?;
    drop(app);

    let mut app = open_file(&dir, false)?;
    let b = app.snapshot(&clock())?;
    let a = b.detail(id)?;
    assert_eq!(a.account_type, "Other investment");
    let market = a.by_symbol("SYN")?.unwrap();
    assert_eq!((market.id, market.instrument), (h.id, h.instrument));
    assert_eq!(market.category, "CRYPTO");
    assert_eq!(market.posted_units(END)?, Decimal::parse("0.3")?);
    let statement = a.cash(END)?;
    assert_eq!(statement.balance, Minor(9495));
    assert_eq!(
        b.visible_postings().len(),
        original.visible_postings().len() + 1
    );
    assert_eq!((market.postings.len(), statement.entries.len()), (2, 2));
    let sale = &market.postings[1];
    let credit = &statement.entries[1];
    assert!(sale.visible && sale.side == "SELL");
    assert!(!credit.leg.visible && credit.leg.side == "DEPOSIT");
    assert_eq!(credit.signed, Minor(500));
    assert_eq!(sale.other.as_ref().unwrap().posting, credit.leg.id);
    assert_eq!(credit.leg.other.as_ref().unwrap().posting, sale.id);

    let mut purchase = trade(&mut app, id, Side::Buy, "0.1", "25", 250)?;
    purchase.funding = Funding::Internal(Some(cash));
    let mut wrong = purchase.clone();
    wrong.target = Target::Existing(cash);
    reject_trade(&mut app, wrong, "wrong security")?;
    post(&mut app, purchase)?;
    drop(app);
    let b = open_file(&dir, false)?.snapshot(&clock())?;
    let a = b.detail(id)?;
    let market = b.member(id, h.id)?;
    assert_eq!(market.instrument, h.instrument);
    assert_eq!(market.posted_units(END)?, Decimal::parse("0.4")?);
    let metrics = market.investment(None)?;
    assert_eq!(metrics.basis, "8.53".parse()?);
    assert_eq!(metrics.realized, "0.98".parse()?);
    assert_eq!(metrics.net_invested, "7.55".parse()?);
    assert_eq!(a.cash(END)?.balance, Minor(9245));
    assert_eq!((market.postings.len(), a.cash(END)?.entries.len()), (3, 3));
    Ok(())
}

#[test]
fn other_investment_existing_equity() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let n = new(Kind::OtherInvestment, "Fund");
    let id = Id::parse(document::text(&send(&mut app, Command::Create(n))?["id"])?)?;
    let t = buy(&mut app, id)?;
    post(&mut app, t)?;
    let sale = trade(&mut app, id, Side::Sell, "0.2", "25", 500)?;
    post(&mut app, sale)?;
    let b = app.snapshot(&clock())?;
    let h = b.detail(id)?.by_symbol("SYN")?.unwrap();
    assert_eq!(h.category, "EQUITY");
    assert_eq!(h.posted_units(END)?, Decimal::parse("0.3")?);
    Ok(())
}

#[test]
fn reversal_external_proceeds_and_unfunded_history() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = portfolio(&mut app, "Fund", 0)?;
    let b = bank(&mut app, "Cash", "USD", 0)?;
    let t = buy(&mut app, a)?;
    let purchase = Id::parse(document::text(&post(&mut app, t)?["id"])?)?;
    let mut t = trade(&mut app, a, Side::Sell, "0.5", "25", 1250)?;
    t.funding = Funding::Other(endpoint(&mut app, b)?);
    let sale = Id::parse(document::text(&post(&mut app, t)?["id"])?)?;
    let book = app.snapshot(&clock())?;
    let h = book.detail(a)?.by_symbol("SYN")?.unwrap();
    assert_eq!(h.posted_units(END)?.as_str(), "0");
    assert_eq!(h.postings.len(), 2);
    let spend = post_at(&mut app, b, 1000, Movement::Withdraw, "2026-01-06")?;
    post_at(
        &mut app,
        b,
        1200,
        Movement::Deposit(Inflow::Deposit, None),
        "2026-01-07",
    )?;
    let r = removal(&mut app, sale)?;
    blocked(&mut app, &r, "insufficient cash on 2026-01-06")?;
    erase(&mut app, spend)?;
    erase(&mut app, sale)?;
    let t = trade(&mut app, a, Side::Sell, "0.5", "25", 1250)?;
    let unfunded = Id::parse(document::text(&post(&mut app, t)?["id"])?)?;
    // Final units would be zero, but the same-day sale precedes the new buy.
    let t = buy(&mut app, a)?;
    let later = Id::parse(document::text(&post(&mut app, t)?["id"])?)?;
    let r = removal(&mut app, purchase)?;
    blocked(&mut app, &r, "insufficient units")?;
    erase(&mut app, unfunded)?;
    erase(&mut app, purchase)?;
    erase(&mut app, later)?;
    drop(app);
    let book = open_file(&dir, false)?.snapshot(&clock())?;
    assert!(book.holding(h.id).is_err());
    assert_eq!(book.detail(b)?.cash(END)?.balance, Minor(1200));
    Ok(())
}

#[test]
fn reversal_last_standalone_preserves_external_cash() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let a = portfolio(&mut app, "Legacy", 0)?;
    let b = bank(&mut app, "Cash", "USD", 10000)?;
    let mut t = buy(&mut app, a)?;
    t.funding = Funding::Other(endpoint(&mut app, b)?);
    let id = Id::parse(document::text(&post(&mut app, t)?["id"])?)?;
    // Synthetic legacy shape from the public funded single-holding path.
    app.db.execute(
        "DELETE FROM holding WHERE account_id=? AND instrument_id IS NULL",
        [a],
    )?;
    app.db
        .execute("UPDATE account SET portfolio=0 WHERE id=?", [a])?;
    let r = removal(&mut app, id)?;
    blocked(&mut app, &r, "last standalone market posting")?;
    drop(app);
    let book = open_file(&dir, false)?.snapshot(&clock())?;
    assert_eq!(book.detail(b)?.cash(END)?.balance, Minor(8995));
    assert_eq!(
        book.detail(a)?.members[0].posted_units(END)?.as_str(),
        "0.5"
    );
    Ok(())
}

#[test]
fn reversal_market_dependencies_and_stored_cash() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, true)?;
    // A synthetic legacy settlement differs from current rounding. Reversing
    // it must erase exactly the stored debit, irrespective of fallback price.
    app.db.execute_batch(
        "UPDATE posting SET cash=1002 WHERE seq=9;
        UPDATE posting SET annotation=NULL WHERE seq=7;
        UPDATE holding SET fallback_price='999' WHERE category='EQUITY';
        INSERT INTO alert(id,position,type,title,message,holding_id)
        SELECT randomblob(16),18,'PRICE_ALERT','T','M',id FROM holding WHERE category='EQUITY'",
    )?;
    let book = app.snapshot(&clock())?;
    let h = &book.groups[0].members[0];
    let bank = book.groups[1].id;
    assert_eq!(book.detail(bank)?.cash(END)?.balance, Minor(948));
    let sibling = portfolio(&mut app, "Other", 0)?;
    let mut opening = security("TEST");
    opening.security = Security::Existing(h.instrument.unwrap());
    let version = app.snapshot(&clock())?.detail(sibling)?.version();
    send(&mut app, Command::OpenPosition(version, opening))?;
    let r = removal(&mut app, h.postings[0].id)?;
    app.db
        .execute("UPDATE task SET holding_id=? WHERE position=15", [h.id])?;
    blocked(&mut app, &r, "linked market holding")?;
    app.db
        .execute("UPDATE task SET holding_id=NULL WHERE position=15", [])?;
    app.db
        .execute("UPDATE goal SET holding_id=?,tracking=NULL", [h.id])?;
    blocked(&mut app, &r, "linked market holding")?;
    app.db.execute("UPDATE goal SET holding_id=NULL", [])?;
    app.db.execute(
        "UPDATE holding SET attrs=json_object('metadata',json_array(?)) WHERE position=5",
        [h.postings[0].id.to_string()],
    )?;
    blocked(&mut app, &r, "unresolved metadata")?;
    app.db
        .execute("UPDATE holding SET attrs=NULL WHERE position=5", [])?;
    let bars = catalog::digest(&app.db, "SELECT * FROM bar")?;
    reversal_faults(&mut app, &r)?;
    app.remove_posting(&r, &clock())?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    let after = app.snapshot(&clock())?;
    assert_eq!(after.detail(bank)?.cash(END)?.balance, Minor(1950));
    assert!(after.detail(h.account)?.members.is_empty());
    let other = after.detail(sibling)?.by_symbol("TEST")?.unwrap();
    assert_eq!(other.instrument, h.instrument);
    assert_eq!(bars, catalog::digest(&app.db, "SELECT * FROM bar")?);
    let retired: Id<Holding> = app.db.query_one(
        "SELECT retired_id FROM alert WHERE position=18",
        [],
        |row| row.get(0),
    )?;
    assert_eq!(retired, h.id);
    erase(&mut app, other.postings[0].id)?;
    assert_eq!(number(&app.db, "SELECT count(*) FROM instrument")?, 1);
    assert_eq!(bars, catalog::digest(&app.db, "SELECT * FROM bar")?);
    Ok(())
}
