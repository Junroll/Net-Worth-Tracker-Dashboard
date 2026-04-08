from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, case
from sqlalchemy.orm import Session
from datetime import datetime, timedelta
import pytz
from ..database import get_db
from ..models.ledger import LedgerItem, LedgerItemType
from ..models.equity import EquityHistory
from ..models.crypto import CryptoHistory

router = APIRouter()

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

    # --- BULK DATA FETCHING ---
    item_ids = [i.id for i in items]
    
    # 1. Bulk Transactions Aggregation
    from app.models.transaction import Transaction, TradeType
    # Calculate balance for each item in one go
    # For CASH: sum(DEPOSIT - WITHDRAW)
    # For EQUITY/CRYPTO: sum(BUY - SELL)
    # Actually, the logic is consistent: BUY/DEPOSIT are positive, SELL/WITHDRAW are negative.
    tx_sums = db.query(
        Transaction.ledger_item_id,
        func.sum(case(
            (Transaction.trade_type.in_([TradeType.BUY, TradeType.DEPOSIT]), Transaction.shares),
            (Transaction.trade_type.in_([TradeType.SELL, TradeType.WITHDRAW]), -Transaction.shares),
            else_=0
        )).label("total_holdings")
    ).filter(Transaction.ledger_item_id.in_(item_ids)).group_by(Transaction.ledger_item_id).all()
    
    holdings_map = {row.ledger_item_id: float(row.total_holdings) for row in tx_sums}

    # 2. Bulk Latest Prices
    # Collect all tickers
    equity_tickers = [i.attributes.get("ticker") for i in items if i.category == LedgerItemType.EQUITY and i.attributes and i.attributes.get("ticker")]
    crypto_tickers = [i.attributes.get("ticker") for i in items if i.category == LedgerItemType.CRYPTO and i.attributes and i.attributes.get("ticker")]

    def get_latest_prices(Model, tickers):
        if not tickers: return {}
        # Subquery to find latest date per ticker
        latest_dates = db.query(
            Model.ticker, 
            func.max(Model.date).label("max_date")
        ).filter(Model.ticker.in_(tickers)).group_by(Model.ticker).subquery()
        
        # Join with prices
        prices = db.query(Model.ticker, Model.close_price).join(
            latest_dates, 
            (Model.ticker == latest_dates.c.ticker) & (Model.date == latest_dates.c.max_date)
        ).all()
        return {p.ticker: float(p.close_price) for p in prices}

    equity_prices = get_latest_prices(EquityHistory, equity_tickers)
    crypto_prices = get_latest_prices(CryptoHistory, crypto_tickers)

    # --- ASSEMBLY ---
    for item in items:
        current_value = item.value
        
        # If it's a stock or crypto, calculate current value using pre-fetched data
        if item.category in (LedgerItemType.EQUITY, LedgerItemType.CRYPTO) and item.attributes and item.attributes.get("ticker"):
            ticker = item.attributes.get("ticker")
            price = equity_prices.get(ticker) if item.category == LedgerItemType.EQUITY else crypto_prices.get(ticker)
            
            if price is not None:
                total_holdings = holdings_map.get(item.id, 0.0)
                
                # Fallback to snapshotted holdings if no transactions exist yet
                if total_holdings == 0 and item.id not in holdings_map:
                    total_holdings = float(item.attributes.get("holdings", 1.0))
                    
                current_value = round(price * total_holdings, 2)
        
        # If it's a bank account, calculate balance from pre-fetched transaction sums
        elif item.category in (LedgerItemType.CASH_CHECKING, LedgerItemType.CASH_SAVINGS):
             current_value = round(holdings_map.get(item.id, 0.0), 2)

        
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
    "6M": 180,
    "YTD": None,
    "1Y": 365,
    "5Y": 1825,
    "15Y": 5475,
}

