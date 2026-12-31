use super::{codec::*, document::*, *};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    hash::Hash,
};
fn doc(c: &Connection, r: &Row, i: usize) -> Result<Value> {
    Ok(r.get::<_, Option<String>>(i)?
        .as_deref()
        .map(|s| decode(c, s))
        .transpose()?
        .filter(|v| !v.is_null())
        .unwrap_or_else(|| serde_json::json!({})))
}
fn optional<'a>(v: &'a Value, k: &str) -> Result<&'a [Value]> {
    v.get(k).map(list).unwrap_or(Ok(&[]))
}
fn integer(v: &Value) -> Result<i64> {
    v.as_i64().context("local key")
}
fn fields(v: &Value, dates: &str, flags: &str, amounts: &str, decimals: &str) -> Result<()> {
    for k in dates.split_whitespace() {
        if !v[k].is_null() {
            day(text(&v[k])?)?;
        }
    }
    for k in flags.split_whitespace() {
        if let Some(x) = v.get(k) {
            flag(x)?;
        }
    }
    for k in amounts.split_whitespace() {
        if !v[k].is_null() {
            money(&v[k])?;
        }
    }
    for k in decimals.split_whitespace() {
        if !v[k].is_null() {
            Decimal::stored(text(&v[k])?)?;
        }
    }
    Ok(())
}
fn acyclic<T: Copy + Eq + Hash>(mut parents: HashMap<T, HashSet<T>>) -> Result<()> {
    let mut children: HashMap<T, Vec<T>> = HashMap::new();
    let mut ready = Vec::new();
    for (&id, refs) in &parents {
        if refs.is_empty() {
            ready.push(id)
        }
        for &p in refs {
            children.entry(p).or_default().push(id);
        }
    }
    while let Some(id) = ready.pop() {
        parents.remove(&id);
        for child in children.remove(&id).unwrap_or_default() {
            let deps = parents.get_mut(&child).context("graph")?;
            deps.remove(&id);
            if deps.is_empty() {
                ready.push(child)
            }
        }
    }
    ensure!(parents.is_empty(), "cycle or missing parent");
    Ok(())
}
fn graph(g: &Value, goals: &HashSet<Id<Goal>>) -> Result<()> {
    keys(g, "paths nodes archived mode free")?;
    let paths = list(&g["paths"])?;
    ensure!(
        paths.len() <= 500 && list(&g["nodes"])?.len() <= 3000,
        "graph size"
    );
    for p in paths {
        ensure!(
            list(p)?.len() == 2 && !text(&p[0])?.trim().is_empty() && text(&p[1])?.len() == 7,
            "path"
        );
    }
    let valid = |i: i64| (0..paths.len() as i64).contains(&i);
    let mut archived = HashSet::new();
    let mut members = HashSet::new();
    for a in optional(g, "archived")? {
        let path = integer(&a[0])?;
        ensure!(
            list(a)?.len() == 2 && valid(path) && archived.insert(path),
            "archive"
        );
        let mut seen = HashSet::new();
        for item in list(&a[1])? {
            let n = integer(item)?;
            ensure!(seen.insert(n), "archive member");
            members.insert(n);
        }
    }
    let mut parents = HashMap::new();
    for n in list(&g["nodes"])? {
        keys(
            n,
            "id name icon note kind goalId paths parents first due done archived byPath unlocked",
        )?;
        fields(n, "first due", "done archived byPath unlocked", "", "")?;
        let id = integer(&n["id"])?;
        ensure!(
            id > 0
                && matches!(text(&n["kind"])?, "custom" | "goal")
                && !text(&n["name"])?.is_empty(),
            "node"
        );
        if !n["goalId"].is_null() {
            ensure!(
                n["kind"] == "goal" && goals.contains(&Id::parse(text(&n["goalId"])?)?),
                "graph goal"
            );
        }
        let mut seen = HashSet::new();
        for x in list(&n["paths"])? {
            let p = integer(x)?;
            ensure!(
                valid(p) && !archived.contains(&p) && seen.insert(p),
                "node path"
            );
        }
        ensure!(!seen.is_empty() || n["archived"] == true, "missing path");
        let mut refs = HashSet::new();
        for edge in list(&n["parents"])? {
            keys(edge, "id hard")?;
            flag(&edge["hard"])?;
            ensure!(refs.insert(integer(&edge["id"])?), "duplicate edge");
        }
        ensure!(parents.insert(id, refs).is_none(), "duplicate node");
    }
    ensure!(
        members.iter().all(|id| parents.contains_key(id)),
        "archive reference"
    );
    if let Some(free) = g.get("free") {
        for (key, xy) in free.as_object().context("coordinates")? {
            let id = key.parse::<i64>()?;
            ensure!(
                key == &id.to_string()
                    && parents.contains_key(&id)
                    && list(xy)?.len() == 2
                    && list(xy)?
                        .iter()
                        .all(|x| x.as_f64().is_some_and(f64::is_finite)),
                "coordinate"
            );
        }
    }
    acyclic(parents)
}

