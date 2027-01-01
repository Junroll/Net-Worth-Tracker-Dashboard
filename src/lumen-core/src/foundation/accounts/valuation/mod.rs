//! Current and completed financial days, in native major units except for explicit USD totals.
//! Cache reads and writes are isolated in cache. Missing amounts propagate through sums.
use super::*;
use basis::money;
use chrono::NaiveDate;
use num_bigint::{BigInt, Sign};
use num_rational::BigRational;
use std::collections::BTreeMap;
use PerformanceDecimal as Number;
pub mod cache;
pub mod history;
pub mod intraday;
mod market;
#[cfg(test)]
pub(super) use market::query_counts;
use market::Inputs;
pub use market::{Fx, Quote, Series};

#[derive(Clone, Copy, Debug)]
pub enum View<'a> {
    Current,
    Completed(&'a str),
}

#[derive(Debug, PartialEq)]
pub enum Source {
    Market,
    Trade(String),
    Snapshot,
    Purchase,
    LegacyDefault,
    StoredValue,
    Flat,
    Unavailable,
}

#[derive(Debug, PartialEq)]
pub struct PositionValue {
    pub holding: Id<Holding>,
    pub account: Id<Account>,
    pub instrument: Id<Instrument>,
    pub symbol: String,
    pub kind: String,
    pub currency: String,
    pub series: Series,
    pub source: Source,
    pub current_price: Option<Number>,
    pub value: Option<Number>,
    pub book: Investment,
    pub report: InvestmentReport,
    /// Both pnl and unrealized_pnl in the reference contract.
    pub unrealized_pnl: Option<Number>,
    pub pnl_pct: Option<Number>,
}

#[derive(Debug, PartialEq)]
pub struct Summary {
    pub total_holdings: usize,
    pub total_value: Option<Number>,
    pub total_pnl: Option<Number>,
    pub realized_pnl: Number,
    pub cost_basis: Number,
    pub net_invested: Number,
    pub last_updated: Option<i64>,
    pub needs_review: bool,
}

#[derive(Debug, PartialEq)]
pub struct AccountValue {
    pub account: Id<Account>,
    pub currency: String,
    pub included: bool,
    pub liability: bool,
    pub cash: Number,
    pub invested: Option<Number>,
    pub balance: Option<Number>,
    pub fx: Fx,
}

#[derive(Default, Debug, PartialEq)]
pub struct UsdTotals {
    pub assets: Number,
    pub liabilities: Number,
    pub net_worth: Number,
    pub available_cash: Number,
    pub equity: Number,
    pub crypto: Number,
    pub invested: Number,
}

#[derive(Debug, PartialEq)]
pub struct Valuation {
    pub date: NaiveDate,
    pub positions: Vec<PositionValue>,
    /// (instrument kind, native currency). Includes sold-out histories.
    pub summaries: BTreeMap<(String, String), Summary>,
    pub accounts: Vec<AccountValue>,
    /// None if a required balance or conversion is unavailable.
    pub usd: Option<UsdTotals>,
}

fn major(n: &Minor) -> Number {
    let mut value = Number::from(n.hundredths());
    value.set_exponent(-2);
    value
}

// A reported balance must also fit v1 signed hundredths. Avoid converting
// prices, percentages and unreported basis to the ledger money scale.
fn amount(value: Number) -> Result<Number> {
    let n = money(value)?;
    i64::try_from(n * Number::from(100)).map_err(|_| anyhow::anyhow!("money range"))?;
    Ok(n)
}

fn sum(a: Option<Number>, b: Option<Number>) -> Result<Option<Number>> {
    a.zip(b).map(|(a, b)| amount(a + b)).transpose()
}

fn performance(value: Number, basis: Number) -> Result<(Number, Number)> {
    let gain = amount(value - basis)?;
    if basis.is_zero() {
        return Ok((gain, Number::default()));
    }
    let mut pct = gain * Number::from(100);
    let mut ctx = dec::Context::<Number>::default();
    ctx.set_precision(28)?;
    ctx.div(&mut pct, &basis);
    Ok((gain, money(pct)?))
}

fn fallback(h: &Balance, through: &str) -> Result<(Source, Option<Number>)> {
    if let Some(p) = h
        .postings
        .iter()
        .filter(|p| p.day.as_str() <= through)
        .max_by_key(|p| (&p.day, p.sequence))
    {
        return Ok((
            Source::Trade(p.day.clone()),
            Some(p.price.as_ref().context("price")?.as_str().parse()?),
        ));
    }
    let saved = h.fallback_price.as_ref().map(Decimal::as_str);
    let (source, price) = match (saved, &h.snapshot_price) {
        (None | Some("1"), Some(cost)) => (Source::Purchase, cost.as_str()),
        (Some("1"), None) => (Source::LegacyDefault, "1"),
        (Some(price), _) => (Source::Snapshot, price),
        _ => return Ok((Source::Unavailable, None)),
    };
    Ok((source, Some(price.parse()?)))
}

