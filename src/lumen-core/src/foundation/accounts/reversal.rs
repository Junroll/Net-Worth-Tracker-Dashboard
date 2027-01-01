//! Erase a visible history entry, including its stored counterpart.
//! Re-entry is a separate intention. No price or exchange rate is needed.
use super::*;
use std::collections::HashSet;

/// Version includes every member and posting revision, even for a hidden leg.
#[derive(Clone, Debug, Serialize)]
pub struct PostingRef {
    pub version: Version,
    pub holding: Id<Holding>,
    pub posting: Id<Posting>,
}

#[derive(Clone, Debug, Serialize)]
pub struct RemovePosting {
    pub target: PostingRef,
    pub linked: Option<(Id<Pair>, PostingRef)>,
}

impl Local {
    pub fn remove_posting(
        &mut self,
        request: &Request<RemovePosting>,
        clock: &impl Clock,
    ) -> Result<Value> {
        writer::run(
            &mut self.db,
            &History::shipped()?,
            clock,
            "remove-posting/v1",
            request,
            |w, cmd| cmd.apply(w, &read::load(w.db, &w.today)?),
        )
    }
}

struct Entry<'a> {
    group: &'a Group,
    holding: &'a Balance,
    leg: &'a Leg,
}

impl PostingRef {
    fn resolve<'a>(&self, book: &'a Book) -> Result<Entry<'a>> {
        let group = book.expect(&self.version)?;
        let holding = book.member(group.id, self.holding)?;
        let leg = holding
            .postings
            .iter()
            .find(|p| p.id == self.posting)
            .context("posting unavailable")?;
        Ok(Entry {
            group,
            holding,
            leg,
        })
    }
}

impl Entry<'_> {
    fn points_to(&self, pair: Id<Pair>, other: &Self) -> bool {
        self.leg.pair == Some(pair)
            && self.leg.other.as_ref().is_some_and(|o| {
                o.posting == other.leg.id
                    && o.account == other.group.id
                    && o.holding == other.holding.id
            })
    }

    fn last_market(&self) -> bool {
        self.holding.instrument.is_some() && self.holding.postings.len() == 1
    }

    fn erase(&self, db: &Connection) -> Result<i64> {
        let h = self.holding;
        let p = self.leg;
        erase_leg(db, h, p)
    }
}

/// The caller verifies ownership and removes any manual event FK first.
pub(super) fn erase_leg(db: &Connection, h: &Balance, p: &Leg) -> Result<i64> {
    let terminal = remove::retire_posting(db, p)?;
    ensure!(
        db.execute(
            "DELETE FROM posting WHERE id=? AND holding_id=? AND rev=?",
            params![p.id, h.id, p.rev]
        )? == 1,
        "posting changed"
    );
    if h.instrument.is_some() && h.postings.len() == 1 {
        remove::retire_holding(db, h)?;
    } else {
        // A cash child with no history requires an explicit zero opening.
        // Keep dates and review timestamps, including implicit fallbacks.
        let opening = (h.postings.len() == 1).then_some(0);
        db.execute(
            "UPDATE holding SET rev=?,opening_amount=? WHERE id=?",
            params![advance(h.rev)?, opening, h.id],
        )?;
    }
    Ok(terminal)
}

impl RemovePosting {
    fn apply(&self, w: &Write, book: &Book) -> Result<Value> {
        let db = w.db;
        let target = self.target.resolve(book)?;
        let p = target.leg;
        ensure!(p.visible, "hidden posting");
        let mut ids = HashSet::from([p.id.0]);
        let mut affected = vec![target.group];
        // Structural validation inside the reservation proves cardinality,
        // day, compatible sides and currencies. Bind both ends of that exact
        // pair to the editor's selection, even for internal funding.
        let linked = if let Some((pair, reference)) = &self.linked {
            let other = reference.resolve(book)?;
            ensure!(
                target.points_to(*pair, &other)
                    && other.points_to(*pair, &target)
                    && !other.leg.visible
                    && other.leg.cash.is_some(),
                "wrong counterpart"
            );
            if target.group.id != other.group.id {
                affected.push(other.group);
            }
            ids.extend([other.leg.id.0, pair.0]);
            Some(other)
        } else {
            ensure!(p.pair.is_none() && p.other.is_none(), "missing counterpart");
            None
        };

        if target.last_market() {
            ensure!(target.group.portfolio, "last standalone market posting");
            let h = target.holding.id;
            ensure!(
                !db.query_one(
                    "SELECT EXISTS(SELECT 1 FROM goal WHERE holding_id=?1
                UNION ALL SELECT 1 FROM task WHERE holding_id=?1)",
                    [h],
                    |r| r.get::<_, bool>(0)
                )?,
                "linked market holding"
            );
            ids.insert(h.0);
        }
        remove::metadata(db, &ids)?;

        // Never infer or recreate a consumed slot from mutable attribution.
        // Keep its original posting_id, now backed by a transaction tombstone.
        ensure!(
            !db.query_one(
                "SELECT EXISTS(SELECT 1 FROM posting p WHERE id=? AND income_token IS NOT NULL AND
            (NOT EXISTS(SELECT 1 FROM occurrence WHERE posting_id=p.id) OR
            (NOT EXISTS(SELECT 1 FROM task WHERE income_token=p.income_token)
             AND NOT EXISTS(SELECT 1 FROM retired WHERE income_token=p.income_token))))",
                [p.id],
                |r| r.get::<_, bool>(0)
            )?,
            "unresolved income"
        );

        let rev = target.erase(db)?;
        if let Some(other) = linked {
            other.erase(db)?;
        }
        let after = read::load(db, &w.today)?;
        let mut first = p.day.as_str();
        for a in affected {
            let group = after.detail(a.id)?;
            if a.first_day() != group.first_day() {
                first = first.min(a.first_day()).min(group.first_day());
            }
            for h in &group.members {
                if h.instrument.is_some() && !h.postings.is_empty() {
                    h.posted_units(&w.today)?;
                } else if matches!(h.category.as_str(), "CASH_CHECKING" | "CASH_SAVINGS") {
                    group.cash(&w.today)?;
                }
            }
            db.execute(
                "UPDATE account SET rev=? WHERE id=?",
                params![advance(a.rev)?, a.id],
            )?;
        }
        invalidation::changed(db, Some(first), None)?;
        Ok(json!({"code":"deleted","id":p.id,"kind":"posting","rev":rev.to_string()}))
    }
}
