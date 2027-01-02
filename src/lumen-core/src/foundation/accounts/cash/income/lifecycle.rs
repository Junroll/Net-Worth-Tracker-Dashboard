//! Lifecycle actions change one schedule revision, regardless of elapsed dates.
use super::*;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub enum IncomeStatus {
    Active,
    Paused,
    Ended(String),
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct IncomeState {
    pub schedule: IncomeSchedule,
    pub status: IncomeStatus,
    pub last: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct EndIncome {
    pub expected: IncomeState,
    pub ended_on: String,
}

impl Local {
    pub fn income_state(
        &mut self,
        task: Id<Task>,
        clock: &impl Clock,
    ) -> Result<(Scope, IncomeState)> {
        self.read_book(clock, validate::Rates::Strict, |db, book, _, _| {
            Ok((book.scope, load_state(db, &book, task)?))
        })
    }

    pub fn pause_income(
        &mut self,
        request: &Request<IncomeState>,
        clock: &impl Clock,
    ) -> Result<Value> {
        writer::run(
            &mut self.db,
            &History::shipped()?,
            clock,
            "pause-income/v1",
            request,
            |w, expected| transition(w, expected, Change::Pause),
        )
    }

    pub fn resume_income(
        &mut self,
        request: &Request<IncomeState>,
        clock: &impl Clock,
    ) -> Result<Value> {
        writer::run(
            &mut self.db,
            &History::shipped()?,
            clock,
            "resume-income/v1",
            request,
            |w, expected| transition(w, expected, Change::Resume),
        )
    }

    pub fn end_income(
        &mut self,
        request: &Request<EndIncome>,
        clock: &impl Clock,
    ) -> Result<Value> {
        writer::run(
            &mut self.db,
            &History::shipped()?,
            clock,
            "end-income/v1",
            request,
            |w, cmd| transition(w, &cmd.expected, Change::End(&cmd.ended_on)),
        )
    }
}

enum Change<'a> {
    Pause,
    Resume,
    End(&'a str),
}

fn transition(w: &mut Write, expected: &IncomeState, change: Change<'_>) -> Result<Value> {
    let today = day(&w.today)?;
    let book = read::load(w.db, &w.today)?;
    let state = load_state(w.db, &book, expected.schedule.expected.task)?;
    ensure!(&state == expected, "income schedule or destination changed");
    let mut s = state.schedule.expected;
    let rev = advance(s.revision.parse()?)?;
    let changed = match (state.status, change) {
        (IncomeStatus::Active, Change::Pause) => w.db.execute(
            "UPDATE task SET rev=?,details=json_set(details,'$.paused',json('true')) WHERE id=?",
            params![rev, s.task],
        )?,
        (IncomeStatus::Active | IncomeStatus::Paused, Change::End(end)) => {
            ensure!(
                day(end).context("income end date")? <= today && end >= "1900-01-01",
                "income end date"
            );
            w.db.execute(
                "UPDATE task SET rev=?,details=json_set(details,'$.endedOn',?,
                    '$.auto',json('false'),'$.paused',json('false')) WHERE id=?",
                params![rev, end, s.task],
            )?
        }
        (IncomeStatus::Paused, Change::Resume) => {
            unconsumed(w.db, &s)?;
            // One indexed range check above covers the entire suffix under
            // the reserved writer. Each insertion also has a unique slot key.
            while s.due < w.today {
                skip_slot(w.db, &s)?;
                s.due = next(day(&s.due)?, &s.repeat, s.anchor)?;
            }
            // Validate the remaining installment even if it stays pending.
            let following = next(day(&s.due)?, &s.repeat, s.anchor)?;
            let n = w.db.execute(
                "UPDATE task SET rev=?,due=?,details=json_set(details,'$.paused',json('false')) WHERE id=?",
                params![rev, s.due, s.task],
            )?;
            if s.automatic && s.due == w.today {
                // post verifies the stored due and amount against the new leg.
                post(w, &book, &s, None)?;
                let advanced = w.db.execute(
                    "UPDATE task SET details=json_set(details,'$.last',due),due=? WHERE id=? AND due=?",
                    params![following, s.task, s.due],
                )?;
                ensure!(advanced == 1, "income advance");
            }
            n
        }
        _ => anyhow::bail!("invalid income transition"),
    };
    ensure!(changed == 1, "income transition");
    Ok(json!({"code":"updated","kind":"task","id":s.task,"rev":rev.to_string()}))
}
