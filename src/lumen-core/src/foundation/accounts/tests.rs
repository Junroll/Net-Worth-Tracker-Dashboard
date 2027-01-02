use super::*;
use crate::clock::FixedClock;
fn clock() -> FixedClock {
    FixedClock("2026-01-31T17:00:00Z".parse().unwrap())
}
fn fixture() -> Result<Local> {
    Ok(Local {
        db: constraints::populated()?,
    })
}
#[test]
fn display_members_and_retry() -> Result<()> {
    let mut app = fixture()?;
    let b = app.snapshot(&clock())?;
    assert_eq!(
        b.groups.iter().map(|a| a.position).collect::<Vec<_>>(),
        [3, 1, 2]
    );
    let [fund, cash, _] = &b.groups[..] else {
        unreachable!()
    };
    let h = cash.funding()?;
    assert!(b.member(fund.id, h.id).is_err());
    assert!(fund.funding().is_err());
    assert!(!h.postings[1].visible && !h.postings[2].visible);
    let req = Request::fresh(b.scope, Command::Confirm(cash.version()), &clock())?;
    let ack = app.execute(&req, &clock())?;
    assert_eq!(ack, app.execute(&req, &clock())?);
    let after = app.snapshot(&clock())?;
    assert_eq!(after.detail(cash.id)?.checked, "2026-01-31");
    assert_eq!(number(&app.db, "SELECT count(*) FROM intent")?, 2);
    Ok(())
}

fn open_file(dir: &tempfile::TempDir, seed: bool) -> Result<Local> {
    let path = dir.path().join("synthetic.sqlite");
    let create = !path.exists();
    let mut db = configure(Connection::open(path)?)?;
    let hist = History::shipped()?;
    if create {
        hist.initialize(&mut db, &clock())?;
        if seed {
            db.execute_batch(include_str!("../fixture.sql"))?;
        }
    }
    hist.recognize(&db)?;
    validate::structural(&db)?;
    Ok(Local { db })
}
fn image(app: &Local) -> Result<Vec<(u64, [u8; 32])>> {
    let hist = History::shipped()?;
    hist.recognize(&app.db)?;
    validate::structural(&app.db)?;
    hist.reads
        .iter()
        .map(|q| catalog::digest(&app.db, q))
        .collect()
}
fn request(app: &Local, cmd: Command) -> Result<Request<Command>> {
    Request::fresh(writer::scope(&app.db)?, cmd, &clock())
}
fn rejected(app: &mut Local, req: &Request<Command>, reason: &str) -> Result<()> {
    let before = image(app)?;
    let error = app.execute(req, &clock()).unwrap_err().to_string();
    assert!(error.contains(reason), "{error}, expected {reason}");
    assert_eq!(image(app)?, before);
    Ok(())
}
fn reject(app: &mut Local, cmd: Command, reason: &str) -> Result<()> {
    let req = request(app, cmd)?;
    rejected(app, &req, reason)
}
fn send(app: &mut Local, cmd: Command) -> Result<Value> {
    let req = request(app, cmd)?;
    app.execute(&req, &clock())
}
fn new(kind: Kind, name: &str) -> NewAccount {
    NewAccount::form(kind, name.into(), "2026-01-01".into())
}
fn security(symbol: &str) -> Position {
    Position {
        security: Security::Facts {
            kind: Market::Equity,
            symbol: symbol.into(),
            venue: "Synthetic".into(),
            zone: "UTC".into(),
            provider: "Test".into(),
            basis: "raw".into(),
        },
        units: Decimal::parse("0.125").unwrap(),
        price: Decimal::parse("20.01").unwrap(),
    }
}
#[test]
fn choices_and_order() -> Result<()> {
    use Kind::*;
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let mut ordered = Vec::new();
    for (i, (kind, typ, cat, debt)) in [
        (Checking, "Checking", "CASH_CHECKING", false),
        (Savings, "Savings", "CASH_SAVINGS", false),
        (PhysicalCash, "Physical cash", "CASH_CHECKING", false),
        (OtherCash, "Other cash", "CASH_CHECKING", false),
        (Loan, "Loan", "CUSTOM_LIABILITY", true),
        (OtherLiability, "Other liability", "CUSTOM_LIABILITY", true),
        (CreditCard, "Credit card", "CREDIT_CARD", true),
        (Vehicle, "Vehicle", "VEHICLE", false),
        (Property, "Property", "REAL_ESTATE", false),
        (OtherAsset, "Other asset", "CUSTOM_ASSET", false),
        (MoneyOwed, "Money owed to me", "CUSTOM_ASSET", false),
        (Brokerage, "Brokerage", "CASH_CHECKING", false),
        (Education, "Education", "CASH_CHECKING", false),
        (Crypto, "Crypto", "CASH_CHECKING", false),
        (Retirement, "Retirement", "CASH_CHECKING", false),
        (OtherInvestment, "Other investment", "CASH_CHECKING", false),
    ]
    .into_iter()
    .enumerate()
    {
        let mut n = new(kind, &format!("IRA Crypto 529 {i}"));
        let portfolio = i >= 11;
        if !portfolio {
            n.currency = "JPY".into();
        }
        if typ.starts_with("Other") {
            n.label = "Choice".into();
        }
        n.bank = if i == 0 {
            "  Crédit    Straße "
        } else {
            "CRÉDIT STRASSE"
        }
        .into();
        n.amount = Minor::major("21.03")?;
        let ack = send(&mut app, Command::Create(n))?;
        let id = Id::parse(ack["id"].as_str().unwrap())?;
        let book = app.snapshot(&clock())?;
        let a = book.detail(id)?;
        assert_eq!(a.portfolio, portfolio);
        assert_eq!(a.account_type, typ);
        assert_eq!(
            a.label(),
            if typ.starts_with("Other") {
                "Choice"
            } else {
                typ
            }
        );
        assert_eq!(a.included(), i != 10);
        assert_eq!(a.visible(), portfolio || i < 4);
        assert_eq!(
            a.reminder(),
            if portfolio {
                90
            } else if (7..=10).contains(&i) {
                180
            } else {
                30
            }
        );
        assert_eq!(a.bank.as_deref(), Some("Crédit Straße"));
        assert_eq!(a.members.len(), 1);
        let h = &a.members[0];
        assert_eq!(h.category, cat);
        assert_eq!(h.liability, debt);
        assert_eq!(h.currency, if portfolio { "USD" } else { "JPY" });
        if cat.starts_with("CASH") {
            assert_eq!(h.postings.len(), 1);
            assert_eq!(h.postings[0].cash, Some(Minor(2103)));
            assert_eq!(h.opening, None);
        } else {
            assert_eq!(h.opening, Some(Minor(2103)));
            assert!(h.postings.is_empty());
        }
        assert_eq!(id.0.get_version_num(), 7);
        ordered.push(id);
    }
    drop(app);
    ordered.rotate_left(11);
    let b = open_file(&dir, false)?.snapshot(&clock())?;
    assert_eq!(b.groups.iter().map(|a| a.id).collect::<Vec<_>>(), ordered);
    Ok(())
}

