from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.local import CURRENT_USER_ID
from app.models.ledger import LedgerItem
from app.models.transaction import Transaction
from app.schemas.transaction import TransactionCreate, TransactionResponse
from app.services.books import Book, history_for, money
from app.services.portfolio import MARKETS
from app.services.transactions import record, remove, require_item

router = APIRouter()


@router.post("/", response_model=TransactionResponse, status_code=status.HTTP_201_CREATED)
def create_transaction(item: TransactionCreate, db: Session = Depends(get_db)):
    holding = require_item(db, CURRENT_USER_ID, item.ledger_item_id)
    tx = record(db, holding, item.trade_type, item.shares, item.price, item.date, item.funding_id)
    db.commit()
    return tx


@router.get("/{ledger_id}", response_model=list[TransactionResponse])
def get_transactions(ledger_id: int, db: Session = Depends(get_db)):
    item = require_item(db, CURRENT_USER_ID, ledger_id)
    book = Book()
    rows = []
    for tx in history_for(db, [ledger_id])[ledger_id]:
        book.apply(tx)
        response = TransactionResponse.model_validate(tx)
        response.running_balance = float(
            money(book.basis if item.category in MARKETS else book.units)
        )
        rows.append(response)
    return rows[::-1]


@router.delete("/{transaction_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_transaction(transaction_id: int, db: Session = Depends(get_db)):
    tx = (
        db.query(Transaction)
        .join(LedgerItem)
        .filter(Transaction.id == transaction_id, LedgerItem.user_id == CURRENT_USER_ID)
        .first()
    )
    if tx is None:
        raise HTTPException(404, "Transaction not found")
    remove(db, tx)
    db.commit()
