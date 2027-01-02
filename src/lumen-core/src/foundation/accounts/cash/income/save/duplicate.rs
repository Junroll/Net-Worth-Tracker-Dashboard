//! Advisory review is limited to explicit saves. No pending row or open UI transaction.
use super::*;
use sha2::{Digest, Sha256};

#[derive(Clone, Debug, Serialize)]
pub struct ConfirmedIncome {
    pub save: SaveIncome,
    pub(super) review: [u8; 32],
}

#[derive(Debug, Serialize)]
pub struct IncomeMatch {
    pub task: Id<Task>,
    pub revision: String,
    pub status: IncomeStatus,
    pub due: String,
    pub last: Option<String>,
    pub already_posted: bool,
}

/// Downcast the save error to this type. Shared fields describe the proposal
/// and all matching schedules. No account history is exposed for display.
#[derive(Debug, Serialize)]
pub struct DuplicateIncome {
    pub code: &'static str,
    pub source: String,
    pub kind: Inflow,
    pub amount: Minor,
    pub currency: String,
    pub account: Id<Account>,
    pub destination: String,
    pub repeat: String,
    pub anchor: u32,
    pub automatic: bool,
    pub variable: bool,
    pub paused: bool,
    pub due: String,
    pub today: String,
    /// Empty means this save will not credit cash.
    pub payment_dates: Vec<String>,
    pub matches: Vec<IncomeMatch>,
    #[serde(skip)]
    review: [u8; 32],
}

impl std::fmt::Display for DuplicateIncome {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.code)
    }
}
impl std::error::Error for DuplicateIncome {}

impl DuplicateIncome {
    /// Only call after explicit approval. Retain this exact request for retries.
    pub fn confirm(&self, original: &Request<SaveIncome>) -> Request<ConfirmedIncome> {
        Request {
            scope: original.scope,
            key: original.key,
            command: ConfirmedIncome {
                save: original.command.clone(),
                review: self.review,
            },
        }
    }
}

fn same_series(a: &IncomeSchedule, b: &IncomeSchedule) -> bool {
    let (x, y) = (&a.expected, &b.expected);
    a.variable == b.variable
        && x.automatic == y.automatic
        && x.kind == y.kind
        && x.source.to_lowercase() == y.source.to_lowercase()
        && x.destination.version.account == y.destination.version.account
        && x.destination.currency == y.destination.currency
        && x.amount == y.amount
        && x.repeat == y.repeat
        && (matches!(x.repeat.as_str(), "Weekly" | "Biweekly") || x.anchor == y.anchor)
}

// Current terms plus a surviving, task-owned installment immediately before
// the current due date are evidence of overlap, not proof of the original form.
fn advanced(db: &Connection, s: &RecordIncome, last: Option<&str>, due: &str) -> Result<bool> {
    if !s.automatic || last != Some(due) || next(day(due)?, &s.repeat, s.anchor)? != s.due {
        return Ok(false);
    }
    Ok(db.query_one(
        "SELECT EXISTS(SELECT 1 FROM occurrence o JOIN posting p ON p.id=o.posting_id
        WHERE o.task_id=? AND o.due=? AND o.outcome='posted' AND p.day=o.due
        AND p.holding_id=? AND p.cash=?)",
        params![s.task, due, s.destination.holding, s.amount.0],
        |r| r.get(0),
    )?)
}

fn matches(db: &Connection, book: &Book, proposed: &IncomeSchedule) -> Result<Vec<IncomeMatch>> {
    let s = &proposed.expected;
    let mut stmt = db.prepare(
        "SELECT id FROM task WHERE kind='income' AND id<>? AND account_id=?
        AND amount=? AND repeat=? AND json_extract(details,'$.endedOn') IS NULL
        AND (due=? OR json_extract(details,'$.last')=?) ORDER BY id",
    )?;
    let mut rows = stmt.query(params![
        s.task,
        s.destination.version.account,
        s.amount.0,
        s.repeat,
        s.due,
        s.due
    ])?;
    let mut found = Vec::new();
    while let Some(row) = rows.next()? {
        let other = load_state(db, book, row.get(0)?)?;
        if !same_series(proposed, &other.schedule) {
            continue;
        }
        let candidate = other.schedule.expected;
        let already_posted = candidate.due != s.due;
        if already_posted && !advanced(db, &candidate, other.last.as_deref(), &s.due)? {
            continue;
        }
        found.push(IncomeMatch {
            task: candidate.task,
            revision: candidate.revision,
            status: other.status,
            due: candidate.due,
            last: other.last,
            already_posted,
        });
    }
    Ok(found)
}

pub(super) fn check(
    w: &Write,
    book: &Book,
    state: &IncomeState,
    cmd: &SaveIncome,
    key: Id<Intent>,
    review: Option<&[u8; 32]>,
) -> Result<()> {
    let s = &state.schedule.expected;
    let unchanged = matches!(&cmd.action, IncomeAction::Edit(old)
        if old.schedule.expected.due == s.due && same_series(&old.schedule,&state.schedule));
    let matches = if unchanged || matches!(state.status, IncomeStatus::Ended(_)) {
        Vec::new()
    } else {
        matches(w.db, book, &state.schedule)?
    };
    if matches.is_empty() {
        ensure!(review.is_none(), "stale income review");
        return Ok(());
    }
    let mut payment_dates = Vec::new();
    if s.automatic && state.status == IncomeStatus::Active {
        let mut d = s.due.clone();
        while d <= w.today {
            let following = next(day(&d)?, &s.repeat, s.anchor)?;
            payment_dates.push(d);
            d = following;
        }
    }
    let account = book.detail(s.destination.version.account)?;
    let mut warning = DuplicateIncome {
        code: "potential_duplicate_income",
        source: s.source.clone(),
        kind: s.kind,
        amount: s.amount.clone(),
        currency: s.destination.currency.clone(),
        account: account.id,
        destination: account.name.clone(),
        repeat: s.repeat.clone(),
        anchor: s.anchor,
        automatic: s.automatic,
        variable: state.schedule.variable,
        paused: state.status == IncomeStatus::Paused,
        due: s.due.clone(),
        today: w.today.clone(),
        payment_dates,
        matches,
        review: [0; 32],
    };
    // Exclude the provisional new UUID. Bind the normalized request and the
    // complete ordered review, including the local day even for future saves.
    warning.review = Sha256::digest(serde_json::to_vec(&(
        "income-review/v1",
        book.scope,
        key,
        cmd,
        &warning,
    ))?)
    .into();
    match review {
        None => Err(warning.into()),
        Some(value) => {
            ensure!(value == &warning.review, "stale income review");
            Ok(())
        }
    }
}