#[test]
fn positions_and_atomic_rejections() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let mut n = new(Kind::Brokerage, "Lab");
    n.positions = vec![security("AAA"), security("BBB")];
    n.positions[0].units = Decimal::parse("1.000000000000000000001")?;
    n.amount = Minor(123);
    let before = image(&app)?;
    for issue in 0..9 {
        let mut bad = n.clone();
        let msg = match issue {
            0 => {
                bad.currency = "CAD".into();
                "USD"
            }
            1 => {
                bad.positions[1] = security("AAA");
                "duplicate"
            }
            2 => {
                bad.positions[1].price = Decimal::parse("0")?;
                "range"
            }
            3 => {
                bad.positions[1].units = Decimal::parse("1000000000000.01")?;
                "range"
            }
            4 => {
                bad.opened = "2026-02-01".into();
                "opening date"
            }
            5 => {
                bad.kind = Kind::Loan;
                "portfolio"
            }
            6 => {
                bad.positions[1] = security("!");
                "symbol"
            }
            7 => {
                if let Security::Facts { provider, .. } = &mut bad.positions[1].security {
                    provider.clear();
                }
                "instrument facts"
            }
            _ => {
                if let Security::Facts { kind, .. } = &mut bad.positions[1].security {
                    *kind = Market::Crypto;
                }
                "market"
            }
        };
        reject(&mut app, Command::Create(bad), msg)?;
    }
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(before, image(&app)?);
    send(&mut app, Command::Create(n.clone()))?;
    n.name = " lab ".into();
    reject(&mut app, Command::Create(n.clone()), "distinct")?;
    n.names = Names::Dashboard;
    n.amount = Minor(0);
    send(&mut app, Command::Create(n))?;
    let b = app.snapshot(&clock())?;
    let a = &b.groups[0];
    let c = &b.groups[1];
    assert_ne!(a.id, c.id);
    assert_eq!(a.funding()?.postings[0].cash, Some(Minor(123)));
    assert_eq!(c.funding()?.opening, Some(Minor(0)));
    assert!(c.funding()?.postings.is_empty());
    let first = a.by_symbol("aaa")?.unwrap();
    assert_eq!(first.instrument, c.members[1].instrument);
    assert_ne!(first.id, c.members[1].id);
    assert_eq!(
        first.postings[0].units.as_ref().unwrap().0,
        "1.000000000000000000001"
    );
    assert_eq!(first.fallback_price, first.postings[0].price);
    assert!(first.snapshot_units.is_none());
    assert_eq!(
        number(
            &app.db,
            "SELECT count(*) FROM posting WHERE pair_id IS NOT NULL"
        )?,
        0
    );
    let mut p = security("CCC");
    p.security = Security::Existing(first.instrument.unwrap());
    reject(&mut app, Command::OpenPosition(a.version(), p), "duplicate")?;
    send(
        &mut app,
        Command::OpenPosition(a.version(), security("CCC")),
    )?;
    reject(
        &mut app,
        Command::OpenPosition(a.version(), security("DDD")),
        "stale",
    )?;
    let mut crypto = new(Kind::Crypto, "Coins");
    let mut coin = security("AAA");
    if let Security::Facts { kind, .. } = &mut coin.security {
        *kind = Market::Crypto;
    }
    crypto.positions.push(coin);
    send(&mut app, Command::Create(crypto))?;
    let b = app.snapshot(&clock())?;
    assert_eq!(b.groups[2].members[1].category, "CRYPTO");
    assert_ne!(b.groups[2].members[1].instrument, first.instrument);
    for code in ["KWD", "usd"] {
        let mut bad = new(Kind::Checking, "Invalid");
        bad.currency = code.into();
        reject(&mut app, Command::Create(bad), "currency")?;
    }
    Ok(())
}