impl Inputs<'_> {
    fn position(
        &mut self,
        h: &Balance,
        instrument: Id<Instrument>,
        through: &str,
    ) -> Result<Option<PositionValue>> {
        let current = self.current;
        let start = h
            .postings
            .iter()
            .map(|p| p.day.as_str())
            .min()
            .or(h.snapshot_day.as_deref())
            .or(h.opened.as_deref());
        if start.is_some_and(|s| s > through) {
            return Ok(None);
        }
        let undated = current && h.postings.is_empty() && h.snapshot_day.is_none();
        let book = h.investment((!undated).then_some(through))?;
        let report = book.report()?;
        let series = self.series(instrument)?;
        let known = book.missing != Some(SnapshotGap::Quantity);
        let (mut source, mut price) = if let Some(q) = &series.quote {
            (Source::Market, Some(q.price))
        } else if current {
            fallback(h, through)?
        } else {
            (Source::Unavailable, None)
        };
        let value = if known && book.units.is_zero() {
            if price.is_none() {
                source = Source::Flat;
            }
            Some(Number::default())
        } else if let Some(p) = price.filter(|_| known) {
            Some(amount(book.units * p)?)
        } else {
            price = None;
            let stored = h.snapshot_amount.as_ref().filter(|_| current);
            source = if stored.is_some() {
                Source::StoredValue
            } else {
                Source::Unavailable
            };
            stored.map(major)
        };
        let gains = value.map(|n| performance(n, book.basis)).transpose()?;
        Ok(Some(PositionValue {
            holding: h.id,
            account: h.account,
            instrument,
            symbol: h.symbol.clone().context("ticker")?,
            currency: h.currency.clone(),
            kind: h.category.clone(),
            series,
            source,
            current_price: price,
            value,
            book,
            report,
            unrealized_pnl: gains.map(|v| v.0),
            pnl_pct: gains.map(|v| v.1),
        }))
    }
}

impl PositionValue {
    /// The legacy report still shows a gain against zero when cost is unknown.
    pub fn needs_review(&self) -> bool {
        self.book.shortfall || self.book.missing.is_some() || self.value.is_none()
    }
}

impl Summary {
    fn empty() -> Self {
        Self {
            total_holdings: 0,
            total_value: Some(Number::default()),
            total_pnl: Some(Number::default()),
            realized_pnl: Number::default(),
            cost_basis: Number::default(),
            net_invested: Number::default(),
            last_updated: None,
            needs_review: false,
        }
    }
    fn add(&mut self, p: &PositionValue) -> Result<()> {
        self.total_holdings += 1;
        self.total_value = sum(self.total_value, p.value)?;
        self.total_pnl = sum(self.total_pnl, p.unrealized_pnl)?;
        self.cost_basis = amount(self.cost_basis + p.report.cost_basis)?;
        self.realized_pnl = amount(self.realized_pnl + p.report.realized_pnl)?;
        self.net_invested = amount(self.net_invested + p.report.net_invested)?;
        self.last_updated = self
            .last_updated
            .max(p.series.quote.as_ref().map(|q| q.quoted_at));
        self.needs_review |= p.needs_review();
        Ok(())
    }
}

// Inputs are finite v1 decimals. Preserve their exact coefficients even when
// division by a rate produces a repeating decimal.
fn exact(n: Number) -> BigRational {
    let sign = if n.is_negative() {
        Sign::Minus
    } else {
        Sign::Plus
    };
    let coefficient = BigInt::from_radix_be(sign, &n.coefficient_digits(), 10)
        .expect("decimal coefficient contains only base-ten digits");
    let scale = BigInt::from(10).pow(n.exponent().unsigned_abs());
    if n.exponent() < 0 {
        BigRational::new(coefficient, scale)
    } else {
        BigRational::from_integer(coefficient * scale)
    }
}

fn usd_amount(value: BigRational) -> Result<Number> {
    // Ratio::round breaks exact ties away from zero.
    let cents = (value * BigInt::from(100)).round().to_integer();
    let minor = i64::try_from(cents).map_err(|_| anyhow::anyhow!("money range"))?;
    Ok(major(&Minor(minor)))
}

#[derive(Default)]
struct ExactUsd {
    assets: BigRational,
    liabilities: BigRational,
    available_cash: BigRational,
    equity: BigRational,
    crypto: BigRational,
}

impl ExactUsd {
    fn include(&mut self, a: &AccountValue, crypto: bool) -> Option<()> {
        let divisor = exact(match a.fx {
            Fx::Identity => Number::from(1),
            Fx::Rate { local_per_usd, .. } => local_per_usd,
            Fx::Missing | Fx::Invalid { .. } => return None,
        });
        let balance = exact(a.balance?) / &divisor;
        if a.liability {
            self.liabilities += balance;
        } else {
            self.assets += balance;
            self.available_cash += exact(a.cash) / &divisor;
            let invested = exact(a.invested?) / divisor;
            if crypto {
                self.crypto += invested;
            } else {
                self.equity += invested;
            }
        }
        Some(())
    }

