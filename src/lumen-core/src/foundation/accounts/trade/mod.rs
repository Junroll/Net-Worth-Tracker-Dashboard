//! Ordinary dashboard trades. Opening buys remain a separate command.
use super::*;
use cash::Endpoint;
mod exact;
pub use exact::settlement;

#[derive(Clone, Copy, Debug, Serialize)]
pub enum Side {
    Buy,
    Sell,
}

/// A missing holding requires explicit offline instrument facts or an ID.
#[derive(Clone, Debug, Serialize)]
pub enum Target {
    Existing(Id<Holding>),
    New(Security),
}

/// Mutually exclusive. Internal uses the trade's own membership version.
/// None explicitly expects no cash child. No split or FX fields exist here.
#[derive(Clone, Debug, Serialize)]
pub enum Funding {
    Unfunded,
    Internal(Option<Id<Holding>>),
    Other(Endpoint),
}

#[derive(Clone, Debug, Serialize)]
pub struct Trade {
    pub version: Version,
    pub target: Target,
    pub symbol: String,
    pub currency: String,
    pub day: String,
    pub side: Side,
    pub units: Decimal,
    pub price: Decimal,
    pub amount: Minor,
    pub funding: Funding,
    pub note: String,
}

impl Local {
    pub fn execute_trade(&mut self, request: &Request<Trade>, clock: &impl Clock) -> Result<Value> {
        writer::run(
            &mut self.db,
            &History::shipped()?,
            clock,
            "trade/v1",
            request,
            |w, trade| {
                let book = read::load(w.db, &w.today)?;
                trade.apply(w, &book)
            },
        )
    }
}

impl Trade {
    fn apply(&self, w: &mut Write, book: &Book) -> Result<Value> {
        day(&self.day).context("invalid trade day")?;
        day(&w.today)?;
        ensure!(self.day <= w.today, "future date");
        ensure!(self.note.chars().count() <= 200, "note");
        let amount = settlement(&self.units, &self.price)?;
        ensure!(self.amount == amount, "total mismatch");
        let a = book.expect(&self.version)?;
        create::check_market_account(&a.account_type)?;
        ensure!(a.meta["closed"].is_null(), "closed");
        ensure!(
            a.meta["start"]
                .as_str()
                .is_none_or(|s| self.day.as_str() >= s),
            "before account opening"
        );
        ensure!(
            self.currency == "USD" && a.members.iter().all(|h| h.currency == self.currency),
            "trade currency"
        );
        let symbol = self.symbol.trim().to_ascii_uppercase();
        create::check_symbol(&symbol)?;
        let found = a.by_symbol(&symbol)?;
        let mut meta = a.meta.clone();
        meta["checked"] = json!(w.today);
        update(w, a, &meta)?;
        let cash = self.prepare_cash(w, book, a)?;
        let h = match (&self.target, found) {
            (Target::Existing(id), Some(h)) => {
                // Structural validation already matched the instrument to the holding
                // and account. Other investment permits either market, never both.
                ensure!(
                    h.id == *id
                        && h.account == a.id
                        && matches!(h.category.as_str(), "EQUITY" | "CRYPTO")
                        && !h.liability,
                    "wrong security"
                );
                self.prepare_existing(w, a, h)?;
                h.id
            }
            (Target::New(security), None) => {
                ensure!(
                    a.portfolio && matches!(self.side, Side::Buy),
                    "new holding requires grouped buy"
                );
                create::market_holding(w, a.id, &a.account_type, &self.day, security, &self.price)?
            }
            _ => anyhow::bail!("stale security selection"),
        };
        let pair = cash.map(|_| w.allocate::<Pair>()).transpose()?;
        let (side, signed) = match self.side {
            Side::Buy => ("BUY", -amount.0),
            Side::Sell => ("SELL", amount.0),
        };
        let id = w.allocate::<Posting>()?;
        let seq = w.ordinal()?;
        w.db.execute("INSERT INTO posting(id,holding_id,seq,day,side,units,price,pair_id,annotation,created_at,updated_at)
                      VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            params![id,h,seq,self.day,side,self.units.0,self.price.0,pair,json!({"note":self.note}).to_string(),w.now,w.now])?;
        if let Some((_, holding)) = cash {
            posting::cash(w, holding, &self.day, signed, pair, None)?;
        }

        let after = read::load(w.db, &w.today)?;
        // Clearing a zero-unit import may also remove the earliest
        // Eastern opening, even when the new trade is several days later.
        let old = a.first_day();
        let new = after.detail(a.id)?.first_day();
        let moved = (old != new).then_some(old.min(new));
        invalidation::changed(w.db, moved, Some(&self.day))?;
        let security = after.member(a.id, h)?;
        ensure!(
            security
                .symbol
                .as_deref()
                .is_some_and(|value| value.eq_ignore_ascii_case(&symbol)),
            "instrument symbol mismatch"
        );
        security.posted_units(&w.today)?;
        if let Some((owner, _)) = cash {
            after.detail(owner)?.cash(&w.today)?;
        }
        Ok(json!({"code":"created","kind":"posting","id":id,"rev":"1"}))
    }

