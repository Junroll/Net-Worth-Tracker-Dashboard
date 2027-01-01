//! Manual history owns its optional hidden posting. The holding revision
//! versions the entire history, including allocation-only changes.
use super::*;
use std::collections::HashSet;
mod replay;
pub(super) use replay::load;
pub use replay::{Funding, HistoryView, Kind, ManualEvent};

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Owner {
    pub version: Version,
    pub holding: Id<Holding>,
    pub currency: String,
}

impl Owner {
    pub fn new(group: &Group) -> Result<Self> {
        let h = group.manual_member()?;
        Ok(Self {
            version: group.version(),
            holding: h.id,
            currency: h.currency.clone(),
        })
    }

    fn resolve<'a>(&self, book: &'a Book) -> Result<(&'a Group, &'a Balance)> {
        let a = book.expect(&self.version)?;
        let h = a.manual_member()?;
        ensure!(
            self.holding == h.id && self.currency == h.currency,
            "manual membership or currency"
        );
        Ok((a, h))
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Record {
    pub owner: Owner,
    pub kind: Kind,
    pub day: String,
    pub amount: Minor,
    pub note: String,
    pub statement: Option<Id<Event>>,
    pub funding: Option<cash::Endpoint>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Selection {
    pub owner: Owner,
    pub event: ManualEvent,
    pub funding_version: Option<Version>,
}

impl Selection {
    pub fn new(book: &Book, account: Id<Account>, id: Id<Event>) -> Result<Self> {
        let group = book.detail(account)?;
        let owner = Owner::new(group)?;
        let event = group
            .manual_member()?
            .events
            .iter()
            .find(|e| e.id == id)
            .context("event unavailable")?;
        let funding_version = event
            .funding
            .as_ref()
            .map(|f| book.detail(f.account).map(Group::version))
            .transpose()?;
        Ok(Self {
            owner,
            event: event.clone(),
            funding_version,
        })
    }

    fn check(&self, book: &Book) -> Result<()> {
        ensure!(
            *self == Self::new(book, self.owner.version.account, self.event.id)?,
            "stale event or funding"
        );
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize)]
pub enum ManualCommand {
    Record(Record),
    Link(Selection, Option<Id<Event>>),
    Reverse(Selection),
}

impl Local {
    pub fn execute_manual(
        &mut self,
        request: &Request<ManualCommand>,
        clock: &impl Clock,
    ) -> Result<Value> {
        writer::run(
            &mut self.db,
            &History::shipped()?,
            clock,
            "manual/v1",
            request,
            |w, cmd| {
                let book = read::load(w.db, &w.today)?;
                cmd.apply(w, &book)
            },
        )
    }
}

impl ManualCommand {
    fn apply(&self, w: &mut Write, book: &Book) -> Result<Value> {
        let owner = match self {
            Self::Record(r) => &r.owner,
            Self::Link(s, _) | Self::Reverse(s) => &s.owner,
        };
        let (a, h) = owner.resolve(book)?;
        let rev = advance(h.rev)?;
        let db = w.db;
        let (code, id, cash_account) = match self {
            Self::Record(r) => {
                ensure!(a.meta["closed"].is_null(), "closed");
                let (id, cash) = r.insert(w, book, h)?;
                invalidation::changed(db, None, Some(&r.day))?;
                let mut meta = a.meta.clone();
                meta["checked"] = json!(w.today);
                update(w, a, &meta)?;
                ("created", id, cash)
            }
            Self::Link(s, statement) => {
                s.check(book)?;
                ensure!(
                    h.category == "CREDIT_CARD" && s.event.kind == Kind::Payment,
                    "not a card payment"
                );
                statement_target(h, *statement)?;
                ensure!(
                    db.execute(
                        "UPDATE manual_event SET statement_id=? WHERE id=? AND holding_id=?",
                        params![statement, s.event.id, h.id]
                    )? == 1,
                    "payment changed"
                );
                ("updated", s.event.id, None)
            }
            Self::Reverse(s) => {
                s.check(book)?;
                invalidation::changed(db, Some(&s.event.day), None)?;
                let cash = s.reverse(db, book, h, rev)?;
                ("deleted", s.event.id, cash)
            }
        };
        if !matches!(self, Self::Record(_)) {
            // Historical corrections are allowed on archived accounts and
            // preserve checked dates, including fallback timestamps.
            db.execute(
                "UPDATE account SET rev=? WHERE id=?",
                params![advance(a.rev)?, a.id],
            )?;
        }
        db.execute("UPDATE holding SET rev=? WHERE id=?", params![rev, h.id])?;
        let after = read::load(db, &w.today)?;
        after.detail(a.id)?.manual(&w.today)?;
        if let Some(account) = cash_account {
            after.detail(account)?.cash(&w.today)?;
        }
        Ok(json!({"code":code,"kind":"manual_event","id":id,"rev":rev.to_string()}))
    }
}

// Resolve the foreign key before writing. Chronology and available
// amounts are checked by the same replay used for historical reads.
fn statement_target(h: &Balance, id: Option<Id<Event>>) -> Result<()> {
    if let Some(id) = id {
        ensure!(
            h.events
                .iter()
                .any(|e| e.id == id && e.kind == Kind::Statement),
            "expected earlier statement on this card"
        );
    }
    Ok(())
}

impl Record {
    fn insert(
        &self,
        w: &mut Write,
        book: &Book,
        h: &Balance,
    ) -> Result<(Id<Event>, Option<Id<Account>>)> {
        day(&self.day).context("invalid manual date")?;
        ensure!(self.day <= w.today, "future date");
        ensure!(self.note.chars().count() <= 200, "note");
        let n = self.amount.0;
        ensure!(n <= cash::LIMIT, "amount");
        self.kind.check(h, n, self.statement.is_some())?;
        statement_target(h, self.statement)?;
        let (posting, account) = if let Some(endpoint) = &self.funding {
            let signed = self.kind.signed_cash(n)?;
            let (a, k) = endpoint.resolve(book, &self.day, false)?;
            ensure!(
                a.id != h.account && endpoint.currency == h.currency,
                "funding account or currency"
            );
            let cash = cash::prepare(w, a, k, &self.day, false)?;
            (
                Some(posting::cash(w, cash, &self.day, signed, None, None)?),
                Some(a.id),
            )
        } else {
            (None, None)
        };
        let id = w.allocate::<Event>()?;
        let seq = w.ordinal()?;
        w.db.execute(
            "INSERT INTO manual_event(id,holding_id,seq,day,kind,amount,note,statement_id,cash_posting_id)
             VALUES(?,?,?,?,?,?,?,?,?)",
            params![id,h.id,seq,self.day,self.kind.label(),n,self.note,self.statement,posting])?;
        Ok((id, account))
    }
}

impl Selection {
    fn reverse(
        &self,
        db: &Connection,
        book: &Book,
        h: &Balance,
        rev: i64,
    ) -> Result<Option<Id<Account>>> {
        let e = &self.event;
        ensure!(
            !h.events.iter().any(|x| x.statement == Some(e.id)),
            "unlink payments first"
        );
        let mut ids = HashSet::from([e.id.0]);
        let linked = if let Some(f) = &e.funding {
            let a = book.detail(f.account)?;
            let k = a.cash_member()?;
            let p = k
                .postings
                .iter()
                .find(|p| p.id == f.posting)
                .context("missing cash leg")?;
            // The reservation's structural check also proves unique ownership,
            // no income token/slot, and no other manual or paired claimant.
            let signed = e.kind.signed_cash(e.amount.0)?;
            ensure!(
                k.id == f.holding
                    && a.id != h.account
                    && k.currency == h.currency
                    && p.day == e.day
                    && p.cash.as_ref() == Some(&e.amount)
                    && p.side == if signed > 0 { "DEPOSIT" } else { "WITHDRAW" }
                    && !p.visible
                    && p.pair.is_none()
                    && p.annotation
                        .as_ref()
                        .is_none_or(|v| v.get("parts").is_none()),
                "inconsistent cash leg"
            );
            ids.insert(p.id.0);
            Some((a, k, p))
        } else {
            None
        };
        remove::metadata(db, &ids)?;
        db.execute(
            "INSERT INTO retired(id,kind,last_rev) VALUES(?,'manual_event',?)",
            params![e.id, rev],
        )?;
        ensure!(
            db.execute(
                "DELETE FROM manual_event WHERE id=? AND holding_id=?",
                params![e.id, h.id]
            )? == 1,
            "event changed"
        );
        if let Some((a, k, p)) = linked {
            reversal::erase_leg(db, k, p)?;
            db.execute(
                "UPDATE account SET rev=? WHERE id=?",
                params![advance(a.rev)?, a.id],
            )?;
            return Ok(Some(a.id));
        }
        Ok(None)
    }
}