    fn report(self) -> Result<UsdTotals> {
        Ok(UsdTotals {
            net_worth: usd_amount(&self.assets - &self.liabilities)?,
            invested: usd_amount(&self.equity + &self.crypto)?,
            assets: usd_amount(self.assets)?,
            liabilities: usd_amount(self.liabilities)?,
            available_cash: usd_amount(self.available_cash)?,
            equity: usd_amount(self.equity)?,
            crypto: usd_amount(self.crypto)?,
        })
    }
}

impl Local {
    /// Current uses the ledger day and clock instant. Completed accepts one
    /// earlier day. Amounts use v1 hundredths, prices and basis stay precise.
    pub fn valuation(&mut self, clock: &impl Clock, view: View<'_>) -> Result<Valuation> {
        self.read_book(
            clock,
            validate::Rates::CheckAtLookup,
            |db, book, today, now| {
                let (date, current) = match view {
                    View::Current => (today, true),
                    View::Completed(d) => {
                        let at = day(d)?;
                        ensure!(at < today, "expected completed day");
                        (at, false)
                    }
                };
                Inputs {
                    db,
                    date,
                    current,
                    now,
                    prices: Default::default(),
                    rates: Default::default(),
                }
                .project(book)
            },
        )
    }
}

impl Inputs<'_> {
    fn project(mut self, book: Book) -> Result<Valuation> {
        let through = self.date.to_string();
        let mut positions = Vec::new();
        let mut summaries = BTreeMap::new();
        let mut accounts = Vec::new();
        let mut usd = Some(ExactUsd::default());
        for a in &book.groups {
            let closed = a.meta["closed"]
                .as_str()
                .is_some_and(|d| d <= through.as_str());
            if !a.started(&through) || (closed && !self.current) {
                continue;
            }
            // Current category reports include archived and excluded items.
            // Only active accounts participate in balance reconstruction.
            let mut invested = Some(Number::default());
            let mut cash = Number::default();
            let mut manual = Number::default();
            let mut crypto = false;
            // v1 validates one currency, at most one cash member, and a
            // single market kind per account, including Other investment.
            for h in &a.members {
                if let Some(id) = h.instrument {
                    if let Some(p) = self.position(h, id, &through)? {
                        crypto = p.kind == "CRYPTO";
                        invested = sum(invested, p.value)?;
                        summaries
                            .entry((p.kind.clone(), p.currency.clone()))
                            .or_insert_with(Summary::empty)
                            .add(&p)?;
                        positions.push(p);
                    }
                } else if !closed {
                    if matches!(h.category.as_str(), "CASH_CHECKING" | "CASH_SAVINGS") {
                        cash = major(&a.cash(&through)?.balance);
                    } else {
                        manual = major(&a.manual(&through)?.balance);
                    }
                }
            }
            if closed {
                continue;
            }

            let row = a.account_value(cash, manual, invested, self.fx(a.currency())?)?;
            // reconstruct requires even excluded accounts' native rows,
            // but only included accounts need an exchange rate.
            if row.included {
                usd = usd.and_then(|mut t| {
                    t.include(&row, crypto)?;
                    Some(t)
                });
            } else if !self.current && row.balance.is_none() {
                usd = None;
            }
            accounts.push(row);
        }
        Ok(Valuation {
            date: self.date,
            positions,
            summaries,
            accounts,
            usd: usd.map(ExactUsd::report).transpose()?,
        })
    }
}

impl Group {
    /// Earliest dated reason for started(), including Eastern import dates.
    pub(in super::super) fn first_day(&self) -> &str {
        let mut first = self.start.as_str();
        for h in &self.members {
            if h.has_snapshot() {
                if let Some(d) = h.snapshot_day.as_deref() {
                    first = first.min(d);
                }
            }
            if let Some(e) = h.events.first() {
                first = first.min(&e.day);
            }
        }
        first
    }

    fn undated_opening(&self) -> bool {
        self.members.iter().any(|h| {
            (h.has_snapshot() && h.snapshot_day.is_none())
                || (h.opened.is_none()
                    && self.meta["start"].is_null()
                    && h.opening.as_ref().is_some_and(|n| n.hundredths() != 0))
        })
    }

    fn started(&self, through: &str) -> bool {
        // Let replay reject undated openings before a default "today" can hide them.
        self.start.as_str() <= through || self.first_day() <= through || self.undated_opening()
    }

    fn currency(&self) -> &str {
        self.members.first().map_or("USD", |h| &h.currency)
    }

    fn account_value(
        &self,
        cash: Number,
        manual: Number,
        invested: Option<Number>,
        fx: Fx,
    ) -> Result<AccountValue> {
        let currency = self.currency();
        Ok(AccountValue {
            account: self.id,
            currency: currency.into(),
            included: self.included(),
            liability: self.members.iter().any(|h| h.liability),
            cash,
            invested,
            balance: sum(Some(cash + manual), invested)?,
            fx,
        })
    }
}
