//! Read only the active series. Structural validation has already checked
//! trading days, slot grids, replacement evidence, coverage and SIP delays.
use super::*;
use chrono::{DateTime, NaiveDate, Utc};
use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq)]
pub struct Quote {
    pub price: Number,
    pub day: NaiveDate,
    pub start_at: i64,
    pub end_at: i64,
    pub quoted_at: i64,
    pub observed_at: Option<i64>,
    pub span: String,
    pub feed: String,
    pub status: String,
    pub origin: String,
    pub stale: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Series {
    pub provider: String,
    pub basis: String,
    pub quote: Option<Quote>,
    /// A newer gap (or unconfirmed historical close) isn't a price.
    pub missing_since_quote: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Fx {
    Identity,
    Rate {
        day: NaiveDate,
        local_per_usd: Number,
        source: String,
    },
    Missing,
    Invalid {
        day: NaiveDate,
    },
}

// In reverse slot order, stop at the first usable interval in each span.
// A range on the PK avoids sorting or walking unrelated price histories.
pub(super) const BARS: &str =
    "SELECT day,start_at,end_at,source_at,observed_at,feed,status,origin,close,open
    FROM bar WHERE instrument_id=? AND provider=? AND basis=? AND span=?
    AND slot BETWEEN ? AND ? ORDER BY slot DESC";
const RATES: &str = "SELECT day,rate,source FROM fx WHERE currency=? AND day BETWEEN ? AND ?
    AND (observed_at IS NULL OR observed_at<=?) ORDER BY day DESC";

pub(super) struct Inputs<'a> {
    pub db: &'a Connection,
    pub date: NaiveDate,
    pub current: bool,
    pub now: DateTime<Utc>,
    pub prices: HashMap<Id<Instrument>, Series>,
    pub rates: HashMap<String, Fx>,
}

fn midnight(date: NaiveDate) -> i64 {
    date.and_time(chrono::NaiveTime::MIN)
        .and_utc()
        .timestamp_micros()
}

impl Inputs<'_> {
    pub fn fx(&mut self, currency: &str) -> Result<Fx> {
        if currency == "USD" {
            return Ok(Fx::Identity);
        }
        if let Some(rate) = self.rates.get(currency) {
            return Ok(rate.clone());
        }
        let mut stmt = self.db.prepare_cached(RATES)?;
        let mut rows = stmt.query(params![
            currency,
            (self.date - chrono::Days::new(CARRY)).to_string(),
            self.date.to_string(),
            self.now.timestamp_micros()
        ])?;
        let rate = if let Some(r) = rows.next()? {
            read_rate(r)?.1
        } else {
            Fx::Missing
        };
        self.rates.insert(currency.into(), rate.clone());
        Ok(rate)
    }

    pub fn series(&mut self, id: Id<Instrument>) -> Result<Series> {
        if let Some(s) = self.prices.get(&id) {
            return Ok(s.clone());
        }
        let Active {
            provider,
            basis,
            zone,
            crypto,
            ..
        } = active(self.db, id)?;
        let date = if self.current {
            self.now.with_timezone(&zone).date_naive()
        } else {
            self.date
        };
        let cutoff = self.now.timestamp_micros();
        let mut stmt = self.db.prepare_cached(BARS)?;
        let mut best: Option<Quote> = None;
        let mut missing = None;
        let spans = ["1d", "1m", "5m", "1h"];
        for span in spans {
            let (lo, hi) = if self.current {
                (i64::MIN, if span == "1d" { midnight(date) } else { cutoff })
            } else if span == "1d" {
                (
                    midnight(date - chrono::Days::new(if crypto { 0 } else { CARRY })),
                    midnight(date),
                )
            } else {
                break;
            };
            let mut rows = stmt.query(params![id, provider, basis, span, lo, hi])?;
            while let Some(r) = rows.next()? {
                let at = day(r.get_ref(0)?.as_str()?)?;
                let timing = Timing::read(r)?;
                if !timing.received(cutoff) || (!self.current && timing.effective(zone)? > date) {
                    continue;
                }
                let Timing {
                    start_at,
                    end_at,
                    quoted_at,
                    observed_at,
                } = timing;
                let status: String = r.get(6)?;
                if !usable(&status, self.current) {
                    missing = missing.max(Some(end_at));
                    continue;
                }
                let candidate = Quote {
                    day: at,
                    start_at,
                    end_at,
                    quoted_at,
                    observed_at,
                    span: span.into(),
                    feed: r.get(5)?,
                    status,
                    origin: r.get(7)?,
                    price: r.get_ref(8)?.as_str()?.parse()?,
                    stale: at < date,
                };
                // Prefer the latest completed interval, then confidence,
                // then the first span in the fixed order above.
                let rank = |q: &Quote| {
                    (
                        q.end_at,
                        match q.status.as_str() {
                            "confirmed" => 2,
                            "legacy" => 1,
                            _ => 0,
                        },
                    )
                };
                if best.as_ref().is_none_or(|q| rank(&candidate) > rank(q)) {
                    best = Some(candidate);
                }
                break;
            }
        }
        let missing_since_quote = missing > best.as_ref().map(|q| q.end_at);
        if let Some(q) = &mut best {
            q.stale |= missing_since_quote;
        }
        let series = Series {
            provider,
            basis,
            quote: best,
            missing_since_quote,
        };
        self.prices.insert(id, series.clone());
        Ok(series)
    }
}

const CARRY: u64 = 7;

