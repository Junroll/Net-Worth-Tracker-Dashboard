from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from typing import List, Any, Dict

from app.database import get_db
from app.models.ledger import LedgerItem
from app.schemas.ledger import LedgerItemCreate, LedgerItemResponse
from app.seed import seed_db

router = APIRouter()

# TODO: For a proper user tracking app, we would normally fetch the current user
# via a dependency (e.g., get_current_user). For now, hardcoding user_id=1.
TEMP_USER_ID = 1

@router.post("/", response_model=LedgerItemResponse, status_code=status.HTTP_201_CREATED)
def create_ledger_item(item: LedgerItemCreate, db: Session = Depends(get_db)):
    """
    Creates a new asset or liability line item in the ledger.
    """
    # Isolate attributes (polymorphic payload)
    attributes_dict = item.attributes.model_dump()
    
    # Extract the category from the discriminator
    category = item.attributes.type

    db_item = LedgerItem(
        user_id=TEMP_USER_ID,
        name=item.name,
        category=category,
        value=item.value,
        is_liability=1 if item.is_liability else 0,
        attributes=attributes_dict
    )
    
    db.add(db_item)
    db.commit()
    db.refresh(db_item)
    return db_item

@router.get("/", response_model=List[LedgerItemResponse])
def get_ledger_items(skip: int = 0, limit: int = 100, db: Session = Depends(get_db)):
    """
    Retrieves all ledger items for the current user.
    """
    items = db.query(LedgerItem).filter(LedgerItem.user_id == TEMP_USER_ID).offset(skip).limit(limit).all()
    # SQLAlchemy boolean handling mapping (0 -> False, 1 -> True)
    for item in items:
        item.is_liability = bool(item.is_liability)
    return items

@router.get("/llm-context", response_model=Dict[str, Any])
def get_ledger_context_for_llm(db: Session = Depends(get_db)):
    """
    FUTURE-PROOFING: A structured, verbose readout of all financial state.
    This aggregates all items, structured cleanly for an LLM to ingest natively
    as a prompt context without parsing generic SQL rows.
    """
    items = db.query(LedgerItem).filter(LedgerItem.user_id == TEMP_USER_ID).all()
    
    context = {
        "statement_date": "CURRENT_TIMESTAMP", # Can be replaced dynamically later
        "financial_summary": {
            "total_assets": sum([item.value for item in items if item.is_liability == 0]),
            "total_liabilities": sum([item.value for item in items if item.is_liability == 1])
        },
        "assets": [],
        "liabilities": []
    }
    
    for item in items:
        verbose_item = {
            "name": item.name,
            "category": item.category.value,
            "value": item.value,
            "details": item.attributes
        }
        if item.is_liability == 1:
            context["liabilities"].append(verbose_item)
        else:
            context["assets"].append(verbose_item)
            
    # Calculate net worth inside summary
    context["financial_summary"]["net_worth"] = context["financial_summary"]["total_assets"] - context["financial_summary"]["total_liabilities"]

    return context

@router.post("/reset", status_code=status.HTTP_200_OK)
def reset_ledger_to_seed(db: Session = Depends(get_db)):
    """
    Clears all ledger items for the current user and regenerates the initial seed data.
    """
    db.query(LedgerItem).filter(LedgerItem.user_id == TEMP_USER_ID).delete()
    db.commit()
    seed_db()
    return {"message": "Ledger reset to seed state successfully."}
