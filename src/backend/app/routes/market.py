from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from sqlalchemy import func
import os
from datetime import datetime, timedelta
import pytz
import finnhub
from dotenv import load_dotenv
from ..database import get_db
from ..models.ledger import LedgerItem, LedgerItemType
from ..models.equity import EquityHistory

load_dotenv()

router = APIRouter()

FINNHUB_API_KEY = os.getenv("FINNHUB_API_KEY")
finnhub_client = finnhub.Client(api_key=FINNHUB_API_KEY) if FINNHUB_API_KEY else None

CURRENT_USER_ID = 1

@router.get("/portfolio-value")
def get_portfolio_value(db: Session = Depends(get_db)):
    """
    Calculates total net worth by fetching live stock prices for INVESTMENT 
    and adding them to static LedgerItem values.
    """
    items = db.query(LedgerItem).filter(LedgerItem.user_id == CURRENT_USER_ID).all()
    
    total_value = 0.0
    item_breakdown = []

    for item in items:
        current_value = item.value
        
        # If it's a stock and we have Finnhub configured
        if item.category == LedgerItemType.EQUITY and item.attributes and item.attributes.get("ticker") and finnhub_client:
            ticker = item.attributes.get("ticker")
            try:
                quote = finnhub_client.quote(ticker)
                # 'c' is current price in Finnhub response
                if quote and 'c' in quote and quote['c'] > 0:
                    current_price = quote['c']
                    holdings = item.attributes.get("holdings", 1.0)
                    current_value = current_price * holdings
                    
                    # Store updated value in DB cache silently
                    item.value = current_value
                    db.commit()
            except Exception as e:
                print(f"Error fetching {ticker}: {e}")
                # Fallback to last known value natively stored
        
        if item.is_liability:
            total_value -= current_value
        else:
            total_value += current_value
        
        item_breakdown.append({
            "id": item.id,
            "name": item.name,
            "category": item.category.value,
            "is_liability": bool(item.is_liability),
            "current_value": current_value,
            "attributes": item.attributes,
            "created_at": item.created_at.isoformat() if item.created_at else None
        })

    return {
        "total_net_worth": total_value,
        "items": item_breakdown
    }

@router.get("/distribution")
def get_wealth_distribution(db: Session = Depends(get_db)):
    """
    Groups portfolio value by LedgerItemType grouping for the Pie Chart.
    """
    portfolio = get_portfolio_value(db)
    
    distribution = {}
    for item in portfolio["items"]:
        # Only chart physical assets, not liabilities
        if not item["is_liability"]:
            a_type = item["category"]
            if a_type not in distribution:
                distribution[a_type] = 0.0
            distribution[a_type] += item["current_value"]
        
    return [{"name": k, "value": v} for k, v in distribution.items()]


TIMEFRAME_DAYS = {
    "1D": 1,
    "1W": 7,
    "1M": 30,
    "YTD": None,
    "1Y": 365,
    "5Y": 1825,
    "MAX": 99999,
}

def get_downsampled_history(db: Session, ticker: str, timeframe: str) -> list:
    """Fetch and downsample historical data for a ticker."""
    eastern = pytz.timezone('US/Eastern')
    now = datetime.now(eastern)
    
    default_start = datetime(2000, 1, 1, tzinfo=eastern)
    end_date = datetime.now(eastern)
    
    if timeframe == "MAX" or timeframe not in TIMEFRAME_DAYS:
        start_date = default_start
    elif timeframe == "YTD":
        start_date = now.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
    else:
        start_date = now - timedelta(days=TIMEFRAME_DAYS[timeframe])
        
    records = db.query(EquityHistory).filter(
        EquityHistory.ticker == ticker,
        EquityHistory.date >= start_date.astimezone(pytz.utc)
    ).order_by(EquityHistory.date.asc()).all()
    
    if not records:
        return []

    downsampled = {}
    
    for r in records:
        dt = r.date.astimezone(eastern) if r.date.tzinfo else pytz.utc.localize(r.date).astimezone(eastern)
        
        if timeframe == "1D":
             key = dt.strftime('%Y-%m-%d %H:%M')
        elif timeframe == "1W":
             key = dt.strftime('%Y-%m-%d %H:00')
        elif timeframe in ["1M", "YTD", "1Y"]:
             key = dt.strftime('%Y-%m-%d')
        elif timeframe == "5Y":
             key = dt.strftime('%Y-%W')
        else: # MAX
             key = dt.strftime('%Y-%m')
             
        downsampled[key] = {
             "date": dt.isoformat(),
             "close": round(r.close_price, 2)
        }
        
    sorted_keys = sorted(downsampled.keys())
    return [downsampled[k] for k in sorted_keys]


@router.get("/equities/history")
def get_investments_history(timeframe: str = Query("1M"), db: Session = Depends(get_db)):
    """
    Returns portfolio holdings from DB with real historical price data.
    """
    items = db.query(LedgerItem).filter(
        LedgerItem.user_id == CURRENT_USER_ID,
        LedgerItem.category == LedgerItemType.EQUITY,
    ).all()

    holdings = []
    for idx, item in enumerate(items):
        attrs = item.attributes or {}
        ticker = attrs.get("ticker")
        if not ticker:
            continue

        quantity = attrs.get("holdings", 1.0)
        purchase_price = attrs.get("purchase_price", item.value / max(quantity, 1))
        date_purchased = attrs.get("date_purchased") or (item.created_at.date().isoformat() if item.created_at else None)

        history = get_downsampled_history(db, ticker, timeframe)

        current_price = history[-1]["close"] if history else purchase_price
        pnl = round((current_price - purchase_price) * quantity, 2)
        pnl_pct = round(((current_price - purchase_price) / purchase_price) * 100, 2) if purchase_price else 0

        holdings.append({
            "name": item.name,
            "ticker": ticker,
            "quantity": quantity,
            "purchase_price": purchase_price,
            "current_price": current_price,
            "pnl": pnl,
            "pnl_pct": pnl_pct,
            "date_purchased": date_purchased,
            "history": history,
        })

    last_updated_record = db.query(func.max(EquityHistory.date)).scalar()
    last_updated = last_updated_record.isoformat() + "Z" if last_updated_record else None

    total_value = sum(h["current_price"] * h["quantity"] for h in holdings)
    total_pnl = sum(h["pnl"] for h in holdings)

    return {
        "holdings": holdings,
        "summary": {
            "total_value": round(total_value, 2),
            "total_pnl": round(total_pnl, 2),
            "total_holdings": len(holdings),
            "last_updated": last_updated
        },
    }
