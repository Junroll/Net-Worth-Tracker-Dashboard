from typing import List

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import SessionLocal, get_db
from app.models.ledger import LedgerItem, LedgerItemType
from app.models.transaction import TradeType, Transaction
from app.schemas.ledger import LedgerItemCreate, LedgerItemResponse, LedgerItemUpdate
from app.services.books import decimal, money, today
from app.services.market_data import fetch_and_store_historical_data
from app.services.portfolio import CASH, MARKETS, positions, reconcile
from app.services.transactions import parse_day, record, refresh, require_item
from scripts.seed import seed_db

router = APIRouter()

# TODO: For a proper user tracking app, we would normally fetch the current user
# via a dependency (e.g., get_current_user). For now, hardcoding user_id=1.
CURRENT_USER_ID = 1


def background_fetch_ticker(ticker: str):
    db_session = SessionLocal()
    try:
        fetch_and_store_historical_data(db_session, [ticker])
    finally:
        db_session.close()


def background_fetch_crypto_ticker(ticker: str):
    from app.services.crypto_data import fetch_and_store_historical_crypto_data

    db_session = SessionLocal()
    try:
        fetch_and_store_historical_crypto_data(db_session, [ticker])
    finally:
        db_session.close()


@router.post("/", response_model=LedgerItemResponse, status_code=status.HTTP_201_CREATED)
def create_ledger_item(
    item: LedgerItemCreate, background_tasks: BackgroundTasks, db: Session = Depends(get_db)
):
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
        fetch = (
            background_fetch_ticker
            if category == LedgerItemType.EQUITY
            else background_fetch_crypto_ticker
        )
        background_tasks.add_task(fetch, attrs["ticker"])
    elif category in CASH and item.value > 0:
        record(db, db_item, TradeType.DEPOSIT, item.value, 1, day, opening=True)
    db.commit()
    return db_item


@router.get("/", response_model=List[LedgerItemResponse])
def get_ledger_items(skip: int = 0, limit: int = 100, db: Session = Depends(get_db)):
    items = (
        db.query(LedgerItem)
        .filter(LedgerItem.user_id == CURRENT_USER_ID)
        .order_by(LedgerItem.id)
        .offset(skip)
        .limit(limit)
        .all()
    )
    return [
        LedgerItemResponse.model_validate(row.item).model_copy(
            update={"value": row.value, "attributes": row.attributes}
        )
        for row in positions(db, items)
    ]


@router.put("/{item_id}", response_model=LedgerItemResponse)
def update_ledger_item(item_id: int, item_update: LedgerItemUpdate, db: Session = Depends(get_db)):
    item = require_item(db, CURRENT_USER_ID, item_id)
    changes = item_update.model_dump(mode="json", exclude_unset=True, exclude_none=True)
    attrs = changes.pop("attributes", {})
    if attrs.get("type", item.category) != item.category:
        raise HTTPException(409, "Changing the type of an existing holding is unsupported")
    if attrs.get("date_purchased"):
        attrs["date_purchased"] = parse_day(attrs["date_purchased"]).isoformat()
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
                if money(changes["value"]) != decimal(changes["value"]):
                    raise HTTPException(422, "Cash amounts must use whole cents")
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
                other.shares = money(decimal(tx.shares) * decimal(tx.price))
                if other.shares <= 0:
                    raise HTTPException(422, "Linked trades must settle for at least one cent")
                other.date = tx.date
                refresh(db, [other.ledger_item])
        if txs:
            refresh(db, [item])
    db.commit()
    return item


@router.delete("/all", status_code=status.HTTP_204_NO_CONTENT)
def delete_all_ledger_items(db: Session = Depends(get_db)):
    """
    Deletes all line items, accounts, and transactions for the current user.
    """
    from app.models.account import Account
    from app.models.transaction import Transaction

    # 1. Delete all transactions
    # (Though LedgerItem has a cascade, manual delete is safer for a full reset)
    db.query(Transaction).filter(
        Transaction.ledger_item_id.in_(
            db.query(LedgerItem.id).filter(LedgerItem.user_id == CURRENT_USER_ID)
        )
    ).delete(synchronize_session=False)

    # 2. Delete all ledger items
    db.query(LedgerItem).filter(LedgerItem.user_id == CURRENT_USER_ID).delete(
        synchronize_session=False
    )

    # 3. Delete all accounts
    db.query(Account).filter(Account.user_id == CURRENT_USER_ID).delete(synchronize_session=False)

    db.commit()
    return None


@router.delete("/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_ledger_item(item_id: int, db: Session = Depends(get_db)):
    """
    Deletes a specific line item from the ledger.
    """
    db_item = (
        db.query(LedgerItem)
        .filter(LedgerItem.id == item_id, LedgerItem.user_id == CURRENT_USER_ID)
        .first()
    )

    if not db_item:
        raise HTTPException(status_code=404, detail="Ledger item not found")

    if any(tx.link_id for tx in db_item.transactions):
        raise HTTPException(409, "Remove linked trades before deleting this item")
    db.delete(db_item)
    db.commit()
    return None


@router.post("/sync")
def sync_ledger_totals(db: Session = Depends(get_db)):
    items = db.query(LedgerItem).filter(LedgerItem.user_id == CURRENT_USER_ID).all()
    reconcile(db, items)
    db.commit()
    return {
        "status": "success",
        "message": f"Synced {len(items)} ledger items with transaction history.",
    }


@router.post("/reset", status_code=status.HTTP_200_OK)
def reset_ledger_to_seed(db: Session = Depends(get_db)):
    """
    Clears all ledger items for the current user and regenerates the initial seed data.
    """
    delete_all_ledger_items(db)
    seed_db()
    return {"message": "Ledger reset to seed state successfully."}
