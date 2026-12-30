//! Explicit release-mode drill. All files die with the synthetic sandbox.
use super::*;
use sha2::{Digest, Sha256};
use std::time::Instant;

fn fill(c: &mut Connection) -> Result<()> {
    let tx = c.transaction()?;
    tx.execute_batch("WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<50)
 INSERT INTO instrument(id,kind,symbol,venue,currency,zone,provider,basis)
 SELECT unhex(printf('%032x',i)),iif(i<=25,'EQUITY','CRYPTO'),printf('T%02d',i),'SYNTH','USD',
 iif(i<=25,'America/New_York','UTC'),'yahoo','raw' FROM n;
 WITH RECURSIVE n(i) AS (VALUES(0) UNION ALL SELECT i+1 FROM n WHERE i<6999),
 days AS (SELECT id,kind,i,date(iif(kind='EQUITY','1998-01-05','2017-01-01'),
 printf('+%d days',iif(kind='EQUITY',i/5*7+i%5+iif(i>=3000,7,0),i))) AS d
 FROM instrument CROSS JOIN n WHERE kind='EQUITY' OR i<3000),
 times AS (SELECT *,unixepoch(d)*1000000 AS t FROM days)
 INSERT INTO bar(instrument_id,provider,basis,span,slot,day,start_at,end_at,source_at,feed,origin,status,open,close)
 SELECT id,'yahoo','raw','1d',t,d,t+iif(kind='EQUITY',52200000000,0),t+iif(kind='EQUITY',75600000000,86400000000),
 t,'unknown','legacy',iif(i=4000,'gap','legacy'),iif(i=4000 OR kind='CRYPTO',NULL,'100'),iif(i=4000,NULL,'101.25') FROM times;")?;
    assert_eq!(number(&tx, "SELECT count(*) FROM bar")?, 250000);
    assert_eq!(
        number(&tx, "SELECT count(*) FROM bar WHERE status='gap'")?,
        25
    );
    assert!(tx
        .execute("INSERT INTO bar SELECT * FROM bar LIMIT 1", [])
        .is_err());
    let mut stmt =
        tx.prepare("INSERT INTO intent(id,epoch,request,result) SELECT ?,epoch,?,? FROM ledger")?;
    for i in 0..73000u64 {
        let hash = Sha256::digest(i.to_be_bytes());
        let key = uuid::Builder::from_unix_timestamp_millis(
            1451606400000 + i * 4320000,
            hash[..10].try_into()?,
        )
        .into_uuid();
        stmt.execute(rusqlite::params![
            key.as_bytes(),
            hash.as_slice(),
            format!(r#"{{"code":"accepted","rev":"{}"}}"#, i + 1)
        ])?;
    }
    drop(stmt);
    tx.commit()?;
    Ok(())
}
#[test]
#[ignore = "250k bars and ten years of receipts"]
fn workload() -> Result<()> {
    let s = Sandbox::new()?;
    let mut g = s.open()?;
    let start = Instant::now();
    fill(&mut g.db)?;
    println!(
        "fill {:?} SQLite {} page {} file {}",
        start.elapsed(),
        rusqlite::version(),
        number(&g.db, "PRAGMA page_size")?,
        s.db().metadata()?.len()
    );
    for name in ["bar", "bar_span_day_instrument_id", "intent"] {
        let bytes: i64 =
            g.db.query_one("SELECT sum(pgsize) FROM dbstat WHERE name=?", [name], |r| {
                r.get(0)
            })?;
        println!("{name} {bytes}");
    }
    println!("secondary bytes {}",number(&g.db,"SELECT sum(pgsize) FROM dbstat WHERE name IN (SELECT name FROM sqlite_schema WHERE type='index')")?);
    drop(g);
    let h = History::shipped()?;
    MEASURE.set(true);
    for _ in 0..2 {
        let then = Instant::now();
        let g = open(s.path(), &h, &pass)?;
        println!("reopen {:?}", then.elapsed());
        drop(g);
    }
    MEASURE.set(false);
    let g = s.open()?;
    let then = Instant::now();
    check(&g.db, &h)?;
    println!("check {:?}", then.elapsed());
    for sql in [
 "SELECT day,close FROM bar WHERE instrument_id=X'00000000000000000000000000000001' AND provider='yahoo' AND basis='raw' AND span='1d' AND slot BETWEEN unixepoch('2000-01-01')*1000000 AND unixepoch('2019-12-31')*1000000 ORDER BY slot",
 "SELECT instrument_id,day,close FROM bar WHERE span='1d' AND day BETWEEN '2020-01-01' AND '2020-01-31' ORDER BY day,instrument_id"
 ]{
 let mut explain=g.db.prepare(&format!("EXPLAIN QUERY PLAN {sql}"))?;
 for row in explain.query_map([],|r|r.get::<_,String>(3))?{println!("{}",row?);}
 let mut stmt=g.db.prepare(sql)?;let now=Instant::now();let mut rows=0;
 for _ in 0..20{
 let mut q=stmt.query([])?;
 while let Some(r)=q.next()?{std::hint::black_box(r.get_ref(1)?);rows+=1;}
 }
 assert!(rows>0);println!("{} rows mean {:?}",rows/20,now.elapsed()/20);
 }
    let start = Instant::now();
    let before = upgrade::evidence(&g.db, &h)?;
    let copy = Instant::now();
    upgrade::backup(&g.db, &s.db(), &h, 1, &before, &|p| {
        if p == "copied" {
            println!("raw copy {:?}", copy.elapsed());
        }
        Ok(())
    })?;
    println!("verified backup with source evidence {:?}", start.elapsed());
    println!(
        "{}",
        fs::read_to_string("/proc/self/status")?
            .lines()
            .find(|l| l.starts_with("VmHWM"))
            .unwrap_or("unknown peak")
    );
    Ok(())
}
