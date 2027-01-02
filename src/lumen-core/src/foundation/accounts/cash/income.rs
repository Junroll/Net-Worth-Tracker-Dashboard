//! Income schedules and their individual installments. No global scheduler.
mod save;
use super::*;
pub use save::*;
mod lifecycle;
use chrono::{Datelike, Days, Months, NaiveDate};
pub use lifecycle::*;

/// Frozen record-income/v1 payload. Amount is always the scheduled amount.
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

/// Snapshot for skipping either mode. A variable estimate is never a payment.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct IncomeSchedule {
    pub expected: RecordIncome,
    pub variable: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct ConfirmVariable {
    pub expected: RecordIncome,
    pub actual: Minor,
}

impl IncomeSchedule {
    /// Parse major units exactly at the manual entry boundary.
    pub fn confirm(self, actual: Option<&str>) -> Result<ConfirmVariable> {
        ensure!(self.variable, "expected variable income");
        let actual = Minor::major(actual.context("missing actual")?)?;
        check_actual(&actual)?;
        Ok(ConfirmVariable {
            expected: self.expected,
            actual,
        })
    }
}

fn check_actual(actual: &Minor) -> Result<()> {
    ensure!((1..=LIMIT).contains(&actual.0), "invalid actual");
    Ok(())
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
    ensure!(result > d, "income date did not advance");
    Ok(result.to_string())
}

fn load(db: &Connection, book: &Book, task: Id<Task>) -> Result<(IncomeSchedule, String)> {
    let state = load_state(db, book, task)?;
    ensure!(state.status == IncomeStatus::Active, "inactive income");
    let s = &state.schedule.expected;
    let following = next(day(&s.due)?, &s.repeat, s.anchor)?;
    Ok((state.schedule, following))
}

fn load_state(db: &Connection, book: &Book, task: Id<Task>) -> Result<IncomeState> {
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
    ensure!(details["accountForm"] == "bound", "income binding");
    let paused = details["paused"].as_bool().context("income paused")?;
    let status = if let Some(end) = details.get("endedOn") {
        let end = document::text(end)?;
        day(end)?;
        IncomeStatus::Ended(end.to_owned())
    } else if paused {
        IncomeStatus::Paused
    } else {
        IncomeStatus::Active
    };
    let variable = details["variable"].as_bool().context("income variable")?;
    let automatic = details["auto"].as_bool().context("income auto")?;
    ensure!(!(variable && automatic), "automatic variable income");
    let due: String = row.get(2)?;
    let date = day(&due)?;
    let last = details
        .get("last")
        .map(document::text)
        .transpose()?
        .map(str::to_owned);
    if let Some(last) = &last {
        ensure!(
            day(last)? < date || matches!(status, IncomeStatus::Ended(_)),
            "already processed"
        );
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
    // Historical schedules may still point at a now archived account.
    let destination = if matches!(status, IncomeStatus::Ended(_)) {
        Endpoint::from_member(account, account.cash_member()?)
    } else {
        Endpoint::existing(account)?
    };
    ensure!(
        !account.portfolio && destination.holding == Some(row.get(7)?),
        "income destination"
    );
    currency(&destination.currency)?;
    let amount = Minor(row.get(4)?);
    ensure!((1..=LIMIT).contains(&amount.0), "income amount");
    let anchor = u32::try_from(details["anchor"].as_u64().context("income anchor")?)?;
    let repeat: String = row.get(5)?;
    Ok(IncomeState {
        status,
        last,
        schedule: IncomeSchedule {
            variable,
            expected: RecordIncome {
                task,
                token: row.get(0)?,
                revision: row.get::<_, i64>(1)?.to_string(),
                due,
                destination,
                amount,
                source,
                kind,
                automatic,
                repeat,
                anchor,
            },
        },
    })
}

impl Local {
    pub fn fixed_income(
        &mut self,
        task: Id<Task>,
        clock: &impl Clock,
    ) -> Result<(Scope, RecordIncome)> {
        let (scope, schedule) = self.income_schedule(task, clock)?;
        ensure!(!schedule.variable, "expected fixed income");
        Ok((scope, schedule.expected))
    }

    pub fn income_schedule(
        &mut self,
        task: Id<Task>,
        clock: &impl Clock,
    ) -> Result<(Scope, IncomeSchedule)> {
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
            |w, expected| apply(w, expected, Action::Fixed),
        )
    }

    pub fn confirm_variable(
        &mut self,
        request: &Request<ConfirmVariable>,
        clock: &impl Clock,
    ) -> Result<Value> {
        writer::run(
            &mut self.db,
            &History::shipped()?,
            clock,
            "confirm-variable-income/v1",
            request,
            |w, cmd| apply(w, &cmd.expected, Action::Variable(&cmd.actual)),
        )
    }

    pub fn skip_income(
        &mut self,
        request: &Request<IncomeSchedule>,
        clock: &impl Clock,
    ) -> Result<Value> {
        writer::run(
            &mut self.db,
            &History::shipped()?,
            clock,
            "skip-income/v1",
            request,
            |w, cmd| {
                apply(
                    w,
                    &cmd.expected,
                    Action::Skip {
                        variable: cmd.variable,
                    },
                )
            },
        )
    }
}

