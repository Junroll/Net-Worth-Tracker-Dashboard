//! Completed-day publications only. All paths stay on the reserved Local
//! connection. Nothing here can import a projection or submit rows to publish.
use super::*;
use chrono::{Datelike, Months};
mod refresh;
mod rows;
pub use refresh::{Mode, Refresh};
pub use rows::{Differences, Native, Rows, Worth};

const VERSION: i64 = 1;

#[derive(Debug, PartialEq, Eq)]
pub struct State {
    pub input_rev: i64,
    pub dirty_from: Option<NaiveDate>,
    /// Successful evaluation watermark, even when the ledger was empty.
    pub through: Option<NaiveDate>,
    pub refreshed_at: Option<i64>,
    pub reconciled: Option<NaiveDate>,
    pub next_check: Option<NaiveDate>,
    pub discrepancies: Option<i64>,
    pub calculation: Option<i64>,
    pub missing_from: Option<NaiveDate>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Freshness {
    Unbuilt,
    Current,
    Pending,
    Incompatible,
    Incomplete,
}

#[derive(Debug, PartialEq, Eq)]
pub struct CachedHistory {
    pub state: State,
    pub freshness: Freshness,
    pub as_of: NaiveDate,
    /// Includes receipts becoming eligible since the previous refresh.
    pub pending_from: Option<NaiveDate>,
    pub reconciliation_due: bool,
    /// Actual available coverage. None for empty or withheld data.
    pub coverage: Option<(NaiveDate, NaiveDate)>,
    pub rows: Rows,
}

fn yesterday(today: NaiveDate) -> Result<NaiveDate> {
    let end = today.pred_opt().context("calendar underflow")?;
    ensure!(end.year() >= 1 && today.year() <= 9999, "calendar bounds");
    Ok(end)
}

fn six_months(today: NaiveDate) -> Result<NaiveDate> {
    today
        .checked_add_months(Months::new(6))
        .filter(|d| d.year() <= 9999)
        .context("reconciliation date")
}

impl State {
    fn read(db: &Connection) -> Result<Self> {
        let mut q = db.prepare(
            "SELECT input_rev,dirty_from,through_day,refreshed_at,reconciled_day,
            next_check,discrepancies,calc_version,missing_from FROM worker",
        )?;
        let mut rows = q.query([])?;
        let r = rows.next()?.context("missing worker")?;
        let date = |i: usize| -> Result<Option<NaiveDate>> {
            r.get::<_, Option<String>>(i)?
                .as_deref()
                .map(day)
                .transpose()
        };
        Ok(Self {
            input_rev: r.get(0)?,
            dirty_from: date(1)?,
            through: date(2)?,
            refreshed_at: r.get(3)?,
            reconciled: date(4)?,
            next_check: date(5)?,
            discrepancies: r.get(6)?,
            calculation: r.get(7)?,
            missing_from: date(8)?,
        })
    }

    fn full(&self, today: NaiveDate) -> bool {
        self.calculation != Some(VERSION)
            || self.next_check.is_none_or(|d| d <= today)
            || self.reconciled.is_none()
            || self.refreshed_at.is_none()
            || self
                .dirty_from
                .is_some_and(|d| d.year() == 1 && d.ordinal() == 1)
    }

    // A previously hidden observation can supersede a successful carry
    // without a new write (e.g. a future-dated receipt on a restored clock).
    fn pending(&self, db: &Connection, now: i64) -> Result<Option<NaiveDate>> {
        let mut from = self.dirty_from.into_iter().chain(self.missing_from).min();
        if let (Some(last), Some(end)) = (self.refreshed_at, self.through) {
            if now > last {
                let changed: Option<String> = db.query_one(
                    "SELECT min(day) FROM (
                    SELECT day FROM fx WHERE day<=?3 AND observed_at>?1 AND observed_at<=?2
                    UNION ALL SELECT b.day FROM bar b JOIN instrument i ON i.id=b.instrument_id
                    AND i.basis=b.basis AND i.provider=b.provider
                    WHERE b.span='1d' AND b.day<=?3 AND b.status NOT IN ('provisional','gap')
                    AND max(b.end_at,coalesce(b.source_at,b.start_at),coalesce(b.observed_at,b.end_at)) BETWEEN ?1+1 AND ?2)",
                    params![last,now,end.to_string()],
                    |r|r.get(0),
                )?;
                if let Some(s) = changed {
                    from = from.into_iter().chain([day(&s)?]).min();
                }
            }
        }
        Ok(from)
    }
}

// Validate key coverage without cash, position, FX or price replay. The
// current book cannot certify old membership after a backdated edit.
fn complete_keys(rows: &Rows, book: &Book, end: NaiveDate) -> Result<bool> {
    let mut count = 0;
    let mut first = None;
    for a in &book.groups {
        if a.undated_opening() {
            return Ok(false);
        }
        let start = day(a.first_day())?;
        if start > end {
            continue;
        }
        first = Some(start.min(first.unwrap_or(start)));
        let close = a.meta["closed"].as_str().map(day).transpose()?;
        for d in start
            .iter_days()
            .take_while(|d| *d <= end && close.is_none_or(|c| *d < c))
        {
            if !rows.accounts.contains_key(&(d, a.id.0)) {
                return Ok(false);
            }
            count += 1;
        }
    }
    Ok(count == rows.accounts.len()
        && match first {
            None => rows.worth.is_empty(),
            Some(start) => {
                rows.worth.len() == (end - start).num_days() as usize + 1
                    && rows.worth.first_key_value().map(|(d, _)| *d) == Some(start)
                    && rows.worth.last_key_value().map(|(d, _)| *d) == Some(end)
            }
        })
}

impl Local {
    /// Read one generation without replay. Only Current certifies freshness.
    /// Pending may include stale complete rows. Compare coverage and pending_from
    /// before using a baseline. Incomplete requires a full reconciliation.
    pub fn cached_history(&mut self, clock: &impl Clock) -> Result<CachedHistory> {
        self.read_book(clock, validate::Rates::Strict, |db, book, today, now| {
            let end = yesterday(today)?;
            let state = State::read(db)?;
            let now = now.timestamp_micros();
            let pending_from = state.pending(db, now)?;
            let reconciliation_due = state.full(today);
            let mut rows = Rows::default();
            let freshness = match state.through {
                None => Freshness::Unbuilt,
                Some(last)
                    if last > end
                        || state.calculation != Some(VERSION)
                        || state.refreshed_at.is_none_or(|at| at > now) =>
                {
                    Freshness::Incompatible
                }
                Some(last) => {
                    rows = Rows::load(db)?;
                    let mut complete = complete_keys(&rows, &book, last)?;
                    if !complete {
                        if let Some(cut) = pending_from.filter(|d| *d <= last) {
                            rows.accounts.retain(|(d, _), _| *d < cut);
                            rows.worth.retain(|d, _| *d < cut);
                            complete =
                                complete_keys(&rows, &book, cut.pred_opt().context("dirty date")?)?;
                        }
                    }
                    if !complete {
                        rows = Rows::default();
                        Freshness::Incomplete
                    } else if reconciliation_due
                        || last < end
                        || pending_from.is_some_and(|d| d <= end)
                    {
                        Freshness::Pending
                    } else {
                        Freshness::Current
                    }
                }
            };
            let coverage = rows
                .worth
                .keys()
                .next()
                .copied()
                .zip(rows.worth.keys().next_back().copied());
            Ok(CachedHistory {
                state,
                as_of: end,
                freshness,
                pending_from,
                reconciliation_due,
                coverage,
                rows,
            })
        })
    }
}