fn read_rate(r: &rusqlite::Row<'_>) -> Result<(NaiveDate, Fx)> {
    let day = day(r.get_ref(0)?.as_str()?)?;
    let rate = match Decimal::stored(r.get_ref(1)?.as_str()?) {
        Ok(rate) if rate.as_str() != "0" => Fx::Rate {
            day,
            local_per_usd: rate.as_str().parse()?,
            source: r.get(2)?,
        },
        _ => Fx::Invalid { day },
    };
    Ok((day, rate))
}

pub(super) struct Active {
    pub provider: String,
    pub basis: String,
    pub zone: chrono_tz::Tz,
    pub crypto: bool,
    pub symbol: String,
    pub currency: String,
}

pub(super) fn active(db: &Connection, id: Id<Instrument>) -> Result<Active> {
    let (provider, basis, zone, crypto, symbol, currency) = db
        .prepare_cached(
            "SELECT provider,basis,zone,kind='CRYPTO',symbol,currency FROM instrument WHERE id=?",
        )?
        .query_one([id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, bool>(3)?,
                r.get(4)?,
                r.get(5)?,
            ))
        })?;
    let zone = zone.parse::<chrono_tz::Tz>().ok().context("market zone")?;

    Ok(Active {
        provider,
        basis,
        zone,
        crypto,
        symbol,
        currency,
    })
}

pub(super) struct Timing {
    pub start_at: i64,
    pub end_at: i64,
    pub quoted_at: i64,
    pub observed_at: Option<i64>,
}

impl Timing {
    pub fn read(row: &rusqlite::Row<'_>) -> Result<Self> {
        let start_at = row.get(1)?;
        Ok(Self {
            start_at,
            end_at: row.get(2)?,
            quoted_at: row.get::<_, Option<i64>>(3)?.unwrap_or(start_at),
            observed_at: row.get(4)?,
        })
    }
    pub fn received(&self, cutoff: i64) -> bool {
        self.end_at <= cutoff && self.known(cutoff)
    }

    pub fn known(&self, cutoff: i64) -> bool {
        self.quoted_at <= cutoff && self.observed_at.is_none_or(|t| t <= cutoff)
    }
    // Late receipt can repair an earlier market day, a later quote cannot.
    fn effective(&self, zone: chrono_tz::Tz) -> Result<NaiveDate> {
        let close = instant(self.end_at - 1)?.with_timezone(&zone).date_naive();
        let source = instant(self.quoted_at)?.with_timezone(&zone).date_naive();
        Ok(close.max(source))
    }
}

fn usable(status: &str, current: bool) -> bool {
    status != "gap" && (current || status != "provisional")
}

// Only the range reader retains these sparse series. Every lookup examines at
// most eight dates, including when a legacy quote became effective later.
struct Closes {
    carry: u64,
    prices: BTreeMap<NaiveDate, (NaiveDate, Number)>,
}

#[derive(Default)]
pub(super) struct DailyMarket {
    prices: HashMap<Id<Instrument>, Closes>,
    rates: HashMap<String, BTreeMap<NaiveDate, Fx>>,
}

impl DailyMarket {
    pub fn load(
        db: &Connection,
        groups: &[&Group],
        start: NaiveDate,
        end: NaiveDate,
        cutoff: i64,
    ) -> Result<Self> {
        let mut market = Self::default();
        let mut bars = db.prepare_cached(BARS)?;
        let mut rates = db.prepare_cached(RATES)?;
        for group in groups {
            let currency = group.currency();
            if currency != "USD" && !market.rates.contains_key(currency) {
                let mut series = BTreeMap::new();
                let mut rows = rates.query(params![
                    currency,
                    (start - chrono::Days::new(CARRY)).to_string(),
                    end.to_string(),
                    cutoff
                ])?;
                while let Some(r) = rows.next()? {
                    let (date, fx) = read_rate(r)?;
                    series.insert(date, fx);
                }
                market.rates.insert(currency.into(), series);
            }
            for id in group.members.iter().filter_map(|h| h.instrument) {
                if market.prices.contains_key(&id) {
                    continue;
                }
                let Active {
                    provider,
                    basis,
                    zone,
                    crypto,
                    ..
                } = active(db, id)?;
                let carry = if crypto { 0 } else { CARRY };
                let mut rows = bars.query(params![
                    id,
                    provider,
                    basis,
                    "1d",
                    midnight(start - chrono::Days::new(carry)),
                    midnight(end)
                ])?;
                let mut prices = BTreeMap::new();
                while let Some(r) = rows.next()? {
                    let timing = Timing::read(r)?;
                    if timing.received(cutoff) && usable(r.get_ref(6)?.as_str()?, false) {
                        prices.insert(
                            day(r.get_ref(0)?.as_str()?)?,
                            (timing.effective(zone)?, r.get_ref(8)?.as_str()?.parse()?),
                        );
                    }
                }
                market.prices.insert(id, Closes { carry, prices });
            }
        }
        Ok(market)
    }

    pub fn price(&self, id: Id<Instrument>, at: NaiveDate) -> Option<Number> {
        let series = &self.prices[&id];
        series
            .prices
            .range(at - chrono::Days::new(series.carry)..=at)
            .rev()
            .find_map(|(_, &(effective, price))| (effective <= at).then_some(price))
    }

    pub fn fx(&self, currency: &str, at: NaiveDate) -> Fx {
        if currency == "USD" {
            return Fx::Identity;
        }
        self.rates[currency]
            .range(at - chrono::Days::new(CARRY)..=at)
            .next_back()
            .map_or(Fx::Missing, |(_, fx)| fx.clone())
    }
}

#[cfg(test)]
pub(in super::super) fn query_counts(db: &Connection) -> Result<[i32; 2]> {
    use rusqlite::StatementStatus::Run;
    Ok([
        db.prepare_cached(BARS)?.reset_status(Run),
        db.prepare_cached(RATES)?.reset_status(Run),
    ])
}