enum Action<'a> {
    Fixed,
    Variable(&'a Minor),
    Skip { variable: bool },
}

fn unconsumed(db: &Connection, s: &RecordIncome) -> Result<()> {
    ensure!(
        !db.query_one(
            "SELECT EXISTS(SELECT 1 FROM occurrence WHERE task_id=? AND due>=?)",
            params![s.task, s.due],
            |r| r.get::<_, bool>(0)
        )?,
        "consumed income"
    );
    Ok(())
}
fn skip_slot(db: &Connection, s: &RecordIncome) -> Result<()> {
    ensure!(
        db.execute(
            "INSERT INTO occurrence(task_id,due,outcome) VALUES(?,?,'skipped')",
            params![s.task, s.due],
        )? == 1,
        "income skip"
    );
    Ok(())
}

fn apply(w: &mut Write, expected: &RecordIncome, action: Action<'_>) -> Result<Value> {
    day(&w.today)?;
    let book = read::load(w.db, &w.today)?;
    let (schedule, following) = load(w.db, &book, expected.task)?;
    let s = schedule.expected;
    ensure!(&s == expected, "income schedule or destination changed");
    let variable = match action {
        Action::Fixed => false,
        Action::Variable(_) => true,
        Action::Skip { variable } => variable,
    };
    ensure!(
        variable == schedule.variable,
        "fixed/variable income mismatch"
    );
    unconsumed(w.db, &s)?;
    let rev = advance(s.revision.parse()?)?;
    let receipt = match action {
        Action::Skip { .. } => {
            // The active schedule menu also permits skipping a future date.
            skip_slot(w.db, &s)?;
            json!({"code":"updated","kind":"task","id":s.task,"rev":rev.to_string()})
        }
        Action::Fixed => post(w, &book, &s, None)?.0,
        Action::Variable(actual) => post(w, &book, &s, Some(actual))?.0,
    };
    let skipped = matches!(action, Action::Skip { .. });
    ensure!(w.db.execute(
        "UPDATE task SET rev=?,details=CASE WHEN ? THEN details ELSE json_set(details,'$.last',due) END,
         due=? WHERE id=? AND due=?",
        params![rev,skipped,following,s.task,s.due])?==1,"income advance");
    Ok(receipt)
}

fn post(
    w: &mut Write,
    book: &Book,
    s: &RecordIncome,
    actual: Option<&Minor>,
) -> Result<(Value, Book)> {
    ensure!(s.due <= w.today, "future income");
    if let Some(n) = actual {
        check_actual(n)?;
    }
    let amount = actual.unwrap_or(&s.amount);
    let (account, _) = s.destination.resolve(book, &s.due, false)?;
    ensure!(
        opened(account, account.funding()?)?.is_some(),
        "unknown income opening"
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
            && p.cash.as_ref() == Some(amount)
            && p.pair.is_none()
            && v["type"] == s.kind.label()
            && folded(&normalize(v["source"].as_str().unwrap_or(""))) == folded(&s.source)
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
        from: s.destination.clone(),
        day: s.due.clone(),
        movement: Movement::Deposit(s.kind, Some(s.source.clone())),
        amount: amount.clone(),
        note: String::new(),
        parts: vec![],
    };
    let id = tx.apply(w, book, &mut HashSet::new(), true)?;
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
                WHERE t.id=? AND p.id=? AND p.day=t.due AND p.side='DEPOSIT'
                AND p.cash=CASE json_extract(t.details,'$.variable') WHEN 0 THEN t.amount WHEN 1 THEN ? END
                AND p.pair_id IS NULL AND p.income_token=t.income_token AND h.currency=?
                AND json_extract(p.annotation,'$.source')=t.title
                AND json_extract(p.annotation,'$.type')=json_extract(t.details,'$.type')",
                params![s.task,id,actual.map(Minor::hundredths),tx.from.currency])?==1,"income posting mismatch");

    let after = read::load(w.db, &w.today)?;
    after.detail(account.id)?.cash(&w.today)?;
    Ok((posting_receipt(id), after))
}

// Resume and save already own the revision for this command.
fn post_automatic(w: &mut Write, book: &Book, s: &RecordIncome, following: &str) -> Result<Book> {
    let (_, after) = post(w, book, s, None)?;
    ensure!(
        w.db.execute(
            "UPDATE task SET details=json_set(details,'$.last',due),due=? WHERE id=? AND due=?",
            params![following, s.task, s.due]
        )? == 1,
        "income advance"
    );
    Ok(after)
}
