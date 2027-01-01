use super::*;
use history::AccountState;
use std::collections::HashMap;

#[derive(Debug, PartialEq)]
pub struct Sample {
    pub at_ms: i64,
    /// New York date for both markets, including UTC-aligned crypto slots.
    pub day: NaiveDate,
    /// Absent if even one required position is unavailable.
    pub value: Option<Number>,
    pub missing: Vec<Id<Instrument>>,
    pub carried: Vec<Id<Instrument>>,
    pub provisional: bool,
    pub live: bool,
}

#[derive(Debug, PartialEq)]
pub enum Unavailable {
    NoSession,
    StaleSession,
    NoActiveAccount,
    MixedCurrencies,
    NoHoldings,
    MissingEvidence,
    InsufficientPoints,
}

#[derive(Debug, PartialEq)]
pub struct Chart {
    pub window: Window,
    pub currency: Option<String>,
    /// Includes diagnostic missing samples. Plot only when unavailable is None.
    pub samples: Vec<Sample>,
    pub unavailable: Option<Unavailable>,
}

#[derive(Default)]
struct Basket {
    cash: Number,
    units: HashMap<Id<Instrument>, Option<Number>>,
}

impl Basket {
    fn on(states: &mut [AccountState<'_>], target: ChartTarget, day: NaiveDate) -> Result<Self> {
        let mut basket = Self::default();
        if let ChartTarget::Price(id) = target {
            basket.units.insert(id, Some(Number::from(1)));
            return Ok(basket);
        }
        let at = day.to_string();
        for state in states {
            let cash = state.basket(&at, |id, qty| {
                // The Investments view combines repeated holdings first.
                let n = basket.units.entry(id).or_insert(Some(Number::default()));
                *n = n.zip(qty.filter(|n| !n.is_negative())).map(|(a, b)| a + b);
            });
            basket.cash = amount(basket.cash + cash)?;
        }
        Ok(basket)
    }

    fn sample(
        &self,
        streams: &[Stream],
        last: &[Option<&Tick>],
        at_ms: i64,
        day: NaiveDate,
        live: bool,
    ) -> Result<Sample> {
        let mut sample = Sample {
            at_ms,
            day,
            value: Some(self.cash),
            missing: vec![],
            carried: vec![],
            provisional: false,
            live,
        };
        for (s, quote) in streams.iter().zip(last) {
            let Some(units) = self.units.get(&s.instrument) else {
                continue;
            };
            let evidence = quote.filter(|q| !live || q.at_ms == at_ms);
            let Some((n, price)) = units.zip(evidence.and_then(|q| q.price)) else {
                sample.missing.push(s.instrument);
                sample.value = None;
                continue;
            };
            let q = evidence.context("quote")?;
            if q.at_ms < at_ms {
                sample.carried.push(s.instrument);
            }
            sample.provisional |= q.quality == Quality::Provisional;
            sample.value = sum(sample.value, Some(amount(n * price)?))?;
        }
        Ok(sample)
    }
}

pub(super) fn project(
    window: Window,
    groups: &[&Group],
    target: ChartTarget,
    today: NaiveDate,
) -> Result<Chart> {
    let price = match target {
        ChartTarget::Price(id) => Some(id),
        _ => None,
    };
    let currency = if let Some(id) = price {
        window
            .streams
            .iter()
            .find(|s| s.instrument == id)
            .map(|s| s.currency.clone())
    } else {
        groups.first().map(|g| g.currency().to_owned())
    };
    let mut chart = Chart {
        window,
        currency,
        samples: vec![],
        unavailable: None,
    };
    let w = &chart.window;
    let day_view = w.horizon == Horizon::Day;
    let fail = if chart.currency.is_none() {
        Some(Unavailable::NoActiveAccount)
    } else if groups
        .iter()
        .any(|g| Some(g.currency()) != chart.currency.as_deref())
    {
        chart.currency = None;
        Some(Unavailable::MixedCurrencies)
    } else if w.bounds.is_none() {
        Some(Unavailable::NoSession)
    } else if w.stale_session && matches!(target, ChartTarget::Aggregate(_)) {
        Some(Unavailable::StaleSession)
    } else {
        None
    };
    if fail.is_some() {
        chart.unavailable = fail;
        return Ok(chart);
    }

    let end = today.to_string();
    let mut states = groups
        .iter()
        .map(|a| AccountState::movements(a, &end, day_view))
        .collect::<Result<Vec<_>>>()?;
    let mut basket = Basket::default();
    if day_view {
        basket = Basket::on(&mut states, target, today)?;
        if basket.units.is_empty() {
            chart.unavailable = Some(Unavailable::NoHoldings);
            return Ok(chart);
        }
    }

    let mut events = BTreeMap::<i64, Vec<(usize, &Tick)>>::new();
    for (i, s) in w.streams.iter().enumerate() {
        if price.is_some_and(|id| s.instrument != id)
            || (day_view && !basket.units.contains_key(&s.instrument))
        {
            continue;
        }
        for t in s.ticks.iter().chain(&s.live) {
            events.entry(t.at_ms).or_default().push((i, t));
        }
    }
    let mut last = vec![None; w.streams.len()];
    let mut previous = None;
    for (at_ms, changes) in events {
        let day = DateTime::from_timestamp_millis(at_ms)
            .context("sample time")?
            .with_timezone(&New_York)
            .date_naive();
        if previous != Some(day) {
            if w.market == Market::Equity {
                last.fill(None);
            }
            if !day_view {
                basket = Basket::on(&mut states, target, day.min(today))?;
            }
            previous = Some(day);
        }
        let mut relevant = false;
        let mut live = false;
        for (index, tick) in changes {
            // Retain earlier evidence for carry, even before a crypto purchase.
            // Only the dated basket can supply a sample time or live mark.
            last[index] = Some(tick);
            if basket.units.contains_key(&w.streams[index].instrument) {
                relevant = true;
                live |= tick.label == Label::Live;
            }
        }
        if !relevant {
            continue;
        }
        chart
            .samples
            .push(basket.sample(&w.streams, &last, at_ms, day, live)?);
    }
    let available = chart.samples.iter().filter(|s| s.value.is_some()).count();
    if available < 2 {
        chart.unavailable = Some(if available == 0 {
            Unavailable::MissingEvidence
        } else {
            Unavailable::InsufficientPoints
        });
    }
    Ok(chart)
}
