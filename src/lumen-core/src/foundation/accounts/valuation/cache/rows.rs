use super::*;
use uuid::Uuid;

/// Native signed hundredths. The cache does not contain price or FX evidence.
#[derive(Debug, PartialEq, Eq)]
pub struct Native {
    pub account: Id<Account>,
    pub currency: String,
    pub balance: i64,
    pub cash: i64,
    pub invested: i64,
}

/// Independently rounded USD hundredths, including net.
#[derive(Debug, PartialEq, Eq)]
pub struct Worth {
    pub assets: i64,
    pub liabilities: i64,
    pub net: i64,
    pub cash: i64,
    pub invested: i64,
    pub equities: i64,
    pub crypto: i64,
}

#[derive(Default, Debug, PartialEq, Eq)]
pub struct Rows {
    pub worth: BTreeMap<NaiveDate, Worth>,
    pub accounts: BTreeMap<(NaiveDate, Uuid), Native>,
}

#[derive(Default, Debug, PartialEq, Eq)]
pub struct Differences {
    pub missing: usize,
    pub extra: usize,
    pub changed: usize,
}
impl Differences {
    pub fn total(&self) -> usize {
        self.missing + self.extra + self.changed
    }

    fn compare<K: Ord, V: Eq>(
        &mut self,
        old: &BTreeMap<K, V>,
        new: &BTreeMap<K, V>,
        date: impl Fn(&K) -> NaiveDate,
        through: NaiveDate,
    ) {
        for (key, value) in old {
            if date(key) <= through {
                match new.get(key) {
                    None => self.extra += 1,
                    Some(v) if v != value => self.changed += 1,
                    _ => {}
                }
            }
        }
        self.missing += new
            .keys()
            .filter(|k| date(k) <= through && !old.contains_key(k))
            .count();
    }
}

fn cents(n: Number) -> Result<i64> {
    let minor = i64::try_from(n * Number::from(100)).map_err(|_| anyhow::anyhow!("money range"))?;
    ensure!(major(&Minor(minor)) == n, "subcent cache value");
    Ok(minor)
}

impl Rows {
    pub(super) fn from_complete(days: &[history::DailyRow]) -> Result<Self> {
        let mut out = Self::default();
        for row in days {
            let t = &row.usd;
            out.worth.insert(
                row.date,
                Worth {
                    assets: cents(t.assets)?,
                    liabilities: cents(t.liabilities)?,
                    net: cents(t.net_worth)?,
                    cash: cents(t.available_cash)?,
                    invested: cents(t.invested)?,
                    equities: cents(t.equity)?,
                    crypto: cents(t.crypto)?,
                },
            );
            for a in &row.accounts {
                out.accounts.insert(
                    (row.date, a.account.0),
                    Native {
                        account: a.account,
                        currency: a.currency.clone(),
                        balance: cents(a.balance.context("missing balance")?)?,
                        cash: cents(a.cash)?,
                        invested: cents(a.invested.context("missing invested")?)?,
                    },
                );
            }
        }
        Ok(out)
    }

    pub(super) fn load(db: &Connection) -> Result<Self> {
        let mut rows = Self::default();
        let worth = "SELECT day,assets,liabilities,net,cash,invested,equities,crypto
            FROM worth_day ORDER BY day";
        each(db, worth, |r| {
            rows.worth.insert(
                day(r.get_ref(0)?.as_str()?)?,
                Worth {
                    assets: r.get(1)?,
                    liabilities: r.get(2)?,
                    net: r.get(3)?,
                    cash: r.get(4)?,
                    invested: r.get(5)?,
                    equities: r.get(6)?,
                    crypto: r.get(7)?,
                },
            );
            Ok(())
        })?;
        let native = "SELECT day,account_id,currency,balance,cash,invested
            FROM account_day ORDER BY day,account_id";
        each(db, native, |r| {
            let account: Id<Account> = r.get(1)?;
            rows.accounts.insert(
                (day(r.get_ref(0)?.as_str()?)?, account.0),
                Native {
                    account,
                    currency: r.get(2)?,
                    balance: r.get(3)?,
                    cash: r.get(4)?,
                    invested: r.get(5)?,
                },
            );
            Ok(())
        })?;
        Ok(rows)
    }

    pub(super) fn differences(&self, new: &Self, through: NaiveDate) -> Differences {
        let mut d = Differences::default();
        d.compare(&self.worth, &new.worth, |k| *k, through);
        d.compare(&self.accounts, &new.accounts, |k| k.0, through);
        d
    }

    pub(super) fn replace(&self, db: &Connection, cut: Option<NaiveDate>) -> Result<()> {
        let from = cut
            .map(|d| d.to_string())
            .unwrap_or_else(|| invalidation::FULL.into());
        db.execute("DELETE FROM account_day WHERE day>=?", [&from])?;
        db.execute("DELETE FROM worth_day WHERE day>=?", [&from])?;
        let mut worth = db.prepare(
            "INSERT INTO worth_day(day,assets,liabilities,net,cash,invested,equities,crypto)
            VALUES(?,?,?,?,?,?,?,?)",
        )?;
        let mut account = db.prepare(
            "INSERT INTO account_day(account_id,day,currency,balance,cash,invested)
            VALUES(?,?,?,?,?,?)",
        )?;
        for (date, t) in &self.worth {
            worth.execute(params![
                date.to_string(),
                t.assets,
                t.liabilities,
                t.net,
                t.cash,
                t.invested,
                t.equities,
                t.crypto
            ])?;
        }
        for ((date, _), a) in &self.accounts {
            account.execute(params![
                a.account,
                date.to_string(),
                a.currency,
                a.balance,
                a.cash,
                a.invested
            ])?;
        }
        Ok(())
    }
}
