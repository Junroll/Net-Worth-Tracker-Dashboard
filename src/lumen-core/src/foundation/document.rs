use super::{codec::*, *};
use serde_json::Value;
use std::collections::HashSet;

fn unique_keys(c: &Connection, s: &str) -> Result<()> {
    let unique=c.prepare_cached("SELECT NOT EXISTS(SELECT 1 FROM json_tree(?) WHERE key IS NOT NULL GROUP BY parent,key HAVING count(*)>1)")?.query_one([s],|r|r.get::<_,bool>(0))?;
    ensure!(unique, "duplicate JSON key");
    Ok(())
}
pub(super) fn decode(c: &Connection, s: &str) -> Result<Value> {
    unique_keys(c, s)?;
    Ok(serde_json::from_str(s)?)
}
pub(super) fn receipt(c: &Connection, raw: &str) -> Result<Value> {
    ensure!(raw.len() <= 512, "acknowledgement");
    let value: Value = serde_json::from_str(raw)?;
    // A serialized Value contains each key once. Exact byte equality proves
    // no key was collapsed. Other spellings still require the full check.
    if serde_json::to_string(&value)? != raw {
        unique_keys(c, raw)?;
    }
    Ok(value)
}
pub(super) fn keys(v: &Value, allowed: &str) -> Result<()> {
    for k in v.as_object().context("object")?.keys() {
        ensure!(
            allowed.split_whitespace().any(|x| x == k),
            "unknown member {k}"
        );
    }
    Ok(())
}
pub(super) fn list(v: &Value) -> Result<&[Value]> {
    Ok(v.as_array().context("array")?)
}
pub(super) fn text(v: &Value) -> Result<&str> {
    v.as_str().context("string")
}
pub(super) fn flag(v: &Value) -> Result<bool> {
    v.as_bool().context("boolean")
}
pub(super) fn money(v: &Value) -> Result<i64> {
    Ok(Minor::wire(text(v)?, false)?.0)
}
fn record<'a>(v: &'a Value, ids: &mut HashSet<&'a str>) -> Result<()> {
    let id = text(&v["id"])?;
    ensure!(
        (1..=100).contains(&id.chars().count())
            && ids.insert(id)
            && text(&v["name"])?.chars().count() <= 100,
        "scoped ID"
    );
    Ok(())
}
#[derive(Debug, PartialEq)]
enum Rule {
    Fixed(i64),
    Percent(Decimal),
}
fn rule(v: &Value) -> Result<Rule> {
    Ok(if flag(&v["percent"])? {
        Rule::Percent(Decimal::stored(text(&v["value"])?)?)
    } else {
        Rule::Fixed(money(&v["value"])?)
    })
}
fn plan(v: &Value, tokens: &mut HashSet<Id<Token>>) -> Result<()> {
    keys(v, "currency track rows income")?;
    currency(text(&v["currency"])?)?;
    flag(&v["track"])?;
    let mut ids = HashSet::new();
    for row in list(&v["rows"])? {
        keys(row, "id name percent value spent")?;
        record(row, &mut ids)?;
        rule(row)?;
        money(&row["spent"])?;
    }
    let mut seen = HashSet::new();
    for row in list(&v["income"])? {
        keys(row, "id name plan received orbit")?;
        record(row, &mut ids)?;
        money(&row["plan"])?;
        money(&row["received"])?;
        if !row["orbit"].is_null() {
            let token = Id::parse(text(&row["orbit"])?)?;
            ensure!(seen.insert(token), "duplicate schedule");
            tokens.insert(token);
        }
    }
    Ok(())
}
pub(super) fn book(v: &Value, tokens: &mut HashSet<Id<Token>>) -> Result<()> {
    keys(v, "months templates")?;
    for (month, p) in v["months"].as_object().context("months")? {
        day(&format!("{month}-01"))?;
        ensure!(
            ("1900-01"..="2100-12").contains(&month.as_str()),
            "budget month"
        );
        plan(p, tokens)?;
    }
    let mut ids = HashSet::new();
    for t in list(&v["templates"])? {
        keys(t, "id name budget")?;
        record(t, &mut ids)?;
        plan(&t["budget"], tokens)?;
    }
    Ok(())
}
#[test]
fn tagged_and_nullable() -> Result<()> {
    let c = memory()?;
    let doc = r#"{"months":{"2026-12":{"currency":"USD","track":true,"rows":[{"id":"a","name":"Books","percent":false,"value":"2500","spent":"675"},{"id":"b","name":"Travel","percent":true,"value":"25","spent":"300"}],"income":[{"id":"c","name":"Work","plan":"20000","received":"17500","orbit":null}]}},"templates":[]}"#;
    let v = decode(&c, doc)?;
    book(&v, &mut HashSet::new())?;
    let m = &v["months"]["2026-12"];
    assert_eq!(rule(&m["rows"][0])?, Rule::Fixed(2500));
    assert_eq!(rule(&m["rows"][1])?, Rule::Percent(Decimal("25".into())));
    assert!(m["income"][0].get("orbit").unwrap().is_null());
    assert!(m["rows"][0].get("orbit").is_none());
    assert_eq!(decode(&c, &v.to_string())?, v);
    for (a, b) in [
        ("false", "0"),
        ("2500", "25.00"),
        ("USD", "KWD"),
        ("2026-12", "2101-01"),
        ("null", "1"),
        ("true", "\"true\""),
        ("true", "true,\"track\":false"),
        ("\"b\"", "\"a\""),
        ("spent", "unknown"),
    ] {
        assert!(decode(&c, &doc.replace(a, b))
            .and_then(|v| book(&v, &mut HashSet::new()))
            .is_err());
    }
    assert!(decode(&c, r#"{"x":[{"a":0,"\u0061":1}]}"#).is_err());
    Ok(())
}
