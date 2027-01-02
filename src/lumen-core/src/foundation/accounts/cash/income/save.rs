//! Saving a form owns one task revision, including all deposits due on save.
use super::*;

#[derive(Clone, Debug, Serialize)]
pub struct IncomeForm {
    pub destination: Endpoint,
    pub source: String,
    pub kind: Inflow,
    pub amount: Minor,
    pub date: String,
    pub repeat: String,
    pub automatic: bool,
    pub variable: bool,
}

#[derive(Clone, Debug, Serialize)]
pub enum IncomeAction {
    Create { ended: bool },
    Edit(IncomeState),
    Reactivate(IncomeState),
}

#[derive(Clone, Debug, Serialize)]
pub struct SaveIncome {
    pub action: IncomeAction,
    pub form: IncomeForm,
}

impl Endpoint {
    /// Historical income can retain an archived cash binding.
    pub fn historical_income(account: &Group) -> Result<Self> {
        ensure!(!account.portfolio, "income destination");
        Ok(Self::from_member(account, account.cash_member()?))
    }
}

impl Local {
    pub fn save_income(
        &mut self,
        request: &Request<SaveIncome>,
        clock: &impl Clock,
    ) -> Result<Value> {
        // Only input normalization precedes hashing. Canonical display spelling
        // depends on ledger contents and must never affect replay.
        let mut normalized = request.clone();
        let source = &mut normalized.command.form.source;
        ensure!(source.chars().count() <= 100, "source length");
        // Python str.split also recognizes the ASCII information separators.
        *source = normalize(&source.replace(['\x1c', '\x1d', '\x1e', '\x1f'], " "));
        writer::run(
            &mut self.db,
            &History::shipped()?,
            clock,
            "save-income/v1",
            &normalized,
            save,
        )
    }
}

fn spelling(
    db: &Connection,
    book: &Book,
    form: &IncomeForm,
    current: Option<Id<Task>>,
) -> Result<String> {
    let key = form.source.to_lowercase();
    let mut name = sources(book).remove(&key);
    let mut stmt = db.prepare(
        "SELECT title, id IS NOT ?1 AND account_id=?2 AND due=?3 AND amount=?4
        AND json_extract(details,'$.type')=?5 AND json_extract(details,'$.endedOn') IS NULL
        FROM task WHERE kind='income' ORDER BY position",
    )?;
    let mut rows = stmt.query(params![
        current,
        form.destination.version.account,
        form.date,
        form.amount.0,
        form.kind.label()
    ])?;
    while let Some(row) = rows.next()? {
        let title = normalize(row.get_ref(0)?.as_str()?);
        if title.to_lowercase() == key {
            ensure!(
                !row.get::<_, Option<bool>>(1)?.unwrap_or(false),
                "matching income schedule"
            );
            name.get_or_insert(title);
        }
    }
    Ok(name.unwrap_or_else(|| form.source.clone()))
}

fn save(w: &mut Write, cmd: &SaveIncome) -> Result<Value> {
    let book = read::load(w.db, &w.today)?;
    let form = &cmd.form;
    let date = day(&form.date).context("income date")?;
    ensure!(
        form.kind.earned() && !form.source.is_empty(),
        "income source or type"
    );
    ensure!((1..=LIMIT).contains(&form.amount.0), "income amount");
    ensure!(
        !(form.variable && form.automatic),
        "automatic variable income"
    );
    let ended = matches!(cmd.action, IncomeAction::Create { ended: true });
    let old = match &cmd.action {
        IncomeAction::Create { .. } => None,
        IncomeAction::Edit(expected) | IncomeAction::Reactivate(expected) => {
            let actual = load_state(w.db, &book, expected.schedule.expected.task)?;
            ensure!(
                &actual == expected,
                "income schedule or destination changed"
            );
            match (&cmd.action, &actual.status) {
                (IncomeAction::Edit(_), IncomeStatus::Active | IncomeStatus::Paused) => (),
                (IncomeAction::Reactivate(_), IncomeStatus::Ended(end)) if form.date > *end => (),
                _ => anyhow::bail!("invalid income transition or end date"),
            }
            Some(expected)
        }
    };
    let previous = old.map(|o| &o.schedule.expected);
    let paused = old.is_some_and(|o| o.status == IncomeStatus::Paused);
    let unchanged =
        matches!(cmd.action, IncomeAction::Edit(_)) && previous.is_some_and(|s| s.due == form.date);
    let anchor = previous
        .filter(|s| unchanged && s.repeat == form.repeat)
        .map_or(date.day(), |s| s.anchor);
    next(date, &form.repeat, anchor)?;
    let dest = &form.destination;
    let account = book.expect(&dest.version)?;
    ensure!(
        Endpoint::historical_income(account)? == *dest,
        "income destination"
    );
    currency(&dest.currency)?;
    let last = old.and_then(|o| o.last.as_ref());
    if ended {
        ensure!(
            !form.automatic && date.year() >= 1900 && form.date <= w.today,
            "income end date"
        );
    } else {
        ensure!(
            (unchanged || form.date >= w.today)
                && date.year() < 9998
                && last.is_none_or(|d| form.date > *d),
            "income date"
        );
        dest.resolve(&book, &form.date, false)?;
        ensure!(
            opened(account, account.funding()?)?.is_some(),
            "unknown income opening"
        );
    }
    let title = spelling(w.db, &book, form, previous.map(|s| s.task))?;
    let mut details = json!({"accountForm":"bound","otherForm":"absent","type":form.kind.label(),
        "paused":paused,"auto":form.automatic,"variable":form.variable,"anchor":anchor});
    if let Some(day) = last {
        details["last"] = json!(day);
    }
    if ended {
        details["endedOn"] = json!(form.date);
    }
    let (task, rev, code) = if let Some(s) = previous {
        let rev = advance(s.revision.parse()?)?;
        ensure!(w.db.execute("UPDATE task SET title=?,repeat=?,due=?,amount=?,account_id=?,holding_id=?,details=?,rev=? WHERE id=?",
            params![title,form.repeat,form.date,form.amount.0,account.id,dest.holding,details.to_string(),rev,s.task])?==1,"income update");
        (s.task, rev, "updated")
    } else {
        let task = w.allocate::<Task>()?;
        let token = w.allocate::<Token>()?;
        let position = w.ordinal()?;
        w.db.execute("INSERT INTO task(id,position,kind,title,repeat,due,amount,account_id,holding_id,income_token,details,created_at)
            VALUES(?,?,'income',?,?,?,?,?,?,?,?,?)",
            params![task,position,title,form.repeat,form.date,form.amount.0,account.id,dest.holding,token,details.to_string(),w.now])?;
        (task, 1, "created")
    };
    let state = load_state(w.db, &book, task)?;
    if !ended {
        // Reject the entire consumed suffix, even on paused/manual saves.
        unconsumed(w.db, &state.schedule.expected)?;
        if form.automatic && !paused {
            post_due(w, book, state.schedule.expected)?;
        }
    }
    Ok(json!({"code":code,"kind":"task","id":task,"rev":rev.to_string()}))
}

fn post_due(w: &mut Write, mut book: Book, mut s: RecordIncome) -> Result<()> {
    while s.due <= w.today {
        let following = next(day(&s.due)?, &s.repeat, s.anchor)?;
        book = post_automatic(w, &book, &s, &following)?;
        if following > w.today {
            break;
        }
        // Every posted leg changes the member, posting list and group version.
        s = load_state(w.db, &book, s.task)?.schedule.expected;
    }
    Ok(())
}
