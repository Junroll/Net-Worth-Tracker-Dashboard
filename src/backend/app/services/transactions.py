"""Write both sides of a trade under one caller-owned database transaction."""

from datetime import datetime
from uuid import uuid4

from fastapi import HTTPException

from app.models.ledger import LedgerItem
from app.models.transaction import TradeType as Kind
from app.models.transaction import Transaction
from app.services.books import (
    decimal,
    history_for,
    money,
    replay,
    signed,
    today,
    trade_amount,
)
from app.services.portfolio import CASH, MARKETS, reconcile


def require_item(db, user_id, item_id):
    item = db.query(LedgerItem).filter_by(user_id=user_id, id=item_id).first()
    if item is None:
        raise HTTPException(404, "Ledger item not found")
    return item


def parse_day(value):
    try:
        day = datetime.fromisoformat(str(value)).date()
    except ValueError as error:
        raise HTTPException(422, "Invalid transaction date") from error
    if day > today():
        raise HTTPException(422, "Transaction date cannot be in the future")
    return day


def opening_balance(db, item, day):
    """Preserve a legacy snapshot before recording its first subsequent movement."""
    if db.query(Transaction.id).filter_by(ledger_item_id=item.id).first():
        return
    attrs = item.attributes or {}
    opened = parse_day(attrs.get("date_purchased") or day)
    if item.category in CASH:
        if item.value:
            db.add(
                Transaction(
                    ledger_item_id=item.id,
                    trade_type=Kind.DEPOSIT,
                    date=opened,
                    shares=item.value,
                    price=1,
                )
            )
    elif item.category in MARKETS:
        if item.value and not attrs.get("holdings"):
            raise HTTPException(409, "Record the opening quantity before adding trades")
        if attrs.get("holdings"):
            db.add(
                Transaction(
                    ledger_item_id=item.id,
                    trade_type=Kind.BUY,
                    date=opened,
                    shares=attrs["holdings"],
                    price=attrs.get("purchase_price") or item.current_price,
                )
            )
    db.flush()


def refresh(db, items):
    db.flush()
    histories = history_for(db, [item.id for item in items])
    for item in items:
        txs = histories[item.id]
        if item.category in CASH:
            balance = 0
            for index, tx in enumerate(txs):
                balance += signed(tx)
                if balance < 0 and (index + 1 == len(txs) or txs[index + 1].date != tx.date):
                    raise HTTPException(409, f"Insufficient cash at the end of {tx.date}")
        if item.category in MARKETS:
            if replay(txs).shortfall:
                raise HTTPException(
                    409, "This change would sell more units than you owned on that date"
                )
            if txs:
                item.attributes = {
                    **item.attributes,
                    "date_purchased": txs[0].date.isoformat(),
                    "purchase_price": float(txs[0].price),
                }
    reconcile(db, items, histories)


def check_cash_precision(value):
    if money(value) != decimal(value):
        raise HTTPException(422, "Cash amounts must use whole cents")


def settlement(tx):
    amount = trade_amount(tx.shares, tx.price)
    if amount <= 0:
        raise HTTPException(422, "Linked trades must settle for at least one cent")
    return amount


def cash_leg(db, tx, cash):
    amount = settlement(tx)
    tx.link_id = uuid4().hex
    db.add(
        Transaction(
            ledger_item_id=cash.id,
            date=tx.date,
            link_id=tx.link_id,
            shares=amount,
            price=1,
            trade_type=Kind.WITHDRAW if tx.trade_type == Kind.BUY else Kind.DEPOSIT,
        )
    )


def record(db, item, kind, shares, price, day, funding_id=None, opening=False):
    day = parse_day(day)
    market = item.category in MARKETS
    if not (
        (market and kind in (Kind.BUY, Kind.SELL))
        or (item.category in CASH and kind in (Kind.DEPOSIT, Kind.WITHDRAW))
    ):
        raise HTTPException(422, "Invalid transaction type for this holding")
    if not market:
        check_cash_precision(shares)
    if not opening:
        opening_balance(db, item, day)
    tx = Transaction(
        ledger_item_id=item.id,
        trade_type=kind,
        shares=shares,
        price=price if market else 1,
        date=day,
    )
    db.add(tx)
    affected = [item]
    if funding_id is not None:
        cash = require_item(db, item.user_id, funding_id)
        if not market or cash.category not in CASH or cash.is_liability:
            raise HTTPException(422, "Choose a checking or savings account")
        opening_balance(db, cash, day)
        cash_leg(db, tx, cash)
        affected.append(cash)
    refresh(db, affected)
    return tx


def remove(db, tx):
    item = tx.ledger_item
    rows = [tx]
    if tx.link_id:
        rows = (
            db.query(Transaction)
            .join(LedgerItem)
            .filter(LedgerItem.user_id == item.user_id, Transaction.link_id == tx.link_id)
            .all()
        )
        if len(rows) != 2:
            raise HTTPException(409, "Incomplete linked transaction")
    removed_ids = [row.id for row in rows]
    affected = [row.ledger_item for row in rows]
    for row in rows:
        db.delete(row)
    db.flush()
    remaining = []
    for parent in affected:
        if db.query(Transaction.id).filter_by(ledger_item_id=parent.id).first():
            remaining.append(parent)
        elif parent.category in MARKETS:
            db.delete(parent)
        else:
            parent.value = 0
    refresh(db, remaining)
    return removed_ids
