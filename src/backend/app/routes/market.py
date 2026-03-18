from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
import os
import random
import math
from datetime import datetime, timedelta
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


def _generate_price_history(seed: int, base_price: float, days: int = 730):
    """Generate reproducible daily price history using geometric brownian motion."""
    rng = random.Random(seed)
    prices = []
    price = base_price * rng.uniform(0.7, 0.95)  # start below current price
    today = datetime.now().date()
    start_date = today - timedelta(days=days)

    for d in range(days):
        date = start_date + timedelta(days=d)
        # Skip weekends
        if date.weekday() >= 5:
            continue
        drift = 0.0003
        volatility = 0.02
        shock = rng.gauss(0, 1)
        price = price * math.exp(drift + volatility * shock)
        prices.append({
            "date": date.isoformat(),
            "close": round(price, 2),
            "open": round(price * rng.uniform(0.995, 1.005), 2),
            "high": round(price * rng.uniform(1.0, 1.02), 2),
            "low": round(price * rng.uniform(0.98, 1.0), 2),
            "volume": rng.randint(5_000_000, 80_000_000),
        })
    return prices


PERIOD_DAYS = {
    "1D": 1,
    "1W": 7,
    "1M": 30,
    "6M": 182,
    "YTD": None,  # calculated dynamically
    "1Y": 365,
    "5Y": 1825,
    "MAX": 99999,
}


def _filter_history(history: list, period: str) -> list:
    """Filter full history to the requested time window."""
    if period == "MAX" or period not in PERIOD_DAYS:
        return history
    if period == "YTD":
        year_start = datetime.now().date().replace(month=1, day=1).isoformat()
        return [p for p in history if p["date"] >= year_start]
    days = PERIOD_DAYS[period]
    cutoff = (datetime.now().date() - timedelta(days=days)).isoformat()
    return [p for p in history if p["date"] >= cutoff]


@router.get("/investments/history")
def get_investments_history(period: str = "1M", db: Session = Depends(get_db)):
    """
    Returns portfolio holdings from DB with mock historical price data.
    Response mirrors typical finance API shape for easy swap-in.
    """
    items = db.query(LedgerItem).filter(
        LedgerItem.user_id == CURRENT_USER_ID,
        LedgerItem.category == LedgerItemType.INVESTMENT,
    ).all()

    holdings = []
    for idx, item in enumerate(items):
        attrs = item.attributes or {}
        ticker = attrs.get("ticker")
        if not ticker:
            continue

        quantity = attrs.get("holdings", 1.0)
        purchase_price = attrs.get("purchase_price", item.value / max(quantity, 1))
        date_purchased = item.created_at.date().isoformat() if item.created_at else None

        # Generate full 2-year history, then filter by period
        seed = hash(ticker) & 0xFFFFFF
        full_history = _generate_price_history(seed, purchase_price)
        history = _filter_history(full_history, period)

        current_price = full_history[-1]["close"] if full_history else purchase_price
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

    total_value = sum(h["current_price"] * h["quantity"] for h in holdings)
    total_pnl = sum(h["pnl"] for h in holdings)

    return {
        "holdings": holdings,
        "summary": {
            "total_value": round(total_value, 2),
            "total_pnl": round(total_pnl, 2),
            "total_holdings": len(holdings),
        },
    }
