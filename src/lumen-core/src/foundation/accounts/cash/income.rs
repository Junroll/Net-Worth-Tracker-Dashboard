//! Manual confirmation of one fixed installment. No automatic catch-up.
use super::*;
use chrono::{Datelike, Days, Months, NaiveDate};

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct RecordIncome {
    pub task: Id<Task>,
    pub token: Id<Token>,
    pub revision: String,
    pub due: String,
    pub destination: Endpoint,
    pub amount: Minor,
    pub source: String,
    pub kind: Inflow,
    pub automatic: bool,
    pub repeat: String,
    pub anchor: u32,
}

fn next(d: NaiveDate, repeat: &str, anchor: u32) -> Result<String> {
    ensure!((1..=31).contains(&anchor), "income anchor");
    let result = match repeat {
        "Weekly" => d.checked_add_days(Days::new(7)),
        "Biweekly" => d.checked_add_days(Days::new(14)),
        _ => {
            let months = match repeat {
                "Monthly" => 1,
                "Quarterly" => 3,
                "Semiannually" => 6,
                "Annually" => 12,
                _ => anyhow::bail!("income cadence"),
            };
            let anchored = |first: NaiveDate| (1..=anchor).rev().find_map(|n| first.with_day(n));
            ensure!(anchored(d) == Some(d), "inconsistent income anchor");
            d.with_day(1)
                .and_then(|first| first.checked_add_months(Months::new(months)))
                .and_then(anchored)
        }
    }
    .context("income date overflow")?;
    ensure!(result.year() <= 9999, "income date overflow");
    Ok(result.to_string())
}

fn load(db: &Connection, book: &Book, task: Id<Task>) -> Result<(RecordIncome, String)> {
    let mut stmt = db.prepare(
        "SELECT income_token,rev,due,title,amount,repeat,account_id,holding_id,details
        FROM task WHERE id=? AND kind='income' AND completed=0 AND other_id IS NULL",
    )?;
    let mut rows = stmt.query([task])?;
    let row = rows.next()?.context("expected income schedule")?;
    let details: Value = serde_json::from_str(&row.get::<_, String>(8)?)?;
    document::keys(
        &details,
        "accountForm otherForm type paused auto variable anchor last endedOn",
    )?;
    ensure!(
        details["accountForm"] == "bound"
            && details["paused"] == false
            && details["variable"] == false
            && details.get("endedOn").is_none(),
        "inactive or variable income"
    );
    let due: String = row.get(2)?;
    let date = day(&due)?;
    if let Some(last) = details.get("last") {
        ensure!(day(document::text(last)?)? < date, "already processed");
    }
    let source: String = row.get(3)?;
    ensure!(
        !source.is_empty() && normalize(&source) == source && source.chars().count() <= 100,
        "income source"
    );
    use Inflow::*;
    let kind = [Paycheck, Freelance, Business, Rental, Gift, Other]
        .into_iter()
        .find(|k| details["type"] == k.label())
        .context("income type")?;
    let account = book.detail(row.get(6)?)?;
    let destination = Endpoint::existing(account)?;
    ensure!(
        !account.portfolio && destination.holding == Some(row.get(7)?),
        "income destination"
    );
    currency(&destination.currency)?;
    let amount = Minor(row.get(4)?);
    ensure!((1..=LIMIT).contains(&amount.0), "income amount");
    let anchor = u32::try_from(details["anchor"].as_u64().context("income anchor")?)?;
    let repeat: String = row.get(5)?;
    let following = next(date, &repeat, anchor)?;
    Ok((
        RecordIncome {
            task,
            token: row.get(0)?,
            revision: row.get::<_, i64>(1)?.to_string(),
            due,
            destination,
            amount,
            source,
            kind,
            automatic: details["auto"].as_bool().context("income auto")?,
            repeat,
            anchor,
        },
        following,
    ))
}

impl Local {
    pub fn fixed_income(
        &mut self,
        task: Id<Task>,
        clock: &impl Clock,
    ) -> Result<(Scope, RecordIncome)> {
        self.read_book(clock, validate::Rates::Strict, |db, book, _, _| {
            Ok((book.scope, load(db, &book, task)?.0))
        })
    }