    fn prepare_cash(
        &self,
        w: &mut Write,
        book: &Book,
        a: &Group,
    ) -> Result<Option<(Id<Account>, Id<Holding>)>> {
        match &self.funding {
            Funding::Unfunded => Ok(None),
            Funding::Internal(holding) => {
                ensure!(a.portfolio, "internal requires portfolio");
                let endpoint = Endpoint {
                    version: self.version.clone(),
                    holding: *holding,
                    currency: self.currency.clone(),
                };
                let (_, h) = endpoint.resolve(book, &self.day, true)?;
                Ok(Some((
                    a.id,
                    cash::prepare_holding(w, a, h, &self.day, true)?,
                )))
            }
            Funding::Other(endpoint) => {
                ensure!(
                    endpoint.version.account != a.id && endpoint.currency == self.currency,
                    "invalid other account or currency"
                );
                let (b, h) = endpoint.resolve(book, &self.day, false)?;
                Ok(Some((b.id, cash::prepare(w, b, h, &self.day, false)?)))
            }
        }
    }

    fn prepare_existing(&self, w: &mut Write, a: &Group, h: &Balance) -> Result<()> {
        let start = a.meta["start"].as_str();
        let opening_units = h.snapshot_units.as_ref().filter(|n| n.as_str() != "0");
        // Materialize on the same day used by historical investment reads.
        let opened = if opening_units.is_some() {
            h.snapshot_day.as_deref()
        } else {
            h.opened.as_deref().or(start)
        };
        if let Some(date) = opened {
            ensure!(
                start.is_none_or(|s| date >= s),
                "holding before account opening"
            );
            ensure!(
                h.postings.iter().all(|p| p.day.as_str() >= date),
                "posting before holding opening"
            );
        }
        ensure!(
            opened.is_none_or(|s| self.day.as_str() >= s),
            "before holding opening"
        );
        // Preserve complete snapshot facts on the first movement. Never
        // derive a quantity from value or invent a historical purchase price.
        if let Some(units) = opening_units {
            let price = h
                .snapshot_price
                .as_ref()
                .context("missing snapshot purchase price")?;
            posting::post(
                w,
                h.id,
                opened.context("unknown security opening date")?,
                posting::Opening::Buy(units, price),
            )?;
        } else {
            ensure!(
                h.snapshot_amount.as_ref().is_none_or(|n| n.0 == 0) && h.snapshot_price.is_none(),
                "incomplete security snapshot"
            );
        }
        // Keep the validated boundary after the snapshot evidence is cleared.
        w.db.execute(
            "UPDATE holding SET rev=?,updated_at=?,opened=coalesce(opened,?),
             snapshot_amount=NULL,snapshot_units=NULL,snapshot_price=NULL
             WHERE id=? AND account_id=?",
            params![
                advance(h.rev)?,
                w.now,
                opening_units.and(opened),
                h.id,
                a.id
            ],
        )?;
        Ok(())
    }
}
