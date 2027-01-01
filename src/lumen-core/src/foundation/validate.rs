use super::{codec::*, document::*, *};
use std::collections::HashSet;
use uuid::Uuid;
fn reserve<T>(c: &Connection, table: &str, ids: &mut HashSet<Uuid>) -> Result<()> {
    each(c, &format!("SELECT id FROM {table}"), |r| {
        ensure!(ids.insert(r.get::<_, Id<T>>(0)?.0), "identity collision");
        Ok(())
    })
}

#[derive(Clone, Copy)]
pub(super) enum Rates {
    Strict,
    // Only the read-only valuation reports invalid rates alongside native rows.
    CheckAtLookup,
}

// The reviewed dictionary also drives the scalar walk. Bar fields are
// checked together with their series and bounded prior in market.
fn scalars(c: &Connection, rates: Rates) -> Result<()> {
    for line in include_str!("columns.txt").lines() {
        let mut words = line.split_whitespace();
        let t = words.next().context("table")?;
        if t == "bar" {
            continue;
        }
        let mut names = Vec::new();
        let mut kinds = Vec::new();
        for col in words {
            let (name, k) = col
                .trim_end_matches('?')
                .split_once(':')
                .context("column")?;
            if t == "fx" && name == "rate" && matches!(rates, Rates::CheckAtLookup) {
                continue;
            }
            if matches!(k, "Day" | "At" | "Dec" | "PosDec" | "C" | "Name" | "Bit") {
                names.push(name);
                kinds.push(k);
            }
        }
        if names.is_empty() {
            continue;
        }
        each(c, &format!("SELECT {} FROM {t}", names.join(",")), |r| {
            for (i, k) in kinds.iter().enumerate() {
                if r.get_ref(i)?.data_type() == rusqlite::types::Type::Null {
                    continue;
                }
                match *k {
                    "At" => {
                        instant(r.get(i)?)?;
                    }
                    "Bit" => {
                        bit(r.get(i)?)?;
                    }
                    _ => {
                        let s = r.get_ref(i)?.as_str()?;
                        match *k {
                            "Day" => {
                                day(s)?;
                            }
                            "C" => currency(s)?,
                            "Name" => ensure!(!s.trim().is_empty(), "name"),
                            _ => {
                                Decimal::stored(s)?;
                            }
                        }
                    }
                }
            }
            Ok(())
        })?;
    }
    Ok(())
}
pub(super) fn structural(c: &Connection) -> Result<HashSet<Uuid>> {
    inspect(c, Rates::Strict)
}