    pub fn record_income(
        &mut self,
        request: &Request<RecordIncome>,
        clock: &impl Clock,
    ) -> Result<Value> {
        writer::run(
            &mut self.db,
            &History::shipped()?,
            clock,
            "record-income/v1",
            request,
            |w, expected| {
                day(&w.today)?;
                let book = read::load(w.db, &w.today)?;
                let (s, following) = load(w.db, &book, expected.task)?;
                ensure!(&s == expected, "income schedule or destination changed");
                ensure!(s.due <= w.today, "future income");
                let (account, _) = s.destination.resolve(&book, &s.due, false)?;
                ensure!(
                    opened(account, account.funding()?)?.is_some(),
                    "unknown income opening"
                );
                ensure!(
                    !w.db.query_one(
                        "SELECT EXISTS(SELECT 1 FROM occurrence WHERE task_id=? AND due>=?)",
                        params![s.task, s.due],
                        |r| r.get::<_, bool>(0)
                    )?,
                    "consumed income"
                );
                // A prior link is not a slot. Hold same-day evidence for review.
                ensure!(
                    !w.db.query_one(
                        "SELECT EXISTS(SELECT 1 FROM posting WHERE income_token=? AND day=?)",
                        params![s.token, s.due],
                        |r| r.get::<_, bool>(0)
                    )?,
                    "same-day income link"
                );
                for p in &account.funding()?.postings {
                    let Some(v) = &p.annotation else { continue };
                    if p.day == s.due
                        && p.side == "DEPOSIT"
                        && p.cash.as_ref() == Some(&s.amount)
                        && p.pair.is_none()
                        && v["type"] == s.kind.label()
                        && folded(&normalize(v["source"].as_str().unwrap_or("")))
                            == folded(&s.source)
                        && !w.db.query_one(
                            "SELECT EXISTS(SELECT 1 FROM occurrence WHERE posting_id=?)",
                            [p.id],
                            |r| r.get::<_, bool>(0),
                        )?
                    {
                        anyhow::bail!("ambiguous same-day income");
                    }
                }
                let tx = Transaction {
                    from: s.destination,
                    day: s.due.clone(),
                    movement: Movement::Deposit(s.kind, Some(s.source.clone())),
                    amount: s.amount.clone(),
                    note: String::new(),
                    parts: vec![],
                };
                let id = tx.apply(w, &book, &mut HashSet::new(), true)?;
                ensure!(
                    w.db.execute(
                        "UPDATE posting SET income_token=? WHERE id=? AND income_token IS NULL",
                        params![s.token, id]
                    )? == 1,
                    "income attribution"
                );
                // Verify creation-time facts here. Later edits and tombstones may
                // legitimately remove the annotation or even the entire leg.
                ensure!(w.db.execute("INSERT INTO occurrence(task_id,due,outcome,posting_id)
                SELECT t.id,t.due,'posted',p.id FROM task t JOIN posting p ON p.holding_id=t.holding_id
                JOIN holding h ON h.id=p.holding_id AND h.account_id=t.account_id
                WHERE t.id=? AND p.id=? AND p.day=t.due AND p.cash=t.amount AND p.side='DEPOSIT'
                AND p.pair_id IS NULL AND p.income_token=t.income_token AND h.currency=?
                AND json_extract(p.annotation,'$.source')=t.title
                AND json_extract(p.annotation,'$.type')=json_extract(t.details,'$.type')",
                params![s.task,id,tx.from.currency])?==1,"income posting mismatch");
                ensure!(w.db.execute("UPDATE task SET rev=?,details=json_set(details,'$.last',due),due=? WHERE id=? AND due=?",
                params![advance(s.revision.parse()?)?,following,s.task,s.due])?==1,"income advance");
                read::load(w.db, &w.today)?
                    .detail(account.id)?
                    .cash(&w.today)?;
                Ok(posting_receipt(id))
            },
        )
    }
}
