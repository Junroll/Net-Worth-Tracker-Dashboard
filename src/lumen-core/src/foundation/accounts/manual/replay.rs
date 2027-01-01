use super::*;
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Kind {
    Valuation,
    Statement,
    Charge,
    Borrow,
    Payment,
    Repayment,
}

impl Kind {
    pub fn label(self) -> &'static str {
        match self {
            Self::Valuation => "Valuation",
            Self::Statement => "Statement",
            Self::Charge => "Charge",
            Self::Borrow => "Borrow",
            Self::Payment => "Payment",
            Self::Repayment => "Repayment",
        }
    }

    fn parse(s: &str) -> Result<Self> {
        use Kind::*;
        [Valuation, Statement, Charge, Borrow, Payment, Repayment]
            .into_iter()
            .find(|k| k.label() == s)
            .context("manual kind")
    }

    pub(super) fn check(self, h: &Balance, amount: i64, linked: bool) -> Result<()> {
        use Kind::*;
        let card = h.category == "CREDIT_CARD";
        let allowed = if card {
            matches!(self, Statement | Charge | Payment | Valuation)
        } else if h.liability {
            matches!(self, Borrow | Charge | Payment | Valuation)
        } else {
            matches!(self, Repayment | Valuation)
        };
        ensure!(allowed, "invalid manual kind");
        ensure!(!linked || (card && self == Payment), "not a card payment");
        ensure!(amount > 0 || (amount == 0 && self == Valuation), "amount");
        Ok(())
    }

    pub(super) fn signed_cash(self, amount: i64) -> Result<i64> {
        match self {
            Self::Payment => amount.checked_neg().context("payment overflow"),
            Self::Repayment => Ok(amount),
            _ => anyhow::bail!("unsupported funding"),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Funding {
    pub account: Id<Account>,
    pub holding: Id<Holding>,
    pub posting: Id<Posting>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ManualEvent {
    pub id: Id<Event>,
    pub holding: Id<Holding>,
    pub sequence: i64,
    pub day: String,
    pub kind: Kind,
    pub amount: Minor,
    pub note: Option<String>,
    pub statement: Option<Id<Event>>,
    pub funding: Option<Funding>,
}

pub(in super::super) fn load(db: &Connection, holding: Id<Holding>) -> Result<Vec<ManualEvent>> {
    let mut query = db.prepare_cached(
        "SELECT m.id,m.seq,m.day,m.kind,m.amount,m.note,m.statement_id,m.cash_posting_id,
                p.holding_id,k.account_id
         FROM manual_event m LEFT JOIN posting p ON p.id=m.cash_posting_id
         LEFT JOIN holding k ON k.id=p.holding_id WHERE m.holding_id=? ORDER BY m.day,m.seq",
    )?;
    let mut rows = query.query([holding])?;
    let mut events = Vec::new();
    while let Some(row) = rows.next()? {
        events.push(ManualEvent {
            id: row.get(0)?,
            holding,
            sequence: row.get(1)?,
            day: row.get(2)?,
            kind: Kind::parse(row.get_ref(3)?.as_str()?)?,
            amount: Minor(row.get(4)?),
            note: row.get(5)?,
            statement: row.get(6)?,
            funding: match row.get(7)? {
                Some(posting) => Some(Funding {
                    posting,
                    holding: row.get(8)?,
                    account: row.get(9)?,
                }),
                None => None,
            },
        });
    }
    Ok(events)
}

pub struct HistoryView<'a> {
    pub holding: Id<Holding>,
    pub currency: &'a str,
    pub balance: Minor,
    /// Includes settled statements at zero. Valuation never resets allocations.
    pub remaining: HashMap<Id<Event>, Minor>,
    pub entries: &'a [ManualEvent],
}

impl Group {
    pub(super) fn manual_member(&self) -> Result<&Balance> {
        let [h] = &self.members[..] else {
            anyhow::bail!("expected one manual holding")
        };
        ensure!(
            !self.portfolio
                && h.instrument.is_none()
                && !matches!(h.category.as_str(), "CASH_CHECKING" | "CASH_SAVINGS"),
            "not manual"
        );
        Ok(h)
    }

    /// Project through the requested day, checking even the later history.
    pub fn manual(&self, through: &str) -> Result<HistoryView<'_>> {
        self.manual_with(through, |_, _| {})
    }

    pub(in super::super) fn manual_with(
        &self,
        through: &str,
        mut record: impl FnMut(&str, i64),
    ) -> Result<HistoryView<'_>> {
        day(through)?;
        let h = self.manual_member()?;
        let start = read::opening_date(self, h)?;
        let mut balance = h.opening.as_ref().context("manual opening")?.0;
        ensure!(
            start.is_some() || balance == 0,
            "unknown manual opening date"
        );
        if let Some(at) = start.filter(|d| *d <= through) {
            record(at, balance);
        }
        let mut remaining = HashMap::<Id<Event>, Minor>::new();
        let mut view = None;
        for (i, e) in h.events.iter().enumerate() {
            let at = e.day.as_str();
            day(at)?;
            ensure!(start.is_none_or(|d| at >= d), "before manual opening");
            if at > through && view.is_none() {
                view = Some((balance, remaining.clone(), &h.events[..i]));
            }
            let n = e.amount.0;
            e.kind.check(h, n, e.statement.is_some())?;
            if e.kind == Kind::Statement {
                remaining.insert(e.id, Minor(n));
            }
            if let Some(id) = e.statement {
                let left = remaining
                    .get_mut(&id)
                    .context("expected earlier statement on this card")?;
                ensure!(n <= left.0, "statement remainder");
                left.0 = left.0.checked_sub(n).context("allocation overflow")?;
            }
            balance = match e.kind {
                Kind::Valuation => Some(n),
                Kind::Charge | Kind::Borrow | Kind::Statement => balance.checked_add(n),
                Kind::Payment | Kind::Repayment => balance.checked_sub(n),
            }
            .context("manual overflow")?;
            ensure!(balance >= 0, "negative balance on {at}");
            if at <= through {
                record(at, balance);
            }
        }
        let (value, remaining, entries) = view.unwrap_or((balance, remaining, &h.events));
        Ok(HistoryView {
            holding: h.id,
            currency: &h.currency,
            balance: Minor(if start.is_some_and(|d| d > through) {
                0
            } else {
                value
            }),
            remaining,
            entries,
        })
    }
}
