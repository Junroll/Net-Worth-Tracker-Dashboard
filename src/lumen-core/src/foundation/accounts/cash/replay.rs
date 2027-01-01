use super::*;
use std::collections::BTreeMap;

pub struct Statement<'a> {
    pub holding: Id<Holding>,
    pub currency: &'a str,
    pub balance: Minor,
    pub buckets: BTreeMap<i64, Minor>,
    /// Includes hidden funding and receiving legs, in day/sequence order.
    pub entries: Vec<Entry<'a>>,
}
pub struct Entry<'a> {
    pub leg: &'a Leg,
    pub signed: Minor,
    pub parts: Vec<(i64, Minor)>,
    pub label: &'a str,
    pub note: &'a str,
    pub source: &'a str,
    pub can_classify: bool,
}

#[derive(Default)]
struct Day {
    cash: i128,
    buckets: BTreeMap<i64, i128>,
}
fn add(total: &mut i128, n: i128) -> Result<()> {
    *total = total.checked_add(n).context("cash overflow")?;
    Ok(())
}
impl Day {
    fn credit(&mut self, k: i64, n: i64) -> Result<()> {
        add(self.buckets.entry(k).or_default(), i128::from(n))
    }
    fn post(&mut self, n: i64, parts: &[(i64, Minor)]) -> Result<()> {
        add(&mut self.cash, i128::from(n))?;
        if parts.is_empty() {
            return self.credit(0, n);
        }
        for (k, v) in parts {
            self.credit(*k, v.0)?
        }
        Ok(())
    }
    fn close(&mut self, date: &str, delta: Day) -> Result<()> {
        add(&mut self.cash, delta.cash)?;
        ensure!(self.cash >= 0, "insufficient cash on {date}");
        i64::try_from(self.cash).context("cash overflow")?;
        for (k, n) in delta.buckets {
            let balance = self.buckets.entry(k).or_default();
            add(balance, n)?;
            ensure!(*balance >= 0, "bucket {k} short on {date}");
        }
        Ok(())
    }
}

pub(super) fn opened<'a>(a: &'a Group, h: &'a Balance) -> Result<Option<&'a str>> {
    let at = read::opening_date(a, h)?;
    ensure!(
        at.is_some() || h.opening.as_ref().is_none_or(|m| m.0 == 0),
        "unknown cash opening date"
    );
    Ok(at)
}
impl Group {
    /// Replay all recorded days, even when requesting an earlier balance.
    /// Archived buckets are checked at the end of their recorded history.
    pub fn cash(&self, through: &str) -> Result<Statement<'_>> {
        self.cash_with(through, |_, _| {})
    }

    pub(in super::super) fn cash_with(
        &self,
        through: &str,
        mut record: impl FnMut(&str, i64),
    ) -> Result<Statement<'_>> {
        day(through)?;
        let h = self.cash_member()?;
        let start = opened(self, h)?;
        let mut days: BTreeMap<&str, Day> = BTreeMap::new();
        if let Some(n) = &h.opening {
            ensure!(h.postings.is_empty(), "duplicate opening");
            if n.0 > 0 {
                days.entry(start.context("opening")?)
                    .or_default()
                    .post(n.0, &[])?;
            }
        }
        let mut rows = h.postings.iter().collect::<Vec<_>>();
        rows.sort_by_key(|p| (&p.day, p.sequence));
        let mut entries = Vec::new();
        for p in rows {
            let at = p.day.as_str();
            ensure!(start.is_none_or(|s| at >= s), "posting before opening");
            let n = p.cash.as_ref().context("cash leg")?.0;
            let deposit = p.side == "DEPOSIT";
            let signed = Minor(if deposit { n } else { -n });
            let info = p.annotation.as_ref().unwrap_or(&Value::Null);
            let parts = links::parts(info)?;
            days.entry(at).or_default().post(signed.0, &parts)?;
            if at <= through {
                let label = if p.other.as_ref().is_some_and(|o| o.cash.is_some()) {
                    "Transfer"
                } else if deposit {
                    info["type"].as_str().unwrap_or("Deposit")
                } else {
                    "Withdraw"
                };
                entries.push(Entry {
                    leg: p,
                    signed,
                    parts,
                    label,
                    note: info["note"].as_str().unwrap_or(""),
                    source: info["source"].as_str().unwrap_or(""),
                    can_classify: p.visible && deposit && p.pair.is_none(),
                });
            }
        }
        let data = &self.meta["buckets"];
        let mut total = Day::default();
        total.credit(0, 0)?;
        let items = data["items"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        for b in items {
            ensure!(
                start.is_none_or(|s| b["created"].as_str().is_some_and(|d| d >= s)),
                "bucket before opening"
            );
            total.credit(b["key"].as_i64().context("bucket key")?, 0)?;
        }
        for mv in data["moves"].as_array().into_iter().flatten() {
            let delta = days.entry(document::text(&mv["date"])?).or_default();
            let n = document::money(&mv["amount"])?;
            delta.credit(mv["from"].as_i64().context("origin")?, -n)?;
            delta.credit(mv["to"].as_i64().context("target")?, n)?;
        }
        let mut later = days.into_iter().peekable();
        while let Some((at, delta)) = later.next_if(|(d, _)| *d <= through) {
            total.close(at, delta)?;
            record(at, i64::try_from(total.cash)?);
        }
        let balance = Minor(i64::try_from(total.cash)?);
        let mut buckets = BTreeMap::new();
        let mut sum = 0;
        for (&k, &n) in &total.buckets {
            add(&mut sum, n)?;
            buckets.insert(k, Minor(i64::try_from(n)?));
        }
        ensure!(sum == total.cash, "bucket total");
        for (at, delta) in later {
            total.close(at, delta)?;
        }
        for b in items {
            if !b["closed"].is_null() {
                ensure!(
                    total.buckets[&b["key"].as_i64().context("key")?] == 0,
                    "archived balance"
                );
            }
        }
        Ok(Statement {
            holding: h.id,
            currency: &h.currency,
            balance,
            buckets,
            entries,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn same_day_and_overflow() -> Result<()> {
        let mut total = Day::default();
        let mut d = Day::default();
        for n in [-5, i64::MAX, 5] {
            d.post(n, &[(0, Minor(n))])?;
        }
        total.close("2026-01-01", d)?;
        assert_eq!(total.cash, i128::from(i64::MAX));
        assert_eq!(total.buckets[&0], total.cash);
        let mut d = Day::default();
        d.post(1, &[])?;
        assert!(total.close("2026-01-02", d).is_err());
        let mut max = i128::MAX;
        assert!(add(&mut max, 1).is_err());
        Ok(())
    }
    #[test]
    fn buckets_cannot_borrow_overnight() -> Result<()> {
        let mut d = Day::default();
        d.post(10, &[(1, Minor(10))])?;
        d.post(-1, &[])?;
        assert!(Day::default().close("2026-01-01", d).is_err());
        Ok(())
    }
}
