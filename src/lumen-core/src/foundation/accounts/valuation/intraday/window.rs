use super::*;
use market::{active, Timing, BARS};
use session::{bell, session};
use std::collections::HashSet;

const FIVE: i64 = 300_000;
const HOUR: i64 = 12 * FIVE;
const DAY: i64 = 24 * HOUR;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Bounds {
    pub start_ms: i64,
    pub end_ms: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Label {
    FiveMinuteStart,
    SessionOpen,
    HourEnd,
    Tail,
    Live,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Quality {
    Gap,
    Provisional,
    Legacy,
    Confirmed,
}

#[derive(Debug, PartialEq)]
pub struct Tick {
    pub at_ms: i64,
    /// Validated start date in the instrument zone. Crypto uses UTC.
    pub market_day: NaiveDate,
    pub price: Option<Number>,
    pub label: Label,
    pub quality: Quality,
    pub feed: String,
    pub start_us: i64,
    pub end_us: i64,
    pub source_us: Option<i64>,
    pub origin: String,
    pub observed_us: Option<i64>,
    pub forming: bool,
}

#[derive(Debug, PartialEq)]
pub struct Stream {
    pub instrument: Id<Instrument>,
    pub currency: String,
    pub symbol: String,
    pub provider: String,
    pub basis: String,
    /// Explicit gap slots have no price. Never read the displaced prior.
    pub ticks: Vec<Tick>,
    /// Crypto week only. Not an hourly observation.
    pub live: Option<Tick>,
}

#[derive(Debug, PartialEq)]
pub struct Window {
    pub market: Market,
    pub horizon: Horizon,
    /// None means no observed regular equity session. The scheduled close
    /// may be in the future and is never itself a quote.
    pub bounds: Option<Bounds>,
    pub streams: Vec<Stream>,
    pub stale_session: bool,
}

struct Bar {
    day: NaiveDate,
    origin: String,
    source: Option<i64>,
    timing: Timing,
    quality: Quality,
    open: Option<Number>,
    close: Option<Number>,
    feed: String,
}

impl Bar {
    fn read(r: &rusqlite::Row<'_>) -> Result<Self> {
        let price = |i: usize| -> Result<Option<Number>> {
            Ok(r.get_ref(i)?
                .as_str_or_null()?
                .map(str::parse)
                .transpose()?)
        };
        Ok(Self {
            timing: Timing::read(r)?,
            day: day(r.get_ref(0)?.as_str()?)?,
            source: r.get(3)?,
            origin: r.get(7)?,
            quality: match r.get_ref(6)?.as_str()? {
                "gap" => Quality::Gap,
                "confirmed" => Quality::Confirmed,
                "provisional" => Quality::Provisional,
                "legacy" => Quality::Legacy,
                _ => anyhow::bail!("bar status"),
            },
            open: price(9)?,
            close: price(8)?,
            feed: r.get(5)?,
        })
    }

    fn tick(&self, at_ms: i64, label: Label, cutoff: i64) -> Tick {
        let t = &self.timing;
        Tick {
            at_ms,
            label,
            price: if label == Label::SessionOpen {
                self.open
            } else {
                self.close
            },
            quality: self.quality,
            feed: self.feed.clone(),
            start_us: t.start_at,
            end_us: t.end_at,
            source_us: self.source,
            origin: self.origin.clone(),
            market_day: self.day,
            observed_us: t.observed_at,
            forming: t.end_at > cutoff,
        }
    }

    // Only a specifically observed provisional five-minute update can be
    // used while the bar is forming. A source label alone isn't a receipt.
    fn five_ready(&self, cutoff: i64) -> bool {
        self.timing.received(cutoff)
            || (self.quality == Quality::Provisional
                && self.timing.known(cutoff)
                && self
                    .timing
                    .observed_at
                    .is_some_and(|t| t >= self.timing.start_at))
    }

    fn regular(&self, hour: bool) -> Result<Option<Bounds>> {
        let t = &self.timing;
        let local = instant(t.start_at)?.with_timezone(&New_York);
        Ok(session(local.date_naive()).filter(|s| {
            let start = s.start_ms * 1000;
            let end = s.end_ms * 1000;
            t.start_at >= start
                && t.start_at < end
                && t.end_at <= end
                && if hour {
                    (t.start_at - start) % (HOUR * 1000) == 0
                        && t.end_at == (t.start_at + HOUR * 1000).min(end)
                } else {
                    (t.start_at - start) % (FIVE * 1000) == 0
                }
        }))
    }
}

// Reverse PK cursor per instrument/span. Equity day first seeks one eligible
// observation per instrument so the subsequent bounded reads also retain
// gap-only streams on the winning day, independent of instrument order.
struct Reader<'a> {
    stmt: rusqlite::CachedStatement<'a>,
    cutoff: i64,
    today: NaiveDate,
}

impl Reader<'_> {
    fn scan(
        &mut self,
        stream: &Stream,
        span: &str,
        from: i64,
        until: i64,
        mut visit: impl FnMut(&Bar) -> Result<bool>,
    ) -> Result<()> {
        let mut rows = self.stmt.query(params![
            stream.instrument,
            stream.provider,
            stream.basis,
            span,
            from,
            until.min(self.cutoff)
        ])?;
        while let Some(row) = rows.next()? {
            let bar = Bar::read(row)?;
            if !visit(&bar)? {
                break;
            }
        }
        Ok(())
    }

    fn discover(&mut self, stream: &Stream, latest: &mut Option<Bounds>) -> Result<()> {
        let cutoff = self.cutoff;
        self.scan(
            stream,
            "5m",
            latest.map_or(i64::MIN, |b| b.end_ms * 1000),
            cutoff,
            |bar| {
                if bar.close.is_some() && bar.five_ready(cutoff) {
                    if let Some(session) = bar.regular(false)? {
                        *latest = Some(session);
                        return Ok(false);
                    }
                }
                Ok(true)
            },
        )
    }

    fn equity_day(&mut self, stream: &Stream, bounds: Bounds) -> Result<Vec<Tick>> {
        let cutoff = self.cutoff;
        let mut ticks = Vec::new();
        self.scan(
            stream,
            "5m",
            bounds.start_ms * 1000,
            bounds.end_ms * 1000 - 1,
            |bar| {
                if bar.timing.start_at < bounds.end_ms * 1000
                    && bar.five_ready(cutoff)
                    && bar.regular(false)? == Some(bounds)
                {
                    ticks.push(bar.tick(
                        bar.timing.start_at / 1000,
                        Label::FiveMinuteStart,
                        cutoff,
                    ));
                }
                Ok(true)
            },
        )?;
        ticks.reverse();
        Ok(ticks)
    }

    fn equity_week(&mut self, stream: &Stream, start: i64) -> Result<Vec<Tick>> {
        let mut points = BTreeMap::<i64, Tick>::new();
        let cutoff = self.cutoff;
        let today = self.today;
        let mut tail = None;
        for span in ["1h", "5m"] {
            let hour = span == "1h";
            self.scan(stream, span, start, cutoff, |bar| {
                let t = &bar.timing;
                if !t.known(cutoff) {
                    return Ok(true);
                }
                let Some(bounds) = bar.regular(hour)? else {
                    return Ok(true);
                };
                // Prefer the higher-confidence actual open, then hourly.
                if t.start_at == bounds.start_ms * 1000
                    && bar.open.is_some()
                    && points
                        .get(&bounds.start_ms)
                        .is_none_or(|v| v.quality < bar.quality)
                {
                    points.insert(
                        bounds.start_ms,
                        bar.tick(bounds.start_ms, Label::SessionOpen, cutoff),
                    );
                }
                if hour && t.end_at <= cutoff {
                    points.insert(
                        t.end_at / 1000,
                        bar.tick(t.end_at / 1000, Label::HourEnd, cutoff),
                    );
                } else if !hour
                    && tail.is_none()
                    && bar.five_ready(cutoff)
                    && instant(t.start_at)?.with_timezone(&New_York).date_naive() == today
                {
                    let at = t.end_at.min(cutoff) / 1000;
                    if at > t.start_at / 1000 {
                        tail = Some(bar.tick(at, Label::Tail, cutoff));
                    }
                }
                Ok(true)
            })?;
        }
        if let Some(tick) = tail {
            if points.keys().next_back().is_none_or(|&at| at < tick.at_ms) {
                points.insert(tick.at_ms, tick);
            }
        }
        Ok(points.into_values().collect())
    }

    fn crypto(&mut self, stream: &Stream, horizon: Horizon) -> Result<(Vec<Tick>, Option<Tick>)> {
        let cutoff = self.cutoff;
        let week = horizon == Horizon::Week;
        let mut ticks = Vec::new();
        let (span, from) = if week {
            ("1h", cutoff - (7 * DAY + HOUR) * 1000)
        } else {
            ("5m", cutoff - DAY * 1000)
        };
        self.scan(stream, span, from, cutoff, |bar| {
            let t = &bar.timing;
            if week {
                if t.received(cutoff) && t.end_at >= cutoff - 7 * DAY * 1000 {
                    ticks.push(bar.tick(t.end_at / 1000, Label::HourEnd, cutoff));
                }
            } else if bar.five_ready(cutoff) {
                ticks.push(bar.tick(t.start_at / 1000, Label::FiveMinuteStart, cutoff));
            }
            Ok(true)
        })?;
        ticks.reverse();
        let mut live = None;
        // React appends a current mark. Only allow a recent real update,
        // never a daily mark or a fallback, and keep it out of hourly data.
        if week && ticks.last().is_some_and(|t| t.at_ms < cutoff / 1000) {
            self.scan(stream, "5m", cutoff - 2 * FIVE * 1000, cutoff, |bar| {
                if !bar.five_ready(cutoff) {
                    return Ok(true);
                }
                if bar.timing.end_at > cutoff - FIVE * 1000 && bar.close.is_some() {
                    live = Some(bar.tick(cutoff / 1000, Label::Live, cutoff));
                }
                Ok(false)
            })?;
        }
        Ok((ticks, live))
    }
}

