use super::*;
use chrono::{DateTime, Datelike, NaiveDate, Utc};
use rusqlite::types::{Assign, FromSql, FromSqlError, FromSqlResult, ToSql, ValueRef};
use std::{collections::HashSet, marker::PhantomData};
use uuid::{Builder, Uuid};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Id<T>(pub(super) Uuid, PhantomData<T>);
macro_rules! tags {($($t:ident),*)=>{$(#[derive(Clone,Copy,Debug,PartialEq,Eq,Hash)] pub enum $t{})*};}
tags!(
    Lineage, Epoch, Account, Holding, Posting, Goal, Task, Token, Event, Graph, Settings,
    Instrument, Alert, Intent, Pair
);
impl<T> std::fmt::Display for Id<T> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        self.0.fmt(f)
    }
}
impl<T> serde::Serialize for Id<T> {
    fn serialize<S: serde::Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        s.collect_str(self)
    }
}
impl<T> Id<T> {
    pub(super) fn new(ms: i64) -> Result<Self> {
        ensure!((0..1 << 48).contains(&ms), "UUID timestamp");
        let mut bytes = [0; 10];
        getrandom::fill(&mut bytes).map_err(|_| anyhow::anyhow!("entropy"))?;
        Ok(Self(
            Builder::from_unix_timestamp_millis(ms as u64, &bytes).into_uuid(),
            PhantomData,
        ))
    }
    pub fn parse(s: &str) -> Result<Self> {
        let id = Uuid::parse_str(s)?;
        ensure!(id.to_string() == s, "canonical UUID");
        Ok(Self(id, PhantomData))
    }
    #[cfg(test)]
    pub fn legacy(s: &str) -> Result<Self> {
        ensure!(
            s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit()),
            "legacy ID"
        );
        Ok(Self(Uuid::parse_str(s)?, PhantomData))
    }
    pub(super) fn allocate(
        ids: &mut HashSet<Uuid>,
        mut next: impl FnMut() -> Result<Self>,
    ) -> Result<Self> {
        for _ in 0..16 {
            let id = next()?;
            if ids.insert(id.0) {
                return Ok(id);
            }
        }
        anyhow::bail!("identity collision")
    }
}
impl<T> FromSql for Id<T> {
    fn column_result(v: ValueRef<'_>) -> FromSqlResult<Self> {
        let b = v.as_blob()?;
        Ok(Self(
            Uuid::from_slice(b).map_err(|_| FromSqlError::InvalidBlobSize {
                expected_size: 16,
                blob_size: b.len(),
            })?,
            PhantomData,
        ))
    }
}
impl<T> ToSql for Id<T> {
    fn to_sql(&self, a: Assign<'_>) -> rusqlite::Result<()> {
        self.0.as_bytes().to_sql(a)
    }
}

