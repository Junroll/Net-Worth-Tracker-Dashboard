"""One bulk valuation path for reads and explicit balance reconciliation."""

from dataclasses import dataclass
from decimal import Decimal

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.crypto import CryptoHistory
from app.models.equity import EquityHistory
from app.models.ledger import LedgerItem
from app.models.ledger import LedgerItemType as Kind
from app.services.books import history_for, money, signed

MARKETS = {Kind.EQUITY: EquityHistory, Kind.CRYPTO: CryptoHistory}
CASH = {Kind.CASH_CHECKING, Kind.CASH_SAVINGS}


@dataclass(frozen=True)
class Position:
    item: LedgerItem
    value: float
    quantity: float | None = None
    price: float | None = None

    @property
    def attributes(self):
        if self.price is None:
            return self.item.attributes
        return {**(self.item.attributes or {}), "holdings": self.quantity}


def latest_prices(db, model, tickers, before=None):
    if not tickers:
        return {}
    # Same timestamp can occur after overlapping fetches. Prefer the latest insertion.
    filters = [model.ticker.in_(tickers)]
    if before is not None:
        filters.append(model.date < before)
    ranked = (
        db.query(
            model.ticker,
            model.close_price,
            func.row_number()
            .over(partition_by=model.ticker, order_by=(model.date.desc(), model.id.desc()))
            .label("rank"),
        )
        .filter(*filters)
        .subquery()
    )
    return dict(db.query(ranked.c.ticker, ranked.c.close_price).filter(ranked.c.rank == 1).all())


def positions(db: Session, items: list[LedgerItem], histories=None) -> list[Position]:
    ids = [i.id for i in items if i.category in CASH or i.category in MARKETS]
    if not ids:
        return [Position(i, i.value) for i in items]

    if histories is None:
        histories = history_for(db, ids)
    balances = {key: sum(signed(tx) for tx in txs) for key, txs in histories.items() if txs}
    quotes = {}
    for kind, model in MARKETS.items():
        symbols = {(i.attributes or {}).get("ticker") for i in items if i.category == kind}
        quotes[kind] = latest_prices(db, model, symbols - {None, ""})

    result = []
    for item in items:
        attrs = item.attributes or {}
        if item.category in MARKETS:
            quantity = balances.get(item.id, attrs.get("holdings"))
            price = quotes[item.category].get(attrs.get("ticker"))
            if price is None:
                trades = histories.get(item.id)
                price = float(trades[-1].price) if trades else item.current_price
                if not trades and price in (None, 1.0) and attrs.get("purchase_price") is not None:
                    price = attrs["purchase_price"]
            if quantity is not None and price is not None:
                value = money(Decimal(str(quantity)) * Decimal(str(price)))
                result.append(Position(item, float(value), float(quantity), price))
                continue
        elif item.category in CASH and item.id in balances:
            result.append(Position(item, float(money(balances[item.id]))))
            continue
        # No transaction history is distinct from a zero balance.
        result.append(Position(item, item.value))
    return result


def portfolio(db: Session, user_id: int):
    items = db.query(LedgerItem).filter(LedgerItem.user_id == user_id).all()
    return positions(db, items)


def totals(rows):
    assets = liabilities = Decimal(0)
    for row in rows:
        if row.item.is_liability:
            liabilities += Decimal(str(row.value))
        else:
            assets += Decimal(str(row.value))
    return float(assets), float(liabilities)


def reconcile(db: Session, items: list[LedgerItem], histories=None):
    for row in positions(db, items, histories):
        if row.item.category in CASH or row.item.category in MARKETS:
            row.item.value = row.value
        if row.price is not None:
            row.item.current_price = row.price
            row.item.attributes = row.attributes
