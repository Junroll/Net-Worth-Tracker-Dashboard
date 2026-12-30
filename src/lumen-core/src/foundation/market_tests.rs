use super::{constraints::populated, validate::structural, *};
use rusqlite::params;

const MINUTE: i64 = 60_000_000;
fn us_period(c: &Connection, timestamp: &str, minutes: i64) -> Result<()> {
    let time = chrono::DateTime::parse_from_rfc3339(timestamp)?.timestamp_micros();
    let mask = "I".repeat((minutes / 5) as usize);
    assert_eq!(c.execute("UPDATE bar SET slot=?1,start_at=?1,end_at=?2,day=?3,feed='iex',coverage=json_object('slots',?4)",params![time,time+minutes*MINUTE,&timestamp[..10],mask])?,1);
    Ok(())
}

#[test]
fn session_shape() -> Result<()> {
    let c = populated()?;
    for (at, minutes) in [
        ("2026-01-05T14:30:00Z", 60),
        ("2026-07-06T13:30:00Z", 60),
        ("2026-07-06T19:30:00Z", 30),
        ("2026-01-05T20:30:00Z", 30),
        ("2025-07-03T16:30:00Z", 30),
        ("2025-11-28T17:30:00Z", 30),
    ] {
        us_period(&c, at, minutes)?;
        structural(&c)?;
    }
    for (at, minutes) in [
        ("2026-01-05T13:30:00Z", 60),
        ("2026-07-06T14:00:00Z", 60),
        ("2026-01-05T14:35:00Z", 60),
        ("2026-01-05T14:30:00Z", 30),
        ("2026-07-06T19:30:00Z", 60),
        ("2025-11-28T17:30:00Z", 25),
    ] {
        us_period(&c, at, minutes)?;
        assert_eq!(structural(&c).unwrap_err().to_string(), "US rollup bounds");
    }
    // A non-US venue has its own session anchor.
    c.execute(
        "UPDATE instrument SET venue='XLON',zone='Europe/London',provider='yahoo'",
        [],
    )?;
    us_period(&c, "2026-01-05T08:00:00Z", 60)?;
    c.execute("UPDATE bar SET provider='yahoo',feed='yahoo',coverage=json_object('slots','YYYYYYYYYYYY'),status='confirmed'",[])?;
    structural(&c)?;
    c.execute(
        "UPDATE bar SET slot=slot+60000000,start_at=start_at+60000000,end_at=end_at+60000000",
        [],
    )?;
    assert_eq!(structural(&c).unwrap_err().to_string(), "five-minute grid");
    Ok(())
}

#[test]
fn crypto_grid() -> Result<()> {
    let c = populated()?;
    c.execute_batch("UPDATE instrument SET kind='CRYPTO',venue='COINBASE',zone='UTC',provider='coinbase';
        UPDATE holding SET category='CRYPTO' WHERE category='EQUITY';
        UPDATE account SET account_type='Crypto' WHERE portfolio;
        UPDATE bar SET slot=start_at-1800000000,start_at=start_at-1800000000,end_at=end_at-1800000000,
          provider='coinbase',feed='coinbase',coverage=json_object('slots','CCCCCCCCCCCC'),status='confirmed'")?;
    structural(&c)?;
    c.execute(
        "UPDATE bar SET slot=slot+300000000,start_at=start_at+300000000,end_at=end_at+300000000",
        [],
    )?;
    assert_eq!(structural(&c).unwrap_err().to_string(), "UTC alignment");
    Ok(())
}

#[test]
fn provider_and_legacy_intervals() -> Result<()> {
    let c = populated()?;
    c.execute_batch("UPDATE bar SET origin='direct',source_at=start_at,source_span='1h',coverage=NULL,feed='iex';
        UPDATE bar SET span='1d',source_span='1d',slot=unixepoch(day)*1000000,end_at=start_at+23400000000;")?;
    structural(&c)?;
    c.execute("UPDATE bar SET slot=start_at", [])?;
    assert_eq!(structural(&c).unwrap_err().to_string(), "slot");
    c.execute(
        "UPDATE bar SET span='5m',source_span='5m',end_at=start_at+300000000",
        [],
    )?;
    structural(&c)?;
    c.execute(
        "UPDATE bar SET slot=slot+1,start_at=start_at+1,end_at=end_at+1",
        [],
    )?;
    assert_eq!(structural(&c).unwrap_err().to_string(), "five-minute grid");
    c.execute("UPDATE bar SET origin='legacy',feed='unknown',status='legacy',source_span=NULL,span='1m',end_at=start_at+60000000",[])?;
    structural(&c)?;
    Ok(())
}

#[test]
fn coverage_deadlines() -> Result<()> {
    let c = populated()?;
    for (slots, feed, status, delay) in [
        ("SSSSSSSSSSSS", "sip", "confirmed", 15),
        ("ISSSSSSSSSSS", "mixed", "provisional", 15),
        ("SSSSSSSSSSSI", "mixed", "provisional", 10),
        ("SSSSSSSSSSII", "mixed", "provisional", 5),
        ("ISSSSSSSSIII", "mixed", "provisional", 0),
        ("SIIIIIIIIIII", "mixed", "provisional", 0),
        ("IIIIIIIIIIII", "iex", "provisional", 0),
    ] {
        assert_eq!(
            c.execute(
                "UPDATE bar SET coverage=json_object('slots',?),feed=?,status=?,observed_at=NULL",
                params![slots, feed, status]
            )?,
            1
        );
        structural(&c)?;
        for delta in [-1, 0, 1] {
            c.execute(
                "UPDATE bar SET observed_at=end_at+?",
                [delay * MINUTE + delta],
            )?;
            if delta < 0 {
                assert_eq!(
                    structural(&c).unwrap_err().to_string(),
                    "early derived observation",
                    "{slots}"
                );
            } else {
                structural(&c)?;
            }
        }
    }
    Ok(())
}

#[test]
fn displaced_boundaries() -> Result<()> {
    let c = populated()?;
    c.execute_batch("UPDATE bar SET changes=1,prior=json_object(
      'day',day,'start_at',CAST(start_at AS TEXT),'end_at',CAST(end_at AS TEXT),
      'feed','sip','origin','derived','status','confirmed','source_span','5m',
      'source_at',NULL,'source_rev',NULL,'observed_at',CAST(end_at+900000000 AS TEXT),
      'open',open,'close',close,'reason','invalidated','coverage',json_object('slots','SSSSSSSSSSSS')),
      feed='sip',coverage=json_object('slots','S???????????'),status='gap',
      observed_at=start_at-1,open=NULL,close=NULL")?;
    structural(&c)?;
    c.execute(
        "UPDATE bar SET prior=json_set(prior,'$.observed_at',CAST(end_at+899999999 AS TEXT))",
        [],
    )?;
    assert_eq!(
        structural(&c).unwrap_err().to_string(),
        "early derived observation"
    );
    c.execute("UPDATE bar SET prior=json_set(prior,'$.observed_at',NULL,'$.end_at',CAST(end_at-1 AS TEXT))",[])?;
    assert_eq!(structural(&c).unwrap_err().to_string(), "five-minute grid");
    Ok(())
}