pub(super) fn inspect(c: &Connection, rates: Rates) -> Result<HashSet<Uuid>> {
    ensure!(
        timed("structural_fk", || number(
            c,
            "SELECT count(*) FROM pragma_foreign_key_check"
        ))? == 0,
        "foreign key"
    );
    let mut ids = HashSet::new();
    reserve::<Account>(c, "account", &mut ids)?;
    reserve::<Holding>(c, "holding", &mut ids)?;
    reserve::<Posting>(c, "posting", &mut ids)?;
    reserve::<Goal>(c, "goal", &mut ids)?;
    reserve::<Task>(c, "task", &mut ids)?;
    reserve::<Settings>(c, "settings", &mut ids)?;
    reserve::<Graph>(c, "graph", &mut ids)?;
    reserve::<Event>(c, "manual_event", &mut ids)?;
    reserve::<Instrument>(c, "instrument", &mut ids)?;
    reserve::<Alert>(c, "alert", &mut ids)?;
    reserve::<Uuid>(c, "retired", &mut ids)?;
    for (rule, q) in CHECKS {
        ensure!(number(c, &format!("SELECT EXISTS({q})"))? == 0, "{rule}");
    }
    each(c, "SELECT ledger_id,epoch,zone FROM ledger", |r| {
        ensure!(
            r.get::<_, Id<Lineage>>(0)?.0 != r.get::<_, Id<Epoch>>(1)?.0,
            "epoch"
        );
        ensure!(
            r.get::<_, String>(2)?.parse::<chrono_tz::Tz>().is_ok(),
            "zone"
        );
        Ok(())
    })?;
    timed("receipts", || receipts(c))?;
    let mut tokens = HashSet::new();
    each(
        c,
        "SELECT income_token FROM task UNION ALL SELECT income_token FROM retired",
        |r| {
            if let Some(token) = r.get::<_, Option<Id<Token>>>(0)? {
                ensure!(tokens.insert(token), "recycled token");
            }
            Ok(())
        },
    )?;
    each(
        c,
        "SELECT DISTINCT income_token FROM posting WHERE income_token IS NOT NULL",
        |r| {
            tokens.insert(r.get(0)?);
            Ok(())
        },
    )?;
    each(c, "SELECT data FROM budget", |r| {
        book(&decode(c, &r.get::<_, String>(0)?)?, &mut tokens)
    })?;
    for token in tokens {
        ensure!(ids.insert(token.0), "token aliases subject");
    }
    each(
        c,
        "SELECT DISTINCT pair_id FROM posting WHERE pair_id IS NOT NULL",
        |r| {
            ensure!(
                ids.insert(r.get::<_, Id<Uuid>>(0)?.0),
                "pair aliases subject"
            );
            Ok(())
        },
    )?;
    each(c, "SELECT config FROM settings", |r| {
        let v = decode(c, &r.get::<_, String>(0)?)?;
        keys(
            &v,
            "allowDuplicates alert_balance_threshold alert_cooldown_hours alert_evaluation_mode",
        )?;
        if let Some(x) = v.get("allowDuplicates") {
            flag(x)?;
        }
        if let Some(x) = v.get("alert_balance_threshold") {
            Decimal::stored(text(x)?)?;
        }
        if let Some(x) = v.get("alert_cooldown_hours") {
            ensure!(x.is_u64(), "cooldown");
        }
        if let Some(x) = v.get("alert_evaluation_mode") {
            ensure!(matches!(text(x)?, "close" | "live"), "evaluation");
        }
        Ok(())
    })?;
    each(
        c,
        "SELECT last_result FROM worker WHERE last_result IS NOT NULL",
        |r| {
            decode(c, &r.get::<_, String>(0)?)?;
            Ok(())
        },
    )?;
    scalars(c, rates)?;
    links::validate(c)?;
    timed("bars", || market::validate(c))?;
    Ok(ids)
}
const CHECKS:&[(&str,&str)]=&[
("ordinal","SELECT 1 FROM ledger WHERE next_seq <= (SELECT max(n) FROM (
 SELECT position n FROM account UNION ALL SELECT position FROM holding UNION ALL SELECT seq FROM posting
 UNION ALL SELECT seq FROM manual_event UNION ALL SELECT position FROM goal UNION ALL SELECT position FROM task UNION ALL SELECT position FROM alert))"),
