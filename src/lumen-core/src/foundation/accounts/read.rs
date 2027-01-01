use super::*;
use unicode_casefold::UnicodeCaseFold;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Version {
    pub account: Id<Account>,
    pub revision: String,
    pub members: Vec<Member>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Member {
    pub holding: Id<Holding>,
    pub revision: String,
    pub instrument: Option<Id<Instrument>>,
    pub postings: Vec<(Id<Posting>, String)>,
}

pub struct Book {
    pub scope: Scope,
    pub groups: Vec<Group>,
}
pub struct Group {
    pub id: Id<Account>,
    pub rev: i64,
    pub position: i64,
    pub name: String,
    pub portfolio: bool,
    pub account_type: String,
    pub bank: Option<String>,
    pub display_bank: String,
    pub meta: Value,
    pub start: String,
    pub checked: String,
    pub members: Vec<Balance>,
}
pub struct Balance {
    pub id: Id<Holding>,
    pub account: Id<Account>,
    pub rev: i64,
    pub position: i64,
    pub name: Option<String>,
    pub category: String,
    pub liability: bool,
    pub currency: String,
    pub opened: Option<String>,
    pub opening: Option<Minor>,
    /// Historical evidence for an unposted position, independent of today's date.
    pub snapshot_day: Option<String>,
    pub snapshot_amount: Option<Minor>,
    pub snapshot_units: Option<Decimal>,
    pub snapshot_price: Option<Decimal>,
    pub fallback_price: Option<Decimal>,
    pub instrument: Option<Id<Instrument>>,
    pub symbol: Option<String>,
    pub attrs: Option<Value>,
    pub postings: Vec<Leg>,
    pub events: Vec<manual::ManualEvent>,
}
pub struct Leg {
    pub id: Id<Posting>,
    pub rev: i64,
    pub sequence: i64,
    pub day: String,
    pub side: String,
    pub cash: Option<Minor>,
    pub units: Option<Decimal>,
    pub price: Option<Decimal>,
    pub visible: bool,
    pub annotation: Option<Value>,
    pub pair: Option<Id<Pair>>,
    pub other: Option<Counterpart>,
}
pub struct Counterpart {
    pub posting: Id<Posting>,
    pub account: Id<Account>,
    pub holding: Id<Holding>,
    pub currency: String,
    /// Positive magnitude in the other holding's units. None for a security.
    pub cash: Option<Minor>,
    pub parts: Vec<(i64, Minor)>,
}
impl Group {
    pub fn version(&self) -> Version {
        Version {
            account: self.id,
            revision: self.rev.to_string(),
            members: self
                .members
                .iter()
                .map(|h| Member {
                    holding: h.id,
                    revision: h.rev.to_string(),
                    instrument: h.instrument,
                    postings: h
                        .postings
                        .iter()
                        .map(|p| (p.id, p.rev.to_string()))
                        .collect(),
                })
                .collect(),
        }
    }
    pub fn funding(&self) -> Result<&Balance> {
        ensure!(self.meta["closed"].is_null(), "closed");
        self.cash_member()
    }
    pub(super) fn cash_member(&self) -> Result<&Balance> {
        let mut cash = self.members.iter().filter(|h| {
            matches!(h.category.as_str(), "CASH_CHECKING" | "CASH_SAVINGS") && !h.liability
        });
        let h = cash.next().context("no cash")?;
        ensure!(cash.next().is_none(), "ambiguous cash");
        Ok(h)
    }
    pub fn by_symbol(&self, symbol: &str) -> Result<Option<&Balance>> {
        let mut found = self.members.iter().filter(|h| {
            h.symbol
                .as_ref()
                .is_some_and(|s| s.eq_ignore_ascii_case(symbol))
        });
        let first = found.next();
        ensure!(found.next().is_none(), "ambiguous symbol");
        Ok(first)
    }
    pub fn visible(&self) -> bool {
        self.meta["visible"].as_bool().unwrap_or(true)
    }
    pub fn included(&self) -> bool {
        self.meta["include"].as_bool().unwrap_or(true)
    }
    pub fn reminder(&self) -> i64 {
        self.meta["remind"].as_i64().unwrap_or_else(|| {
            if self.members.iter().any(|h| h.instrument.is_some()) {
                90
            } else {
                30
            }
        })
    }
    pub fn label(&self) -> &str {
        self.meta["customLabel"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or(&self.account_type)
    }
}
impl Balance {
    pub(super) fn ordered_postings(&self) -> Vec<&Leg> {
        let mut rows = self.postings.iter().collect::<Vec<_>>();
        rows.sort_by_key(|p| (&p.day, p.sequence));
        rows
    }
}
impl Book {
    /// Visible posting rows in dashboard order. Financial replay will instead
    /// use (day, sequence). Manual events have a separate lifecycle.
    pub fn visible_postings(&self) -> Vec<(usize, &Balance, &Leg)> {
        let mut entries = Vec::new();
        for (idx, group) in self.groups.iter().enumerate() {
            for h in &group.members {
                entries.extend(h.postings.iter().filter(|p| p.visible).map(|p| (idx, h, p)));
            }
        }
        entries.sort_by_key(|(_, _, leg)| leg.sequence);
        entries
    }

    pub fn detail(&self, id: Id<Account>) -> Result<&Group> {
        self.groups
            .iter()
            .find(|a| a.id == id)
            .context("account unavailable")
    }
    pub fn holding(&self, id: Id<Holding>) -> Result<&Balance> {
        self.groups
            .iter()
            .flat_map(|a| &a.members)
            .find(|h| h.id == id)
            .context("holding unavailable")
    }
    pub fn member(&self, parent: Id<Account>, id: Id<Holding>) -> Result<&Balance> {
        let h = self.holding(id)?;
        ensure!(h.account == parent, "wrong parent");
        Ok(h)
    }
    pub(super) fn expect(&self, v: &Version) -> Result<&Group> {
        let a = self.detail(v.account)?;
        ensure!(a.version() == *v, "stale group or membership");
        Ok(a)
    }
}
impl Local {
    pub fn snapshot(&mut self, clock: &impl Clock) -> Result<Book> {
        self.read_book(clock, validate::Rates::Strict, |_, book, _, _| Ok(book))
    }

    pub(super) fn read_book<T>(
        &mut self,
        clock: &impl Clock,
        rates: validate::Rates,
        project: impl FnOnce(
            &Connection,
            Book,
            chrono::NaiveDate,
            chrono::DateTime<chrono::Utc>,
        ) -> Result<T>,
    ) -> Result<T> {
        let tx = self.db.transaction()?;
        ensure!(History::shipped()?.recognize(&tx)? == 1, "version");
        validate::inspect(&tx, rates)?;
        let zone = tx
            .query_one("SELECT zone FROM ledger", [], |r| r.get::<_, String>(0))?
            .parse::<chrono_tz::Tz>()
            .ok()
            .context("zone")?;
        let now = clock.now();
        let today = now.with_timezone(&zone).date_naive();
        project(&tx, load(&tx, &today.to_string())?, today, now)
    }
}
pub(super) fn normalize(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}
pub(super) fn folded(s: &str) -> String {
    s.case_fold().collect()
}
pub(super) fn opening_date<'a>(a: &'a Group, h: &'a Balance) -> Result<Option<&'a str>> {
    let start = a.meta["start"].as_str();
    if let (Some(begin), Some(at)) = (start, h.opened.as_deref()) {
        ensure!(begin <= at, "holding before account opening");
    }
    Ok(h.opened.as_deref().or(start))
}
fn stamp(us: Option<i64>, today: &str) -> Result<String> {
    Ok(match us {
        Some(u) => instant(u)?.date_naive().to_string(),
        None => today.into(),
    })
}
pub(super) fn load(db: &Connection, today: &str) -> Result<Book> {
    let mut groups = Vec::new();
    let mut banks = std::collections::HashMap::new();
    let sql = "SELECT id,rev,position,name,portfolio,account_type,bank,meta,created_at,updated_at
        FROM account a ORDER BY portfolio DESC, CASE WHEN portfolio THEN position
        ELSE (SELECT position FROM holding WHERE account_id=a.id) END,position";
    let mut query = db.prepare(sql)?;
    let mut accounts = query.query([])?;
    while let Some(r) = accounts.next()? {
        let id = r.get(0)?;
        let portfolio: bool = r.get(4)?;
        let meta = document::decode(db, &r.get::<_, String>(7)?)?;
        let mut start = meta["start"]
            .as_str()
            .map(String::from)
            .unwrap_or(stamp(r.get(8)?, today)?);
        let mut checked = stamp(r.get(9)?, today)?;
        let mut members = Vec::new();
        let mut q=db.prepare_cached("SELECT h.id,h.rev,h.position,h.name,h.category,h.is_liability,h.currency,h.opened,
         h.opening_amount,h.snapshot_amount,h.snapshot_units,h.snapshot_price,h.fallback_price,h.instrument_id,i.symbol,h.attrs,h.created_at,h.updated_at
         FROM holding h LEFT JOIN instrument i ON h.instrument_id=i.id WHERE h.account_id=? ORDER BY h.position")?;
        let mut rows = q.query([id])?;
        while let Some(h) = rows.next()? {
            let holding = h.get(0)?;
            let opened: Option<String> = h.get(7)?;
            start = start.min(opened.clone().unwrap_or(stamp(h.get(16)?, today)?));
            if !portfolio {
                checked = stamp(h.get(17)?, today)?;
            }
            let postings = legs(db, holding)?;
            if let Some(first) = postings.iter().map(|p| &p.day).min() {
                start = start.min(first.clone());
            }
            let category: String = h.get(4)?;
            let instrument: Option<Id<Instrument>> = h.get(13)?;
            let events = if instrument.is_none()
                && !matches!(category.as_str(), "CASH_CHECKING" | "CASH_SAVINGS")
            {
                manual::load(db, holding)?
            } else {
                Vec::new()
            };
            members.push(Balance {
                id: holding,
                account: id,
                rev: h.get(1)?,
                position: h.get(2)?,
                name: h.get(3)?,
                category,
                liability: h.get(5)?,
                currency: h.get(6)?,
                opening: h.get::<_, Option<i64>>(8)?.map(Minor),
                snapshot_day: if instrument.is_some() && postings.is_empty() {
                    match (opened.as_ref(), h.get::<_, Option<i64>>(16)?) {
                        (Some(d), _) => Some(d.clone()),
                        (_, Some(us)) => Some(
                            instant(us)?
                                .with_timezone(&chrono_tz::America::New_York)
                                .date_naive()
                                .to_string(),
                        ),
                        _ => meta["start"].as_str().map(String::from),
                    }
                } else {
                    None
                },
                opened,
                snapshot_amount: h.get::<_, Option<i64>>(9)?.map(Minor),
                snapshot_units: h.get::<_, Option<String>>(10)?.map(Decimal),
                snapshot_price: h.get::<_, Option<String>>(11)?.map(Decimal),
                fallback_price: h.get::<_, Option<String>>(12)?.map(Decimal),
                instrument,
                symbol: h.get(14)?,
                attrs: h
                    .get::<_, Option<String>>(15)?
                    .as_deref()
                    .map(|s| document::decode(db, s))
                    .transpose()?,
                postings,
                events,
            });
        }
        let bank: Option<String> = r.get(6)?;
        let name = normalize(
            bank.as_deref()
                .or_else(|| members.first()?.attrs.as_ref()?["institution"].as_str())
                .unwrap_or(""),
        );
        let display_bank = banks.entry(folded(&name)).or_insert(name).clone();
        checked = meta["checked"]
            .as_str()
            .map(String::from)
            .unwrap_or(checked);
        groups.push(Group {
            id,
            rev: r.get(1)?,
            position: r.get(2)?,
            name: r.get(3)?,
            portfolio,
            account_type: r.get(5)?,
            bank,
            display_bank,
            meta,
            start,
            checked,
            members,
        });
    }
    Ok(Book {
        scope: writer::scope(db)?,
        groups,
    })
}

fn legs(db: &Connection, holding: Id<Holding>) -> Result<Vec<Leg>> {
    let mut postings = Vec::new();
    let mut legs=db.prepare_cached("SELECT p.id,p.rev,p.seq,p.day,p.side,p.cash,p.units,p.price,
             m.id IS NULL AND (p.units IS NOT NULL OR b.id IS NULL OR b.side='DEPOSIT'),
             p.annotation,p.pair_id,b.id,k.account_id,k.id,k.currency,b.cash,b.annotation
             FROM posting p LEFT JOIN manual_event m ON m.cash_posting_id=p.id
             LEFT JOIN posting b ON b.pair_id=p.pair_id AND b.id<>p.id LEFT JOIN holding k ON k.id=b.holding_id WHERE p.holding_id=? ORDER BY p.seq")?;
    let mut events = legs.query([holding])?;
    while let Some(p) = events.next()? {
        let day: String = p.get(3)?;

        postings.push(Leg {
            id: p.get(0)?,
            rev: p.get(1)?,
            sequence: p.get(2)?,
            day,
            side: p.get(4)?,
            cash: p.get::<_, Option<i64>>(5)?.map(Minor),
            units: p.get::<_, Option<String>>(6)?.map(Decimal),
            price: p.get::<_, Option<String>>(7)?.map(Decimal),
            visible: p.get(8)?,
            annotation: p
                .get::<_, Option<String>>(9)?
                .as_deref()
                .map(serde_json::from_str)
                .transpose()?,
            pair: p.get(10)?,
            other: if let Some(posting) = p.get(11)? {
                let v: Value = serde_json::from_str(
                    &p.get::<_, Option<String>>(16)?.unwrap_or("null".into()),
                )?;
                Some(Counterpart {
                    posting,
                    account: p.get(12)?,
                    holding: p.get(13)?,
                    currency: p.get(14)?,
                    cash: p.get::<_, Option<i64>>(15)?.map(Minor),
                    parts: links::parts(&v)?,
                })
            } else {
                None
            },
        });
    }
    Ok(postings)
}
