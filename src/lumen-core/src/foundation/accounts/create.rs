use super::super::posting::{post, Opening};
use super::*;
use rusqlite::OptionalExtension;

#[derive(Clone, Copy, Debug, Serialize)]
pub enum Kind {
    Checking,
    Savings,
    PhysicalCash,
    OtherCash,
    Loan,
    OtherLiability,
    CreditCard,
    Property,
    Vehicle,
    MoneyOwed,
    OtherAsset,
    Brokerage,
    Retirement,
    Education,
    Crypto,
    OtherInvestment,
}

impl Kind {
    fn mapping(self) -> (&'static str, &'static str, bool) {
        use Kind::*;
        match self {
            Checking => ("Checking", "CASH_CHECKING", false),
            Savings => ("Savings", "CASH_SAVINGS", false),
            PhysicalCash => ("Physical cash", "CASH_CHECKING", false),
            OtherCash => ("Other cash", "CASH_CHECKING", false),
            CreditCard => ("Credit card", "CREDIT_CARD", false),
            Loan => ("Loan", "CUSTOM_LIABILITY", false),
            OtherLiability => ("Other liability", "CUSTOM_LIABILITY", false),
            Property => ("Property", "REAL_ESTATE", false),
            Vehicle => ("Vehicle", "VEHICLE", false),
            MoneyOwed => ("Money owed to me", "CUSTOM_ASSET", false),
            OtherAsset => ("Other asset", "CUSTOM_ASSET", false),
            Brokerage => ("Brokerage", "CASH_CHECKING", true),
            Retirement => ("Retirement", "CASH_CHECKING", true),
            Education => ("Education", "CASH_CHECKING", true),
            Crypto => ("Crypto", "CASH_CHECKING", true),
            OtherInvestment => ("Other investment", "CASH_CHECKING", true),
        }
    }
}
#[derive(Clone, Copy, Debug, Serialize, Default)]
pub enum Names {
    #[default]
    Form,
    Dashboard,
}
#[derive(Clone, Debug, Serialize)]
pub struct NewAccount {
    pub kind: Kind,
    pub name: String,
    pub names: Names,
    pub bank: String,
    pub label: String,
    pub currency: String,
    pub opened: String,
    pub amount: Minor,
    pub apy: Option<Decimal>,
    pub include: bool,
    pub visible: bool,
    pub remind: u16,
    pub positions: Vec<Position>,
}
impl NewAccount {
    pub fn form(kind: Kind, name: String, opened: String) -> Self {
        use Kind::*;
        let asset = matches!(kind, Property | Vehicle | MoneyOwed | OtherAsset);
        let debt = matches!(kind, CreditCard | Loan | OtherLiability);
        Self {
            kind,
            name,
            opened,
            names: Names::Form,
            bank: String::new(),
            label: String::new(),
            currency: "USD".into(),
            amount: Minor(0),
            apy: None,
            include: !matches!(kind, MoneyOwed),
            visible: !asset && !debt,
            remind: if kind.mapping().2 {
                90
            } else if asset {
                180
            } else {
                30
            },
            positions: vec![],
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Position {
    pub security: Security,
    pub units: Decimal,
    pub price: Decimal,
}
#[derive(Clone, Debug, Serialize)]
pub enum Security {
    Existing(Id<Instrument>),
    Facts {
        kind: Market,
        symbol: String,
        venue: String,
        zone: String,
        provider: String,
        basis: String,
    },
}
#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
pub enum Market {
    Equity,
    Crypto,
}

pub(super) fn name<'a>(
    b: &Book,
    except: Option<Id<Account>>,
    value: &'a str,
    policy: Names,
) -> Result<&'a str> {
    let name = value.trim();
    ensure!(
        !name.is_empty() && name.chars().count() <= 100,
        "account name"
    );
    if matches!(policy, Names::Form) {
        ensure!(name.encode_utf16().count() <= 38, "form name length");
        ensure!(
            !b.groups
                .iter()
                .any(|a| Some(a.id) != except && a.name.to_lowercase() == name.to_lowercase()),
            "distinct name required"
        );
    }
    Ok(name)
}
pub(super) fn bank(b: &Book, except: Option<Id<Account>>, value: &str) -> Result<String> {
    ensure!(
        value.chars().count() <= 100 && !value.contains('\0'),
        "bank"
    );
    let s = normalize(value);
    let key = folded(&s);
    Ok(b.groups
        .iter()
        .filter(|a| Some(a.id) != except)
        .filter_map(|a| a.bank.as_deref())
        .map(normalize)
        .find(|n| folded(n) == key)
        .unwrap_or(s))
}
pub(super) fn label(value: &str, policy: Names) -> Result<&str> {
    ensure!(
        value.chars().count() <= 60 && !value.contains('\0'),
        "label"
    );
    ensure!(
        !matches!(policy, Names::Form) || value.encode_utf16().count() <= 38,
        "form label length"
    );
    Ok(value.trim())
}

pub(super) fn create(w: &mut Write, b: &Book, n: &NewAccount) -> Result<Value> {
    let (typ, category, portfolio) = n.kind.mapping();
    let name = name(b, None, &n.name, n.names)?;
    let bank = bank(b, None, &n.bank)?;
    currency(&n.currency)?;
    day(&n.opened)?;
    ensure!(
        n.opened <= w.today && n.remind <= 3650,
        "opening date or reminder"
    );
    ensure!(
        (0..=100_000_000_000_000).contains(&n.amount.0),
        "opening amount"
    );
    ensure!(!portfolio || n.currency == "USD", "USD portfolio required");
    ensure!(
        portfolio || n.positions.is_empty(),
        "positions require portfolio"
    );
    if matches!(n.names, Names::Form) {
        for p in &n.positions {
            for value in [&p.units, &p.price] {
                let whole = value.as_str().split('.').next().context("decimal")?;
                ensure!(
                    (whole.len() <= 10 || value.as_str() == "10000000000")
                        && value.as_str() != "0"
                        && !value.as_str().starts_with("0.00000000"),
                    "opening form range"
                );
            }
        }
    }
    let rate = n.apy.as_ref().map_or("0", Decimal::as_str);
    let mut meta = json!({"start":n.opened,"checked":w.today,"customLabel":label(&n.label,n.names)?,"include":n.include,"visible":n.visible,"remind":n.remind,"closed":null});
    if matches!(n.kind, Kind::Checking | Kind::Savings) {
        meta["apyHistory"] = json!({(n.opened.clone()):rate});
    } else {
        ensure!(rate == "0", "unsupported APY");
    }
    invalidation::changed(w.db, None, Some(&n.opened))?;
    let id = w.allocate::<Account>()?;
    let position = w.ordinal()?;
    w.db.execute("INSERT INTO account(id,position,name,portfolio,account_type,bank,meta,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
        params![id,position,name,portfolio,typ,bank,meta.to_string(),w.now,w.now])?;
    let h = w.allocate::<Holding>()?;
    let pos = w.ordinal()?;
    let debt = matches!(category, "CUSTOM_LIABILITY" | "CREDIT_CARD");
    let deposit = matches!(category, "CASH_CHECKING" | "CASH_SAVINGS") && n.amount.0 > 0;
    let attrs = json!({"institution":bank,"apy":rate});
    w.db.execute("INSERT INTO holding(id,account_id,position,name,category,is_liability,currency,opened,opening_amount,attrs,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        params![h,id,pos,name,category,debt,n.currency,n.opened,(!deposit).then_some(n.amount.0),attrs.to_string(),w.now,w.now])?;
    if deposit {
        post(w, h, &n.opened, Opening::Deposit(&n.amount))?;
    }
    for p in &n.positions {
        open(w, id, typ, &n.opened, p)?;
    }
    Ok(json!({"code":"created","kind":"account","id":id,"rev":"1"}))
}

// An additional, explicitly unfunded opening at the original start only.
// Existing positions (including partial snapshots) never acquire invented legs.
pub(super) fn add(w: &mut Write, a: &Group, p: &Position) -> Result<Value> {
    ensure!(
        a.portfolio && a.meta["closed"].is_null() && a.members.iter().all(|h| h.currency == "USD"),
        "active USD portfolio required"
    );
    let start = a.meta["start"].as_str().context("unknown opening date")?;
    ensure!(start <= w.today.as_str(), "future opening");
    invalidation::changed(w.db, None, Some(start))?;
    let h = open(w, a.id, &a.account_type, start, p)?;
    w.db.execute(
        "UPDATE account SET rev=?,updated_at=? WHERE id=?",
        params![advance(a.rev)?, w.now, a.id],
    )?;
    Ok(json!({"code":"created","kind":"holding","id":h,"rev":"1"}))
}

fn instrument(w: &mut Write, s: &Security) -> Result<Id<Instrument>> {
    let (kind, symbol, venue, zone, provider, basis) = match s {
        Security::Existing(id) => return Ok(*id),
        Security::Facts {
            kind,
            symbol,
            venue,
            zone,
            provider,
            basis,
        } => (kind, symbol, venue, zone, provider, basis),
    };
    let kind = match kind {
        Market::Equity => "EQUITY",
        Market::Crypto => "CRYPTO",
    };
    ensure!(zone.parse::<chrono_tz::Tz>().is_ok(), "instrument zone");
    for field in [venue, provider, basis] {
        ensure!(
            !field.is_empty() && field.trim() == field,
            "missing instrument facts"
        );
    }
    let found=w.db.query_one("SELECT id,zone,provider,basis FROM instrument WHERE kind=? AND symbol=? AND venue=? AND currency='USD'",
        params![kind,symbol,venue],|r|Ok((r.get(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?))).optional()?;
    if let Some((id, z, source, b)) = found {
        ensure!(
            (&z, &source, &b) == (zone, provider, basis),
            "instrument conflict"
        );
        return Ok(id);
    }
    let id = w.allocate::<Instrument>()?;
    w.db.execute("INSERT INTO instrument(id,kind,symbol,venue,currency,zone,provider,basis) VALUES(?,?,?,?,'USD',?,?,?)",params![id,kind,symbol,venue,zone,provider,basis])?;
    Ok(id)
}

fn open(
    w: &mut Write,
    parent: Id<Account>,
    typ: &str,
    start: &str,
    p: &Position,
) -> Result<Id<Holding>> {
    check_inputs(&p.units, &p.price)?;
    let h = market_holding(w, parent, typ, start, &p.security, &p.price)?;
    post(w, h, start, Opening::Buy(&p.units, &p.price))?;
    Ok(h)
}

pub(super) fn check_inputs(units: &Decimal, price: &Decimal) -> Result<()> {
    for n in [units, price] {
        let whole = n.0.split('.').next().context("decimal")?;
        ensure!(
            n.0 != "0" && (whole.len() <= 12 || n.0 == "1000000000000"),
            "units or price out of range"
        );
    }
    Ok(())
}

pub(super) fn check_market_account(typ: &str) -> Result<()> {
    ensure!(
        matches!(
            typ,
            "Brokerage" | "Education" | "Retirement" | "Crypto" | "Other investment"
        ),
        "investment account required"
    );
    Ok(())
}

pub(super) fn check_symbol(symbol: &str) -> Result<()> {
    ensure!(
        regex::Regex::new(r"^[A-Z0-9^][A-Z0-9.=_^/-]{0,30}$")?.is_match(symbol),
        "invalid symbol"
    );
    Ok(())
}

pub(super) fn market_holding(
    w: &mut Write,
    parent: Id<Account>,
    typ: &str,
    start: &str,
    security: &Security,
    price: &Decimal,
) -> Result<Id<Holding>> {
    check_market_account(typ)?;
    let expected = if typ == "Crypto" { "CRYPTO" } else { "EQUITY" };
    let instrument = instrument(w, security)?;
    let (symbol, category) = w.db.query_one(
        "SELECT symbol,kind FROM instrument WHERE id=? AND currency='USD'",
        [instrument],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
    )?;
    check_symbol(&symbol)?;
    ensure!(category == expected, "incompatible market");
    ensure!(!w.db.query_one("SELECT EXISTS(SELECT 1 FROM holding h JOIN instrument i ON h.instrument_id=i.id WHERE h.account_id=? AND (i.symbol=? COLLATE NOCASE OR i.kind<>?))",
        params![parent,symbol,category],|r|r.get::<_,bool>(0))?,"duplicate ticker or mixed markets");
    let h = w.allocate::<Holding>()?;
    let pos = w.ordinal()?;
    w.db.execute("INSERT INTO holding(id,account_id,position,name,category,is_liability,currency,opened,instrument_id,fallback_price,created_at,updated_at) VALUES(?,?,?,?,?,0,'USD',?,?,?,?,?)",
        params![h,parent,pos,symbol,category,start,instrument,price.0,w.now,w.now])?;
    Ok(h)
}