pub(super) fn currency(s: &str) -> Result<()> {
    ensure!(
        include_str!("currencies.txt")
            .split_ascii_whitespace()
            .any(|x| x == s),
        "unsupported currency"
    );
    Ok(())
}
pub(super) fn day(s: &str) -> Result<NaiveDate> {
    // Chrono accepts flexible widths. Check the wire shape without formatting
    // a second date string for every stored observation.
    ensure!(
        s.len() == 10
            && s.bytes().enumerate().all(|(i, b)| match i {
                4 | 7 => b == b'-',
                _ => b.is_ascii_digit(),
            }),
        "day"
    );
    let d = s.parse::<NaiveDate>()?;
    ensure!(d.year() > 0, "day");
    Ok(d)
}
pub(super) fn instant(us: i64) -> Result<DateTime<Utc>> {
    let d = DateTime::from_timestamp_micros(us).context("instant")?;
    ensure!((1..=9999).contains(&d.year()), "instant range");
    Ok(d)
}
pub(super) fn bit(n: i64) -> Result<bool> {
    ensure!(matches!(n, 0 | 1), "flag");
    Ok(n == 1)
}
pub(super) fn advance(n: i64) -> Result<i64> {
    ensure!(n >= 0, "counter");
    n.checked_add(1).context("counter exhausted")
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Decimal(pub(super) String);
impl serde::Serialize for Decimal {
    fn serialize<S: serde::Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        s.serialize_str(&self.0)
    }
}
impl Decimal {
    pub fn as_str(&self) -> &str {
        &self.0
    }
    pub fn parse(s: &str) -> Result<Self> {
        ensure!((1..=256).contains(&s.len()), "length");
        let (m, e) = match s.split_once(['e', 'E']) {
            Some((m, e)) => (m, e.parse::<i32>()?),
            None => (s, 0),
        };
        ensure!((-320..=320).contains(&e), "exponent");
        let (w, f) = match m.split_once('.') {
            Some((w, f)) => {
                ensure!(!f.is_empty(), "fraction");
                (w, f)
            }
            None => (m, ""),
        };
        ensure!(
            !w.is_empty() && w.bytes().chain(f.bytes()).all(|b| b.is_ascii_digit()),
            "unsigned decimal"
        );
        let all = format!("{w}{f}");
        let tail = all.trim_start_matches('0');
        if tail.is_empty() {
            return Ok(Self("0".into()));
        }
        let sig = tail.trim_end_matches('0');
        let point = w.len() as i32 + e - (all.len() - tail.len()) as i32;
        ensure!(
            sig.len() <= 64 && point <= 64 && sig.len() as i32 - point <= 64,
            "precision"
        );
        Ok(Self(if point <= 0 {
            format!("0.{}{sig}", "0".repeat((-point) as usize))
        } else if point as usize >= sig.len() {
            format!("{sig}{}", "0".repeat(point as usize - sig.len()))
        } else {
            let (a, b) = sig.split_at(point as usize);
            format!("{a}.{b}")
        }))
    }
    pub fn stored(s: &str) -> Result<Self> {
        let d = Self::parse(s)?;
        ensure!(d.0 == s, "canonical decimal");
        Ok(d)
    }
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Minor(pub(super) i64);
impl serde::Serialize for Minor {
    fn serialize<S: serde::Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        s.collect_str(&self.0)
    }
}
impl Minor {
    pub fn hundredths(&self) -> i64 {
        self.0
    }
    pub fn wire(s: &str, signed: bool) -> Result<Self> {
        ensure!(s.len() <= 20, "length");
        let i = s.parse::<i64>()?;
        ensure!((signed || i >= 0) && s == i.to_string(), "money");
        Ok(Self(i))
    }
    pub fn major(s: &str) -> Result<Self> {
        ensure!(s.len() <= 256, "money length");
        let unsigned = s.strip_prefix('-').unwrap_or(s);
        let Decimal(d) = Decimal::parse(unsigned)?;
        let (w, f) = d.split_once('.').unwrap_or((&d, ""));
        ensure!(f.len() <= 2, "subcent");
        let n = format!("{w}{f:0<2}").parse::<i128>()?;
        Ok(Self(i64::try_from(if s == unsigned { n } else { -n })?))
    }
}
#[test]
fn boundaries() -> Result<()> {
    assert_eq!(
        include_str!("currencies.txt")
            .split_whitespace()
            .collect::<HashSet<_>>()
            .len(),
        148
    );
    currency("JPY")?;
    assert!(currency("KWD").is_err());
    assert_eq!(Minor::major("125.50")?.0, 12550);
    assert_eq!(Minor::major("-92233720368547758.08")?.0, i64::MIN);
    assert_eq!(Minor::major("92233720368547758.07")?.0, i64::MAX);
    assert_eq!(Minor::major("-0E-12")?.0, 0);
    for bad in [
        "92233720368547758.08",
        "-92233720368547758.09",
        "0.001",
        "1e-3",
        "+1",
    ] {
        assert!(Minor::major(bad).is_err())
    }
    for bad in ["01", "-0", "+1", " 1", "1.0"] {
        assert!(Minor::wire(bad, true).is_err())
    }
    assert_eq!(Decimal::parse("000.01200E+2")?.0, "1.2");
    for bad in [
        "",
        "0.",
        "1..0",
        ".2",
        "-1",
        "1e",
        "1e-65",
        "1e64",
        "0e999999999999",
        "NaN",
        &"7".repeat(65),
        &"0".repeat(257),
    ] {
        assert!(Decimal::parse(bad).is_err())
    }
    for bad in ["01", "0.0", "0e0", "1.20"] {
        assert!(Decimal::stored(bad).is_err())
    }
    for s in ["1e-64", "1e63", &"9".repeat(64)] {
        Decimal::stored(&Decimal::parse(s)?.0)?;
    }
    day("2024-02-29")?;
    for malformed in [
        "2024-2-029",
        " 024-02-29",
        "2024/02/29",
        "2024-02-29 ",
        "+024-02-29",
        "２０２４-02-29",
    ] {
        assert!(day(malformed).is_err());
    }
    assert!(day("0000-01-01").is_err() && day("2025-02-29").is_err());
    assert!(
        instant(i64::MAX).is_err()
            && advance(i64::MAX).is_err()
            && advance(-1).is_err()
            && bit(2).is_err()
    );
    Ok(())
}
#[test]
fn identities() -> Result<()> {
    let mut ids = HashSet::new();
    for ms in (0..2048).map(|_| 42).chain([41]) {
        let id = Id::<Account>::new(ms)?;
        assert_eq!(id.0.get_version_num(), 7);
        assert!(ids.insert(id.0));
    }
    let id = Id::<Account>::legacy("00112233445566778899AABBCCDDEEFF")?;
    let s = "00112233-4455-6677-8899-aabbccddeeff";
    assert_eq!(id, Id::parse(s)?);
    assert!(Id::<Account>::parse(&s.to_uppercase()).is_err());
    assert_eq!(id.0.as_bytes(), &std::array::from_fn(|i| (i * 17) as u8));
    for v in [
        ValueRef::Null,
        ValueRef::Text(s.as_bytes()),
        ValueRef::Blob(&[0; 15]),
        ValueRef::Blob(&[0; 17]),
    ] {
        assert!(Id::<Account>::column_result(v).is_err())
    }
    ids.insert(id.0);
    let mut n = 0;
    let new = Id::allocate(&mut ids, || {
        n += 1;
        if n == 1 {
            Ok(id)
        } else {
            Id::new(5)
        }
    })?;
    assert_ne!(new, id);
    assert_eq!(n, 2);
    Ok(())
}
