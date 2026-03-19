import pandas as pd
import yfinance as yf
from datetime import datetime, timedelta
from sqlalchemy.orm import Session
from app.database import SessionLocal
from app.models.ledger import LedgerItem, LedgerItemType
from app.models.crypto import CryptoHistory
import pytz

eastern = pytz.timezone('US/Eastern')

def get_active_crypto_tickers(db: Session):
    items = db.query(LedgerItem).filter(LedgerItem.category == LedgerItemType.CRYPTO).all()
    tickers = set()
    for item in items:
        if item.attributes and 'ticker' in item.attributes:
            tickers.add(item.attributes['ticker'].upper())
    return list(tickers)

def fetch_and_store_historical_crypto_data(db: Session, base_tickers: list[str]):
    if not base_tickers:
        return
    
    # yfinance uses {ticker}-USD for crypto
    yf_tickers = [f"{t}-USD" for t in base_tickers]
    
    default_start = datetime.now(eastern) - timedelta(days=365 * 5)
    end_date = datetime.now(eastern)
    
    global_start_date = end_date
    ticker_starts = {}

    for base_ticker in base_tickers:
        last_record = db.query(CryptoHistory).filter(CryptoHistory.ticker == base_ticker).order_by(CryptoHistory.date.desc()).first()
        if last_record and last_record.date.tzinfo is None:
            last_dt = pytz.utc.localize(last_record.date).astimezone(eastern)
        elif last_record:
            last_dt = last_record.date.astimezone(eastern)
        else:
            last_dt = None
            
        start_date = last_dt + timedelta(days=1) if last_dt else default_start
        ticker_starts[base_ticker] = start_date
        if start_date < global_start_date:
            global_start_date = start_date

    # 1. Batched intraday fetch (5m)
    try:
        intraday_data = yf.download(yf_tickers, period="5d", interval="5m")
        if not intraday_data.empty:
            intraday_records = []
            for i, yf_ticker in enumerate(yf_tickers):
                base_ticker = base_tickers[i]
                try:
                    prices = intraday_data['Close']
                    if isinstance(prices, pd.DataFrame):
                        ticker_close = prices[yf_ticker] if yf_ticker in prices.columns else prices.iloc[:, 0]
                    else:
                        ticker_close = prices
                    ticker_close = ticker_close.dropna()
                except KeyError:
                    continue
                    
                for idx, val in ticker_close.items():
                    dt = idx.to_pydatetime()
                    if dt.tzinfo is None:
                        dt = pytz.utc.localize(dt)
                        
                    existing = db.query(CryptoHistory).filter(
                        CryptoHistory.ticker == base_ticker,
                        CryptoHistory.date == dt.astimezone(pytz.utc)
                    ).first()
                    
                    if not existing:
                        intraday_records.append(CryptoHistory(
                            ticker=base_ticker,
                            date=dt.astimezone(pytz.utc),
                            close_price=float(val)
                        ))
            if intraday_records:
                db.bulk_save_objects(intraday_records)
                db.commit()
    except Exception as e:
        print(f"Failed to fetch batched intraday crypto data: {e}")

    # 2. Batched daily historical fetch
    if global_start_date < end_date:
        try:
            data = yf.download(yf_tickers, start=global_start_date.strftime('%Y-%m-%d'), end=(end_date + timedelta(days=1)).strftime('%Y-%m-%d'))
            
            if not data.empty:
                records = []
                for i, yf_ticker in enumerate(yf_tickers):
                    base_ticker = base_tickers[i]
                    start_date = ticker_starts[base_ticker]
                    try:
                        prices = data['Close']
                        if isinstance(prices, pd.DataFrame):
                            ticker_close = prices[yf_ticker] if yf_ticker in prices.columns else prices.iloc[:, 0]
                        else:
                            ticker_close = prices
                        ticker_close = ticker_close.dropna()
                    except KeyError:
                        continue
                        
                    for idx, val in ticker_close.items():
                        dt = idx.to_pydatetime()
                        if dt.tzinfo is None:
                            dt = pytz.utc.localize(dt)
                        
                        if dt >= start_date:
                            records.append(CryptoHistory(
                                ticker=base_ticker,
                                date=dt.astimezone(pytz.utc),
                                close_price=float(val)
                            ))
                if records:
                    db.bulk_save_objects(records)
                    db.commit()
        except Exception as e:
            print(f"Failed to fetch batched historical crypto data: {e}")

def run_crypto_startup_gap_fill():
    db = SessionLocal()
    try:
        tickers = get_active_crypto_tickers(db)
        if tickers:
            fetch_and_store_historical_crypto_data(db, tickers)
    finally:
        db.close()

def run_crypto_heartbeat():
    # 24/7 without market hours check
    
    db = SessionLocal()
    try:
        base_tickers = get_active_crypto_tickers(db)
        if not base_tickers:
            return
            
        yf_tickers = [f"{t}-USD" for t in base_tickers]
            
        try:
            data = yf.download(yf_tickers, period="1d", interval="1m")
            if data.empty:
                return
                
            records = []
            
            for i, yf_ticker in enumerate(yf_tickers):
                base_ticker = base_tickers[i]
                try:
                    if len(yf_tickers) > 1:
                        # yfinance 0.2.x multi-index handling
                        if 'Close' in data.columns.levels[0]:
                           ticker_data = data['Close'][yf_ticker]
                        else:
                           continue
                    else:
                        ticker_data = data['Close']
                        
                    ticker_data = ticker_data.dropna()
                    if ticker_data.empty:
                        continue
                        
                    latest_idx = ticker_data.index[-1]
                    
                    latest_val = ticker_data.iloc[-1]
                    if isinstance(latest_val, pd.Series):
                        latest_price = float(latest_val.iloc[0])
                    else:
                        latest_price = float(latest_val)
                    
                    dt = latest_idx.to_pydatetime()
                    if dt.tzinfo is None:
                        dt = pytz.utc.localize(dt)
                        
                    records.append(CryptoHistory(
                        ticker=base_ticker,
                        date=dt.astimezone(pytz.utc),
                        close_price=latest_price
                    ))
                except Exception as e:
                    print(f"Error processing crypto heartbeat for {base_ticker}: {e}")
                    
            if records:
                db.bulk_save_objects(records)
                db.commit()
                
        except Exception as e:
            print(f"Failed crypto heartbeat fetch: {e}")
    finally:
        db.close()