pub(super) fn select(
    db: &Connection,
    now: DateTime<Utc>,
    market: Market,
    horizon: Horizon,
    ids: impl Iterator<Item = Id<Instrument>>,
) -> Result<Window> {
    let today = now.with_timezone(&New_York).date_naive();
    let mut reader = Reader {
        stmt: db.prepare_cached(BARS)?,
        cutoff: now.timestamp_micros(),
        today,
    };
    let mut seen = HashSet::new();
    let mut streams = Vec::new();
    let end_ms = now.timestamp_millis();
    let mut bounds = match (market, horizon) {
        (Market::Equity, Horizon::Day) => None,
        (Market::Equity, Horizon::Week) => Some(Bounds {
            start_ms: bell(today - chrono::Days::new(6), 9, 30).context("session start")?,
            end_ms,
        }),
        (Market::Crypto, h) => Some(Bounds {
            start_ms: end_ms - if h == Horizon::Day { DAY } else { 7 * DAY },
            end_ms,
        }),
    };
    for id in ids.filter(|&id| seen.insert(id)) {
        let facts = active(db, id)?;
        ensure!(facts.crypto == (market == Market::Crypto), "wrong market");
        let mut stream = Stream {
            instrument: id,
            provider: facts.provider,
            basis: facts.basis,
            currency: facts.currency,
            symbol: facts.symbol,
            ticks: Vec::new(),
            live: None,
        };
        match (market, horizon) {
            (Market::Equity, Horizon::Day) => reader.discover(&stream, &mut bounds)?,
            (Market::Equity, Horizon::Week) => {
                stream.ticks =
                    reader.equity_week(&stream, bounds.context("week")?.start_ms * 1000)?
            }
            (Market::Crypto, h) => (stream.ticks, stream.live) = reader.crypto(&stream, h)?,
        }
        streams.push(stream);
    }
    let equity_day = market == Market::Equity && horizon == Horizon::Day;
    if let Some(session) = bounds.filter(|_| equity_day) {
        for s in &mut streams {
            s.ticks = reader.equity_day(s, session)?;
        }
    }
    let stale_session = equity_day
        && session(today).is_some_and(|b| {
            end_ms >= b.start_ms && end_ms < b.end_ms && bounds.is_some_and(|old| old != b)
        });
    Ok(Window {
        market,
        horizon,
        bounds,
        streams,
        stale_session,
    })
}
