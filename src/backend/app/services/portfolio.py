"""One bulk valuation path for reads and explicit balance reconciliation."""

from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal

from sqlalchemy import String, column, select, values
from sqlalchemy.orm import Session

from app.models.crypto import CryptoHistory
from app.models.equity import EquityHistory
from app.models.ledger import LedgerItem
from app.models.ledger import LedgerItemType as Kind
from app.services.books import balance, history_for, money, trade_amount

MARKETS = {Kind.EQUITY: EquityHistory, Kind.CRYPTO: CryptoHistory}
CASH = {Kind.CASH_CHECKING, Kind.CASH_SAVINGS}


@dataclass(frozen=True)
class Position:
    item: LedgerItem
    value: float
    quantity: float | None = None
    price: float | None = None
    quoted_at: datetime | None = None

    @property
    def attributes(self):
        attrs = self.item.attributes
        if self.item.account.portfolio:
            attrs = {**(attrs or {}), "account_id": self.item.account_id}
        if self.price is None:
            return attrs
        return {**(attrs or {}), "holdings": self.quantity}


def latest_prices(db, model, tickers, before=None):
    return {s: price for s, (price, _) in latest_quotes(db, model, tickers, before).items()}


def latest_quotes(db, model, tickers, before=None):
    if not tickers:
        return {}
    # One indexed seek per symbol, in one SQL statement. A timestamp tie
    # still resolves to the last inserted bar, including legacy duplicates.
    symbols = (
        values(column("symbol", String)).data([(ticker,) for ticker in tickers]).cte("symbols")
    )
    latest = select(model.id).where(model.ticker == symbols.c.symbol).correlate(symbols)
    if before is not None:
        latest = latest.where(model.date < before)
    latest = latest.order_by(model.date.desc(), model.id.desc()).limit(1)
    ids = select(latest.scalar_subquery()).select_from(symbols)
    rows = db.query(model.ticker, model.close_price, model.date).filter(model.id.in_(ids))
    return {symbol: (price, stamp) for symbol, price, stamp in rows}


def positions(db: Session, items: list[LedgerItem], histories=None) -> list[Position]:
    ids = [i.id for i in items if i.category in CASH or i.category in MARKETS]
    if not ids:
        return [Position(i, i.value) for i in items]

    if histories is None:
        histories = history_for(db, ids)
    balances = {key: balance(txs) for key, txs in histories.items() if txs}
    quotes = {}
    for kind, model in MARKETS.items():
        symbols = {(i.attributes or {}).get("ticker") for i in items if i.category == kind}
        quotes[kind] = latest_quotes(db, model, symbols - {None, ""})

    result = []
    for item in items:
        attrs = item.attributes or {}
        if item.category in MARKETS:
            quantity = balances.get(item.id, attrs.get("holdings"))
            price, quoted_at = quotes[item.category].get(attrs.get("ticker"), (None, None))
            if price is None:
                trades = histories.get(item.id)
                price = float(trades[-1].price) if trades else item.current_price
                if not trades and price in (None, 1.0) and attrs.get("purchase_price") is not None:
                    price = attrs["purchase_price"]
            if quantity is not None and price is not None:
                value = trade_amount(quantity, price)
                result.append(Position(item, float(value), float(quantity), price, quoted_at))
                continue
        elif item.category in CASH and item.id in balances:
            result.append(Position(item, float(money(balances[item.id]))))
            continue
        # No transaction history is distinct from a zero balance.
        result.append(Position(item, item.value))
    return result


def native_currency(item):
    return (item.attributes or {}).get("currency", "USD")


def has_foreign_accounts(db):
    from app.local import CURRENT_USER_ID

    return (
        db.query(LedgerItem.id)
        .filter(
            LedgerItem.user_id == CURRENT_USER_ID,
            LedgerItem.attributes["currency"].as_string() != "USD",
        )
        .first()
        is not None
    )


def portfolio(db: Session, user_id: int):
    items = db.query(LedgerItem).filter(LedgerItem.user_id == user_id).all()
    return positions(db, items)


def portfolio_metrics(rows):
    assets = liabilities = Decimal(0)
    for row in rows:
        if row.item.is_liability:
            liabilities += Decimal(str(row.value))
        else:
            assets += Decimal(str(row.value))
    assets, liabilities = float(assets), float(liabilities)
    return {
        "TOTAL_ASSETS": assets,
        "TOTAL_LIABILITIES": liabilities,
        "NET_WORTH": round(assets - liabilities, 2),
    }


def portfolio_summary(rows):
    metrics = portfolio_metrics(rows)
    distribution = {}
    items = []
    for row in rows:
        item = row.item
        category = item.category.value
        if not item.is_liability:
            distribution[category] = distribution.get(category, 0) + row.value
        items.append(
            {
                "id": item.id,
                "name": item.name,
                "category": category,
                "is_liability": bool(item.is_liability),
                "current_value": row.value,
                "attributes": row.attributes,
                "created_at": item.created_at.isoformat() if item.created_at else None,
            }
        )
    return {
        "total_net_worth": metrics["NET_WORTH"],
        "total_assets": metrics["TOTAL_ASSETS"],
        "total_liabilities": metrics["TOTAL_LIABILITIES"],
        "items": items,
        "distribution": [{"name": k, "value": round(v, 2)} for k, v in distribution.items()],
    }


def reconcile(db: Session, items: list[LedgerItem], histories=None):
    for row in positions(db, items, histories):
        if row.item.category in CASH or row.item.category in MARKETS:
            row.item.value = row.value
        if row.price is not None:
            row.item.current_price = row.price
            row.item.attributes = {**(row.item.attributes or {}), "holdings": row.quantity}
