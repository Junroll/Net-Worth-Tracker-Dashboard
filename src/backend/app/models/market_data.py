import pandas as pd
import yfinance as yf
from datetime import datetime, timedelta
from sqlalchemy.orm import Session
from app.database import SessionLocal
from app.models.ledger import LedgerItem, LedgerItemType
from app.models.equity import EquityHistory
import pytz

eastern = pytz.timezone('US/Eastern')

def get_active_tickers(db: Session):
    items = db.query(LedgerItem).filter(LedgerItem.category == LedgerItemType.EQUITY).all()
    tickers = set()
    for item in items:
        if item.attributes and 'ticker' in item.attributes:
            tickers.add(item.attributes['ticker'])
    return list(tickers)

def fetch_and_store_historical_data(db: Session, tickers: list[str]):
    if not tickers:
        return
    
    default_start = datetime.now(eastern) - timedelta(days=365 * 5)
    end_date = datetime.now(eastern)
    
    global_start_date = end_date
    ticker_starts = {}

    for ticker in tickers:
        last_record = db.query(EquityHistory).filter(EquityHistory.ticker == ticker).order_by(EquityHistory.date.desc()).first()
        if last_record and last_record.date.tzinfo is None:
            last_dt = pytz.utc.localize(last_record.date).astimezone(eastern)
        elif last_record:
            last_dt = last_record.date.astimezone(eastern)
        else:
            last_dt = None
            
        start_date = last_dt + timedelta(days=1) if last_dt else default_start
        ticker_starts[ticker] = start_date
        if start_date < global_start_date:
            global_start_date = start_date

    # 1. Batched intraday fetch (5m)
    try:
        intraday_data = yf.download(tickers, period="5d", interval="5m")
        if not intraday_data.empty:
            intraday_records = []
            for ticker in tickers:
                try:
                    prices = intraday_data['Close']
                    if isinstance(prices, pd.DataFrame):
                        ticker_close = prices[ticker] if ticker in prices.columns else prices.iloc[:, 0]
                    else:
                        ticker_close = prices
                    ticker_close = ticker_close.dropna()
                except KeyError:
                    continue
                    
                for idx, val in ticker_close.items():
                    dt = idx.to_pydatetime()
                    if dt.tzinfo is None:
                        dt = eastern.localize(dt)
                        
                    existing = db.query(EquityHistory).filter(
                        EquityHistory.ticker == ticker,
                        EquityHistory.date == dt.astimezone(pytz.utc)
                    ).first()
                    
                    if not existing:
                        intraday_records.append(EquityHistory(
                            ticker=ticker,
                            date=dt.astimezone(pytz.utc),
                            close_price=float(val)
                        ))
            if intraday_records:
                db.bulk_save_objects(intraday_records)
                db.commit()
    except Exception as e:
        print(f"Failed to fetch batched intraday data: {e}")

    # 2. Batched daily historical fetch
    if global_start_date < end_date:
        try:
            data = yf.download(tickers, start=global_start_date.strftime('%Y-%m-%d'), end=(end_date + timedelta(days=1)).strftime('%Y-%m-%d'))
            
            if not data.empty:
                records = []
                for ticker in tickers:
                    start_date = ticker_starts[ticker]
                    try:
                        prices = data['Close']
                        if isinstance(prices, pd.DataFrame):
                            ticker_close = prices[ticker] if ticker in prices.columns else prices.iloc[:, 0]
                        else:
                            ticker_close = prices
                        ticker_close = ticker_close.dropna()
                    except KeyError:
                        continue
                        
                    for idx, val in ticker_close.items():
                        dt = idx.to_pydatetime()
                        if dt.tzinfo is None:
                            dt = eastern.localize(dt)
                        
                        if dt >= start_date:
                            records.append(EquityHistory(
                                ticker=ticker,
                                date=dt.astimezone(pytz.utc),
                                close_price=float(val)
                            ))
                if records:
                    db.bulk_save_objects(records)
                    db.commit()
        except Exception as e:
            print(f"Failed to fetch batched historical data: {e}")

def run_startup_gap_fill():
    db = SessionLocal()
    try:
        tickers = get_active_tickers(db)
        if tickers:
            fetch_and_store_historical_data(db, tickers)
    finally:
        db.close()

def run_heartbeat():
    now = datetime.now(eastern)
    
    if now.weekday() >= 5:
        return
        
    market_open = now.replace(hour=9, minute=30, second=0, microsecond=0)
    market_close = now.replace(hour=16, minute=4, second=0, microsecond=0)
    
    if not (market_open <= now <= market_close):
        return

    db = SessionLocal()
    try:
        tickers = get_active_tickers(db)
        if not tickers:
            return
            
        try:
            data = yf.download(tickers, period="1d", interval="1m")
            if data.empty:
                return
                
            records = []
            
            for ticker in tickers:
                try:
                    if len(tickers) > 1:
                        # yfinance 0.2.x multi-index handling
                        if 'Close' in data.columns.levels[0]:
                           ticker_data = data['Close'][ticker]
                        else:
                           continue
                    else:
                        ticker_data = data['Close']
                        
                    ticker_data = ticker_data.dropna()
                    if ticker_data.empty:
                        continue
                        
                    latest_idx = ticker_data.index[-1]
                    latest_price = float(ticker_data.iloc[-1])
                    
                    dt = latest_idx.to_pydatetime()
                    if dt.tzinfo is None:
                        dt = eastern.localize(dt)
                        
                    records.append(EquityHistory(
                        ticker=ticker,
                        date=dt.astimezone(pytz.utc),
                        close_price=latest_price
                    ))
                except Exception as e:
                    print(f"Error processing heartbeat for {ticker}: {e}")
                    
            if records:
                db.bulk_save_objects(records)
                db.commit()
                
        except Exception as e:
            print(f"Failed heartbeat fetch: {e}")
    finally:
        db.close()
