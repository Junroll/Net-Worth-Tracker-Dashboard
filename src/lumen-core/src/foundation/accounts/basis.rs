//! Performance accounting for one security. No cash, valuation or persistence.
use super::*;
use dec::{Context as Math, Rounding};

// 54 three-digit groups. Even i64::MAX v1 postings need at most 64 + 19
// integer and 64 fractional places for exact units. A sum of gross products
// can need 128 + 19 integer places plus two for display.
pub type PerformanceDecimal = dec::Decimal<54>;
type Number = PerformanceDecimal;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SnapshotGap {
    Quantity,
    PurchasePrice,
}

#[derive(Debug, Default, PartialEq)]
pub struct Investment {
    pub units: Number,
    pub basis: Number,
    pub average: Number,
    pub realized: Number,
    pub net_invested: Number,
    /// Sticky negative prefix, even if later buys cover the deficit.
    pub shortfall: bool,
    /// Distinguishes Python's zero defaults from recorded facts.
    pub missing: Option<SnapshotGap>,
}

#[derive(Debug, PartialEq)]
pub struct InvestmentReport {
    pub purchase_price: Number,
    pub cost_basis: Number,
    pub realized_pnl: Number,
    pub net_invested: Number,
}

fn context(digits: usize) -> Result<Math<Number>> {
    let mut ctx = Math::default();
    ctx.set_precision(digits)?;
    ctx.set_rounding(Rounding::HalfEven);
    Ok(ctx)
}

fn input(n: &Decimal) -> Result<Number> {
    Ok(Decimal::stored(n.as_str())?.as_str().parse()?)
}

fn checked(n: Number) -> Result<Number> {
    ensure!(n.is_finite(), "investment arithmetic overflow");
    Ok(if n.is_zero() { Number::default() } else { n })
}

pub(super) fn money(mut value: Number) -> Result<Number> {
    let mut ctx = Math::<Number>::default();
    ctx.set_rounding(Rounding::HalfUp);
    ctx.quantize(&mut value, &"0.01".parse::<Number>()?);
    checked(value)
}

impl Investment {
    fn mean(&self, ctx: &mut Math<Number>) -> Result<Number> {
        if self.units.is_zero() {
            return Ok(Number::default());
        }
        let mut price = self.basis;
        ctx.div(&mut price, &self.units);
        checked(price)
    }

    /// Divide directly at Python's outer precision to avoid double rounding.
    /// Quantize each monetary field once, independently of cash settlement.
    pub fn report(&self) -> Result<InvestmentReport> {
        Ok(InvestmentReport {
            purchase_price: self.mean(&mut context(28)?)?,
            cost_basis: money(self.basis)?,
            realized_pnl: money(self.realized)?,
            net_invested: money(self.net_invested)?,
        })
    }

    fn apply(&mut self, p: &Leg, ctx: &mut Math<Number>, exact: &mut Math<Number>) -> Result<()> {
        let qty = input(p.units.as_ref().context("missing units")?)?;
        ensure!(!qty.is_zero(), "zero trade units");
        let mut gross = input(p.price.as_ref().context("missing price")?)?;
        ctx.mul(&mut gross, &qty);
        match p.side.as_str() {
            "BUY" => {
                ctx.add(&mut self.net_invested, &gross);
                ctx.add(&mut self.basis, &gross);
                exact.add(&mut self.units, &qty);
            }
            "SELL" => {
                ctx.sub(&mut self.net_invested, &gross);
                let removed = if qty == self.units {
                    self.basis
                } else {
                    let mut cost = self.mean(ctx)?;
                    ctx.mul(&mut cost, &qty);
                    cost
                };
                ctx.sub(&mut gross, &removed);
                ctx.add(&mut self.realized, &gross);
                ctx.sub(&mut self.basis, &removed);
                exact.sub(&mut self.units, &qty);
                self.shortfall |= self.units.is_negative() && !self.units.is_zero();
            }
            _ => anyhow::bail!("invalid security posting"),
        }
        ensure!(!exact.status().any(), "quantity overflow");
        Ok(())
    }
}

impl Balance {
    pub(super) fn has_snapshot(&self) -> bool {
        self.snapshot_units.is_some()
            || self.snapshot_price.is_some()
            || self.snapshot_amount.is_some()
    }

    /// Read all recorded trades, or an inclusive calendar-day prefix. Unlike
    /// posted_units (writer validation), legacy shortfalls are reviewable.
    pub fn investment(&self, through: Option<&str>) -> Result<Investment> {
        self.investment_with(through, |_, _| {})
    }

    pub(super) fn investment_with(
        &self,
        through: Option<&str>,
        mut record: impl FnMut(&str, Number),
    ) -> Result<Investment> {
        ensure!(self.instrument.is_some(), "expected security");
        if let Some(d) = through {
            day(d)?;
        }
        let mut book = Investment::default();
        let mut ctx = context(64)?;
        if !self.postings.is_empty() {
            let mut exact = Math::default();
            for p in self.ordered_postings() {
                if through.is_some_and(|d| p.day.as_str() > d) {
                    break;
                }
                book.apply(p, &mut ctx, &mut exact)?;
                record(&p.day, book.units);
            }
        } else if self.has_snapshot() {
            if let Some(d) = through {
                if d < self
                    .snapshot_day
                    .as_deref()
                    .context("undated security snapshot")?
                {
                    return Ok(book);
                }
            }
            if let Some(units) = &self.snapshot_units {
                book.units = input(units)?;
                if let Some(date) = &self.snapshot_day {
                    record(date, book.units);
                }
                if let Some(price) = &self.snapshot_price {
                    book.basis = input(price)?;
                    ctx.mul(&mut book.basis, &book.units);
                    book.net_invested = book.basis;
                } else if !book.units.is_zero() {
                    book.missing = Some(SnapshotGap::PurchasePrice);
                }
            } else {
                book.missing = Some(SnapshotGap::Quantity);
            }
        }
        book.average = book.mean(&mut ctx)?;
        book.basis = checked(book.basis)?;
        book.realized = checked(book.realized)?;
        book.net_invested = checked(book.net_invested)?;
        ensure!(!ctx.status().underflow(), "investment arithmetic underflow");
        Ok(book)
    }
}
