//! Offline chart inputs for the dashboard's investment views.
use super::*;
use chrono::{DateTime, Utc};
use chrono_tz::America::New_York;
mod basket;
mod session;
mod window;
pub use basket::{Chart, Sample, Unavailable};
pub use window::*;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Horizon {
    Day,
    Week,
}

#[derive(Clone, Copy, Debug)]
pub enum ChartTarget {
    Price(Id<Instrument>),
    Account(Id<Account>),
    Aggregate(Market),
}

impl Group {
    fn chart_market(&self) -> Option<Market> {
        if let Some(h) = self.members.iter().find(|h| h.instrument.is_some()) {
            return Some(if h.category == "CRYPTO" {
                Market::Crypto
            } else {
                Market::Equity
            });
        }
        self.portfolio.then_some(if self.account_type == "Crypto" {
            Market::Crypto
        } else {
            Market::Equity
        })
    }

    fn live_on(&self, date: &str) -> bool {
        self.started(date) && self.meta["closed"].as_str().is_none_or(|d| d > date)
    }
}

impl Local {
    /// Raw windows are scoped to the requested instruments. Empty streams
    /// remain visible even if a different symbol established the session.
    pub fn quote_window(
        &mut self,
        clock: &impl Clock,
        market: Market,
        horizon: Horizon,
        ids: &[Id<Instrument>],
    ) -> Result<Window> {
        self.read_book(clock, validate::Rates::CheckAtLookup, |db, _, _, now| {
            window::select(db, now, market, horizon, ids.iter().copied())
        })
    }

    /// Dashboard snapshot windows cover every recorded symbol of the kind.
    /// Only active investment accounts enter the aggregate, including those
    /// excluded from net worth. A price target always means one unit.
    pub fn investment_chart(
        &mut self,
        clock: &impl Clock,
        horizon: Horizon,
        target: ChartTarget,
    ) -> Result<Chart> {
        self.read_book(
            clock,
            validate::Rates::CheckAtLookup,
            |db, book, today, now| {
                let market = match target {
                    ChartTarget::Price(id) => book
                        .groups
                        .iter()
                        .find(|a| a.members.iter().any(|h| h.instrument == Some(id)))
                        .and_then(Group::chart_market)
                        .context("unknown investment")?,
                    ChartTarget::Account(id) => book
                        .detail(id)?
                        .chart_market()
                        .context("not an investment")?,
                    ChartTarget::Aggregate(m) => m,
                };
                let groups = book
                    .groups
                    .iter()
                    .filter(|a| a.chart_market() == Some(market));
                let ids = groups
                    .clone()
                    .flat_map(|a| a.members.iter().filter_map(|h| h.instrument));
                let window = window::select(db, now, market, horizon, ids)?;
                let at = today.to_string();
                let selected = groups
                    .filter(|a| {
                        a.live_on(&at)
                            && match target {
                                ChartTarget::Account(id) => id == a.id,
                                ChartTarget::Aggregate(_) => true,
                                ChartTarget::Price(_) => false,
                            }
                    })
                    .collect::<Vec<_>>();
                basket::project(window, &selected, target, today)
            },
        )
    }
}
