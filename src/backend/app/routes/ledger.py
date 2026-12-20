from typing import List

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.local import CURRENT_USER_ID, ensure_owner
from app.models.ledger import LedgerItem
from app.models.transaction import Transaction
from app.schemas.ledger import LedgerItemCreate, LedgerItemResponse, LedgerItemUpdate
from app.services import ledger, tasks
from app.services.portfolio import positions, reconcile
from app.services.transactions import require_item

router = APIRouter()


def ledger_response(item):
    result = LedgerItemResponse.model_validate(item)
    if item.account.portfolio:
        result.attributes = {**(result.attributes or {}), "account_id": item.account_id}
    return result


@router.post("/", response_model=LedgerItemResponse, status_code=status.HTTP_201_CREATED)
def create_ledger_item(
    item: LedgerItemCreate, background_tasks: BackgroundTasks, db: Session = Depends(get_db)
):
    ensure_owner(db)
    db_item = ledger.create_ledger_item(db, item, background_tasks)
    db.commit()
    return ledger_response(db_item)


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
        ledger_response(row.item).model_copy(
            update={"value": row.value, "attributes": row.attributes}
        )
        for row in positions(db, items)
    ]


@router.put("/{item_id}", response_model=LedgerItemResponse)
def update_ledger_item(item_id: int, item_update: LedgerItemUpdate, db: Session = Depends(get_db)):
    item = ledger.update_ledger_item(db, item_id, item_update)
    db.commit()
    return ledger_response(item)


@router.delete("/all", status_code=status.HTTP_204_NO_CONTENT)
def delete_all_ledger_items(db: Session = Depends(get_db)):
    """
    Deletes all line items, accounts, and transactions for the current user.
    """
    from app.models.account import Account

    tasks.guard_removal(db)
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
    db_item = require_item(db, CURRENT_USER_ID, item_id)

    if any(tx.link_id for tx in db_item.transactions):
        raise HTTPException(409, "Remove linked trades before deleting this item")
    tasks.guard_removal(db, f"i{item_id}", holding_id=item_id)
    if not db_item.account.portfolio:
        db.delete(db_item.account)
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