def get_downsampled_history(db: Session, tickers: list[str], timeframe: str, is_crypto: bool = False) -> dict[str, list]:
    """Fetch and downsample historical data for a list of tickers in a single bulk query."""
    if not tickers:
        return {}

    eastern = pytz.timezone('US/Eastern')
    now = datetime.now(eastern)
    
    default_start = datetime(2000, 1, 1, tzinfo=eastern)
    end_date = datetime.now(eastern)
    
    if timeframe == "15Y" or timeframe not in TIMEFRAME_DAYS:
        start_date = default_start
    elif timeframe == "1D":
        target_day = now
        if target_day.weekday() >= 5:
            target_day = target_day - timedelta(days=target_day.weekday() - 4)
        elif now.hour * 60 + now.minute < 9 * 60 + 30:
            days_back = 3 if target_day.weekday() == 0 else 1
            target_day = target_day - timedelta(days=days_back)
            
        start_date = target_day.replace(hour=9, minute=30, second=0, microsecond=0)
        end_date = target_day.replace(hour=16, minute=5, second=0, microsecond=0)
    elif timeframe == "YTD":
        start_date = now.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
    else:
        start_date = now - timedelta(days=TIMEFRAME_DAYS[timeframe])
        
    HistoryModel = CryptoHistory if is_crypto else EquityHistory

    query = db.query(HistoryModel).filter(
        HistoryModel.ticker.in_(tickers),
        HistoryModel.date >= start_date.astimezone(pytz.utc)
    )
    
    if timeframe == "1D":
        query = query.filter(HistoryModel.date <= end_date.astimezone(pytz.utc))
        
    records = query.order_by(HistoryModel.date.asc()).all()
    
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
    
        if timeframe == "1W" and sorted_keys:
            try:
                first_dt = datetime.fromisoformat(downsampled[sorted_keys[0]]["date"])
                last_dt = datetime.fromisoformat(downsampled[sorted_keys[-1]]["date"])
                if first_dt.tzinfo is None: first_dt = eastern.localize(first_dt)
                if last_dt.tzinfo is None: last_dt = eastern.localize(last_dt)
                
                first_dt = first_dt.replace(minute=0, second=0, microsecond=0)
                last_dt = last_dt.replace(minute=0, second=0, microsecond=0)
                
                curr = first_dt
                last_close = downsampled[sorted_keys[0]]["close"]
                padded = {}
                
                while curr <= last_dt:
                    if curr.weekday() < 5 and 9 <= curr.hour <= 16:
                        key = curr.strftime('%Y-%m-%d %H:00')
                        if key in downsampled:
                            last_close = downsampled[key]["close"]
                            padded[key] = downsampled[key]
                        else:
                            padded[key] = {"date": curr.isoformat(), "close": last_close}
                    curr += timedelta(hours=1)
                    
                sorted_keys = sorted(padded.keys())
                results[t] = [padded[k] for k in sorted_keys]
                continue
            except Exception:
                pass

        results[t] = [downsampled[k] for k in sorted_keys]
        
    return results


