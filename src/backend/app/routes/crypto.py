from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session
from sqlalchemy import func
from datetime import datetime, timedelta
import pytz
from ..database import get_db
from ..models.ledger import LedgerItem, LedgerItemType
from ..models.crypto import CryptoHistory

router = APIRouter()

CURRENT_USER_ID = 1

TIMEFRAME_DAYS = {
    "1D": 1,
    "1W": 7,
    "1M": 30,
    "6M": 180,
    "YTD": None,
    "1Y": 365,
    "5Y": 1825,
    "15Y": 5475,
}

def get_crypto_downsampled_history(db: Session, tickers: list[str], timeframe: str) -> dict[str, list]:
    """Fetch and downsample historical data for a list of crypto tickers in a single bulk query."""
    if not tickers:
        return {}

    eastern = pytz.timezone('US/Eastern')
    now = datetime.now(eastern)
    
    default_start = datetime(2010, 1, 1, tzinfo=eastern)
    
    if timeframe == "15Y" or timeframe not in TIMEFRAME_DAYS:
        start_date = default_start
    elif timeframe == "YTD":
        start_date = now.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
    else:
        start_date = now - timedelta(days=TIMEFRAME_DAYS[timeframe])
        
    records = db.query(CryptoHistory).filter(
        CryptoHistory.ticker.in_(tickers),
        CryptoHistory.date >= start_date.astimezone(pytz.utc)
    ).order_by(CryptoHistory.date.asc()).all()
    
    records_by_ticker = {t: [] for t in tickers}
    for r in records:
        records_by_ticker[r.ticker].append(r)

    results = {}
    for t in tickers:
        ticker_records = records_by_ticker[t]
        if not ticker_records:
            results[t] = []
            continue

        downsampled = {}
        for r in ticker_records:
            dt = r.date.astimezone(eastern) if r.date.tzinfo else pytz.utc.localize(r.date).astimezone(eastern)
            
            if timeframe == "1D":
                key = dt.strftime('%Y-%m-%d %H:%M')
            elif timeframe == "1W":
                key = dt.strftime('%Y-%m-%d %H:00')
            elif timeframe in ["1M", "6M", "YTD", "1Y"]:
                key = dt.strftime('%Y-%m-%d')
            elif timeframe == "5Y":
                key = dt.strftime('%Y-%W')
            else: # 15Y
                key = dt.strftime('%Y-%m')
                
            downsampled[key] = {
                "date": dt.isoformat(),
                "close": round(r.close_price, 2)
            }
            
        sorted_keys = sorted(downsampled.keys())
        results[t] = [downsampled[k] for k in sorted_keys]

    return results


@router.get("/history")
def get_crypto_history(timeframe: str = Query("1M"), db: Session = Depends(get_db)):
    """
    Returns portfolio holdings from DB with real historical price data.
    """
    items = db.query(LedgerItem).filter(
        LedgerItem.user_id == CURRENT_USER_ID,
        LedgerItem.category == LedgerItemType.CRYPTO,
    ).all()

    tickers = list(set([item.attributes.get("ticker", "") for item in items if item.attributes.get("ticker")]))
    batch_history = get_crypto_downsampled_history(db, tickers, timeframe)

    holdings = []
    
    for item in items:
        attrs = item.attributes or {}
        ticker = attrs.get("ticker")
        if not ticker:
            continue

        quantity = float(attrs.get("holdings", 1.0))
        purchase_price = float(attrs.get("purchase_price", item.value / max(quantity, 1)))
        
        # fallback to empty history if missing
        history = batch_history.get(ticker, [])

        current_price = history[-1]["close"] if history else purchase_price
        pnl = round((current_price - purchase_price) * quantity, 2)
        pnl_pct = round(((current_price - purchase_price) / purchase_price) * 100, 2) if purchase_price else 0
        date_purchased = attrs.get("date_purchased") or (item.created_at.date().isoformat() if item.created_at else None)

        account_id = attrs.get("account_id")

        holdings.append({
            "id": item.id,
            "name": item.name,
            "ticker": ticker,
            "quantity": quantity,
            "purchase_price": purchase_price,
            "current_price": current_price,
            "pnl": pnl,
            "pnl_pct": pnl_pct,
            "date_purchased": date_purchased,
            "account_id": account_id,
            "history": history,
        })

    last_updated_record = db.query(func.max(CryptoHistory.date)).scalar()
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

@router.get("/total-history")
def get_total_crypto_history(timeframe: str = Query("1M"), db: Session = Depends(get_db)):
    """
    Computes a single aggregated historical timeline encompassing all User crypto weighted by their active sizes.
    """
    items = db.query(LedgerItem).filter(
        LedgerItem.user_id == CURRENT_USER_ID,
        LedgerItem.category == LedgerItemType.CRYPTO,
    ).all()
    
    all_histories = []
    unique_dates = set()
    
    tickers = list(set([item.attributes.get("ticker", "") for item in items if item.attributes.get("ticker")]))
    batch_history = get_crypto_downsampled_history(db, tickers, timeframe)
    
    for item in items:
        ticker = item.attributes.get("ticker")
        if not ticker: continue
        quantity = float(item.attributes.get("holdings", 1.0))
        
        d_purchased_str = item.attributes.get("date_purchased")
        try:
            if not d_purchased_str: raise ValueError
            if 'T' in d_purchased_str:
                dp = datetime.fromisoformat(d_purchased_str.replace('Z', '+00:00'))
            else:
                dp = datetime.strptime(d_purchased_str, '%Y-%m-%d')
        except:
            dp = item.created_at if item.created_at else datetime.min
            
        if dp.tzinfo is None:
            eastern = pytz.timezone('US/Eastern')
            dp = eastern.localize(dp)
        
        history = batch_history.get(ticker, [])
        for point in history:
            unique_dates.add(point["date"])
            
        all_histories.append({"history": history, "quantity": quantity, "dp": dp})
            
    sorted_dates = sorted(list(unique_dates))
    total_map = {d: 0.0 for d in sorted_dates}
    
    for asset in all_histories:
        history = asset["history"]
        qty = asset["quantity"]
        dp = asset["dp"]
        
        hist_dict = {pt["date"]: pt["close"] for pt in history}
        last_price = 0.0
        
        for d in sorted_dates:
            if d in hist_dict:
                last_price = hist_dict[d]
                
            tick_dt = datetime.fromisoformat(d)
            if tick_dt.tzinfo is None:
                tick_dt = pytz.utc.localize(tick_dt)
                
            if tick_dt >= dp:
                total_map[d] += last_price * qty
            
    result = [{"date": d, "close": round(total_map[d], 2)} for d in sorted_dates]
    
    return {"history": result}
