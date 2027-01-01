use super::*;

#[derive(Clone, Debug, Default, Serialize)]
pub struct Changes {
    pub name: Option<String>,
    pub names: Names,
    pub bank: Option<String>,
    pub label: Option<String>,
    pub include: Option<bool>,
    pub visible: Option<bool>,
    pub remind: Option<u16>,
    pub apy: Option<Rate>,
}
#[derive(Clone, Debug, Serialize)]
pub struct Rate {
    pub value: Decimal,
    pub effective: Option<String>,
}

pub(super) fn archive(w: &Write, a: &Group, closed: bool) -> Result<Value> {
    let mut meta = a.meta.clone();
    if closed {
        let active=w.db.query_one("SELECT EXISTS(SELECT 1 FROM task WHERE kind='income' AND account_id=? AND json_extract(details,'$.endedOn') IS NULL)",[a.id],|r|r.get::<_,bool>(0))?;
        ensure!(!active, "active income schedule");
        if meta["closed"].is_null() {
            meta["closed"] = json!(w.today);
        }
    } else {
        meta["closed"] = Value::Null;
    }
    let old = a.meta["closed"].as_str();
    let new = meta["closed"].as_str();
    if old != new {
        invalidation::changed(w.db, old, new)?;
    }
    update(w, a, &meta)
}

pub(super) fn edit(w: &Write, b: &Book, a: &Group, patch: &Changes) -> Result<Value> {
    let mut meta = a.meta.clone();
    if let Some(label) = &patch.label {
        meta["customLabel"] = json!(create::label(label, patch.names)?);
    }
    if let Some(v) = patch.visible {
        meta["visible"] = json!(v);
    }
    if let Some(v) = patch.include {
        if v != a.included() {
            invalidation::changed(w.db, Some(a.first_day()), None)?;
        }
        meta["include"] = json!(v);
    }
    if let Some(v) = patch.remind {
        ensure!(v <= 3650, "reminder");
        meta["remind"] = json!(v);
    }
    let name = patch
        .name
        .as_deref()
        .map(|s| create::name(b, Some(a.id), s, patch.names))
        .transpose()?;
    let bank = patch
        .bank
        .as_deref()
        .map(|s| create::bank(b, Some(a.id), s))
        .transpose()?;
    let mut rate = None;
    if let Some(change) = &patch.apy {
        ensure!(
            !a.portfolio && matches!(a.account_type.as_str(), "Checking" | "Savings"),
            "unsupported APY"
        );
        let h = &a.members[0];
        let old = h.attrs.as_ref().and_then(|v| v["apy"].as_str());
        if change.effective.is_some() || old != Some(change.value.as_str()) {
            let effective = change.effective.as_deref().unwrap_or(&w.today);
            day(effective)?;
            let start = meta["start"]
                .as_str()
                .or(h.opened.as_deref())
                .unwrap_or(&a.start);
            ensure!(
                effective >= start && effective <= w.today.as_str(),
                "APY effective date"
            );
            if meta["apyHistory"].as_object().is_none_or(|m| m.is_empty())
                && meta.get("undatedApy").is_none()
            {
                if let Some(previous) = old {
                    meta["undatedApy"] = json!(previous);
                }
            }
            meta["apyHistory"][effective] = json!(change.value);
            let latest = meta["apyHistory"]
                .as_object()
                .context("rates")?
                .keys()
                .max()
                .context("date")?;
            rate = Some(document::text(&meta["apyHistory"][latest])?);
        }
    }
    if !a.portfolio && (name.is_some() || rate.is_some()) {
        let h = &a.members[0];
        // Leave opaque nested metadata to SQLite, including numbers that
        // cannot round-trip through an f64. SQL NULL and JSON null differ.
        w.db.execute(
            "UPDATE holding SET name=coalesce(?1,name),rev=?2,updated_at=?3,
            attrs=CASE WHEN ?4 IS NULL THEN attrs ELSE json_set(
              CASE WHEN json_type(attrs)='object' THEN attrs ELSE '{}' END,'$.apy',?4) END
            WHERE id=?5 AND account_id=?6",
            params![name, advance(h.rev)?, w.now, rate, h.id, a.id],
        )?;
    }
    w.db.execute(
        "UPDATE account SET name=coalesce(?,name),bank=coalesce(?,bank) WHERE id=?",
        params![name, bank, a.id],
    )?;
    update(w, a, &meta)
}
