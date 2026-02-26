from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
import os
import finnhub
from dotenv import load_dotenv
from ..database import get_db
from ..models.asset import Asset, AssetType

load_dotenv()

router = APIRouter()

FINNHUB_API_KEY = os.getenv("FINNHUB_API_KEY")
finnhub_client = finnhub.Client(api_key=FINNHUB_API_KEY) if FINNHUB_API_KEY else None

CURRENT_USER_ID = 1

@router.get("/portfolio-value")
def get_portfolio_value(db: Session = Depends(get_db)):
    """
    Calculates total net worth by fetching live stock prices for STOCK 
    and adding them to static Asset values like CASH or REAL_ESTATE.
    """
    assets = db.query(Asset).filter(Asset.user_id == CURRENT_USER_ID).all()
    
    total_value = 0.0
    asset_breakdown = []

    for asset in assets:
        current_price = asset.price_per_unit
        
        # If it's a stock and we have Finnhub configured
        if asset.type == AssetType.STOCK and asset.ticker and finnhub_client:
            try:
                quote = finnhub_client.quote(asset.ticker)
                # 'c' is current price in Finnhub response
                if quote and 'c' in quote and quote['c'] > 0:
                     current_price = quote['c']
            except Exception as e:
                print(f"Error fetching {asset.ticker}: {e}")
                # Fallback to last known price
        
        asset_value = current_price * asset.holdings
        total_value += asset_value
        
        asset_breakdown.append({
            "id": asset.id,
            "name": asset.name,
            "ticker": asset.ticker,
            "type": asset.type,
            "holdings": asset.holdings,
            "current_price": current_price,
            "total_value": asset_value
        })

    return {
        "total_net_worth": total_value,
        "assets": asset_breakdown
    }

@router.get("/distribution")
def get_wealth_distribution(db: Session = Depends(get_db)):
    """
    Groups portfolio value by AssetType for the Pie Chart.
    """
    portfolio = get_portfolio_value(db)
    
    distribution = {}
    for asset in portfolio["assets"]:
        a_type = asset["type"].value
        if a_type not in distribution:
            distribution[a_type] = 0.0
        distribution[a_type] += asset["total_value"]
        
    # Format for Recharts/PieChart: [{"name": "STOCK", "value": 15000}, ...]
    return [{"name": k, "value": v} for k, v in distribution.items()]
