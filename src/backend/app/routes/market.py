from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
import os
import finnhub
from dotenv import load_dotenv
from ..database import get_db
from ..models.ledger import LedgerItem, LedgerItemType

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
        if item.category == LedgerItemType.INVESTMENT and item.attributes and item.attributes.get("ticker") and finnhub_client:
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
        
    # Format for Recharts/PieChart: [{"name": "CASH_SAVINGS", "value": 15000}, ...]
    return [{"name": k, "value": v} for k, v in distribution.items()]
