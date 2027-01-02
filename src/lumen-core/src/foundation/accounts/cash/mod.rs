//! Cash facts and commands. Monetary inputs and split values are hundredths
//! of the resolved holding's currency. No exchange rate is consulted.
use super::*;
mod income;
pub use income::*;
mod replay;
pub use replay::*;

mod buckets;
pub use buckets::*;
mod classification;
pub use classification::*;
use std::collections::HashSet;

pub(super) const LIMIT: i64 = 100_000_000_000_000;

/// None explicitly expects a portfolio with no cash child. An existing
/// holding must be named even if the account has just one child.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Endpoint {
    pub version: Version,
    pub holding: Option<Id<Holding>>,
    pub currency: String,
}
impl Endpoint {
    pub fn existing(a: &Group) -> Result<Self> {
        Ok(Self::from_member(a, a.funding()?))
    }
    fn from_member(a: &Group, h: &Balance) -> Self {
        Self {
            version: a.version(),
            holding: Some(h.id),
            currency: h.currency.clone(),
        }
    }
    fn check_member(&self, a: &Group, h: &Balance, at: &str) -> Result<()> {
        ensure!(
            h.account == a.id && self.holding == Some(h.id) && self.currency == h.currency,
            "cash membership or currency"
        );
        ensure!(
            opened(a, h)?.is_none_or(|start| at >= start),
            "before cash opening"
        );
        Ok(())
    }
    pub(super) fn resolve<'a>(
        &self,
        book: &'a Book,
        at: &str,
        allow_new: bool,
    ) -> Result<(&'a Group, Option<&'a Balance>)> {
        let a = book.expect(&self.version)?;
        ensure!(a.meta["closed"].is_null(), "closed");
        ensure!(
            a.meta["start"].as_str().is_none_or(|start| at >= start),
            "before account opening"
        );
        if self.holding.is_some() {
            let h = a.funding()?;
            self.check_member(a, h, at)?;
            return Ok((a, Some(h)));
        }
        ensure!(
            allow_new
                && a.portfolio
                && self.currency == "USD"
                && matches!(
                    a.account_type.as_str(),
                    "Brokerage" | "Retirement" | "Education" | "Crypto" | "Other investment"
                )
                && a.members
                    .iter()
                    .all(|h| h.instrument.is_some() && h.currency == "USD"),
            "missing or unexpected cash"
        );
        Ok((a, None))
    }
}

pub type Parts = Vec<(i64, Minor)>;

#[derive(Clone, Debug, Serialize)]
pub enum Movement {
    Deposit(Inflow, Option<String>),
    Withdraw,
    Valuation,
    Transfer {
        to: Endpoint,
        received: Option<Minor>,
        parts: Parts,
    },
}
#[derive(Clone, Debug, Serialize)]
pub struct Transaction {
    pub from: Endpoint,
    pub day: String,
    pub movement: Movement,
    pub amount: Minor,
    pub note: String,
    pub parts: Parts,
}

#[derive(Clone, Debug, Serialize)]
pub enum CashCommand {
    Post(Transaction),
    Bucket(Endpoint, Bucket),
    Classify {
        selection: Vec<Selection>,
        kind: Inflow,
        source: Option<String>,
    },
}

impl Local {
    pub fn execute_cash(
        &mut self,
        request: &Request<CashCommand>,
        clock: &impl Clock,
    ) -> Result<Value> {
        writer::run(
            &mut self.db,
            &History::shipped()?,
            clock,
            "cash/v1",
            request,
            |w, cmd| {
                day(&w.today)?;
                let book = read::load(w.db, &w.today)?;
                let mut affected = HashSet::new();
                let result = match cmd {
                    CashCommand::Post(tx) => {
                        posting_receipt(tx.apply(w, &book, &mut affected, false)?)
                    }
                    CashCommand::Bucket(endpoint, action) => {
                        affected.insert(endpoint.version.account);
                        buckets::change(w, &book, endpoint, action)?
                    }
                    CashCommand::Classify {
                        selection,
                        kind,
                        source,
                    } => classification::classify(
                        w,
                        &book,
                        selection,
                        *kind,
                        source.as_deref(),
                        &mut affected,
                    )?,
                };
                // Read the actual combined effects once. Historical validation
                // includes later days, even for a backdated adjustment.
                let after = read::load(w.db, &w.today)?;
                for a in &after.groups {
                    if affected.contains(&a.id) {
                        a.cash(&w.today)?;
                    }
                }
                Ok(result)
            },
        )
    }
}

fn allocate(a: &Group, at: &str, amount: i64, parts: &Parts, info: &mut Value) -> Result<()> {
    if !parts.is_empty() {
        ensure!(!a.portfolio, "portfolio allocation");
        links::Buckets::read(&a.meta, true)?.split(at, amount, parts, true)?;
        info["parts"] = json!(parts);
    }
    Ok(())
}