@router.get("/equities/total-history")
def get_total_equity_history(timeframe: str = Query("1M"), db: Session = Depends(get_db)):
    """
    Computes a single aggregated historical timeline encompassing all User equities weighted by their active sizes.
    """
    items = db.query(LedgerItem).filter(
        LedgerItem.user_id == CURRENT_USER_ID,
        LedgerItem.category == LedgerItemType.EQUITY,
    ).all()
    
    all_histories = []
    unique_dates = set()
    
    tickers = list(set([item.attributes.get("ticker", "") for item in items if item.attributes.get("ticker")]))
    batch_history = get_downsampled_history(db, tickers, timeframe)
    
    from app.models.transaction import Transaction, TradeType
    # First, populate unique_dates with all points from actual market history
    for ticker in tickers:
        for point in batch_history.get(ticker, []):
            unique_dates.add(point["date"])

    # Calculate range of actual market data to prevent "old" transactions from stretching the timeline
    min_market_dt = None
    if unique_dates:
        min_market_dt = min(datetime.fromisoformat(d) for d in unique_dates)

    for item in items:
        ticker = item.attributes.get("ticker")
        if not ticker: continue
        
        txs = db.query(Transaction).filter(Transaction.ledger_item_id == item.id).order_by(Transaction.date.asc()).all()
        # History points already added to unique_dates above
        
        # Inject transaction dates into the unique timeline points
        eastern = pytz.timezone('US/Eastern')
        for tx in txs:
            # Treat naive DB dates as representative of that local day (Noon)
            # to avoid the UTC-to-Local conversion shifting them to the previous/next day.
            if tx.date.tzinfo:
                tx_dt = tx.date.astimezone(eastern)
            else:
                # If naive, we assume it's "that day" and force to 12:00 Eastern
                tx_dt = eastern.localize(datetime(tx.date.year, tx.date.month, tx.date.day, 12, 0, 0))
            
            # For daily charts, ensure consistent formatting
            if timeframe in ["1M", "6M", "YTD", "1Y"]:
                tx_dt = tx_dt.replace(hour=12, minute=0, second=0)
            
            # CRITICAL: Only inject the transaction's specific data point into the timeline
            # if it falls within the current chart's timeframe.
            if min_market_dt and tx_dt < min_market_dt:
                continue

            unique_dates.add(tx_dt.isoformat())
            
        all_histories.append({"history": batch_history.get(ticker, []), "txs": txs, "fallback_qty": float(item.attributes.get("holdings", 1.0)), "fallback_dp": item.attributes.get("date_purchased")})
            
    sorted_dates = sorted(list(unique_dates))
    total_map = {d: 0.0 for d in sorted_dates}
    
    for asset in all_histories:
        history = asset["history"]
        txs = asset["txs"]
        
        hist_dict = {pt["date"]: pt["close"] for pt in history}
        last_price = 0.0
        
        for d in sorted_dates:
            if d in hist_dict:
                last_price = hist_dict[d]
                
            tick_dt = datetime.fromisoformat(d)
            if tick_dt.tzinfo is None:
                tick_dt = pytz.utc.localize(tick_dt)
                
            current_qty = 0.0
            if txs:
                for tx in txs:
                    # Consistent with injection: treat naive as Eastern noon
                    if tx.date.tzinfo:
                        tx_date = tx.date.astimezone(eastern)
                    else:
                        tx_date = eastern.localize(datetime(tx.date.year, tx.date.month, tx.date.day, 12, 0, 0))
                        
                    if tx_date <= tick_dt:
                        if tx.trade_type == TradeType.BUY:
                            current_qty += tx.shares
                        elif tx.trade_type == TradeType.SELL:
                            current_qty -= tx.shares
            else:
                # Fallback to single static date representation
                dp_str = asset["fallback_dp"]
                try:
                    if not dp_str: raise ValueError
                    dp = datetime.fromisoformat(dp_str.replace('Z', '+00:00')) if 'T' in dp_str else datetime.strptime(dp_str, '%Y-%m-%d')
                except:
                    dp = datetime.min
                if dp.tzinfo is None:
                    dp = pytz.timezone('US/Eastern').localize(dp)
                    
                if tick_dt >= dp:
                    current_qty = asset["fallback_qty"]
            
            if current_qty > 0:
                total_map[d] += last_price * current_qty
            
    result = [{"date": d, "close": round(total_map[d], 2)} for d in sorted_dates]
    
    return {"history": result}


