//! Contiguous completed days. No live point, cache access or publication.
use super::*;
use chrono::{Datelike, Days, Weekday};
use market::DailyMarket;
use std::collections::VecDeque;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DateRange {
    start: NaiveDate,
    end: NaiveDate,
}

impl DateRange {
    pub fn new(start: &str, end: &str) -> Result<Self> {
        let (start, end) = (day(start)?, day(end)?);
        ensure!(start <= end, "reversed range");
        Ok(Self { start, end })
    }
}

#[derive(Debug, PartialEq)]
pub struct DailyRow {
    pub date: NaiveDate,
    pub accounts: Vec<AccountValue>,
    pub usd: UsdTotals,
}

#[derive(Debug, PartialEq)]
pub enum Cause {
    Quantity(Id<Holding>),
    Close(Id<Holding>, Id<Instrument>),
    MissingFx(String),
    InvalidFx(String, NaiveDate),
}

#[derive(Debug, PartialEq)]
pub struct Gap {
    pub date: NaiveDate,
    pub account: Id<Account>,
    pub cause: Cause,
}

#[derive(Debug, PartialEq)]
pub struct DailyHistory {
    range: DateRange,
    today: NaiveDate,
    first_open: Option<NaiveDate>,
    rows: Vec<DailyRow>,
    gap: Option<Gap>,
}

impl DailyHistory {
    /// The entire requested window or the first coverage failure.
    pub fn complete(&self) -> std::result::Result<&[DailyRow], &Gap> {
        match &self.gap {
            Some(gap) => Err(gap),
            None => Ok(&self.rows),
        }
    }

    /// Diagnostic use only. Never publish a prefix on a failed reconstruction.
    pub fn prefix(&self) -> &[DailyRow] {
        &self.rows
    }

    pub fn bounds(&self) -> (NaiveDate, NaiveDate) {
        (self.range.start, self.range.end)
    }

    pub fn today(&self) -> NaiveDate {
        self.today
    }
}

// The existing replayers validate ordering, paired postings, allocation and
// arithmetic. Capture only the last state on each movement day, including
// pre-range changes. Each cursor moves forward once, even across a long slice.
#[derive(Default)]
struct Changes {
    pending: VecDeque<(String, Number)>,
    value: Number,
}

impl Changes {
    fn record(&mut self, at: &str, n: Number) {
        if let Some((last, value)) = self.pending.back_mut() {
            if last == at {
                *value = n;
                return;
            }
        }
        self.pending.push_back((at.into(), n));
    }

    fn through(&mut self, date: &str) -> Number {
        while self
            .pending
            .front()
            .is_some_and(|(d, _)| d.as_str() <= date)
        {
            self.value = self.pending.pop_front().unwrap().1;
        }
        self.value
    }
}

struct SecurityState<'a> {
    holding: &'a Balance,
    instrument: Id<Instrument>,
    units: Changes,
    unknown: bool,
}

impl SecurityState<'_> {
    fn through(&mut self, at: &str) -> Option<Number> {
        if self.unknown && self.holding.snapshot_day.as_deref().is_none_or(|d| d <= at) {
            None
        } else {
            Some(self.units.through(at))
        }
    }
}

pub(super) struct AccountState<'a> {
    group: &'a Group,
    cash: Changes,
    manual: Changes,
    positions: Vec<SecurityState<'a>>,
}

impl<'a> AccountState<'a> {
    fn load(group: &'a Group, end: &str) -> Result<Self> {
        Self::movements(group, end, false)
    }

