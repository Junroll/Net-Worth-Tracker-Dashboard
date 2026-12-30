use super::{constraints::populated, validate::structural, *};

#[test]
fn reject_inconsistent_edits() -> Result<()> {
    let c = populated()?;
    structural(&c)?;
    for sql in [
 "UPDATE ledger SET next_seq=1",
 "UPDATE ledger SET zone='invalid'",
 "UPDATE account SET created_at=9223372036854775807",
 "UPDATE fx SET day='2026-02-29'",
 "UPDATE fx SET currency='KWD'",
 "UPDATE posting SET units=replace(printf('%065d',1),'0','1') WHERE side='BUY'",
 "UPDATE retired SET id=(SELECT id FROM account LIMIT 1)",
 "UPDATE retired SET income_token=(SELECT income_token FROM task WHERE kind='income')",
 "UPDATE posting SET income_token=(SELECT id FROM goal) WHERE side='DEPOSIT'",
 "UPDATE occurrence SET task_id=(SELECT id FROM goal) WHERE outcome='posted'",
 "UPDATE occurrence SET successor_id=task_id WHERE outcome='completed'",
 "INSERT INTO occurrence SELECT successor_id,due,outcome,NULL,task_id FROM occurrence WHERE outcome='completed'",
 "UPDATE occurrence SET posting_id=(SELECT id FROM retired) WHERE outcome='posted'",
 "UPDATE task SET account_id=(SELECT id FROM account WHERE position=2) WHERE kind='income'",
 "UPDATE task SET details='{\"accountForm\":\"null\"}' WHERE kind='income'",
 "UPDATE account SET portfolio=1 WHERE position=1",
 "UPDATE account SET portfolio=0 WHERE position=3; DELETE FROM posting WHERE side='BUY'; DELETE FROM holding WHERE category='EQUITY'",
 "UPDATE holding SET currency='JPY' WHERE category='EQUITY'",
 "UPDATE posting SET pair_id=NULL WHERE side='BUY'",
 "UPDATE posting SET side='SELL' WHERE side='BUY'",
 "UPDATE posting SET day='2026-01-06' WHERE side='BUY'",
 "UPDATE manual_event SET amount=51 WHERE kind='Payment'",
 "UPDATE manual_event SET kind='Charge' WHERE kind='Statement'",
 "UPDATE manual_event SET cash_posting_id=(SELECT id FROM posting WHERE side='DEPOSIT') WHERE kind='Payment'",
 "UPDATE manual_event SET day='2026-02-05' WHERE kind='Statement'",
 "UPDATE posting SET annotation='{\"hidden\":true}' WHERE side='DEPOSIT'",
 "UPDATE posting SET annotation='{\"parts\":[[2,\"2000\"]]}' WHERE side='DEPOSIT'",
 "UPDATE posting SET annotation='{\"parts\":[[0,\"1\"]]}' WHERE side='DEPOSIT'",
 "UPDATE account SET meta='{\"visible\":true,\"visible\":false}'",
 "UPDATE goal SET tracking=replace(tracking,'\"bucket\":1','\"bucket\":2')",
 "UPDATE goal SET tracking=replace(tracking,'000001','000002')",
 "UPDATE goal SET target=0",
 "UPDATE graph SET data=replace(data,'00000e','00000f')",
 "UPDATE graph SET data=json_set(data,'$.nodes[0].parents',json('[{\"id\":1,\"hard\":true}]'))",
 "UPDATE graph SET data=json_set(data,'$.nodes[0].paths[0]',1)",
 "UPDATE graph SET data=json_set(data,'$.free',json('{\"2\":[0,0]}'))",
 "UPDATE budget SET data=json_set(data,'$.templates[0].budget.income[0].orbit','t1')",
 "UPDATE budget SET data=json_insert(data,'$.templates[0].budget.income[#]',json_set(data->'$.templates[0].budget.income[0]','$.id','y'))",
 "UPDATE alert SET goal_id=NULL,retired_id=(SELECT id FROM retired)",
 "UPDATE bar SET status='confirmed'",
 "UPDATE bar SET feed='iex'",
 "UPDATE bar SET coverage='{\"slots\":\"IS\"}'",
 "UPDATE bar SET slot=0",
 "UPDATE bar SET coverage='{\"slots\":\"IYYYYYYYYYYY\"}'",
 "UPDATE intent SET result='{\"code\":\"accepted\",\"note\":\"private\"}'"
 ]{
 let tx=c.unchecked_transaction()?;
 tx.execute_batch(sql).unwrap_or_else(|e|panic!("{sql}: {e}"));
 assert!(structural(&tx).is_err(),"{sql}");tx.rollback()?;
 }
    structural(&c)?;
    Ok(())
}