@router.get("/equities/history")
def get_investments_history(timeframe: str = Query("1M"), db: Session = Depends(get_db)):
    """
    Returns portfolio holdings from DB with real historical price data.
    """
    items = db.query(LedgerItem).filter(
        LedgerItem.user_id == CURRENT_USER_ID,
        LedgerItem.category == LedgerItemType.EQUITY,
    ).all()

    tickers = list(set([item.attributes.get("ticker", "") for item in items if item.attributes.get("ticker")]))
    batch_history = get_downsampled_history(db, tickers, timeframe)

    holdings = []
    for idx, item in enumerate(items):
        attrs = item.attributes or {}
        ticker = attrs.get("ticker")
        if not ticker:
            continue

        from app.models.transaction import Transaction, TradeType
        txs = db.query(Transaction).filter(Transaction.ledger_item_id == item.id).all()
        
        total_holdings = 0.0
        total_cost = 0.0
        first_purchase_date = None
        
        if txs:
            for tx in txs:
                if not first_purchase_date or tx.date < first_purchase_date:
                    first_purchase_date = tx.date
                if tx.trade_type == TradeType.BUY:
                    total_holdings += tx.shares
                    total_cost += tx.shares * tx.price
                elif tx.trade_type == TradeType.SELL:
                    total_holdings -= tx.shares
                    total_cost -= tx.shares * tx.price
                    
            quantity = total_holdings
            purchase_price = total_cost / total_holdings if total_holdings else 0
            date_purchased = first_purchase_date.isoformat() + "Z" if first_purchase_date else None
        else:
            quantity = attrs.get("holdings", 1.0)
            purchase_price = attrs.get("purchase_price", item.value / max(quantity, 1))
            date_purchased = attrs.get("date_purchased") or (item.created_at.date().isoformat() if item.created_at else None)
            
        account_id = attrs.get("account_id")

        history = batch_history.get(ticker, [])

        current_price = history[-1]["close"] if history else purchase_price
        pnl = round((current_price - purchase_price) * quantity, 2)
        pnl_pct = round(((current_price - purchase_price) / purchase_price) * 100, 2) if purchase_price else 0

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

@router.get("/cash/total-history")
def get_total_cash_history(timeframe: str = Query("1M"), db: Session = Depends(get_db)):
    """
    Computes an aggregated historical timeline for all CASH accounts based on transactions.
    """
    items = db.query(LedgerItem).filter(
        LedgerItem.user_id == CURRENT_USER_ID,
        LedgerItem.category.in_([LedgerItemType.CASH_CHECKING, LedgerItemType.CASH_SAVINGS])
    ).all()
    
    if not items:
        return {"history": []}

    from app.models.transaction import Transaction, TradeType
    item_ids = [item.id for item in items]
    txs = db.query(Transaction).filter(
        Transaction.ledger_item_id.in_(item_ids)
    ).order_by(Transaction.date.asc()).all()

    # Determine timeline boundaries consistent with equities
    eastern = pytz.timezone('US/Eastern')
    now = datetime.now(eastern)
    
    if timeframe == "15Y" or timeframe not in TIMEFRAME_DAYS:
        start_date = datetime(2010, 1, 1, tzinfo=eastern)
    elif timeframe == "YTD":
        start_date = now.replace(month=1, day=1, hour=0, minute=0, second=0)
    else:
        start_date = now - timedelta(days=TIMEFRAME_DAYS[timeframe] or 30)

    # Build unique dates set for the timeline
    unique_dates = set()
    # Ensure start and end are represented
    unique_dates.add(start_date.date())
    unique_dates.add(now.date())
    
    for tx in txs:
        tx_date = tx.date.date() if hasattr(tx.date, 'date') else tx.date
        if tx_date >= start_date.date():
            unique_dates.add(tx_date)
    
    sorted_dates = sorted(list(unique_dates))
    history = []
    
    # Pre-calculate balances to avoid O(N*M) complexity if possible, 
    # but for typical transaction counts, simple sum is safe.
    for d in sorted_dates:
        balance = 0.0
        for tx in txs:
            tx_dt = tx.date.date() if hasattr(tx.date, 'date') else tx.date
            if tx_dt <= d:
                if tx.trade_type == TradeType.DEPOSIT:
                    balance += tx.shares
                elif tx.trade_type == TradeType.WITHDRAW:
                    balance -= tx.shares
        
        history.append({
            "date": d.isoformat(),
            "close": round(balance, 2)
        })
        
    return {"history": history}