#[test]
fn dated_rates_and_partial_edits() -> Result<()> {
    let mut app = fixture()?;
    app.db.execute_batch(r#"UPDATE holding SET opened='2025-12-01',attrs='{"apy":"2.5","metadata":{"text":"i1","number":123456789012345678901234}}' WHERE position=4"#)?;
    let before = app.snapshot(&clock())?;
    let target = &before.groups[1];
    let id = target.id;
    let preserved = |db: &Connection| -> Result<_> {
        Ok([
            catalog::digest(db, "SELECT * FROM settings")?,
            catalog::digest(db, "SELECT * FROM budget")?,
            catalog::digest(db, "SELECT * FROM task ORDER BY position")?,
            catalog::digest(db, "SELECT * FROM goal ORDER BY position")?,
        ])
    };
    let keep = preserved(&app.db)?;
    let patch = |date: &str, rate: &str| Changes {
        apy: Some(Rate {
            value: Decimal::parse(rate).unwrap(),
            effective: Some(date.into()),
        }),
        ..Changes::default()
    };
    for d in ["2025-11-30", "2026-02-01", "2026-01-32"] {
        reject(
            &mut app,
            Command::Edit(target.version(), patch(d, "4")),
            if d.ends_with("32") {
                "range"
            } else {
                "effective"
            },
        )?;
    }
    reject(
        &mut app,
        Command::Archive(target.version(), true),
        "income schedule",
    )?;
    reject(
        &mut app,
        Command::Edit(before.groups[0].version(), patch("2026-01-31", "1")),
        "unsupported APY",
    )?;
    reject(
        &mut app,
        Command::Edit(
            target.version(),
            Changes {
                name: Some("DEBT".into()),
                ..Changes::default()
            },
        ),
        "distinct",
    )?;
    send(
        &mut app,
        Command::Edit(
            target.version(),
            Changes {
                name: Some("Rename".into()),
                bank: Some("  A  B ".into()),
                include: Some(false),
                visible: Some(false),
                remind: Some(0),
                ..patch("2026-01-31", "4.125")
            },
        ),
    )?;
    for rate in ["3", "0"] {
        let a = app.snapshot(&clock())?.detail(id)?.version();
        send(&mut app, Command::Edit(a, patch("2025-12-01", rate)))?;
    }
    let after = app.snapshot(&clock())?;
    let a = after.detail(id)?;
    let h = a.funding()?;
    assert_eq!(
        a.meta["apyHistory"],
        json!({"2025-12-01":"0","2026-01-31":"4.125"})
    );
    assert_eq!(a.meta["undatedApy"], "2.5");
    assert_eq!(a.meta["buckets"], target.meta["buckets"]);
    assert_eq!(h.attrs.as_ref().unwrap()["apy"], "4.125");
    assert_eq!(h.name.as_deref(), Some("Rename"));
    assert_eq!(a.name, "Rename");
    assert!(!a.included() && !a.visible());
    assert_eq!(a.reminder(), 0);
    assert_eq!(a.display_bank, "A B");
    assert_eq!(h.rev, 4);
    assert_eq!(preserved(&app.db)?, keep);
    assert_eq!(
        number(
            &app.db,
            "SELECT instr(attrs,'123456789012345678901234')>0 FROM holding WHERE position=4"
        )?,
        1
    );
    Ok(())
}

#[test]
fn archive_and_reopen() -> Result<()> {
    let mut app = fixture()?;
    app.db.execute_batch(
        "UPDATE task SET details=json_set(details,'$.endedOn','2026-01-15') WHERE kind='income'",
    )?;
    let b = app.snapshot(&clock())?;
    let id = b.groups[1].id;
    send(&mut app, Command::Archive(b.detail(id)?.version(), true))?;
    let later = FixedClock("2026-02-02T03:00:00Z".parse()?);
    let a = app.snapshot(&later)?;
    assert!(a.detail(id)?.funding().is_err());
    let retry = request(&app, Command::Archive(a.detail(id)?.version(), true))?;
    app.execute(&retry, &later)?;
    let b = app.snapshot(&later)?;
    assert_eq!(b.detail(id)?.meta["closed"], "2026-01-31");
    send(&mut app, Command::Archive(b.detail(id)?.version(), false))?;
    let b = app.snapshot(&later)?;
    assert!(b.detail(id)?.meta["closed"].is_null());
    assert_eq!(b.detail(id)?.funding()?.rev, 1);
    Ok(())
}

#[test]
fn split_move_and_dependency_guards() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, true)?;
    let original = app.snapshot(&clock())?;
    let [fund, cash, card] = &original.groups[..] else {
        unreachable!()
    };
    reject(&mut app, Command::Delete(cash.version()), "goal or bucket")?;
    reject(&mut app, Command::Delete(card.version()), "payment")?;
    reject(&mut app, Command::Delete(fund.version()), "external pair")?;
    reject(
        &mut app,
        Command::RemoveHolding(fund.version(), fund.members[0].id),
        "history",
    )?;
    reject(
        &mut app,
        Command::RemoveHolding(cash.version(), cash.members[0].id),
        "single",
    )?;
    reject(
        &mut app,
        Command::RemoveHolding(fund.version(), cash.members[0].id),
        "wrong parent",
    )?;
    app.db.execute_batch(r#"UPDATE goal SET tracking='{"kind":"links","links":[{"accountId":"00000000-0000-0000-0000-000000000003"}]}'"#)?;
    reject(&mut app, Command::Split(fund.version()), "linked goal")?;
    reject(&mut app, Command::Delete(cash.version()), "linked task")?;
    app.db.execute_batch(
        "UPDATE account SET portfolio=0 WHERE position=3;
     UPDATE goal SET holding_id=(SELECT id FROM holding WHERE position=6)",
    )?;
    send(
        &mut app,
        Command::Create(new(Kind::Brokerage, "Destination")),
    )?;
    let b = app.snapshot(&clock())?;
    let dest = &b.groups[0];
    let source = b.detail(fund.id)?;
    assert!(!source.portfolio);
    reject(
        &mut app,
        Command::Reparent {
            from: source.version(),
            holding: source.members[0].id,
            to: dest.version(),
        },
        "linked goal",
    )?;
    reject(
        &mut app,
        Command::Split(dest.version()),
        "explicit rebinding",
    )?;
    app.db.execute_batch("INSERT INTO task(id,position,kind,title,repeat,due,other_id) SELECT randomblob(16),25,'template','T','Never','2026-01-01',id FROM account WHERE position=100")?;
    reject(&mut app, Command::Delete(dest.version()), "linked task")?;
    app.db
        .execute("UPDATE task SET other_id=NULL WHERE kind='template'", [])?;
    app.db.execute(
        "UPDATE holding SET attrs=json_object('metadata',json_object('ref',?1)) WHERE position=6",
        [dest.id.to_string()],
    )?;
    reject(&mut app, Command::Delete(dest.version()), "metadata")?;
    let state = image(&app)?;
    drop(app);
    assert_eq!(image(&open_file(&dir, false)?)?, state);
    Ok(())
}