    pub(super) fn movements(group: &'a Group, end: &str, current: bool) -> Result<Self> {
        let mut cash = Changes::default();
        let mut manual = Changes::default();
        let mut positions = Vec::new();
        for h in &group.members {
            if let Some(instrument) = h.instrument {
                let mut units = Changes::default();
                // Match View::Current for undated imports, without assigning
                // an acquisition date to weekly or completed-day history.
                let book = if current && h.postings.is_empty() && h.snapshot_day.is_none() {
                    let book = h.investment(None)?;
                    units.value = book.units;
                    book
                } else {
                    h.investment_with(Some(end), |date, n| units.record(date, n))?
                };
                positions.push(SecurityState {
                    holding: h,
                    instrument,
                    units,
                    unknown: book.missing == Some(SnapshotGap::Quantity),
                });
            } else if matches!(h.category.as_str(), "CASH_CHECKING" | "CASH_SAVINGS") {
                group.cash_with(end, |date, n| cash.record(date, major(&Minor(n))))?;
            } else {
                group.manual_with(end, |date, n| manual.record(date, major(&Minor(n))))?;
            }
        }
        Ok(Self {
            group,
            cash,
            manual,
            positions,
        })
    }

    /// Shared forward-only movement cursor. A chart can combine units across
    /// accounts before pricing them, unlike per-holding accounting totals.
    pub(super) fn basket(
        &mut self,
        at: &str,
        mut add: impl FnMut(Id<Instrument>, Option<Number>),
    ) -> Number {
        if !self.group.started(at) {
            return Number::default();
        }
        for p in &mut self.positions {
            let units = p.through(at);
            if units.is_none_or(|n| !n.is_zero()) {
                add(p.instrument, units);
            }
        }
        self.cash.through(at)
    }

    fn close(
        &mut self,
        date: NaiveDate,
        at: &str,
        market: &DailyMarket,
        total: &mut ExactUsd,
    ) -> Result<std::result::Result<AccountValue, Cause>> {
        let mut invested = Number::default();
        let mut crypto = false;
        for p in &mut self.positions {
            let Some(units) = p.through(at) else {
                return Ok(Err(Cause::Quantity(p.holding.id)));
            };
            if units.is_zero() {
                continue;
            }
            let Some(price) = market.price(p.instrument, date) else {
                return Ok(Err(Cause::Close(p.holding.id, p.instrument)));
            };
            crypto = p.holding.category == "CRYPTO";
            invested = amount(invested + amount(units * price)?)?;
        }
        let row = self.group.account_value(
            self.cash.through(at),
            self.manual.through(at),
            Some(invested),
            market.fx(self.group.currency(), date),
        )?;
        if row.included && total.include(&row, crypto).is_none() {
            return Ok(Err(match row.fx {
                Fx::Invalid { day } => Cause::InvalidFx(row.currency, day),
                Fx::Missing => Cause::MissingFx(row.currency),
                _ => anyhow::bail!("incomplete native row"),
            }));
        }
        Ok(Ok(row))
    }
}

impl Local {
    /// Inclusive, using the ledger zone read in the same transaction as the
    /// book. Empty and pre-opening dates match View::Completed (no accounts,
    /// zero totals). Request View::Current separately for live data.
    pub fn daily_history(&mut self, clock: &impl Clock, range: DateRange) -> Result<DailyHistory> {
        self.read_book(
            clock,
            validate::Rates::CheckAtLookup,
            |db, book, today, now| {
                ensure!(range.end < today, "expected completed days");
                reconstruct(db, &book, today, now.timestamp_micros(), range)
            },
        )
    }
}

pub(in super::super) fn reconstruct(
    db: &Connection,
    book: &Book,
    today: NaiveDate,
    cutoff: i64,
    range: DateRange,
) -> Result<DailyHistory> {
    replay(book, today, range, inputs(db, book, range, cutoff)?)
}

impl DateRange {
    pub(super) fn bounded(start: NaiveDate, end: NaiveDate) -> Option<Self> {
        (start <= end).then_some(Self { start, end })
    }
}

fn active_groups(book: &Book, range: DateRange) -> Vec<&Group> {
    let start = range.start.to_string();
    let end = range.end.to_string();
    book.groups
        .iter()
        .filter(|a| a.started(&end) && a.meta["closed"].as_str().is_none_or(|d| d > start.as_str()))
        .collect()
}

pub(super) fn inputs(
    db: &Connection,
    book: &Book,
    range: DateRange,
    cutoff: i64,
) -> Result<DailyMarket> {
    DailyMarket::load(
        db,
        &active_groups(book, range),
        range.start,
        range.end,
        cutoff,
    )
}

