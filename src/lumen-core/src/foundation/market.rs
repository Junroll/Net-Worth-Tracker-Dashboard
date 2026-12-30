use super::{codec::*, document::*, *};
use serde_json::Value;
use std::collections::HashMap;
const FIVE: i64 = 300_000_000;
struct Series<'a> {
    provider: &'a str,
    span: &'a str,
    slot: i64,
    crypto: bool,
    zone: chrono_tz::Tz,
}
struct Bar {
    day: String,
    start: i64,
    end: i64,
    source: Option<i64>,
    observed: Option<i64>,
    feed: String,
    origin: String,
    source_span: Option<String>,
    status: String,
    coverage: Option<Value>,
    source_rev: Option<String>,
    open: Option<String>,
    close: Option<String>,
}
impl Bar {
    fn prior(v: &Value) -> Result<Self> {
        let names="day start_at end_at source_at observed_at feed origin source_span status coverage source_rev open close reason";
        keys(v, names)?;
        ensure!(
            names.split_whitespace().all(|k| v.get(k).is_some())
                && !text(&v["reason"])?.trim().is_empty(),
            "prior fields"
        );
        let opt = |s: &str| -> Result<Option<String>> {
            Ok(if v[s].is_null() {
                None
            } else {
                Some(text(&v[s])?.into())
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
            day: text(&v["day"])?.into(),
            start: us("start_at")?.context("start")?,
            end: us("end_at")?.context("end")?,
            source: us("source_at")?,
            observed: us("observed_at")?,
            feed: text(&v["feed"])?.into(),
            origin: text(&v["origin"])?.into(),
            source_span: opt("source_span")?,
            status: text(&v["status"])?.into(),
            coverage: v.get("coverage").filter(|x| !x.is_null()).cloned(),
            source_rev: opt("source_rev")?,
            open: opt("open")?,
            close: opt("close")?,
        })
    }
    fn check(&self, s: &Series) -> Result<()> {
        let d = day(&self.day)?;
        let start = instant(self.start)?;
        instant(self.end)?;
        for us in [self.source, self.observed].into_iter().flatten() {
            instant(us)?;
        }
        let duration = self.end - self.start;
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
                matches!(self.status.as_str(), "legacy" | "gap")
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
                    (s.provider, self.feed.as_str(), s.crypto),
                    ("yahoo", "yahoo", _)
                        | ("coinbase", "coinbase", true)
                        | ("alpaca", "iex" | "sip" | "mixed", false)
                        | (_, "unknown", _)
                ),
            "source"
        );
        if self.origin == "direct" {
            ensure!(
                self.source.is_some()
                    && self.source_span.as_deref() == Some(s.span)
                    && self.coverage.is_none()
                    && !matches!(self.feed.as_str(), "mixed" | "unknown"),
                "direct"
            );
            ensure!(
                matches!(self.status.as_str(), "gap" | "confirmed" | "provisional")
                    && !(self.feed == "iex" && self.status == "confirmed"),
                "direct status"
            );
            if self.feed == "sip" && s.span == "5m" && self.status == "confirmed" {
                ensure!(
                    self.observed.is_some_and(|at| at >= self.end + 3 * FIVE),
                    "early SIP"
                )
            }
        } else {
            ensure!(
                self.origin == "derived"
                    && self.source.is_none()
                    && self.source_rev.is_none()
                    && s.span == "1h"
                    && self.source_span.as_deref() == Some("5m"),
                "derived"
            );
            let cov = self.coverage.as_ref().context("coverage")?;
            keys(cov, "slots")?;
            let mask = text(&cov["slots"])?;
            ensure!(
                duration % FIVE == 0 && mask.len() == (duration / FIVE) as usize,
                "coverage length"
            );
            let mut bits = 0;
            for b in mask.bytes() {
                bits |= match b {
                    b'I' => 1,
                    b'S' => 2,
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
        }
        Ok(())
    }
}
pub(super) fn validate(c: &Connection) -> Result<()> {
    let mut instruments = HashMap::new();
    each(c, "SELECT id,kind,zone FROM instrument", |r| {
        let zone = r
            .get::<_, String>(2)?
            .parse::<chrono_tz::Tz>()
            .map_err(|_| anyhow::anyhow!("zone"))?;
        let crypto = r.get::<_, String>(1)? == "CRYPTO";
        ensure!(!crypto || zone == chrono_tz::UTC, "crypto zone");
        instruments.insert(r.get::<_, Id<Instrument>>(0)?, (crypto, zone));
        Ok(())
    })?;
    each(c,"SELECT instrument_id,provider,span,slot,day,start_at,end_at,source_at,observed_at,feed,origin,source_span,status,coverage,source_rev,open,close,prior FROM bar",|r|{
 let &(crypto,zone)=instruments.get(&r.get(0)?).context("instrument")?;
 let series=Series{provider:r.get_ref(1)?.as_str()?,span:r.get_ref(2)?.as_str()?,slot:r.get(3)?,crypto,zone};
 let current=Bar{day:r.get(4)?,start:r.get(5)?,end:r.get(6)?,source:r.get(7)?,observed:r.get(8)?,feed:r.get(9)?,origin:r.get(10)?,source_span:r.get(11)?,status:r.get(12)?,coverage:r.get::<_,Option<String>>(13)?.as_deref().map(|s|decode(c,s)).transpose()?,source_rev:r.get(14)?,open:r.get(15)?,close:r.get(16)?};
 current.check(&series)?;
 if let Some(raw)=r.get::<_,Option<String>>(17)?{
 let prior=Bar::prior(&decode(c,&raw)?)?;
 prior.check(&series)?;
 ensure!(prior.status!="gap"&&!(prior.status=="confirmed"&&current.status=="provisional"),"prior downgrade");
 }Ok(())})
}