#[test]
fn historical_slots_alerts_and_internal_legs_survive_as_typed_history() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, true)?;
    app.db.execute_batch("UPDATE goal SET tracking=NULL;
     INSERT INTO retired SELECT id,'scheduled_tasks',rev+1,income_token FROM task WHERE kind='income';
     DELETE FROM task WHERE kind='income';
     INSERT INTO alert(id,position,type,title,message,holding_id) SELECT randomblob(16),18,'BALANCE_CHANGE','a','b',id FROM holding WHERE position=4;")?;
    let b = app.snapshot(&clock())?;
    let [fund, cash, card] = &b.groups[..] else {
        unreachable!()
    };
    reject(&mut app, Command::Delete(cash.version()), "linked payment")?;
    app.db
        .execute_batch("UPDATE manual_event SET cash_posting_id=NULL")?;
    reject(&mut app, Command::Delete(cash.version()), "external pair")?;
    send(&mut app, Command::Delete(card.version()))?;
    assert_eq!(
        number(
            &app.db,
            "SELECT count(*) FROM retired WHERE kind='manual_event' AND last_rev=2"
        )?,
        2
    );
    app.db.execute_batch("UPDATE posting SET pair_id=NULL; UPDATE posting SET annotation='{\"source\":\"Test\",\"type\":\"Gift\"}' WHERE side='DEPOSIT'")?;
    let cmd = request(&app, Command::Delete(cash.version()))?;
    let ack = app.execute(&cmd, &clock())?;
    let state = image(&app)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(app.execute(&cmd, &clock())?, ack);
    assert_eq!(image(&app)?, state);
    assert_eq!(number(&app.db,"SELECT count(*) FROM alert a JOIN retired r ON a.retired_id=r.id WHERE r.kind='holdings'")?,1);
    assert_eq!(number(&app.db,"SELECT count(*) FROM occurrence o JOIN retired r ON o.posting_id=r.id WHERE r.kind='transactions'")?,1);
    assert_eq!(
        number(
            &app.db,
            "SELECT count(*) FROM posting WHERE annotation IS NOT NULL"
        )?,
        0
    );
    assert_eq!(
        number(
            &app.db,
            "SELECT (SELECT count(*) FROM account_day)+(SELECT count(*) FROM worth_day)"
        )?,
        0
    );
    send(&mut app, Command::Create(new(Kind::Checking, "Cash")))?;
    reject(&mut app, Command::Delete(cash.version()), "unavailable")?;
    let after = app.snapshot(&clock())?;
    assert_ne!(after.groups[1].id, cash.id);
    assert!(after.detail(fund.id).is_ok());
    assert!(after.groups[1].funding()?.postings.is_empty());
    Ok(())
}