// Owned sparse inputs let maintenance release the read transaction before replay.
pub(super) fn replay(
    book: &Book,
    today: NaiveDate,
    range: DateRange,
    market: DailyMarket,
) -> Result<DailyHistory> {
    let start = range.start.to_string();
    let end = range.end.to_string();
    let mut result = DailyHistory {
        range,
        today,
        first_open: book
            .groups
            .iter()
            .any(|a| a.started(&start))
            .then_some(range.start),
        rows: Vec::new(),
        gap: None,
    };
    let groups = active_groups(book, range);
    let mut states = groups
        .into_iter()
        .map(|a| AccountState::load(a, &end))
        .collect::<Result<Vec<_>>>()?;
    for date in range.start.iter_days().take_while(|d| *d <= range.end) {
        let at = date.to_string();
        let mut accounts = Vec::with_capacity(states.len());
        let mut total = ExactUsd::default();
        for state in &mut states {
            let a = state.group;
            if !a.started(&at) || a.meta["closed"].as_str().is_some_and(|d| d <= at.as_str()) {
                continue;
            }
            result.first_open.get_or_insert(date);
            match state.close(date, &at, &market, &mut total)? {
                Ok(row) => accounts.push(row),
                Err(cause) => {
                    result.gap = Some(Gap {
                        date,
                        account: a.id,
                        cause,
                    });
                    return Ok(result);
                }
            }
        }
        result.rows.push(DailyRow {
            date,
            accounts,
            usd: total.report()?,
        });
    }
    Ok(result)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Period {
    OneMonth,
    SixMonths,
    YearToDate,
    OneYear,
    FiveYears,
    FifteenYears,
}

impl Period {
    /// Dashboard calendar offsets, including its one-day minimum on January 1.
    pub fn anchor(self, today: NaiveDate) -> NaiveDate {
        today
            - Days::new(match self {
                Self::OneMonth => 30,
                Self::SixMonths => 183,
                Self::YearToDate => u64::from(today.ordinal0().max(1)),
                Self::OneYear => 365,
                Self::FiveYears => 1825,
                Self::FifteenYears => 5475,
            })
    }
}

pub struct Chart<'a> {
    pub anchor: NaiveDate,
    pub baseline: Option<&'a DailyRow>,
    pub points: Vec<&'a DailyRow>,
    pub gap: Option<&'a Gap>,
    /// A caller-supplied current valuation, never a completed row or baseline.
    pub live: Option<&'a Valuation>,
}

impl DailyHistory {
    /// Retain both actual endpoints and period closes without resampling
    /// money. A short series has no substitute for the requested baseline.
    pub fn chart(&self, period: Period) -> Chart<'_> {
        let anchor = period.anchor(self.today);
        let mut points = Vec::new();
        if let Some(first) = self.first_open {
            let start = first.max(anchor);
            let rows = &self.rows[self.rows.partition_point(|r| r.date < start)..];
            for (i, row) in rows.iter().enumerate() {
                let close = match period {
                    Period::FiveYears => row.date.weekday() == Weekday::Sun,
                    Period::FifteenYears => (row.date + Days::new(1)).day() == 1,
                    _ => true,
                };
                if i == 0 || close || i + 1 == rows.len() {
                    points.push(row);
                }
            }
        }
        Chart {
            anchor,
            baseline: points.first().copied().filter(|r| r.date == anchor),
            points,
            gap: self.gap.as_ref(),
            live: None,
        }
    }

    /// Keep the current observation separate. Refuse to connect it across
    /// a failed reconstruction or an unrequested tail of completed days.
    pub fn chart_with_live<'a>(
        &'a self,
        period: Period,
        current: &'a Valuation,
    ) -> Result<Chart<'a>> {
        ensure!(current.date == self.today, "wrong live date");
        ensure!(
            self.gap.is_none() && self.range.end.succ_opt() == Some(self.today),
            "missing coverage before live point"
        );
        let mut chart = self.chart(period);
        chart.live = Some(current);
        Ok(chart)
    }
}
