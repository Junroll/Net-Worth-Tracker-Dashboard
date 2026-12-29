//! Financial days come from New York. Stored transaction dates are already calendar days.
use chrono::{DateTime, NaiveDate, Utc};
use chrono_tz::America::New_York;
use std::time::SystemTime;

pub trait Clock {
    fn now(&self) -> DateTime<Utc>;

    fn today(&self) -> NaiveDate {
        self.now().with_timezone(&New_York).date_naive()
    }
}

pub struct SystemClock;

impl Clock for SystemClock {
    fn now(&self) -> DateTime<Utc> {
        SystemTime::now().into()
    }
}

pub struct FixedClock(pub DateTime<Utc>);

impl Clock for FixedClock {
    fn now(&self) -> DateTime<Utc> {
        self.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(instant: &str) -> FixedClock {
        FixedClock(instant.parse().unwrap())
    }

    #[test]
    fn reference_noon() {
        let clock = at("2026-01-31T17:00:00Z");
        assert_eq!(clock.today().to_string(), "2026-01-31");
        assert_eq!(
            clock.now().with_timezone(&New_York).to_string(),
            "2026-01-31 12:00:00 EST"
        );
    }

    #[test]
    fn utc_midnight_is_still_yesterday_in_new_york() {
        assert_eq!(at("2026-02-01T00:00:00Z").today().to_string(), "2026-01-31");
        assert_eq!(at("2026-02-01T05:00:00Z").today().to_string(), "2026-02-01");
        assert_eq!(at("2026-07-01T04:00:00Z").today().to_string(), "2026-07-01");
    }

    #[test]
    fn spring_gap_and_autumn_fold() {
        for (instant, wall) in [
            ("2026-03-08T06:59:59Z", "01:59:59 -0500"),
            ("2026-03-08T07:00:00Z", "03:00:00 -0400"),
            ("2026-11-01T05:59:59Z", "01:59:59 -0400"),
            ("2026-11-01T06:00:00Z", "01:00:00 -0500"),
        ] {
            let clock = at(instant);
            let local = clock.now().with_timezone(&New_York);
            assert_eq!(local.format("%T %z").to_string(), wall);
            assert_eq!(clock.today(), clock.now().date_naive());
        }
    }
}
