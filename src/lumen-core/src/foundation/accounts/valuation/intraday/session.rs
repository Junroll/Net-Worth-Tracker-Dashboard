//! Recurring scheduled closures and half days from markets.tsx equityOpen.
//! Actual observations still determine which session exists.
use super::*;
use chrono::{Datelike, Weekday::*};

fn good_friday(d: NaiveDate) -> bool {
    // Gregorian Easter, Meeus/Jones/Butcher, as in the dashboard.
    let year = d.year();
    let (a, b, c) = (year % 19, year / 100, year % 100);
    let h = (19 * a + b - b / 4 - (b - (b + 8) / 25 + 1) / 3 + 15) % 30;
    let l = (32 + 2 * (b % 4) + 2 * (c / 4) - h - c % 4) % 7;
    let easter = h + l - 7 * ((a + 11 * h + 22 * l) / 451) + 114;
    NaiveDate::from_ymd_opt(year, (easter / 31) as u32, (easter % 31 + 1) as u32)
        == d.checked_add_days(chrono::Days::new(2))
}

pub(super) fn session(d: NaiveDate) -> Option<Bounds> {
    let (m, n, w) = (d.month(), d.day(), d.weekday());
    let observed = |k| n == k || (w == Fri && n + 1 == k) || (w == Mon && n == k + 1);
    let third = w == Mon && (15..=21).contains(&n);
    let closed = match m {
        1 => n == 1 || (w == Mon && n == 2) || third,
        2 => third,
        3 | 4 => w == Fri && good_friday(d),
        5 => w == Mon && n >= 25,
        6 => observed(19),
        7 => observed(4),
        9 => w == Mon && n <= 7,
        11 => w == Thu && (22..=28).contains(&n),
        12 => observed(25),
        _ => false,
    };
    if matches!(w, Sat | Sun) || closed {
        return None;
    }
    let half =
        matches!((m, n), (7, 3) | (12, 24)) || (m == 11 && w == Fri && (23..=29).contains(&n));
    Some(Bounds {
        start_ms: bell(d, 9, 30)?,
        end_ms: bell(d, if half { 13 } else { 16 }, 0)?,
    })
}

pub(super) fn bell(day: NaiveDate, hour: u32, minute: u32) -> Option<i64> {
    Some(
        day.and_hms_opt(hour, minute, 0)?
            .and_local_timezone(New_York)
            .single()?
            .timestamp_millis(),
    )
}