#[test]
fn delete_internal_trade_and_empty_portfolio() -> Result<()> {
    let mut app = fixture()?;
    app.db.execute_batch("
      INSERT INTO holding(id,account_id,position,category,is_liability,currency)
        SELECT x'00000000000000000000000000000025',id,18,'CASH_CHECKING',0,'USD' FROM account WHERE position=3;
      UPDATE posting SET holding_id=x'00000000000000000000000000000025' WHERE seq=9;
      INSERT INTO posting(id,holding_id,seq,day,side,cash) VALUES(randomblob(16),x'00000000000000000000000000000025',19,'2026-01-01','DEPOSIT',2000)")?;
    let b = app.snapshot(&clock())?;
    send(&mut app, Command::Delete(b.groups[0].version()))?;
    assert_eq!(
        number(
            &app.db,
            "SELECT count(*) FROM retired WHERE kind='transactions'"
        )?,
        3
    );
    assert_eq!(number(&app.db, "SELECT count(*) FROM bar")?, 1);
    app.db.execute_batch("INSERT INTO account(id,position,name,portfolio,account_type) VALUES(randomblob(16),20,'Empty',1,'Brokerage');
        INSERT INTO holding(id,account_id,position,category,is_liability,currency,instrument_id) SELECT randomblob(16),account.id,21,'EQUITY',0,'USD',instrument.id FROM account,instrument WHERE account.position=20")?;
    let b = app.snapshot(&clock())?;
    let a = &b.groups[0];
    send(
        &mut app,
        Command::RemoveHolding(a.version(), a.members[0].id),
    )?;
    let after = app.snapshot(&clock())?;
    assert!(after.detail(a.id)?.members.is_empty());
    send(&mut app, Command::Delete(after.detail(a.id)?.version()))?;
    Ok(())
}

#[test]
fn lost_reply_epoch_digest_and_editor_preconditions() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let mut n = new(Kind::Checking, "Echo");
    n.names = Names::Dashboard;
    n.amount = Minor(1100);
    let req = request(&app, Command::Create(n))?;
    let ack = app.execute(&req, &clock())?;
    let first = image(&app)?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    assert_eq!(ack, app.execute(&req, &clock())?);
    assert_eq!(image(&app)?, first);
    let mut changed = req.clone();
    if let Command::Create(n) = &mut changed.command {
        n.amount = Minor(1101);
    }
    rejected(&mut app, &changed, "intent conflict")?;
    assert_ne!(ack, send(&mut app, req.command.clone())?);
    let b = app.snapshot(&clock())?;
    assert_eq!(b.groups.len(), 2);
    let first = &b.groups[0];
    let other = &b.groups[1];
    let edit = request(&app, Command::Confirm(first.version()))?;
    let mut bad = edit.clone();
    bad.scope.ledger = Id::parse(&edit.scope.epoch.to_string())?;
    rejected(&mut app, &bad, "ledger")?;
    let mut v = first.version();
    v.members = other.version().members;
    reject(&mut app, Command::Delete(v), "membership")?;
    let mut v = first.version();
    v.account = Id::parse(&first.members[0].id.to_string())?;
    reject(&mut app, Command::Delete(v), "unavailable")?;
    let mut v = first.version();
    v.members[0].revision = "2".into();
    reject(&mut app, Command::Delete(v), "stale")?;
    let mut v = first.version();
    v.members[0].postings[0].1 = "2".into();
    reject(&mut app, Command::Delete(v), "stale")?;
    let saved = app.execute(&edit, &clock())?;
    assert_eq!(app.execute(&edit, &clock())?, saved);
    reject(&mut app, Command::Delete(first.version()), "stale")?;
    app.db
        .execute("UPDATE ledger SET epoch=?", [Id::<Epoch>::new(5)?])?;
    rejected(&mut app, &edit, "epoch")?;
    let mut restored = edit;
    restored.scope = writer::scope(&app.db)?;
    rejected(&mut app, &restored, "intent conflict")?;
    assert_eq!(number(&app.db, "SELECT change_seq FROM ledger")?, 3);
    assert_eq!(
        number(
            &app.db,
            "SELECT input_rev FROM worker WHERE dirty_from='2026-01-01'"
        )?,
        2 // Confirm and its retry do not affect completed valuations.
    );
    assert_eq!(number(&app.db, "SELECT next_seq FROM ledger")?, 7);
    Ok(())
}

#[test]
fn contention_and_injected_rollback() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, true)?;
    let mut other = open_file(&dir, false)?;
    let before = image(&app)?;
    let mut n = new(Kind::Brokerage, "Interrupted");
    n.positions.push(security("XYZ"));
    let req = request(&app, Command::Create(n))?;
    let lock = other
        .db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let conflict = app.execute(&req, &clock()).unwrap_err();
    assert_eq!(
        conflict
            .downcast_ref::<rusqlite::Error>()
            .unwrap()
            .sqlite_error_code(),
        Some(rusqlite::ErrorCode::DatabaseBusy)
    );
    lock.rollback()?;
    drop(other);
    for table in ["posting", "intent"] {
        app.db.execute_batch(&format!(
            "CREATE TEMP TRIGGER stop BEFORE INSERT ON main.{table}
            BEGIN SELECT RAISE(ABORT,'injected'); END;"
        ))?;
        rejected(&mut app, &req, "injected")?;
        drop(app);
        app = open_file(&dir, false)?;
        assert_eq!(image(&app)?, before);
    }
    let ack = app.execute(&req, &clock())?;
    let before = image(&app)?;
    let b = app.snapshot(&clock())?;
    let target = b.detail(Id::parse(ack["id"].as_str().unwrap())?)?;
    let del = request(&app, Command::Delete(target.version()))?;
    app.db.execute_batch(
        "CREATE TEMP TRIGGER stop BEFORE INSERT ON main.intent
         BEGIN SELECT RAISE(ABORT,'receipt refused'); END;",
    )?;
    rejected(&mut app, &del, "receipt refused")?;
    drop(app);
    assert_eq!(image(&open_file(&dir, false)?)?, before);
    Ok(())
}

