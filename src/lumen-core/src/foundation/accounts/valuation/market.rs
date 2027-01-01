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
const BARS: &str = "SELECT day,start_at,end_at,source_at,observed_at,feed,status,origin,close
    FROM bar WHERE instrument_id=? AND provider=? AND basis=? AND span=?
    AND slot BETWEEN ? AND ? ORDER BY slot DESC";
const RATES: &str = "SELECT day,rate,source FROM fx WHERE currency=? AND day BETWEEN ? AND ?
    AND (observed_at IS NULL OR observed_at<=?) ORDER BY day DESC LIMIT 1";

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
            (self.date - chrono::Days::new(7)).to_string(),
            self.date.to_string(),
            self.now.timestamp_micros()
        ])?;
        let rate = if let Some(r) = rows.next()? {
            let day = day(r.get_ref(0)?.as_str()?)?;
            match Decimal::stored(r.get_ref(1)?.as_str()?) {
                Ok(rate) if rate.as_str() != "0" => Fx::Rate {
                    day,
                    local_per_usd: rate.as_str().parse()?,
                    source: r.get(2)?,
                },
                _ => Fx::Invalid { day },
            }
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
        let (provider, basis, zone, crypto) = self
            .db
            .prepare_cached("SELECT provider,basis,zone,kind='CRYPTO' FROM instrument WHERE id=?")?
            .query_one([id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, bool>(3)?,
                ))
            })?;
        let zone = zone.parse::<chrono_tz::Tz>().ok().context("market zone")?;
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
                    midnight(date - chrono::Days::new(if crypto { 0 } else { 7 })),
                    midnight(date),
                )
            } else {
                break;
            };
            let mut rows = stmt.query(params![id, provider, basis, span, lo, hi])?;
            while let Some(r) = rows.next()? {
                let at = day(r.get_ref(0)?.as_str()?)?;
                let start_at = r.get(1)?;
                let end_at = r.get(2)?;
                let quoted_at = r.get::<_, Option<i64>>(3)?.unwrap_or(start_at);
                let observed_at: Option<i64> = r.get(4)?;
                // Historical data is effective by market day. Late receipt
                // (e.g. repaired history) does not move a close to a new day.
                if end_at > cutoff || quoted_at > cutoff || observed_at.is_some_and(|t| t > cutoff)
                {
                    continue;
                }
                if !self.current
                    && (instant(end_at - 1)?.with_timezone(&zone).date_naive() > date
                        || instant(quoted_at)?.with_timezone(&zone).date_naive() > date)
                {
                    continue;
                }
                let status: String = r.get(6)?;
                if status == "gap" || (!self.current && status == "provisional") {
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
