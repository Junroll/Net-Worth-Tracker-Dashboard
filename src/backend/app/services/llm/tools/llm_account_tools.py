from sqlalchemy.orm import Session
from fastapi import BackgroundTasks
from app.routes.ledger import create_ledger_item, update_ledger_item, delete_ledger_item
from app.schemas.ledger import LedgerItemCreate, LedgerItemUpdate
from app.models.ledger import LedgerItem, LedgerItemType
import logging

logger = logging.getLogger(__name__)
CURRENT_USER_ID = 1

def handle_create_account(arguments: dict, db: Session, background_tasks: BackgroundTasks = None):
    """Adds a new ledger item (Asset or Liability) using the official ledger logic."""
    if background_tasks is None:
        background_tasks = BackgroundTasks()

    try:
        # 1. Map flat LLM arguments to nested LedgerItemCreate schema
        name = arguments.get("name")
        value = float(arguments.get("initial_value", 0.0))
        is_liability = bool(arguments.get("is_liability", False))
        category = arguments.get("category", "CASH_CHECKING").upper()
        
        # Build attributes payload
        attr_data = {"type": category}
        
        # Copy relevant optional attributes if provided by LLM
        for key in ["ticker", "purchase_price", "holdings", "date_purchased", "institution", "apy", "interest_rate", "original_loan_amount", "interest_rate_apr"]:
            if key in arguments:
                attr_data[key] = arguments[key]
        

        # Pre-flight Validation to prevent Schema Triggers
        if category in ("EQUITY", "CRYPTO") and not attr_data.get("ticker"):
            return {"status": "error", "message": f"Ticker is REQUIRED for {category} assets. Please ask the user for the ticker symbol."}
        if category in ("MORTGAGE", "AUTO_LOAN", "CREDIT_CARD") and "interest_rate" not in attr_data and "interest_rate_apr" not in attr_data:
            return {"status": "error", "message": f"Interest rate is REQUIRED for {category}. Please ask the user for the rate."}
        
        # Fallbacks for mandatory schema fields if the LLM was sparse
        if "ticker" in attr_data:
            if "purchase_price" not in attr_data: attr_data["purchase_price"] = value / attr_data.get("holdings", 1.0) if attr_data.get("holdings", 0) > 0 else value
            if "holdings" not in attr_data: attr_data["holdings"] = 1.0
            if "date_purchased" not in attr_data: attr_data["date_purchased"] = "2026-04-11" # Target today

        item_in = LedgerItemCreate(
            name=name,
            value=value,
            is_liability=is_liability,
            attributes=attr_data
        )

        res = create_ledger_item(item=item_in, background_tasks=background_tasks, db=db)
        return {
            "status": "success",
            "message": f"Successfully created {category} item: {name}",
            "data": res
        }
    except Exception as e:
        logger.error(f"Error in handle_create_account: {e}")
        return {"status": "error", "message": f"Validation Error: {str(e)}. Ensure you provide all required fields (Ticker, Category, Value)."}

def handle_update_account(arguments: dict, db: Session):
    """Updates the balance of an existing account via official ledger logic."""
    asset_name = arguments.get("asset_name")
    new_value = float(arguments.get("value"))
    
    item = db.query(LedgerItem).filter(
        LedgerItem.user_id == CURRENT_USER_ID,
        LedgerItem.name.ilike(f"%{asset_name}%")
    ).first()
    
    if not item:
        return {"status": "error", "message": f"Account '{asset_name}' not found."}

    try:
        update_in = LedgerItemUpdate(value=new_value)
        res = update_ledger_item(item_id=item.id, item_update=update_in, db=db)
        return {
            "status": "success",
            "message": f"Successfully updated balance for '{asset_name}' to {new_value}",
            "data": res
        }
    except Exception as e:
        logger.error(f"Error in handle_update_account refactor: {e}")
        return {"status": "error", "message": str(e)}

def handle_change_interest_rate(arguments: dict, db: Session):
    """Updates the interest rate for an account or liability."""
    asset_name = arguments.get("asset_name")
    rate = float(arguments.get("rate"))
    
    item = db.query(LedgerItem).filter(
        LedgerItem.user_id == CURRENT_USER_ID,
        LedgerItem.name.ilike(f"%{asset_name}%")
    ).first()
    
    if not item:
        return {"status": "error", "message": f"Account matching '{asset_name}' not found."}

    try:
        # Reconstruct attributes with new rate
        attrs = dict(item.attributes or {})
        if item.category == LedgerItemType.CREDIT_CARD:
            attrs["interest_rate_apr"] = rate
        elif item.category in (LedgerItemType.MORTGAGE, LedgerItemType.AUTO_LOAN):
            attrs["interest_rate"] = rate
        else:
            attrs["apy"] = rate
        
        update_in = LedgerItemUpdate(attributes=attrs)
        res = update_ledger_item(item_id=item.id, item_update=update_in, db=db)
        return {
            "status": "success",
            "message": f"Successfully updated interest rate for '{asset_name}' to {rate}%",
            "data": res
        }
    except Exception as e:
        logger.error(f"Error in handle_change_interest_rate refactor: {e}")
        return {"status": "error", "message": str(e)}

def handle_delete_ledger_item(arguments: dict, db: Session):
    """Deletes an existing ledger item (Asset or Liability) via official logic."""
    asset_name = arguments.get("asset_name")
    
    item = db.query(LedgerItem).filter(
        LedgerItem.user_id == CURRENT_USER_ID,
        LedgerItem.name.ilike(f"%{asset_name}%")
    ).first()
    
    if not item:
        return {"status": "error", "message": f"Account '{asset_name}' not found."}

    try:
        res = delete_ledger_item(item_id=item.id, db=db)
        return {
            "status": "success",
            "message": f"Successfully deleted ledger item: {asset_name}",
            "data": res
        }
    except Exception as e:
        logger.error(f"Error in handle_delete_ledger_item: {e}")
        return {"status": "error", "message": str(e)}
