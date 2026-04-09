from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from typing import List

from app.database import get_db
from app.models.ledger import LedgerItem, LedgerItemType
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

    # Normalize trade type case from potentially lazy clients/LLMs
    normalized_trade_type = item.trade_type.upper() if isinstance(item.trade_type, str) else item.trade_type

    db_transaction = Transaction(
        ledger_item_id=item.ledger_item_id,
        trade_type=normalized_trade_type,
        shares=item.shares,
        price=item.price,
        date=naive_date
    )
    db.add(db_transaction)

    # Update the ledger item totals
    if db_ledger_item.category in (LedgerItemType.EQUITY, LedgerItemType.CRYPTO):
        if db_ledger_item.attributes is None:
            db_ledger_item.attributes = {}
        
        # 1. Update Holdings
        current_holdings = float(db_ledger_item.attributes.get("holdings", 0.0))
        if normalized_trade_type in (TradeType.BUY, TradeType.DEPOSIT):
             new_holdings = current_holdings + item.shares
        elif normalized_trade_type in (TradeType.SELL, TradeType.WITHDRAW):
             new_holdings = current_holdings - item.shares
        else:
             new_holdings = current_holdings
             
        db_ledger_item.attributes["holdings"] = new_holdings
        
        # 2. Update Total Value using CURRENT market price (denormalized in DB)
        # If price is 1.0 (default), we might want to use the transaction price as a fallback if it's the first buy
        effective_price = db_ledger_item.current_price
        if effective_price <= 1.0001 and item.price > 1.0:
            effective_price = item.price
            db_ledger_item.current_price = effective_price
            
        db_ledger_item.value = round(new_holdings * effective_price, 2)
        
        from sqlalchemy.orm.attributes import flag_modified
        flag_modified(db_ledger_item, "attributes")
    else:
        # Cash / Fixed Assets
        if normalized_trade_type in (TradeType.DEPOSIT, TradeType.BUY):
             db_ledger_item.value += item.shares
        elif normalized_trade_type in (TradeType.WITHDRAW, TradeType.SELL):
             db_ledger_item.value -= item.shares
        
        db_ledger_item.current_price = 1.0 # Always 1.0 for non-market items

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

    db_ledger_item = db.query(LedgerItem).filter(
        LedgerItem.id == ledger_id,
        LedgerItem.user_id == CURRENT_USER_ID
    ).first()

    if tx_count <= 1:
        # If this is the last transaction, delete the parent holding entirely.
        if db_ledger_item:
            db.delete(db_ledger_item)
    else:
        # Revert the ledger item totals
        if db_ledger_item:
            if db_ledger_item.category in (LedgerItemType.EQUITY, LedgerItemType.CRYPTO):
                if db_ledger_item.attributes:
                    current_holdings = float(db_ledger_item.attributes.get("holdings", 0.0))
                    # Revert: If it was a BUY, subtract it. If it was a SELL, add it back.
                    if db_transaction.trade_type in (TradeType.BUY, TradeType.DEPOSIT):
                         new_holdings = current_holdings - db_transaction.shares
                    elif db_transaction.trade_type in (TradeType.SELL, TradeType.WITHDRAW):
                         new_holdings = current_holdings + db_transaction.shares
                    else:
                         new_holdings = current_holdings
                         
                    db_ledger_item.attributes["holdings"] = new_holdings
                    # Recalculate value based on new holdings and existing price
                    db_ledger_item.value = round(new_holdings * (db_ledger_item.current_price or 1.0), 2)
                    
                    from sqlalchemy.orm.attributes import flag_modified
                    flag_modified(db_ledger_item, "attributes")
            else:
                # Cash / Fixed Assets
                if db_transaction.trade_type in (TradeType.DEPOSIT, TradeType.BUY):
                     db_ledger_item.value -= db_transaction.shares
                elif db_transaction.trade_type in (TradeType.WITHDRAW, TradeType.SELL):
                     db_ledger_item.value += db_transaction.shares
                
        db.delete(db_transaction)
        
    db.commit()
    return None
