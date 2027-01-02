use super::*;
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Inflow {
    Deposit,
    Paycheck,
    Freelance,
    Business,
    Rental,
    Gift,
    Other,
    Interest,
    Dividend,
}
impl Inflow {
    pub(super) fn label(self) -> &'static str {
        match self {
            Self::Deposit => "Deposit",
            Self::Paycheck => "Paycheck",
            Self::Freelance => "Freelance / Contract",
            Self::Business => "Business income",
            Self::Rental => "Rental income",
            Self::Gift => "Gift",
            Self::Other => "Other income",
            Self::Interest => "Interest",
            Self::Dividend => "Dividend",
        }
    }
    pub(super) fn splittable(self) -> bool {
        !matches!(self, Self::Interest | Self::Dividend)
    }
    pub(super) fn earned(self) -> bool {
        self.splittable() && !matches!(self, Self::Deposit)
    }
    pub(super) fn annotate(
        self,
        info: &mut Value,
        source: Option<&str>,
        groups: &HashMap<String, String>,
    ) -> Result<()> {
        ensure!(
            source.is_none_or(|s| s.chars().count() <= 100),
            "source length"
        );
        info["type"] = json!(self.label());
        if self.earned() {
            let name = normalize(source.or_else(|| info["source"].as_str()).unwrap_or(""));
            ensure!(
                !name.is_empty() || matches!(self, Self::Gift | Self::Other),
                "income source required"
            );
            info["source"] = json!(groups.get(&name.to_lowercase()).unwrap_or(&name));
        } else {
            let fields = info.as_object_mut().context("annotation")?;
            fields.remove("source");
            if !self.splittable() {
                fields.remove("parts");
            }
        }
        Ok(())
    }
}

// Canonical spelling comes from the earliest visible earned annotation in
// posting sequence, independent of dashboard group ordering.
pub(super) fn sources(book: &Book) -> HashMap<String, String> {
    use Inflow::*;
    let mut names = HashMap::new();
    for (_, _, p) in book.visible_postings() {
        if let Some(v) = &p.annotation {
            if [Paycheck, Freelance, Business, Rental, Gift, Other]
                .iter()
                .any(|kind| v["type"] == kind.label())
            {
                let name = normalize(v["source"].as_str().unwrap_or(""));
                if !name.is_empty() {
                    names.entry(name.to_lowercase()).or_insert(name);
                }
            }
        }
    }
    names
}

#[derive(Clone, Debug, Serialize)]
pub struct Selection {
    pub endpoint: Endpoint,
    pub postings: Vec<Id<Posting>>,
}
impl Selection {
    /// Historical deposits can be annotated even when funding is closed.
    pub fn new(a: &Group, postings: Vec<Id<Posting>>) -> Result<Self> {
        Ok(Self {
            endpoint: Endpoint::from_member(a, a.cash_member()?),
            postings,
        })
    }
}

pub(super) fn revise(w: &Write, p: &Leg, info: &Value, clear_token: bool) -> Result<()> {
    w.db.execute("UPDATE posting SET annotation=?,income_token=CASE WHEN ? THEN NULL ELSE income_token END,rev=?,updated_at=? WHERE id=?",
        params![info.to_string(),clear_token,advance(p.rev)?,w.now,p.id])?;
    Ok(())
}

pub(super) fn classify(
    w: &Write,
    book: &Book,
    selection: &[Selection],
    kind: Inflow,
    source: Option<&str>,
    affected: &mut HashSet<Id<Account>>,
) -> Result<Value> {
    let groups = sources(book);
    let mut count = 0usize;
    for s in selection {
        let a = book.expect(&s.endpoint.version)?;
        let h = a.cash_member()?;
        s.endpoint.check_member(a, h, &w.today)?;
        ensure!(
            affected.insert(a.id) && !s.postings.is_empty(),
            "duplicate or empty selection"
        );
        count = count.checked_add(s.postings.len()).context("batch")?;
        ensure!(count <= 500, "batch limit");
        let mut wanted = s.postings.iter().copied().collect::<HashSet<_>>();
        ensure!(wanted.len() == s.postings.len(), "duplicate posting");
        for p in &h.postings {
            if !wanted.remove(&p.id) {
                continue;
            }
            ensure!(
                p.day <= w.today && p.visible && p.side == "DEPOSIT" && p.pair.is_none(),
                "ineligible deposit"
            );
            let mut info = p
                .annotation
                .clone()
                .filter(Value::is_object)
                .unwrap_or_else(|| json!({}));
            kind.annotate(&mut info, source, &groups)?;
            // The mutable income attribution is separate from the permanent
            // occurrence, which still refers to this exact posting.
            revise(w, p, &info, !kind.earned())?;
        }
        ensure!(wanted.is_empty(), "missing posting");
    }
    ensure!(count > 0, "empty selection");
    Ok(json!({"code":"batch"}))
}
