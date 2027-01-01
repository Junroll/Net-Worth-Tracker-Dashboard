use super::*;
use history::DateRange;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Due,
    Force,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Refresh {
    Unchanged,
    Superseded,
    Missing(NaiveDate),
    Published {
        /// None means replace all rows, including obsolete leading dates.
        cutoff: Option<NaiveDate>,
        through: NaiveDate,
        days: usize,
        accounts: usize,
        reconciliation: Option<Differences>,
    },
}

// These two SQLite counters are compared ONLY on the exact same open
// connection. data_version covers other connections, total_changes covers
// this one (including identical forced republishes under a frozen clock).
#[derive(PartialEq, Eq)]
struct Stamp {
    ledger: Id<Lineage>,
    epoch: Id<Epoch>,
    zone: String,
    state: State,
    other: i64,
    local: u64,
}
impl Stamp {
    fn read(db: &Connection) -> Result<Self> {
        let Scope { ledger, epoch } = writer::scope(db)?;
        Ok(Self {
            ledger,
            epoch,
            zone: db.query_one("SELECT zone FROM ledger", [], |r| r.get(0))?,
            state: State::read(db)?,
            other: number(db, "PRAGMA data_version")?,
            local: db.total_changes(),
        })
    }
}

struct Plan {
    stamp: Stamp,
    today: NaiveDate,
    end: NaiveDate,
    now: i64,
    cutoff: Option<NaiveDate>,
    start: Option<NaiveDate>,
}
struct Snapshot {
    plan: Plan,
    book: Book,
    inputs: Option<(DateRange, market::DailyMarket)>,
    previous: Option<Rows>,
}

impl Snapshot {
    fn capture(
        db: &Connection,
        book: Book,
        today: NaiveDate,
        now: i64,
        mode: Mode,
    ) -> Result<Option<Self>> {
        let end = yesterday(today)?;
        instant(now)?;
        let stamp = Stamp::read(db)?;
        let s = &stamp.state;
        ensure!(
            s.through.is_none_or(|d| d <= end) && s.refreshed_at.is_none_or(|t| t <= now),
            "clock behind publication"
        );
        let full = mode == Mode::Force || s.full(today) || s.through.is_none();
        let cutoff = if full {
            None
        } else {
            let append = s
                .through
                .context("prior day")?
                .succ_opt()
                .context("append day")?;
            let cut = s.pending(db, now)?.unwrap_or(append).min(append);
            if cut > end {
                return Ok(None);
            }
            Some(cut)
        };
        ensure!(
            !book.groups.iter().any(Group::undated_opening),
            "undated history opening"
        );
        let first = book
            .groups
            .iter()
            .map(Group::first_day)
            .min()
            .map(day)
            .transpose()?;
        ensure!(
            first.is_none_or(|d| d.year() > 1),
            "unbounded history opening"
        );
        let start = first.map(|d| d.max(cutoff.unwrap_or(d)));
        let inputs = if let Some(range) = start.and_then(|d| DateRange::bounded(d, end)) {
            Some((range, history::inputs(db, &book, range, now)?))
        } else {
            None
        };
        let previous = if full && s.through.is_some() {
            Some(Rows::load(db)?)
        } else {
            None
        };
        Ok(Some(Self {
            plan: Plan {
                stamp,
                today,
                end,
                now,
                cutoff,
                start,
            },
            book,
            inputs,
            previous,
        }))
    }

    fn compute(self) -> Result<(Plan, Outcome)> {
        let Self {
            plan,
            book,
            inputs,
            previous,
        } = self;
        let rows = if let Some((range, market)) = inputs {
            let history = history::replay(&book, plan.today, range, market)?;
            match history.complete() {
                Err(gap) => return Ok((plan, Outcome::Gap(gap.date))),
                Ok(days) => Rows::from_complete(days)?,
            }
        } else {
            Rows::default()
        };
        let reconciliation = if plan.cutoff.is_none() {
            let delta = match (previous, plan.stamp.state.through) {
                (Some(old), Some(end)) => old.differences(&rows, end),
                _ => Differences::default(),
            };
            Some((delta, six_months(plan.today)?))
        } else {
            None
        };
        Ok((plan, Outcome::Complete(rows, reconciliation)))
    }
}

enum Outcome {
    Gap(NaiveDate),
    Complete(Rows, Option<(Differences, NaiveDate)>),
}

impl Plan {
    fn publish(self, db: &mut Connection, outcome: Outcome) -> Result<Refresh> {
        let tx = writer::reserve(db)?;
        if self.stamp != Stamp::read(&tx)? {
            return Ok(Refresh::Superseded);
        }
        let result = match outcome {
            Outcome::Gap(gap) => {
                // Retry the entire attempted range, even if only its last
                // day failed. Only an unscheduled forced rebuild needs
                // a sentinel to keep the full request pending.
                let retry = if self.cutoff.is_none()
                    && self.stamp.state.through.is_some()
                    && !self.stamp.state.full(self.today)
                {
                    invalidation::FULL.to_owned()
                } else {
                    self.cutoff.or(self.start).context("retry day")?.to_string()
                };
                tx.execute(
                    "UPDATE worker SET missing_from=?1,dirty_from=min(coalesce(dirty_from,?2),?2)",
                    params![gap.to_string(), retry],
                )?;
                Refresh::Missing(gap)
            }
            Outcome::Complete(rows, full) => {
                rows.replace(&tx, self.cutoff)?;
                tx.execute(
                    "UPDATE worker SET through_day=?1,refreshed_at=?2,missing_from=NULL,
                   dirty_from=CASE WHEN dirty_from>?1 THEN dirty_from END",
                    params![self.end.to_string(), self.now],
                )?;
                if let Some((delta, next)) = &full {
                    tx.execute(
                        "UPDATE worker SET reconciled_day=?,next_check=?,discrepancies=?,calc_version=?",
                        params![self.today.to_string(), next.to_string(), i64::try_from(delta.total())?, VERSION],
                    )?;
                }
                Refresh::Published {
                    cutoff: self.cutoff,
                    through: self.end,
                    days: rows.worth.len(),
                    accounts: rows.accounts.len(),
                    reconciliation: full.map(|(d, _)| d),
                }
            }
        };
        tx.commit()?;
        Ok(result)
    }
}

impl Local {
    /// Execute one synchronous maintenance attempt. No scheduler, source
    /// intent, or externally supplied publication payload is involved.
    pub fn refresh_history(&mut self, clock: &impl Clock, mode: Mode) -> Result<Refresh> {
        self.refresh_inner(clock, mode, |_| Ok(()))
    }
    fn refresh_inner(
        &mut self,
        clock: &impl Clock,
        mode: Mode,
        between: impl FnOnce(&mut Local) -> Result<()>,
    ) -> Result<Refresh> {
        let snapshot = self.read_book(clock, validate::Rates::Strict, |db, book, today, now| {
            Snapshot::capture(db, book, today, now.timestamp_micros(), mode)
        })?;
        let Some(snapshot) = snapshot else {
            return Ok(Refresh::Unchanged);
        };
        let (plan, outcome) = snapshot.compute()?;
        between(self)?;
        plan.publish(&mut self.db, outcome)
    }

    #[cfg(test)]
    pub(in super::super::super) fn race_history(
        &mut self,
        clock: &impl Clock,
        between: impl FnOnce(&mut Local) -> Result<()>,
    ) -> Result<Refresh> {
        self.refresh_inner(clock, Mode::Force, between)
    }
}
