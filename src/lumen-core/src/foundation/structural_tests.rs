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
