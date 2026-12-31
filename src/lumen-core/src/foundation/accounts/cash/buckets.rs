//! Ordered, account-local allocation history. Zero is always virtual.
use super::*;

#[derive(Clone, Debug, Serialize)]
pub struct Style {
    pub name: String,
    pub icon: String,
    pub color: String,
}
#[derive(Clone, Debug, Serialize)]
pub enum Bucket {
    Create {
        style: Style,
        day: String,
        amount: Minor,
    },
    Edit {
        key: i64,
        style: Style,
        position: usize,
    },
    Move {
        from: i64,
        to: i64,
        day: String,
        amount: Minor,
    },
    Archive(i64),
    Restore(i64),
    Delete(i64),
}

fn unique(items: &[Value], name: &str) -> Result<()> {
    let key = folded(name);
    ensure!(
        (1..=32).contains(&name.chars().count())
            && key != "unallocated"
            && !items
                .iter()
                .any(|b| b["closed"].is_null()
                    && b["name"].as_str().is_some_and(|n| folded(n) == key)),
        "unique bucket name required"
    );
    Ok(())
}
impl Style {
    fn apply(&self, items: &[Value], item: &mut Value) -> Result<()> {
        let name = self.name.trim();
        unique(items, name)?;
        ensure!(
            matches!(
                self.icon.as_str(),
                "shield-check"
                    | "car"
                    | "plane"
                    | "house"
                    | "graduation-cap"
                    | "gift"
                    | "wallet"
                    | "heart"
                    | "shopping-bag"
                    | "umbrella"
            ),
            "bucket icon"
        );
        ensure!(
            self.color.len() == 7
                && self.color.starts_with('#')
                && self.color[1..].bytes().all(|c| c.is_ascii_hexdigit()),
            "bucket color"
        );
        item["name"] = json!(name);
        item["color"] = json!(self.color);
        item["icon"] = json!(self.icon);
        Ok(())
    }
}

fn index(items: &[Value], key: i64) -> Result<usize> {
    items
        .iter()
        .position(|b| b["key"] == key)
        .context("bucket unavailable")
}
fn move_funds(moves: &mut Vec<Value>, from: i64, to: i64, amount: i64, date: &str) {
    moves.push(json!({"from":from,"to":to,"amount":amount.to_string(),"date":date}));
}

pub(super) fn change(
    w: &Write,
    book: &Book,
    endpoint: &Endpoint,
    action: &Bucket,
) -> Result<Value> {
    use Bucket::*;
    let at = match action {
        Create { day, .. } | Move { day, .. } => day.as_str(),
        _ => &w.today,
    };
    day(at)?;
    ensure!(at <= w.today.as_str(), "future date");
    let (a, h) = endpoint.resolve(book, at, false)?;
    ensure!(!a.portfolio, "standalone cash required");
    let h = h.context("cash")?;
    let scope = links::Buckets::read(&a.meta, true)?;
    let mut meta = a.meta.clone();
    let data = &mut meta["buckets"];
    if data.is_null() {
        *data = json!({"next":1,"items":[],"moves":[]})
    }
    let mut items = document::list(&data["items"])?.to_vec();
    let moves = data["moves"].as_array_mut().context("moves")?;
    match action {
        Create { style, amount, .. } => {
            ensure!((0..=LIMIT).contains(&amount.0), "bucket amount");
            let key = a.meta["buckets"]["next"].as_i64().unwrap_or(1);
            let mut b = json!({"key":key,"created":at});
            style.apply(&items, &mut b)?;
            items.push(b);
            if amount.0 > 0 {
                move_funds(moves, 0, key, amount.0, at);
            }
            data["next"] = json!(advance(key)?);
        }
        Edit {
            key,
            style,
            position,
        } => {
            scope.available(*key, at, true)?;
            let mut b = items.remove(index(&items, *key)?);
            style.apply(&items, &mut b)?;
            items.insert((*position).min(items.len()), b);
        }
        Move {
            from, to, amount, ..
        } => {
            ensure!(
                from != to && (1..=LIMIT).contains(&amount.0),
                "invalid move"
            );
            scope.available(*from, at, true)?;
            scope.available(*to, at, true)?;
            move_funds(moves, *from, *to, amount.0, at);
        }
        Archive(key) => {
            scope.available(*key, at, true)?;
            let i = index(&items, *key)?;
            let statement = a.cash(at)?;
            let amount = statement.buckets.get(key).context("key")?.0;
            if amount > 0 {
                move_funds(moves, *key, 0, amount, at);
            }
            items[i]["closed"] = json!(at);
        }
        Restore(key) => {
            let i = index(&items, *key)?;
            ensure!(!items[i]["closed"].is_null(), "not archived");
            unique(&items, document::text(&items[i]["name"])?)?;
            items[i].as_object_mut().context("bucket")?.remove("closed");
        }
        Delete(key) => {
            items.remove(index(&items, *key)?);
            let linked=w.db.query_one("SELECT EXISTS(SELECT 1 FROM goal g,json_each(g.tracking,'$.links') l
                WHERE json_extract(l.value,'$.accountId')=? AND json_extract(l.value,'$.bucket')=?)",
                params![a.id.to_string(),key],|r|r.get::<_,bool>(0))?;
            ensure!(!linked, "bucket linked to goal");
            for mv in moves.iter_mut() {
                for side in ["from", "to"] {
                    if mv[side] == *key {
                        mv[side] = json!(0);
                    }
                }
            }
            moves.retain(|mv| mv["from"] != mv["to"]);
            for p in &h.postings {
                let Some(mut info) = p.annotation.clone() else {
                    continue;
                };
                let mut parts = links::parts(&info)?;
                if let Some(i) = parts.iter().position(|(k, _)| k == key) {
                    let (_, n) = parts.remove(i);
                    if let Some((_, z)) = parts.iter_mut().find(|(k, _)| *k == 0) {
                        z.0 = z.0.checked_add(n.0).context("allocation overflow")?;
                    } else {
                        parts.push((0, n));
                    }
                    info["parts"] = json!(parts);
                    classification::revise(w, p, &info, false)?;
                }
            }
        }
    }
    data["items"] = json!(items);
    update(w, a, &meta)
}
