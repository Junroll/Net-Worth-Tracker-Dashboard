// Frozen v1 transform. Keep the selection order in SQLite, including ties.
use crate::error::Result;
use regex::Regex;
use rusqlite::Connection;
use std::sync::LazyLock;

fn inferred(name: &str, portfolio: bool, category: &str, liability: bool) -> &'static str {
    if portfolio {
        // Python word characters are alphanumerics and underscore. Include
        // the dotted and dotless I forms matched by Python's re.I.
        static RETIREMENT: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(concat!(
                r"(?i)(?:^|[^\p{L}\p{N}_])",
                r"(?:[iİı]ra|401\(?k\)?|ret[iİı]rement|pens[iİı]on)",
                r"(?:$|[^\p{L}\p{N}_])",
            ))
            .unwrap()
        });
        static EDUCATION: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"(?:^|[^\p{L}\p{N}_])529(?:$|[^\p{L}\p{N}_])").unwrap());
        if RETIREMENT.is_match(name) {
            "Retirement"
        } else if EDUCATION.is_match(name) {
            "Education"
        } else if category == "CRYPTO"
            || (category.is_empty() && name.eq_ignore_ascii_case("crypto"))
        {
            "Crypto"
        } else {
            "Brokerage"
        }
    } else {
        match category {
            "CASH_CHECKING" => "Checking",
            "CASH_SAVINGS" => "Savings",
            "CREDIT_CARD" => "Credit card",
            "REAL_ESTATE" => "Property",
            "VEHICLE" => "Vehicle",
            "CRYPTO" => "Crypto",
            "EQUITY" => "Brokerage",
            _ if liability => "Loan",
            _ => "Other asset",
        }
    }
}

pub(super) fn planned(db: &Connection) -> Result<Vec<(i64, &'static str)>> {
    let mut query = db.prepare(
        "SELECT a.id,a.name,a.portfolio,a.account_type,h.category,h.is_liability
         FROM accounts a LEFT JOIN holdings h ON h.id=(
             SELECT id FROM holdings WHERE account_id=a.id
             ORDER BY category IN ('CRYPTO','EQUITY') DESC,id LIMIT 1)
         ORDER BY a.id",
    )?;
    let mut rows = query.query([])?;
    let mut changes = Vec::new();
    while let Some(row) = rows.next()? {
        let portfolio: bool = row.get(2)?;
        let current = row.get::<_, Option<String>>(3)?.unwrap_or_default();
        let next = match current.as_str() {
            s if s.trim_matches(' ').is_empty() => inferred(
                &row.get::<_, String>(1)?,
                portfolio,
                &row.get::<_, Option<String>>(4)?.unwrap_or_default(),
                row.get::<_, Option<bool>>(5)?.unwrap_or(false),
            ),
            "IRA" | "Traditional IRA" | "Roth IRA" | "401(k)" | "401k" | "Roth 401(k)"
            | "Roth 401k"
                if portfolio =>
            {
                "Retirement"
            }
            "529 Plan" if portfolio => "Education",
            _ => continue,
        };
        changes.push((row.get(0)?, next));
    }
    Ok(changes)
}
