from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.local import CURRENT_USER_ID
from app.services.history import daily, investments, market_totals
from app.services.portfolio import CASH, portfolio, portfolio_summary

from ..database import get_db
from ..models.ledger import LedgerItemType

router = APIRouter()


@router.get("/portfolio-value")
def get_portfolio_value(db: Session = Depends(get_db)):
    rows = portfolio(db, CURRENT_USER_ID)
    return portfolio_summary(rows)


@router.get("/distribution")
def get_wealth_distribution(db: Session = Depends(get_db)):
    return portfolio_summary(portfolio(db, CURRENT_USER_ID))["distribution"]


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
