"""Ledger item lifecycle and linked opening trade edits. The route owns the commit."""

from fastapi import HTTPException

from app.local import CURRENT_USER_ID
from app.models.account import Account, inferred_type
from app.models.ledger import LedgerItem
from app.models.transaction import TradeType, Transaction
from app.services import market_data, tasks
from app.services.books import decimal, today
from app.services.portfolio import CASH, MARKETS
from app.services.transactions import (
    check_cash_precision,
    parse_day,
    record,
    refresh,
    require_item,
    settlement,
)


def owner_account(db, parent_id, name, category, liability):
    if parent_id is None:
        return Account(
            user_id=CURRENT_USER_ID,
            name=name,
            portfolio=False,
            account_type=inferred_type(name, False, category, liability),
        )
    account = db.get(Account, parent_id)
    if not account or account.user_id != CURRENT_USER_ID or not account.portfolio:
        raise HTTPException(422, "Choose an existing investment account")
    return account


def create_ledger_item(db, item, background_tasks):
    attrs = item.attributes.model_dump(mode="json")
    category = item.attributes.type
    if attrs.get("date_purchased"):
        attrs["date_purchased"] = parse_day(attrs["date_purchased"]).isoformat()
    day = attrs.get("date_purchased") or today()
    if item.funding_id is not None and category not in MARKETS:
        raise HTTPException(422, "Funding only applies to trades")
    if category in MARKETS:
        attrs["ticker"] = attrs["ticker"].strip().upper()
        if not attrs["ticker"]:
            raise HTTPException(422, "A symbol is required")
    db_item = LedgerItem(
        account=owner_account(
            db, attrs.pop("account_id", None), item.name, category, item.is_liability
        ),
        user_id=CURRENT_USER_ID,
        name=item.name,
        category=category,
        value=item.value,
        is_liability=int(item.is_liability),
        attributes=attrs,
        current_price=float(attrs.get("purchase_price", 1)),
    )
    db.add(db_item)
    db.flush()
    if category in MARKETS:
        record(
            db,
            db_item,
            TradeType.BUY,
            attrs["holdings"],
            attrs["purchase_price"],
            day,
            item.funding_id,
            opening=True,
        )
        background_tasks.add_task(market_data.backfill_symbol, category, attrs["ticker"])
    elif category in CASH and item.value > 0:
        record(db, db_item, TradeType.DEPOSIT, item.value, 1, day, opening=True)
    return db_item


def update_ledger_item(db, item_id, item_update):
    item = require_item(db, CURRENT_USER_ID, item_id)
    changes = item_update.model_dump(mode="json", exclude_unset=True, exclude_none=True)
    attrs = changes.pop("attributes", {})
    if attrs.get("type", item.category) != item.category:
        raise HTTPException(409, "Changing the type of an existing holding is unsupported")
    if attrs.get("date_purchased"):
        attrs["date_purchased"] = parse_day(attrs["date_purchased"]).isoformat()
    if "account_id" in attrs:
        parent_id = attrs.pop("account_id")
        if parent_id != item.account_id:
            tasks.guard_removal(db, f"i{item_id}", holding_id=item_id)
            old = item.account
            item.account = owner_account(db, parent_id, item.name, item.category, item.is_liability)
            if not old.portfolio:
                db.delete(old)
    if "name" in changes and not item.account.portfolio:
        item.account.name = changes["name"]
    original_units = (item.attributes or {}).get("holdings")
    if attrs:
        item.attributes = {**(item.attributes or {}), **attrs}
    for key, value in changes.items():
        setattr(item, key, value)
    if item.category in MARKETS or item.category in CASH:
        txs = db.query(Transaction).filter_by(ledger_item_id=item.id).all()
        if len(txs) > 1 and item.category in MARKETS and attrs:
            first = min(txs, key=lambda tx: (tx.date, tx.id))
            if (
                decimal(attrs["holdings"]) != decimal(original_units or 0)
                or decimal(attrs["purchase_price"]) != decimal(first.price)
                or attrs["date_purchased"] != first.date.isoformat()
            ):
                raise HTTPException(409, "Use individual trades to change a multi-trade position")
        if len(txs) == 1:
            tx = txs[0]
            if item.category in MARKETS:
                tx.shares = attrs.get("holdings", tx.shares)
                tx.price = attrs.get("purchase_price", tx.price)
            elif tx.link_id and ("value" in changes or "date_purchased" in attrs):
                raise HTTPException(409, "Edit the linked investment instead")
            elif tx.trade_type == TradeType.DEPOSIT and "value" in changes:
                check_cash_precision(changes["value"])
                tx.shares = changes["value"]
            if attrs.get("date_purchased"):
                tx.date = parse_day(attrs["date_purchased"])
            if tx.link_id and item.category in MARKETS:
                other = (
                    db.query(Transaction)
                    .join(LedgerItem)
                    .filter(
                        Transaction.link_id == tx.link_id,
                        Transaction.id != tx.id,
                        LedgerItem.user_id == CURRENT_USER_ID,
                    )
                    .one()
                )
                other.shares = settlement(tx)
                other.date = tx.date
                refresh(db, [other.ledger_item])
        if txs:
            refresh(db, [item])
    return item
