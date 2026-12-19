"""Chronological transaction replay. Average cost is for performance reporting."""

from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal, localcontext
from zoneinfo import ZoneInfo

from app.models.transaction import TradeType, Transaction

EASTERN = ZoneInfo("America/New_York")
ZERO = Decimal(0)


def today():
    return datetime.now(EASTERN).date()


def decimal(value):
    return Decimal(str(value))


def money(value):
    return decimal(value).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def trade_amount(units, price):
    """Round the product once for cash settlement. Basis keeps full precision."""
    return money(decimal(units) * decimal(price))


def history_for(db, ids):
    grouped = defaultdict(list)
    if ids:
        txs = (
            db.query(Transaction)
            .filter(Transaction.ledger_item_id.in_(ids))
            .order_by(Transaction.date, Transaction.id)
        )
        for tx in txs:
            grouped[tx.ledger_item_id].append(tx)
    return grouped


def signed(tx):
    amount = decimal(tx.shares)
    return amount if tx.trade_type in (TradeType.BUY, TradeType.DEPOSIT) else -amount


def balance(txs, through=None):
    """Sum signed units, optionally up to and including a calendar day."""
    return sum((signed(tx) for tx in txs if through is None or tx.date <= through), ZERO)


@dataclass
class Book:
    units: Decimal = ZERO
    basis: Decimal = ZERO
    realized: Decimal = ZERO
    net_invested: Decimal = ZERO
    shortfall: bool = False

    @property
    def average(self):
        return self.basis / self.units if self.units else ZERO

    def apply(self, tx):
        qty = signed(tx)
        with localcontext() as ctx:
            ctx.prec = 64
            cost = qty * decimal(tx.price)
            self.net_invested += cost
            if qty > 0:
                self.basis += cost
            else:
                removed = self.basis if -qty == self.units else -qty * self.average
                self.realized += -cost - removed
                self.basis -= removed
            self.units += qty
            if self.units < 0:
                self.shortfall = True


def replay(txs):
    book = Book()
    for tx in txs:
        book.apply(tx)
    return book
