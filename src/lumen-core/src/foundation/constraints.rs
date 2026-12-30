use super::{catalog::*, *};
pub(super) fn populated() -> Result<Connection> {
    let mut c = memory()?;
    let h = History::shipped()?;
    h.initialize(&mut c, &crate::clock::SystemClock)?;
    c.execute_batch(include_str!("fixture.sql"))?;
    h.recognize(&c)?;
    Ok(c)
}
fn rejects(c: &Connection, q: &str) {
    assert_eq!(
        c.execute(q, []).expect_err(q).sqlite_error_code(),
        Some(rusqlite::ErrorCode::ConstraintViolation),
        "{q}"
    );
}
#[test]
fn dictionary() -> Result<()> {
    let c = populated()?;
    let fp = fingerprint(&c)?
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    assert_eq!(
        fp,
        "b1895f9ef7a612a2bfd0170c0b084cd5edeb06b2dbad33e670496004d97e8391"
    );
    for (kind, count) in [("table", 20), ("index", 28), ("trigger", 0), ("view", 0)] {
        assert_eq!(
            number(
                &c,
                &format!("SELECT count(*) FROM sqlite_schema WHERE type='{kind}'")
            )?,
            count
        );
    }
    assert_eq!(number(&c,"SELECT count(*) FROM pragma_table_list WHERE schema='main' AND name<>'sqlite_schema' AND strict AND wr=(name NOT IN ('worker','ledger','budget'))")?,20);
    let strings = |q: &str| -> Result<String> { Ok(c.query_one(q, [], |r| r.get(0))?) };
    assert_eq!(strings("SELECT group_concat(s.name||'.'||f.[from]||'>'||f.[table],' ' ORDER BY s.name,f.[from]) FROM sqlite_schema s,pragma_foreign_key_list(s.name) f WHERE s.type='table' AND f.[to]='id' AND f.on_update='RESTRICT' AND f.on_delete='RESTRICT'")?,
 "account_day.account_id>account alert.goal_id>goal alert.holding_id>holding alert.retired_id>retired bar.instrument_id>instrument goal.holding_id>holding holding.account_id>account holding.instrument_id>instrument manual_event.cash_posting_id>posting manual_event.holding_id>holding manual_event.statement_id>manual_event posting.holding_id>holding task.account_id>account task.holding_id>holding task.other_id>account");
    assert_eq!(strings("SELECT group_concat(name,' ' ORDER BY name) FROM sqlite_schema WHERE type='index' AND sql LIKE '% WHERE %'")?,"alert_goal_id_level occurrence_posting_id occurrence_successor_id occurrence_task_id posting_income_token_day posting_pair_id");
    assert_eq!(strings("SELECT group_concat(cols,' ' ORDER BY cols) FROM (SELECT s.name||'.'||group_concat(i.name,',' ORDER BY i.seqno) cols FROM sqlite_schema s,pragma_index_list(s.name) x,pragma_index_info(x.name) i WHERE s.type='table' AND x.origin='u' GROUP BY x.name)")?,"account.position alert.position goal.position graph.one holding.account_id,position instrument.kind,symbol,venue,currency manual_event.cash_posting_id manual_event.holding_id,seq posting.seq retired.income_token settings.one task.income_token task.position");
    let mut n = 0;
    for line in include_str!("columns.txt").lines() {
        let mut parts = line.split_whitespace();
        let table = parts.next().unwrap();
        rejects(&c, &format!("INSERT INTO {table} SELECT * FROM {table}"));
        each(&c, &format!("PRAGMA table_info({table})"), |r| {
            n += 1;
            let (name, code) = parts.next().unwrap().split_once(':').unwrap();
            assert_eq!(name, r.get::<_, String>(1)?);
            assert_eq!(!code.ends_with('?'), r.get::<_, bool>(3)?);
            let code = code.trim_end_matches('?');
            let (storage, bad) = match code {
                "Uid" | "B32" => ("BLOB", "zeroblob(15)"),
                "Dec" | "PosDec" => ("TEXT", "'01'"),
                "Name" | "C" | "Day" | "Obj" => ("TEXT", "' '"),
                "S" => ("TEXT", "zeroblob(4)"),
                "I" | "Delta" | "At" => ("INTEGER", "1.5"),
                _ => ("INTEGER", "-1"),
            };
            assert_eq!(storage, r.get::<_, String>(2)?);
            rejects(&c, &format!("UPDATE {table} SET {name}={bad}"));
            Ok(())
        })?;
        assert!(parts.next().is_none());
    }
    assert_eq!(n, 190);
    Ok(())
}
#[test]
fn conditions() -> Result<()> {
    let c = populated()?;
    for q in [
        "ledger SET owner=2",
        "ledger SET family='bad'",
        "ledger SET money_policy=2",
        "retired SET kind='goals'",
        "occurrence SET posting_id=NULL WHERE outcome='posted'",
        "occurrence SET successor_id=NULL WHERE outcome='completed'",
        "occurrence SET outcome='advanced'",
        "account SET portfolio=2",
        "holding SET instrument_id=NULL",
        "holding SET account_id=randomblob(16)",
        "posting SET units='0'",
        "posting SET cash=NULL",
        "posting SET price=NULL WHERE side='BUY'",
        "posting SET cash=0",
        "posting SET price='1'",
        "manual_event SET statement_id=id",
        "manual_event SET kind='Charge'",
        "task SET repeat='ONE_TIME'",
        "task SET income_token=NULL",
        "task SET legacy_due_at=0",
        "task SET completed=2",
        "task SET kind='legacy' WHERE kind='occurrence'",
        "bar SET end_at=start_at",
        "bar SET origin='direct'",
        "bar SET origin='legacy'",
        "bar SET source_span=NULL",
        "bar SET source_rev='x'",
        "bar SET coverage=NULL",
        "bar SET status='gap'",
        "bar SET close=NULL",
        "bar SET changes=1",
        "bar SET prior='{}'",
        "bar SET span='1m'",
        "bar SET status='legacy'",
        "bar SET open='0'",
        "fx SET currency='USD'",
        "alert SET level=NULL",
        "alert SET level=80",
        "alert SET type='PRICE_ALERT'",
        "alert SET holding_id=(SELECT id FROM holding LIMIT 1)",
        "ledger SET one=2",
        "budget SET one=2",
        "graph SET one=2",
        "settings SET one=2",
        "worker SET one=2",
    ] {
        rejects(&c, &format!("UPDATE {q}"));
    }
    for s in [
        "",
        "01",
        ".2",
        "1.",
        "1..2",
        "1.2.3",
        "0",
        "1.0",
        "0.010",
        "1e3",
        "-1",
        "1\0x",
        &"9".repeat(131),
    ] {
        assert!(c.execute("UPDATE fx SET rate=?", [s]).is_err())
    }
    for s in ["null", "[]", "{", "true", "3"] {
        assert!(c.execute("UPDATE settings SET config=?", [s]).is_err())
    }
    assert_eq!(
        number(&c, "SELECT count(*) FROM holding WHERE attrs IS NULL")?,
        1
    );
    assert_eq!(
        number(&c, "SELECT count(*) FROM holding WHERE attrs='null'")?,
        1
    );
    assert_eq!(
        number(&c, "SELECT cash FROM posting ORDER BY day,seq LIMIT 1")?,
        2000
    );
    for s in [
 "INSERT INTO occurrence SELECT task_id,'2026-01-06',outcome,posting_id,NULL FROM occurrence WHERE outcome='posted'",
 "INSERT INTO occurrence SELECT task_id,'2026-01-06',outcome,NULL,randomblob(16) FROM occurrence WHERE outcome='completed'",
 "INSERT INTO occurrence SELECT randomblob(16),due,outcome,NULL,successor_id FROM occurrence WHERE outcome='completed'",
 "INSERT INTO alert(id,position,type,title,message,goal_id,level) SELECT randomblob(16),20,type,title,message,goal_id,level FROM alert",
 "INSERT INTO settings(id) VALUES(randomblob(16))","INSERT INTO graph(id,data) VALUES(randomblob(16),'{}')",
 "DELETE FROM goal","DELETE FROM holding","DELETE FROM account"
 ]{rejects(&c,s)}
    Ok(())
}