pub(super) fn prepare(
    w: &mut Write,
    a: &Group,
    h: Option<&Balance>,
    at: &str,
    checked: bool,
) -> Result<Id<Holding>> {
    if checked {
        let mut meta = a.meta.clone();
        meta["checked"] = json!(w.today);
        update(w, a, &meta)?;
    } else {
        // A receipt is not a review. Keep absent and null checked fields
        // distinct, including the timestamp fallback used by imported rows.
        w.db.execute(
            "UPDATE account SET rev=? WHERE id=?",
            params![advance(a.rev)?, a.id],
        )?;
    }
    prepare_holding(w, a, h, at, checked)
}

pub(super) fn prepare_holding(
    w: &mut Write,
    a: &Group,
    h: Option<&Balance>,
    at: &str,
    checked: bool,
) -> Result<Id<Holding>> {
    if let Some(h) = h {
        if let Some(n) = &h.opening {
            ensure!(h.postings.is_empty(), "duplicate opening");
            if n.0 > 0 {
                posting::post(
                    w,
                    h.id,
                    opened(a, h)?.context("opening date")?,
                    posting::Opening::Deposit(n),
                )?;
            }
        }
        w.db.execute(
            "UPDATE holding SET rev=?,updated_at=coalesce(?,updated_at),opening_amount=NULL WHERE id=? AND account_id=?",
            params![advance(h.rev)?, checked.then_some(w.now), h.id, a.id],
        )?;
        Ok(h.id)
    } else {
        let id = w.allocate::<Holding>()?;
        let pos = w.ordinal()?;
        w.db.execute("INSERT INTO holding(id,account_id,position,name,category,is_liability,currency,opened,created_at,updated_at) VALUES(?,?,?,?,'CASH_CHECKING',0,'USD',?,?,?)",params![id,a.id,pos,a.name,at,w.now,w.now])?;
        Ok(id)
    }
}

fn posting_receipt(id: Id<Posting>) -> Value {
    json!({"code":"created","kind":"posting","id":id,"rev":"1"})
}

impl Transaction {
    fn apply(
        &self,
        w: &mut Write,
        book: &Book,
        affected: &mut HashSet<Id<Account>>,
        scheduled: bool,
    ) -> Result<Id<Posting>> {
        let at = self.day.as_str();
        day(at).context("invalid transaction day")?;
        ensure!(at <= w.today.as_str(), "future date");
        ensure!(self.note.chars().count() <= 200, "note");
        let n = self.amount.0;
        ensure!(
            (0..=LIMIT).contains(&n) && (n > 0 || matches!(self.movement, Movement::Valuation)),
            "amount"
        );
        let (a, h) = self.from.resolve(
            book,
            at,
            matches!(self.movement, Movement::Deposit(..) | Movement::Withdraw),
        )?;
        affected.insert(a.id);
        let mut info = if scheduled {
            json!({})
        } else {
            json!({"note":self.note})
        };
        let mut target = None;
        let signed = match &self.movement {
            Movement::Deposit(kind, source) => {
                ensure!(
                    self.parts.is_empty() || kind.splittable(),
                    "invalid allocation"
                );
                // Schedules already own their source spelling.
                let names = if scheduled {
                    Default::default()
                } else {
                    classification::sources(book)
                };
                kind.annotate(&mut info, source.as_deref(), &names)?;
                n
            }
            Movement::Withdraw => -n,
            Movement::Valuation => {
                ensure!(self.parts.is_empty(), "invalid allocation");
                let delta = n
                    .checked_sub(a.cash(at)?.balance.0)
                    .context("valuation overflow")?;
                ensure!(delta != 0, "Balance already matches. Use Confirm balance.");
                delta
            }
            Movement::Transfer {
                to,
                received,
                parts,
            } => {
                let (b, k) = to.resolve(book, at, false)?;
                ensure!(
                    a.id != b.id && self.from.holding != to.holding,
                    "same account"
                );
                let credit = match (self.from.currency == to.currency, received) {
                    (true, None) => n,
                    (false, Some(m)) if (1..=LIMIT).contains(&m.0) => m.0,
                    _ => anyhow::bail!("received amount"),
                };
                let mut incoming = json!({});
                allocate(b, at, credit, parts, &mut incoming)?;
                affected.insert(b.id);
                target = Some((b, k, credit, (!parts.is_empty()).then_some(incoming)));
                -n
            }
        };
        allocate(a, at, signed, &self.parts, &mut info)?;
        invalidation::changed(w.db, None, Some(at))?;
        let src = prepare(w, a, h, at, !scheduled)?;
        let pair = if target.is_some() {
            Some(w.allocate::<Pair>()?)
        } else {
            None
        };
        let dest = target
            .map(|(b, k, n, info)| -> Result<_> { Ok((prepare(w, b, k, at, false)?, n, info)) })
            .transpose()?;
        let id = posting::cash(w, src, at, signed, pair, Some(&info))?;
        if let Some((dest, n, info)) = dest {
            posting::cash(w, dest, at, n, pair, info.as_ref())?;
        }
        Ok(id)
    }
}