#[test]
fn retirement_and_history() -> Result<()> {
    let c = populated()?;
    let tx = c.unchecked_transaction()?;
    tx.execute_batch(
        "INSERT INTO retired(id,kind,last_rev) SELECT id,'goals',rev+1 FROM goal;
 UPDATE graph SET rev=rev+1,data=json_set(data,'$.nodes[0].goalId',NULL);
 UPDATE alert SET retired_id=goal_id,goal_id=NULL;
 DELETE FROM goal;
 INSERT INTO retired SELECT id,'scheduled_tasks',rev+1,income_token FROM task WHERE kind='income';
 DELETE FROM task WHERE kind='income';
 UPDATE posting SET rev=rev+1,income_token=NULL WHERE side='DEPOSIT';",
    )?;
    structural(&tx)?;
    tx.execute_batch("INSERT INTO retired(id,kind,last_rev) SELECT id,'transactions',rev+1 FROM posting WHERE side='DEPOSIT';
 DELETE FROM posting WHERE side='DEPOSIT';")?;
    structural(&tx)?;
    tx.commit()?;
    for table in ["intent", "occurrence"] {
        assert!(c
            .execute(&format!("INSERT INTO {table} SELECT * FROM {table}"), [])
            .is_err());
    }
    c.execute("DELETE FROM retired WHERE kind='transactions'", [])?;
    assert!(structural(&c).is_err());
    Ok(())
}

#[test]
fn displaced_hour() -> Result<()> {
    let c = populated()?;
    let prior = serde_json::json!({"day":"2026-01-05","start_at":"1767623400000000","end_at":"1767627000000000",
 "source_at":null,"observed_at":null,"feed":"sip","origin":"derived","source_span":"5m","status":"confirmed",
 "coverage":{"slots":"SSSSSSSSSSSS"},"source_rev":null,"open":"9.9","close":"12","reason":"invalidated"});
    c.execute("UPDATE bar SET changes=1,prior=?,feed='sip',coverage='{\"slots\":\"S???????????\"}',status='gap',open=NULL,close=NULL",[prior.to_string()])?;
    structural(&c)?;
    c.execute(
        "UPDATE bar SET prior=json_set(prior,'$.prior',json('{}'))",
        [],
    )?;
    assert!(structural(&c).is_err());
    c.execute("UPDATE bar SET prior=?,changes=2,status='confirmed',open='9.75',close='12',coverage='{\"slots\":\"SSSSSSSSSSSS\"}'",[prior.to_string()])?;
    structural(&c)?;
    c.execute(
        "UPDATE bar SET status='provisional',feed='mixed',coverage='{\"slots\":\"ISSSSSSSSSSS\"}'",
        [],
    )?;
    assert!(structural(&c).is_err());
    c.execute_batch("UPDATE bar SET origin='direct',source_at=start_at,feed='sip',source_span='5m',span='5m',end_at=start_at+300000000,coverage=NULL,status='confirmed',prior=NULL,changes=0;
 UPDATE bar SET observed_at=end_at+899999999;")?;
    assert!(structural(&c).is_err());
    c.execute("UPDATE bar SET observed_at=observed_at+1", [])?;
    structural(&c)?;
    Ok(())
}

fn regression(sql: &str, reason: &str) -> Result<()> {
    let c = populated()?;
    structural(&c)?;
    assert_eq!(c.execute(sql, [])?, 1, "{sql}");
    let err = structural(&c).expect_err("accepted a malformed fixture");
    assert_eq!(err.to_string(), reason, "{sql}");
    Ok(())
}

#[test]
fn regression_a_security() -> Result<()> {
    regression("UPDATE occurrence SET posting_id=(SELECT id FROM posting WHERE side='BUY') WHERE outcome='posted';", "posted deposit")
}
#[test]
fn regression_b_day() -> Result<()> {
    regression(
        "UPDATE occurrence SET due='2025-12-07' WHERE outcome='posted';",
        "posted day",
    )
}
#[test]
fn regression_c_grid() -> Result<()> {
    regression(
        "UPDATE bar SET slot=slot+1,start_at=start_at+1,end_at=end_at+1;",
        "five-minute grid",
    )
}
#[test]
fn regression_d_observation() -> Result<()> {
    regression("UPDATE bar SET observed_at=start_at-1,feed='sip',coverage=json_object('slots','SSSSSSSSSSSS'),status='confirmed';", "early derived observation")
}
#[test]
fn regression_missing() -> Result<()> {
    regression(
        "UPDATE occurrence SET posting_id=zeroblob(16) WHERE outcome='posted'",
        "history",
    )
}

// Always validate the surrounding ledger first. Changing only the slot's
// reference must be what makes an otherwise valid transfer or repayment fail.
#[test]
fn posted_legs() -> Result<()> {
    let c = populated()?;
    c.execute_batch(
        "
        INSERT INTO holding(id, account_id, position, category, is_liability, currency)
          SELECT zeroblob(16), id, 20, 'CASH_CHECKING', 0, 'USD' FROM account WHERE portfolio;
        INSERT INTO posting(id,holding_id,seq,day,side,cash,pair_id)
          VALUES (randomblob(16),zeroblob(16),21,'2026-01-05','DEPOSIT',2000,randomblob(16));
    ",
    )?;
    c.execute("INSERT INTO posting(id,holding_id,seq,day,side,cash,pair_id)
       SELECT randomblob(16),holding_id,22,day,'WITHDRAW',cash,(SELECT pair_id FROM posting WHERE seq=21)
       FROM posting WHERE seq=7", [])?;
    c.execute(
        "INSERT INTO posting(id,holding_id,seq,day,side,cash)
       SELECT randomblob(16),holding_id,23,day,'DEPOSIT',cash FROM posting WHERE seq=7",
        [],
    )?;
    c.execute("INSERT INTO manual_event(id,holding_id,seq,day,kind,amount,cash_posting_id)
       SELECT randomblob(16),holding_id,24,day,'Repayment',2000,(SELECT id FROM posting WHERE seq=23)
       FROM manual_event WHERE kind='Payment'", [])?;
    c.execute(
        "INSERT INTO posting(id,holding_id,seq,day,side,cash)
       SELECT randomblob(16),holding_id,25,day,'WITHDRAW',cash FROM posting WHERE seq=7",
        [],
    )?;
    structural(&c)?;
    for seq in [21, 23, 25] {
        assert_eq!(c.execute("UPDATE occurrence SET posting_id=(SELECT id FROM posting WHERE seq=?) WHERE outcome='posted'",[seq])?,1);
        assert_eq!(structural(&c).unwrap_err().to_string(), "posted deposit");
    }
    Ok(())
}

#[test]
fn historical_attribution() -> Result<()> {
    let c = populated()?;
    structural(&c)?;
    for sql in [
        "UPDATE posting SET income_token=NULL WHERE seq=7",
        "UPDATE posting SET income_token=(SELECT income_token FROM retired) WHERE seq=7",
        "UPDATE posting SET income_token=NULL,annotation=json_object('type','Interest') WHERE seq=7",
        "INSERT INTO account(id,position,name,portfolio,account_type) VALUES(zeroblob(16),30,'New',0,'Savings');
         INSERT INTO holding(id,account_id,position,category,is_liability,currency,opening_amount)
           VALUES(randomblob(16),zeroblob(16),31,'CASH_SAVINGS',0,'USD',0);
         UPDATE task SET rev=rev+1,amount=777,title='Edited',due='2027-03-31',account_id=zeroblob(16),
           holding_id=(SELECT id FROM holding WHERE position=31) WHERE kind='income'",
        "INSERT INTO retired SELECT id,'scheduled_tasks',rev+1,income_token FROM task WHERE kind='income';
         DELETE FROM task WHERE kind='income'",
        "INSERT INTO retired(id,kind,last_rev) SELECT id,'transactions',rev+1 FROM posting WHERE seq=7;
         DELETE FROM posting WHERE seq=7",
    ]{
        c.execute_batch(sql)?;
        structural(&c)?;
    }
    assert_eq!(
        c.execute(
            "UPDATE retired SET kind='goals' WHERE kind='transactions'",
            []
        )?,
        1
    );
    assert_eq!(structural(&c).unwrap_err().to_string(), "history");
    Ok(())
}

#[test]
fn other_outcomes() -> Result<()> {
    let c = populated()?;
    c.execute_batch("INSERT INTO task(id,position,kind,title,repeat,due,legacy_due_at)
       VALUES(zeroblob(16),26,'legacy','Old','Weekly','2026-01-12',1768176000000000);
       INSERT INTO task(id,position,kind,title,repeat,due) VALUES(randomblob(16),27,'template','Preset','Weekly','2026-01-12');
       INSERT INTO occurrence(task_id,due,outcome) VALUES(zeroblob(16),'2026-01-05','advanced');
       INSERT INTO occurrence(task_id,due,outcome) SELECT id,'2026-01-12','skipped' FROM task WHERE kind='income'")?;
    structural(&c)?;
    for (outcome, position) in [
        ("advanced", 27),
        ("skipped", 26),
        ("completed", 27),
        ("posted", 27),
    ] {
        let tx = c.unchecked_transaction()?;
        assert_eq!(tx.execute("UPDATE occurrence SET task_id=(SELECT id FROM task WHERE position=?) WHERE outcome=? AND due>='2026-01-01'",rusqlite::params![position,outcome])?,1);
        assert_eq!(structural(&tx).unwrap_err().to_string(), "slot kind");
        tx.rollback()?;
    }
    Ok(())
}

#[test]
fn receipt_spellings() -> Result<()> {
    let c = populated()?;
    for json in [
        r#"{"code":"accepted","rev":"1"}"#,
        r#"{ "rev": "1", "code":"accepted" }"#,
        r#"{"co\u0064e":"accepted","rev":"1"}"#,
    ] {
        assert_eq!(c.execute("UPDATE intent SET result=?", [json])?, 1);
        structural(&c)?;
    }
    for json in [
        r#"{"code":"created","code":"accepted","rev":"1"}"#,
        r#"{"code":"accepted","rev":"1","r\u0065v":"2"}"#,
        r#"{"code":"accepted","rev":{"a":1,"a":2}}"#,
    ] {
        assert_eq!(c.execute("UPDATE intent SET result=?", [json])?, 1);
        assert_eq!(
            structural(&c).unwrap_err().to_string(),
            "duplicate JSON key"
        );
    }
    Ok(())
}
