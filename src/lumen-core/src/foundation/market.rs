use super::{codec::*, document::*, *};
use chrono::Timelike;
use serde_json::Value;
use std::collections::HashMap;
const FIVE: i64 = 300_000_000;
struct Series<'a> {
    provider: &'a str,
    span: &'a str,
    slot: i64,
    crypto: bool,
    us_equity: bool,
    zone: chrono_tz::Tz,
}
struct Bar<'a> {
    day: &'a str,
    start: i64,
    end: i64,
    source: Option<i64>,
    observed: Option<i64>,
    feed: &'a str,
    origin: &'a str,
    source_span: Option<&'a str>,
    status: &'a str,
    coverage: Option<Value>,
    source_rev: Option<&'a str>,
    open: Option<&'a str>,
    close: Option<&'a str>,
}
impl<'a> Bar<'a> {
    fn prior(v: &'a Value) -> Result<Self> {
        let names="day start_at end_at source_at observed_at feed origin source_span status coverage source_rev open close reason";
        keys(v, names)?;
        ensure!(
            names.split_whitespace().all(|k| v.get(k).is_some())
                && !text(&v["reason"])?.trim().is_empty(),
            "prior fields"
        );
        let opt = |s: &str| -> Result<Option<&'a str>> {
            Ok(if v[s].is_null() {
                None
            } else {
                Some(text(&v[s])?)
            })
        };
        let us = |s: &str| -> Result<Option<i64>> {
            Ok(if v[s].is_null() {
                None
            } else {
                Some(Minor::wire(text(&v[s])?, true)?.0)
            })
        };
        Ok(Self {
            day: text(&v["day"])?,
            start: us("start_at")?.context("start")?,
            end: us("end_at")?.context("end")?,
            source: us("source_at")?,
            observed: us("observed_at")?,
            feed: text(&v["feed"])?,
            origin: text(&v["origin"])?,
            source_span: opt("source_span")?,
            status: text(&v["status"])?,
            coverage: v.get("coverage").filter(|x| !x.is_null()).cloned(),
            source_rev: opt("source_rev")?,
            open: opt("open")?,
            close: opt("close")?,
        })
    }
    fn check(&self, s: &Series) -> Result<()> {
        let d = day(self.day)?;
        let start = instant(self.start)?;
        instant(self.end)?;
        for us in [self.source, self.observed].into_iter().flatten() {
            instant(us)?;
        }
        let duration = self.end.checked_sub(self.start).context("duration")?;
        let midnight = d
            .and_hms_opt(0, 0, 0)
            .context("midnight")?
            .and_utc()
            .timestamp_micros();
        let width = match s.span {
            "1m" => FIVE / 5,
            "5m" => FIVE,
            "1h" => 12 * FIVE,
            "1d" => 288 * FIVE,
            _ => anyhow::bail!("span"),
        };
        ensure!(
            duration > 0
                && duration <= width
                && (s.span == "1h" || s.span == "1d" || duration == width),
            "duration"
        );
        ensure!(
            s.slot == if s.span == "1d" { midnight } else { self.start },
            "slot"
        );
        ensure!(
            start.with_timezone(&s.zone).date_naive() == d,
            "trading day"
        );
        if s.crypto {
            ensure!(
                duration == width && self.start % width == 0,
                "UTC alignment"
            );
        }
        if self.status == "gap" {
            ensure!(self.open.is_none() && self.close.is_none(), "gap price")
        } else {
            ensure!(self.close.is_some(), "missing close")
        }
        for price in [&self.open, &self.close].into_iter().flatten() {
            ensure!(Decimal::stored(price)?.0 != "0", "zero price")
        }
        if self.origin == "legacy" {
            ensure!(
                matches!(self.status, "legacy" | "gap")
                    && self.coverage.is_none()
                    && self.source_span.is_none()
                    && !self.feed.trim().is_empty(),
                "legacy"
            );
            return Ok(());
        }
        ensure!(
            s.span != "1m"
                && matches!(
                    (s.provider, self.feed, s.crypto),
                    ("yahoo", "yahoo", _)
                        | ("coinbase", "coinbase", true)
                        | ("alpaca", "iex" | "sip" | "mixed", false)
                        | (_, "unknown", _)
                ),
            "source"
        );
        // Daily slots are date labels. Legacy rows do not assert a modern
        // source grid. Direct intervals need not be locally rolled hours.
        if s.span != "1d" {
            ensure!(
                self.start % FIVE == 0 && self.end % FIVE == 0,
                "five-minute grid"
            );
        }
        if self.origin == "direct" {
            ensure!(
                self.source.is_some()
                    && self.source_span == Some(s.span)
                    && self.coverage.is_none()
                    && !matches!(self.feed, "mixed" | "unknown"),
                "direct"
            );
            ensure!(
                matches!(self.status, "gap" | "confirmed" | "provisional")
                    && !(self.feed == "iex" && self.status == "confirmed"),
                "direct status"
            );
            if self.feed == "sip" && s.span == "5m" && self.status == "confirmed" {
                ensure!(
                    self.observed.context("missing SIP time")? >= sip_eligible(self.end)?,
                    "early SIP"
                )
            }
        } else {
            ensure!(
                self.origin == "derived"
                    && self.source.is_none()
                    && self.source_rev.is_none()
                    && s.span == "1h"
                    && self.source_span == Some("5m"),
                "derived"
            );
            if s.us_equity {
                // Only the shape of a regular session is knowable here.
                // Whether this particular date closes early needs a calendar.
                let local = start.with_timezone(&chrono_tz::America::New_York);
                let hour = local.hour();
                ensure!(
                    local.date_naive() == d
                        && local.minute() == 30
                        && ((duration == 12 * FIVE && (9..=14).contains(&hour))
                            || (duration == 6 * FIVE && matches!(hour, 12 | 15))),
                    "US rollup bounds"
                );
            }
            let cov = self.coverage.as_ref().context("coverage")?;
            keys(cov, "slots")?;
            let mask = text(&cov["slots"])?;
            ensure!(
                duration % FIVE == 0 && mask.len() == (duration / FIVE) as usize,
                "coverage length"
            );
            let mut bits = 0;
            let mut earliest = self.end;
            let mut constituent_end = self.start;
            for b in mask.bytes() {
                constituent_end = constituent_end
                    .checked_add(FIVE)
                    .context("constituent end")?;
                bits |= match b {
                    b'I' => 1,
                    b'S' => {
                        earliest = earliest.max(sip_eligible(constituent_end)?);
                        2
                    }
                    b'C' => 4,
                    b'Y' => 8,
                    b'-' | b'?' => 0,
                    _ => anyhow::bail!("coverage letter"),
                };
            }
            let feed = match bits {
                0 => "unknown",
                1 => "iex",
                2 => "sip",
                3 => "mixed",
                4 => "coinbase",
                8 => "yahoo",
                _ => anyhow::bail!("mixed sources"),
            };
            let status = if mask.contains(['?', '-']) {
                "gap"
            } else if bits & 1 != 0 {
                "provisional"
            } else {
                "confirmed"
            };
            ensure!(self.feed == feed && self.status == status, "coverage state");
            // Gap letters are last-known evidence, not a fresh calculation.
            if let Some(at) = self.observed.filter(|_| status != "gap") {
                ensure!(at >= earliest, "early derived observation");
            }
        }
        Ok(())
    }
}
fn sip_eligible(end: i64) -> Result<i64> {
    end.checked_add(3 * FIVE).context("SIP deadline")
}
pub(super) fn validate(c: &Connection) -> Result<()> {
    let mut instruments = HashMap::new();
    each(c, "SELECT id,kind,zone,venue FROM instrument", |r| {
        let zone = r
            .get::<_, String>(2)?
            .parse::<chrono_tz::Tz>()
            .map_err(|_| anyhow::anyhow!("zone"))?;
        let crypto = r.get::<_, String>(1)? == "CRYPTO";
        ensure!(!crypto || zone == chrono_tz::UTC, "crypto zone");
        let us_equity = !crypto
            && matches!(
                r.get_ref(3)?.as_str()?,
                "US" | "XNYS" | "XNAS" | "ARCX" | "XASE" | "NYSE" | "NASDAQ"
            );
        instruments.insert(r.get::<_, Id<Instrument>>(0)?, (crypto, zone, us_equity));
        Ok(())
    })?;
    let sql = "SELECT instrument_id,provider,span,slot,day,start_at,end_at,source_at,
        observed_at,feed,origin,source_span,status,coverage,source_rev,open,close,prior FROM bar";
    each(c, sql, |r| {
        let &(crypto, zone, us_equity) = instruments.get(&r.get(0)?).context("instrument")?;
        let series = Series {
            provider: r.get_ref(1)?.as_str()?,
            span: r.get_ref(2)?.as_str()?,
            slot: r.get(3)?,
            crypto,
            zone,
            us_equity,
        };
        let current = Bar {
            day: r.get_ref(4)?.as_str()?,
            start: r.get(5)?,
            end: r.get(6)?,
            source: r.get(7)?,
            observed: r.get(8)?,
            feed: r.get_ref(9)?.as_str()?,
            origin: r.get_ref(10)?.as_str()?,
            source_span: r.get_ref(11)?.as_str_or_null()?,
            status: r.get_ref(12)?.as_str()?,
            coverage: r
                .get_ref(13)?
                .as_str_or_null()?
                .map(|s| decode(c, s))
                .transpose()?,
            source_rev: r.get_ref(14)?.as_str_or_null()?,
            open: r.get_ref(15)?.as_str_or_null()?,
            close: r.get_ref(16)?.as_str_or_null()?,
        };
        current.check(&series)?;
        if let Some(raw) = r.get_ref(17)?.as_str_or_null()? {
            let value = decode(c, raw)?;
            let prior = Bar::prior(&value)?;
            prior.check(&series)?;
            ensure!(
                prior.status != "gap"
                    && !(prior.status == "confirmed" && current.status == "provisional"),
                "prior downgrade"
            );
        }
        Ok(())
    })
}