("retired alert","SELECT 1 FROM alert a JOIN retired r ON a.retired_id=r.id WHERE r.kind<>CASE WHEN a.type='GOAL_MILESTONE' THEN 'goals' ELSE 'holdings' END"),
("history","WITH tasks AS (SELECT id FROM task UNION ALL SELECT id FROM retired WHERE kind='scheduled_tasks'),
 legs AS (SELECT id FROM posting UNION ALL SELECT id FROM retired WHERE kind='transactions')
 SELECT 1 FROM occurrence WHERE task_id NOT IN tasks OR successor_id NOT IN tasks OR posting_id NOT IN legs"),
("slot kind","SELECT 1 FROM occurrence o LEFT JOIN task t ON o.task_id=t.id LEFT JOIN task s ON s.id=o.successor_id
 WHERE t.kind<>CASE o.outcome WHEN 'completed' THEN 'occurrence' WHEN 'advanced' THEN 'legacy' ELSE 'income' END OR s.kind<>'occurrence'"),
// The history check admits typed tombstones. Only live postings still have
// facts to compare. Neither the current task nor attribution proves origin.
("posted deposit","SELECT 1 FROM occurrence o JOIN posting p ON p.id=o.posting_id
 JOIN holding h ON h.id=p.holding_id LEFT JOIN manual_event m ON m.cash_posting_id=p.id
 WHERE o.outcome='posted' AND (p.side<>'DEPOSIT' OR p.pair_id IS NOT NULL OR m.id IS NOT NULL
 OR h.category NOT IN ('CASH_CHECKING','CASH_SAVINGS'))"),
("posted day","SELECT 1 FROM occurrence o JOIN posting p ON p.id=o.posting_id
 WHERE o.outcome='posted' AND p.day<>o.due"),
("single or currency","SELECT a.id FROM account a LEFT JOIN holding h ON h.account_id=a.id GROUP BY a.id
 HAVING (NOT a.portfolio AND count(h.id)<>1) OR count(DISTINCT h.currency)>1
 OR sum(h.category IN ('CASH_SAVINGS','CASH_CHECKING'))>1 OR count(DISTINCT h.instrument_id)<>count(h.instrument_id)
 OR count(DISTINCT CASE WHEN h.instrument_id IS NOT NULL THEN h.category END)>1"),
("category","SELECT 1 FROM holding h JOIN account a ON h.account_id=a.id LEFT JOIN instrument i ON i.id=h.instrument_id
 WHERE h.is_liability<>(h.category IN ('MORTGAGE','CREDIT_CARD','AUTO_LOAN','STUDENT_LOAN','CUSTOM_LIABILITY'))
 OR i.kind<>h.category OR i.currency<>h.currency
 OR (a.account_type='Crypto' AND h.category='EQUITY')
 OR (a.account_type IN ('Brokerage','Retirement','Education') AND h.category='CRYPTO')
 OR (a.account_type IN ('Brokerage','Retirement','Education','Crypto','Other investment') AND h.category NOT IN ('CASH_CHECKING','CASH_SAVINGS','EQUITY','CRYPTO'))
 OR (a.account_type IN ('Checking','Physical cash','Other cash') AND h.category<>'CASH_CHECKING')
 OR (a.account_type='Savings' AND h.category<>'CASH_SAVINGS')
 OR (a.account_type IN ('Loan','Other liability','Credit card'))<>h.is_liability
 OR (a.account_type='Property' AND h.category<>'REAL_ESTATE') OR (a.account_type='Vehicle' AND h.category<>'VEHICLE')
 OR (a.account_type='Credit card' AND h.category<>'CREDIT_CARD')
 OR (a.account_type IN ('Other asset','Money owed to me') AND h.category<>'CUSTOM_ASSET')"),
("opening","SELECT 1 FROM holding h WHERE (opening_amount IS NULL) <>
 (instrument_id IS NOT NULL OR EXISTS(SELECT 1 FROM posting p WHERE p.holding_id=h.id))
 OR ((snapshot_amount IS NOT NULL OR snapshot_units IS NOT NULL OR snapshot_price IS NOT NULL)
 AND (instrument_id IS NULL OR EXISTS(SELECT 1 FROM posting p WHERE p.holding_id=h.id)))"),
("cache currency","SELECT 1 FROM account_day d JOIN holding h ON h.account_id=d.account_id WHERE h.currency<>d.currency"),
("posting shape","SELECT 1 FROM posting p JOIN holding h ON p.holding_id=h.id WHERE
 (p.cash IS NOT NULL)<>(h.category IN ('CASH_CHECKING','CASH_SAVINGS')) OR (p.units IS NOT NULL)<>(h.instrument_id IS NOT NULL)
 OR (income_token IS NOT NULL AND (side<>'DEPOSIT' OR pair_id IS NOT NULL))"),
("pair cardinality","SELECT pair_id FROM posting WHERE pair_id IS NOT NULL GROUP BY pair_id HAVING count(*)<>2"),
("pair membership","SELECT 1 FROM posting a JOIN posting b ON a.pair_id=b.pair_id AND a.seq<b.seq
 JOIN holding h ON a.holding_id=h.id JOIN holding k ON b.holding_id=k.id
 WHERE a.holding_id=b.holding_id OR a.day<>b.day OR h.is_liability OR k.is_liability OR NOT (
 (a.side IN ('WITHDRAW','DEPOSIT') AND b.side IN ('WITHDRAW','DEPOSIT') AND a.side<>b.side AND (h.currency<>k.currency OR a.cash=b.cash))
 OR (h.currency=k.currency AND ((a.side,b.side) IN (('BUY','WITHDRAW'),('SELL','DEPOSIT'),('WITHDRAW','BUY'),('DEPOSIT','SELL')))))"),
("manual","SELECT 1 FROM manual_event m JOIN holding h ON h.id=m.holding_id
 LEFT JOIN manual_event s ON s.id=m.statement_id LEFT JOIN posting p ON p.id=m.cash_posting_id
 LEFT JOIN holding k ON k.id=p.holding_id WHERE h.instrument_id IS NOT NULL OR h.category IN ('CASH_CHECKING','CASH_SAVINGS')
 OR (s.id IS NOT NULL AND (s.kind<>'Statement' OR s.holding_id<>m.holding_id OR (s.day,s.seq)>=(m.day,m.seq)))
 OR (p.id IS NOT NULL AND (p.pair_id IS NOT NULL OR p.income_token IS NOT NULL OR p.day<>m.day OR p.cash<>m.amount
 OR k.currency<>h.currency OR k.is_liability OR NOT ((m.kind='Payment' AND p.side='WITHDRAW') OR (m.kind='Repayment' AND p.side='DEPOSIT'))))"),
("task membership","SELECT 1 FROM task t LEFT JOIN holding h ON t.holding_id=h.id LEFT JOIN account a ON a.id=t.account_id
 WHERE t.account_id<>h.account_id OR (t.kind='income' AND (t.account_id IS NULL OR a.portfolio OR h.id IS NULL OR h.category NOT IN ('CASH_CHECKING','CASH_SAVINGS')))"),
("goal target","SELECT 1 FROM goal WHERE goal_type='TARGET_BALANCE' AND target=0")
];

fn receipts(c: &Connection) -> Result<()> {
    each(c, "SELECT id,epoch,result FROM intent", |r| {
        r.get::<_, Id<Intent>>(0)?;
        r.get::<_, Id<Epoch>>(1)?;
        let ack = receipt(c, r.get_ref(2)?.as_str()?)?;
        keys(&ack, "code id kind rev count more")?;
        ensure!(
            matches!(
                text(&ack["code"])?,
                "accepted" | "created" | "updated" | "deleted" | "batch"
            ),
            "acknowledgement"
        );
        if let Some(v) = ack.get("rev") {
            money(v)?;
        }
        if let Some(v) = ack.get("id") {
            Id::<Uuid>::parse(text(v)?)?;
            ensure!(
                matches!(
                    text(&ack["kind"])?,
                    "account"
                        | "holding"
                        | "posting"
                        | "task"
                        | "goal"
                        | "graph"
                        | "settings"
                        | "manual_event"
                        | "alert"
                ),
                "result kind"
            );
        } else {
            ensure!(ack.get("kind").is_none(), "result kind without id")
        }
        if let Some(v) = ack.get("count") {
            ensure!(v.as_u64().is_some_and(|n| n <= 64), "count");
            flag(&ack["more"])?;
        } else {
            ensure!(ack.get("more").is_none(), "batch flag")
        }
        Ok(())
    })
}
