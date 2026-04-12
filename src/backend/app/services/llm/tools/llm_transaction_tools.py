from sqlalchemy.orm import Session
from datetime import datetime
from app.models.ledger import LedgerItem
from app.routes.transactions import create_transaction, delete_transaction
from app.schemas.transaction import TransactionCreate
import logging

logger = logging.getLogger(__name__)
CURRENT_USER_ID = 1

def handle_add_transaction(arguments: dict, db: Session):
    """Adds a new transaction to an existing ledger item using the official transaction service."""
    asset_name = arguments.get("asset_name")
    
    item = db.query(LedgerItem).filter(
        LedgerItem.user_id == CURRENT_USER_ID,
        LedgerItem.name.ilike(f"%{asset_name}%")
    ).first()
    
    if not item:
        return {"status": "error", "message": f"Asset '{asset_name}' not found. Please create the asset first."}

    try:
        # standardizing input for the TransactionCreate schema
        # We reuse the processing logic inside handle_add_transaction for flexible inputs (shares vs total_value)
        # but ultimately we call the underlying service.
        
        # 1. Price determination
        price = float(arguments.get("price", 1.0))
        
        # 2. Shares determination
        shares = arguments.get("shares")
        if shares is None and "total_value" in arguments:
            shares = float(arguments["total_value"]) / price
        elif shares is not None:
            shares = float(shares)
        else:
            return {"status": "error", "message": "Missing 'shares' or 'total_value'."}

        # 3. Date
        trx_date = datetime.utcnow()
        if arguments.get("date"):
            try:
                trx_date = datetime.fromisoformat(arguments["date"].replace('Z', '+00:00'))
            except: pass

        tx_in = TransactionCreate(
            ledger_item_id=item.id,
            trade_type=arguments.get("trade_type", "BUY").upper(),
            shares=shares,
            price=price,
            date=trx_date
        )
        
        res = create_transaction(transaction=tx_in, db=db)
        return {
            "status": "success",
            "message": f"Successfully recorded {tx_in.trade_type} of {shares} shares for '{asset_name}'",
            "data": res
        }
    except Exception as e:
        logger.error(f"Error in handle_add_transaction refactor: {e}")
        return {"status": "error", "message": str(e)}

def handle_delete_transaction(arguments: dict, db: Session):
    """Deletes a transaction record via official logic."""
    trx_id = int(arguments.get("id"))
    try:
        res = delete_transaction(transaction_id=trx_id, db=db)
        return {
            "status": "success",
            "message": f"Successfully deleted transaction with ID: {trx_id}",
            "data": res
        }
    except Exception as e:
        logger.error(f"Error in handle_delete_transaction refactor: {e}")
        return {"status": "error", "message": str(e)}