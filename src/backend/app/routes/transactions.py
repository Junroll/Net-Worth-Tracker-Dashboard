from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from typing import List

from app.database import get_db
from app.models.ledger import LedgerItem
from app.models.transaction import Transaction, TradeType
from app.schemas.transaction import TransactionCreate, TransactionResponse

router = APIRouter()

CURRENT_USER_ID = 1

@router.post("/", response_model=TransactionResponse, status_code=status.HTTP_201_CREATED)
def create_transaction(item: TransactionCreate, db: Session = Depends(get_db)):
    # Verify ledger item exists and belongs to user
    db_ledger_item = db.query(LedgerItem).filter(LedgerItem.id == item.ledger_item_id, LedgerItem.user_id == CURRENT_USER_ID).first()
    if not db_ledger_item:
        raise HTTPException(status_code=404, detail="Ledger item not found")

    # Ensure date is naive (no timezone) for database compatibility
    # if it comes in with a timezone (e.g. from Pydantic parsing 'Z')
    naive_date = item.date.replace(tzinfo=None) if item.date.tzinfo else item.date

    db_transaction = Transaction(
        ledger_item_id=item.ledger_item_id,
        trade_type=item.trade_type,
        shares=item.shares,
        price=item.price,
        date=naive_date
    )
    db.add(db_transaction)
    db.commit()
    db.refresh(db_transaction)
    return db_transaction

@router.get("/{ledger_id}", response_model=List[TransactionResponse])
def get_transactions(ledger_id: int, db: Session = Depends(get_db)):
    # Verify ledger item exists and belongs to user
    db_ledger_item = db.query(LedgerItem).filter(LedgerItem.id == ledger_id, LedgerItem.user_id == CURRENT_USER_ID).first()
    if not db_ledger_item:
        raise HTTPException(status_code=404, detail="Ledger item not found")

    transactions = db.query(Transaction).filter(Transaction.ledger_item_id == ledger_id).order_by(Transaction.date.desc(), Transaction.id.desc()).all()
    return transactions

@router.delete("/{transaction_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_transaction(transaction_id: int, db: Session = Depends(get_db)):
    # Delete the transaction
    db_transaction = db.query(Transaction).join(LedgerItem).filter(
        Transaction.id == transaction_id, 
        LedgerItem.user_id == CURRENT_USER_ID
    ).first()

    if not db_transaction:
        raise HTTPException(status_code=404, detail="Transaction not found")

    ledger_id = db_transaction.ledger_item_id
    tx_count = db.query(Transaction).filter(Transaction.ledger_item_id == ledger_id).count()

    if tx_count <= 1:
        # If this is the last transaction, delete the parent holding entirely.
        # This prevents "empty" assets from cluttering the ledger with zero trades.
        # Explicitly check user_id again for defense-in-depth.
        db_ledger_item = db.query(LedgerItem).filter(
            LedgerItem.id == ledger_id,
            LedgerItem.user_id == CURRENT_USER_ID
        ).first()
        if db_ledger_item:
            db.delete(db_ledger_item)
    else:
        db.delete(db_transaction)
        
    db.commit()
    return None
