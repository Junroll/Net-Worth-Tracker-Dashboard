from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.local import CURRENT_USER_ID
from app.services.history import investments, market_totals

from ..database import get_db
from ..models.ledger import LedgerItemType

router = APIRouter()


@router.get("/history")
def get_crypto_history(timeframe: str = Query("1M"), db: Session = Depends(get_db)):
    return investments(db, CURRENT_USER_ID, LedgerItemType.CRYPTO, timeframe)


@router.get("/total-history")
def get_total_crypto_history(timeframe: str = Query("1M"), db: Session = Depends(get_db)):
    return market_totals(db, CURRENT_USER_ID, timeframe, LedgerItemType.CRYPTO)