#[derive(Default)]
pub(super) struct Buckets(HashMap<i64, (String, Option<String>)>);
impl Buckets {
    fn check(&self, id: i64, at: &str) -> Result<()> {
        if id != 0 {
            let (start, end) = self.0.get(&id).context("bucket scope")?;
            ensure!(
                start.as_str() <= at && end.as_ref().is_none_or(|s| at <= s.as_str()),
                "bucket day"
            );
        }
        Ok(())
    }
    pub(super) fn read(meta: &Value, cash: bool) -> Result<Self> {
        keys(
            meta,
            "start checked closed customLabel include visible remind apyHistory undatedApy buckets",
        )?;
        fields(
            meta,
            "start checked closed",
            "include visible",
            "",
            "undatedApy",
        )?;
        if let Some(rates) = meta.get("apyHistory") {
            for (d, rate) in rates.as_object().context("apy history")? {
                day(d)?;
                Decimal::stored(text(rate)?)?;
            }
        }
        let mut b = Self::default();
        if let Some(data) = meta.get("buckets") {
            ensure!(cash, "bucket parent");
            keys(data, "items next moves")?;
            let next = integer(&data["next"])?;
            ensure!(next > 0, "bucket cursor");
            for item in list(&data["items"])? {
                keys(item, "key created name icon color closed")?;
                fields(item, "created closed", "", "", "")?;
                let k = integer(&item["key"])?;
                let start = text(&item["created"])?;
                let end = item["closed"].as_str();
                ensure!(
                    k > 0
                        && k < next
                        && end.is_none_or(|s| s >= start)
                        && b.0
                            .insert(k, (start.into(), end.map(String::from)))
                            .is_none(),
                    "bucket"
                );
            }
            for mv in list(&data["moves"])? {
                keys(mv, "from to amount date")?;
                let at = text(&mv["date"])?;
                day(at)?;
                let (a, z) = (integer(&mv["from"])?, integer(&mv["to"])?);
                b.check(a, at)?;
                b.check(z, at)?;
                ensure!(a != z && money(&mv["amount"])? > 0, "move");
            }
        }
        Ok(b)
    }
}
struct Parent {
    single: Option<Id<Holding>>,
    asset: bool,
    cash: bool,
    buckets: Buckets,
}
pub(super) fn parts(v: &Value) -> Result<Vec<(i64, Minor)>> {
    optional(v, "parts")?
        .iter()
        .map(|pair| {
            ensure!(list(pair)?.len() == 2, "split");
            Ok((integer(&pair[0])?, Minor::wire(text(&pair[1])?, true)?))
        })
        .collect()
}
impl Buckets {
    pub(super) fn split(
        &self,
        at: &str,
        amount: i64,
        parts: &[(i64, Minor)],
        active: bool,
    ) -> Result<()> {
        let mut seen = HashSet::new();
        let mut sum = 0i128;
        for (k, n) in parts {
            self.available(*k, at, active)?;
            ensure!(seen.insert(*k) && n.0.signum() == amount.signum(), "split");
            sum = sum.checked_add(i128::from(n.0)).context("split overflow")?;
        }
        ensure!(sum == i128::from(amount), "split amount");
        Ok(())
    }
    pub(super) fn available(&self, k: i64, at: &str, active: bool) -> Result<()> {
        self.check(k, at)?;
        ensure!(
            !active || self.0.get(&k).is_none_or(|(_, end)| end.is_none()),
            "archived bucket"
        );
        Ok(())
    }
}
fn allocations(c: &Connection, parents: &HashMap<Id<Account>, Parent>) -> Result<()> {
    each(c,"SELECT h.account_id,p.day,p.side,p.cash,p.annotation,p.pair_id IS NULL,m.id IS NULL FROM posting p JOIN holding h ON h.id=p.holding_id LEFT JOIN manual_event m ON m.cash_posting_id=p.id WHERE p.annotation IS NOT NULL",|r|{
        let v=doc(c,r,4)?;
        keys(&v,"note type source parts")?;
        let deposit=r.get::<_,String>(2)?=="DEPOSIT";
        if v.get("type").is_some()||v.get("source").is_some(){
            ensure!(deposit&&r.get::<_,bool>(5)?&&r.get::<_,bool>(6)?,"hidden classification");
        }
        if v.get("parts").is_some(){
            let p=parents.get(&r.get(0)?).context("parent")?;
            ensure!(p.cash&&!matches!(v["type"].as_str(),Some("Interest"|"Dividend")),"split scope");
            let amount=r.get::<_,i64>(3)?;
            p.buckets.split(&r.get::<_,String>(1)?,if deposit{amount}else{-amount},&parts(&v)?,false)?;
        }
        Ok(())
    })
}
fn goals(c: &Connection, parents: &HashMap<Id<Account>, Parent>) -> Result<()> {
    let mut targets = HashSet::new();
    each(
        c,
        "SELECT id,goal_type,holding_id,tracking,linked_metric FROM goal",
        |r| {
            if r.get::<_, String>(1)? == "TARGET_BALANCE" {
                targets.insert(r.get::<_, Id<Goal>>(0)?);
            }
            if let Some(m) = r.get::<_, Option<String>>(4)? {
                ensure!(
                    matches!(
                        m.to_ascii_uppercase().as_str(),
                        "NET_WORTH"
                            | "TOTAL_NET_WORTH"
                            | "TOTAL_ASSETS"
                            | "TOTAL_INVESTMENTS"
                            | "INVESTMENTS"
                            | "INVESTMENT_ACCOUNTS"
                            | "TOTAL_INVESTED"
                    ),
                    "unknown metric"
                )
            }
            let v = doc(c, r, 3)?;
            keys(&v,"kind links priority annual pace entries archived fulfilled frozen first icon constellation")?;
            fields(
                &v,
                "first fulfilled",
                "annual archived constellation",
                "pace frozen",
                "",
            )?;
            for entry in optional(&v, "entries")? {
                keys(entry, "date amount")?;
                day(text(&entry["date"])?)?;
                money(&entry["amount"])?;
            }
            let links = optional(&v, "links")?;
            if let Some(kind) = v.get("kind") {
                ensure!(
                    matches!(
                        text(kind)?,
                        "links" | "assets" | "invest" | "manual" | "worth"
                    ) && (kind == "links") != links.is_empty(),
                    "goal kind"
                );
            }
            let mut seen: HashMap<_, HashSet<i64>> = HashMap::new();
            for l in links {
                keys(l, "accountId bucket")?;
                let account = Id::parse(text(&l["accountId"])?)?;
                let p = parents.get(&account).context("goal account")?;
                ensure!(p.asset, "liability goal link");
                let used = seen.entry(account).or_default();
                let key = if let Some(b) = l.get("bucket") {
                    let k = integer(b)?;
                    ensure!(p.buckets.0.contains_key(&k), "goal bucket");
                    k
                } else {
                    0
                };
                ensure!(
                    (key != 0 || used.is_empty()) && !used.contains(&0) && used.insert(key),
                    "overlapping links"
                );
                let mirror = r.get::<_, Option<Id<Holding>>>(2)?;
                if key == 0 && links.len() == 1 {
                    ensure!(mirror == p.single, "goal mirror")
                } else {
                    ensure!(mirror.is_none(), "ambiguous mirror")
                }
            }
            Ok(())
        },
    )?;
    each(c, "SELECT data FROM graph", |r| {
        graph(&doc(c, r, 0)?, &targets)
    })
}
pub(super) fn validate(c: &Connection) -> Result<()> {
    let mut parents = HashMap::new();
    each(c,"SELECT a.id,a.portfolio,a.meta,min(h.id),coalesce(max(h.is_liability),0),min(h.category) FROM account a LEFT JOIN holding h ON a.id=h.account_id GROUP BY a.id",|r|{
 let single=if bit(r.get(1)?)?{None}else{Some(r.get(3)?)};
 let cash=single.is_some()&&matches!(r.get::<_,String>(5)?.as_str(),"CASH_SAVINGS"|"CASH_CHECKING");
 parents.insert(r.get::<_,Id<Account>>(0)?,Parent{single,asset:!bit(r.get(4)?)?,cash,buckets:Buckets::read(&doc(c,r,2)?,cash)?});Ok(())})?;
    each(
        c,
        "SELECT attrs FROM holding WHERE attrs IS NOT NULL",
        |r| {
            let v = doc(c, r, 0)?;
            keys(&v,"institution apy address property_tax_annual interest_rate interest_rate_apr original_loan_amount monthly_payment metadata")?;
            fields(
                &v,
                "",
                "",
                "property_tax_annual original_loan_amount monthly_payment",
                "apy interest_rate interest_rate_apr",
            )
        },
    )?;
    allocations(c, &parents)?;
    goals(c, &parents)?;
    each(
        c,
        "SELECT kind,account_id,other_id,details FROM task",
        |r| {
            let v = doc(c, r, 3)?;
            keys(&v,"cat color priority action symbol checks preset paused skipped anchor hidden advanced accountForm otherForm type auto variable last endedOn")?;
            fields(
                &v,
                "last endedOn",
                "paused skipped hidden advanced auto variable",
                "",
                "",
            )?;
            for (i, k) in [(1, "accountForm"), (2, "otherForm")] {
                if let Some(form) = v.get(k) {
                    let bound = r.get::<_, Option<Id<Account>>>(i)?.is_some();
                    ensure!(
                        match text(form)? {
                            "bound" => bound,
                            "null" | "empty" => !bound,
                            "absent" => !bound || i == 1,
                            _ => false,
                        },
                        "task form"
                    );
                }
            }
            for check in optional(&v, "checks")? {
                keys(check, "name done")?;
                flag(&check["done"])?;
                ensure!(!text(&check["name"])?.is_empty(), "task check");
            }
            if let Some(action) = v.get("action") {
                ensure!(
                    matches!(
                        text(action)?,
                        "Reminder"
                            | "Review balance"
                            | "Deposit"
                            | "Withdraw"
                            | "Buy"
                            | "Sell"
                            | "Payment"
                            | "Transfer"
                    ),
                    "action"
                );
            }
            if v["action"] == "Transfer" && r.get::<_, String>(0)? != "template" {
                ensure!(
                    r.get::<_, Id<Account>>(1)? != r.get::<_, Id<Account>>(2)?,
                    "transfer"
                );
            }
            Ok(())
        },
    )?;
    let mut deps = HashMap::new();
    each(
        c,
        "SELECT task_id,successor_id FROM occurrence WHERE successor_id IS NOT NULL",
        |r| {
            let a = r.get::<_, Id<Task>>(0)?;
            let b = r.get::<_, Id<Task>>(1)?;
            deps.entry(a).or_insert_with(HashSet::new).insert(b);
            deps.entry(b).or_default();
            Ok(())
        },
    )?;
    acyclic(deps)
}
