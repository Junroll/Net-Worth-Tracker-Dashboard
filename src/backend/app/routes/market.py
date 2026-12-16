from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.services.history import daily, investments, market_totals
from app.services.portfolio import CASH, portfolio, totals

from ..database import get_db
from ..models.ledger import LedgerItemType

router = APIRouter()

CURRENT_USER_ID = 1


@router.get("/portfolio-value")
def get_portfolio_value(db: Session = Depends(get_db)):
    rows = portfolio(db, CURRENT_USER_ID)
    assets, liabilities = totals(rows)
    distribution = {}
    items = []
    for row in rows:
        item = row.item
        category = item.category.value
        if not item.is_liability:
            distribution[category] = distribution.get(category, 0) + row.value
        items.append(
            {
                "id": item.id,
                "name": item.name,
                "category": category,
                "is_liability": bool(item.is_liability),
                "current_value": row.value,
                "attributes": row.attributes,
                "created_at": item.created_at.isoformat() if item.created_at else None,
            }
        )
    return {
        "total_net_worth": round(assets - liabilities, 2),
        "total_assets": assets,
        "total_liabilities": liabilities,
        "items": items,
        "distribution": [{"name": k, "value": round(v, 2)} for k, v in distribution.items()],
    }


@router.get("/distribution")
def get_wealth_distribution(db: Session = Depends(get_db)):
    return get_portfolio_value(db)["distribution"]


@router.get("/equities/total-history")
def get_total_equity_history(timeframe: str = Query("1M"), db: Session = Depends(get_db)):
    return market_totals(db, CURRENT_USER_ID, timeframe, LedgerItemType.EQUITY)


@router.get("/equities/history")
def get_investments_history(timeframe: str = Query("1M"), db: Session = Depends(get_db)):
    return investments(db, CURRENT_USER_ID, LedgerItemType.EQUITY, timeframe)


@router.get("/cash/total-history")
def get_total_cash_history(timeframe: str = Query("1M"), db: Session = Depends(get_db)):
    return daily(db, CURRENT_USER_ID, timeframe, CASH)


@router.get("/portfolio-history")
def get_portfolio_history(timeframe: str = Query("1M"), db: Session = Depends(get_db)):
    return daily(db, CURRENT_USER_ID, timeframe)