#[test]
fn imported_snapshots_and_ambiguity() -> Result<()> {
    let mut app = fixture()?;
    app.db.execute_batch("INSERT INTO account(id,position,name,portfolio,account_type)
        VALUES(randomblob(16),20,'Solo',0,'Brokerage');
        INSERT INTO holding(id,account_id,position,category,is_liability,currency,instrument_id,snapshot_amount)
          SELECT randomblob(16),a.id,21,'EQUITY',0,'USD',i.id,222 FROM account a,instrument i WHERE a.position=20;
        INSERT INTO instrument(id,kind,symbol,venue,currency,zone,provider,basis)
          VALUES(randomblob(16),'EQUITY','TEST','Imaginary','USD','UTC','test','raw');
        INSERT INTO holding(id,account_id,position,category,is_liability,currency,instrument_id)
          SELECT randomblob(16),a.id,22,'EQUITY',0,'USD',i.id FROM account a,instrument i WHERE a.position=3 AND i.venue='Imaginary'")?;
    let b = app.snapshot(&clock())?;
    assert!(b.groups[0].by_symbol("TEST").is_err());
    let single = &b.groups[3];
    let h = &single.members[0];
    assert!(!single.portfolio && h.postings.is_empty());
    assert_eq!(h.snapshot_amount, Some(Minor(222)));
    assert!(h.snapshot_price.is_none() && h.snapshot_units.is_none() && h.fallback_price.is_none());
    reject(
        &mut app,
        Command::OpenPosition(single.version(), security("TEST")),
        "portfolio",
    )?;
    reject(
        &mut app,
        Command::RemoveHolding(single.version(), h.id),
        "single",
    )?;
    let mut v = b.groups[0].version();
    v.members[0].instrument = v.members[1].instrument;
    reject(
        &mut app,
        Command::RemoveHolding(v, b.groups[0].members[1].id),
        "membership",
    )?;
    let before = image(&app)?;
    let req = request(&app, Command::Confirm(single.version()))?;
    app.db.execute_batch("BEGIN; INSERT INTO holding(id,account_id,position,category,is_liability,currency,opening_amount)
        SELECT randomblob(16),id,23,'CASH_CHECKING',0,'USD',0 FROM account WHERE position=3;
        INSERT INTO holding(id,account_id,position,category,is_liability,currency,opening_amount)
        SELECT randomblob(16),id,24,'CASH_SAVINGS',0,'USD',0 FROM account WHERE position=3;COMMIT;")?;
    assert!(read::load(&app.db, "2026-01-31")?.groups[0]
        .funding()
        .is_err());
    assert!(app
        .execute(&req, &clock())
        .unwrap_err()
        .to_string()
        .contains("single or currency"));
    app.db
        .execute("DELETE FROM holding WHERE position IN (23,24)", [])?;
    assert_eq!(image(&app)?, before);
    Ok(())
}

// Python's explicit offline driver compares this projection with the
// dashboard and independent expectations. No path or request arguments.
#[test]
fn reference_openings() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut app = open_file(&dir, false)?;
    let mut cash = new(Kind::Savings, "First");
    cash.currency = "CAD".into();
    cash.bank = "  Crédit  Test ".into();
    cash.amount = Minor(1234);
    cash.apy = Some(Decimal::parse("2.5")?);
    let saved = send(&mut app, Command::Create(cash))?;
    let id = Id::parse(saved["id"].as_str().unwrap())?;
    let mut portfolio = new(Kind::Education, "Crypto IRA");
    portfolio.amount = Minor(505);
    portfolio.bank = "crédit test".into();
    portfolio.positions = vec![security("SYN")];
    let account = send(&mut app, Command::Create(portfolio))?;
    let v = app.snapshot(&clock())?.detail(id)?.version();
    send(
        &mut app,
        Command::Edit(
            v,
            Changes {
                name: Some("Second".into()),
                apy: Some(Rate {
                    value: Decimal::parse("3.75")?,
                    effective: Some("2026-01-05".into()),
                }),
                ..Changes::default()
            },
        ),
    )?;
    drop(app);
    let mut app = open_file(&dir, false)?;
    let b = app.snapshot(&clock())?;
    assert_eq!(b.groups[0].id.to_string(), account["id"]);
    assert_eq!(b.groups[1].id, id);
    let mut accounts = Vec::new();
    for a in &b.groups {
        accounts.push(json!([
            a.name,
            a.account_type,
            a.display_bank,
            a.members[0].currency,
            a.start,
            a.checked,
            a.reminder(),
            a.included(),
            a.visible()
        ]));
    }
    let events: Vec<_> = b
        .visible_postings()
        .into_iter()
        .map(|(idx, h, p)| json!([idx, p.day, p.side, p.cash, p.units, p.price, h.symbol]))
        .collect();
    assert_eq!(events.len(), 3);
    assert_eq!(events[0][0], 1);
    assert_eq!(events[2][4], "0.125");
    let rates = &b.groups[1].meta["apyHistory"];
    println!("OPENINGS {}", json!([accounts, events, rates]));
    Ok(())
}

#[test]
fn digest_and_counter_limits() -> Result<()> {
    let mut app = fixture()?;
    app.db.execute_batch("UPDATE ledger SET ledger_id=x'000000000000000000000000000000aa',epoch=x'000000000000000000000000000000bb'")?;
    let b = app.snapshot(&clock())?;
    let key = Id::parse("00000000-0000-7000-8000-0000000000cc")?;
    let req = Request {
        scope: b.scope,
        key,
        command: Command::Confirm(b.groups[2].version()),
    };
    let expected = concat!(
        r#"["accounts/v1",{"scope":{"ledger":"00000000-0000-0000-0000-0000000000aa","epoch":"00000000-0000-0000-0000-0000000000bb"},"#,
        r#""key":"00000000-0000-7000-8000-0000000000cc","command":{"Confirm":{"account":"00000000-0000-0000-0000-000000000002","revision":"1","#,
        r#""members":[{"holding":"00000000-0000-0000-0000-000000000006","revision":"1","instrument":null,"postings":[]}]}}}]"#
    );
    use sha2::{Digest, Sha256};
    app.execute(&req, &clock())?;
    let stored = app
        .db
        .query_one("SELECT request FROM intent WHERE id=?", [key], |r| {
            r.get::<_, Vec<u8>>(0)
        })?;
    assert_eq!(stored, Sha256::digest(expected).to_vec());
    app.db
        .execute("UPDATE intent SET request=zeroblob(32) WHERE id=?", [key])?;
    rejected(&mut app, &req, "intent conflict")?;
    app.db
        .execute("UPDATE ledger SET change_seq=9223372036854775807", [])?;
    reject(
        &mut app,
        Command::Create(new(Kind::Checking, "Overflow")),
        "counter exhausted",
    )?;
    Ok(())
}

mod cash_cases;
mod income_cases;
mod manual_cases;
mod trade_cases;

fn removal(app: &mut Local, id: Id<Posting>) -> Result<Request<RemovePosting>> {
    let b = app.snapshot(&clock())?;
    let reference = |holding, posting| -> Result<PostingRef> {
        Ok(PostingRef {
            version: b.detail(b.holding(holding)?.account)?.version(),
            holding,
            posting,
        })
    };
    for h in b.groups.iter().flat_map(|a| &a.members) {
        if let Some(p) = h.postings.iter().find(|p| p.id == id) {
            let linked = match &p.other {
                Some(o) => Some((p.pair.unwrap(), reference(o.holding, o.posting)?)),
                None => None,
            };
            return Request::fresh(
                b.scope,
                RemovePosting {
                    target: reference(h.id, id)?,
                    linked,
                },
                &clock(),
            );
        }
    }
    anyhow::bail!("test posting missing")
}
fn erase(app: &mut Local, id: Id<Posting>) -> Result<Value> {
    let request = removal(app, id)?;
    app.remove_posting(&request, &clock())
}
fn blocked(app: &mut Local, req: &Request<RemovePosting>, reason: &str) -> Result<()> {
    let before = image(app)?;
    assert_eq!(before.len(), 20);
    let error = app.remove_posting(req, &clock()).unwrap_err().to_string();
    assert!(error.contains(reason), "{error}, expected {reason}");
    assert_eq!(image(app)?, before);
    Ok(())
}

fn reversal_faults(app: &mut Local, req: &Request<RemovePosting>) -> Result<()> {
    for trigger in [
        "DELETE ON main.posting WHEN OLD.pair_id IS NOT NULL AND
         (SELECT count(*) FROM posting WHERE pair_id=OLD.pair_id)=1",
        "INSERT ON main.intent",
    ] {
        app.db.execute_batch(&format!(
            "CREATE TEMP TRIGGER stop BEFORE {trigger} BEGIN SELECT RAISE(ABORT,'injected'); END"
        ))?;
        blocked(app, req, "injected")?;
        app.db.execute_batch("DROP TRIGGER temp.stop")?;
    }
    Ok(())
}

/// Independent single-day replay includes native identity, balances, FX
/// evidence and all seven USD fields. Also verify the first unavailable day.
fn check_history(
    app: &mut Local,
    from: &str,
    to: &str,
) -> Result<valuation::history::DailyHistory> {
    use valuation::{history::DateRange, View};
    let before = image(app)?;
    assert_eq!(before.len(), 20);
    let rows = app.daily_history(&clock(), DateRange::new(from, to)?)?;
    let mut next = day(from)?;
    for row in rows.prefix() {
        assert_eq!(row.date, next);
        let v = app.valuation(&clock(), View::Completed(&next.to_string()))?;
        assert_eq!(row.accounts, v.accounts);
        assert_eq!(row.usd, v.usd.unwrap());
        next = next.succ_opt().unwrap();
    }
    match rows.complete() {
        Ok(_) => assert_eq!(next, day(to)?.succ_opt().unwrap()),
        Err(g) => {
            assert_eq!(next, g.date);
            assert!(app
                .valuation(&clock(), View::Completed(&next.to_string()))?
                .usd
                .is_none());
        }
    }
    assert_eq!(image(app)?, before);
    Ok(rows)
}
