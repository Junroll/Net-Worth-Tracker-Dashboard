import pandas as pd
import yfinance as yf
from datetime import datetime, timedelta
import time
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified
from app.database import SessionLocal
from app.models.ledger import LedgerItem, LedgerItemType
from app.models.crypto import CryptoHistory
import pytz

eastern = pytz.timezone('US/Eastern')

def _download_with_retry(*args, **kwargs):
    max_retries = 3
    base_delay = 2
    for attempt in range(max_retries):
        try:
            data = yf.download(*args, **kwargs)
            if not data.empty:
                return data
            if attempt < max_retries - 1:
                print(f"yfinance returned empty crypto data (attempt {attempt+1}). Retrying in {base_delay}s...")
                time.sleep(base_delay)
                base_delay *= 2
        except Exception as e:
            if attempt < max_retries - 1:
                print(f"yfinance download crypto exception: {e}. Retrying in {base_delay}s...")
                time.sleep(base_delay)
                base_delay *= 2
            else:
                raise
    return pd.DataFrame()


def get_active_crypto_tickers(db: Session):
    items = db.query(LedgerItem).filter(LedgerItem.category == LedgerItemType.CRYPTO).all()
    tickers = set()
    for item in items:
        if item.attributes and 'ticker' in item.attributes:
            tickers.add(item.attributes['ticker'].upper())
    return list(tickers)

def fetch_initial_crypto_history_baseline(db: Session, base_ticker: str, start_date: datetime, end_date: datetime):
    yf_ticker = f"{base_ticker}-USD"
    try:
        data = _download_with_retry([yf_ticker], start=start_date.strftime('%Y-%m-%d'), end=end_date.strftime('%Y-%m-%d'))
        has_valid_data = False
        
        if not data.empty:
            records = []
            prices = data['Close']
            if isinstance(prices, pd.DataFrame):
                ticker_close = prices[yf_ticker] if yf_ticker in prices.columns else prices.iloc[:, 0]
            else:
                ticker_close = prices
            ticker_close = ticker_close.dropna()
            
            if not ticker_close.empty:
                has_valid_data = True
                # 1. Capture absolute genesis date
                earliest_valid_date = ticker_close.index[0].to_pydatetime().date().isoformat()
                
                # 2. Inject permanently into JSON attributes
                ledger_items = db.query(LedgerItem).filter(LedgerItem.category == LedgerItemType.CRYPTO).all()
                for item in ledger_items:
                    attrs = item.attributes or {}
                    # Ensure matching against base_ticker (e.g. BTC)
                    if attrs.get('ticker', '').upper() == base_ticker.upper():
                        if 'earliest_valid_data_date' not in attrs:
                            attrs['earliest_valid_data_date'] = earliest_valid_date
                            item.attributes = attrs.copy()
                            flag_modified(item, "attributes")
                            db.add(item)
            
            for idx, val in ticker_close.items():
                dt = idx.to_pydatetime()
                if dt.tzinfo is None:
                    dt = eastern.localize(dt)
                    
                records.append(CryptoHistory(
                    ticker=base_ticker,
                    date=dt.astimezone(pytz.utc),
                    close_price=float(val)
                ))
            if records:
                db.bulk_save_objects(records)
                db.commit()
                
        if not has_valid_data:
            # The gap is an absolute void natively. Firmly seal the genesis limit natively.
            earliest_valid_date = end_date.date().isoformat()
            ledger_items = db.query(LedgerItem).filter(LedgerItem.category == LedgerItemType.CRYPTO).all()
            for item in ledger_items:
                attrs = item.attributes or {}
                if attrs.get('ticker', '').upper() == base_ticker.upper():
                    if 'earliest_valid_data_date' not in attrs:
                        attrs['earliest_valid_data_date'] = earliest_valid_date
                        item.attributes = attrs.copy()
                        flag_modified(item, "attributes")
                        db.add(item)
            db.commit()
            print(f"INFO: Gap vacuum confirmed natively. Sealing earliest known genesis date as {earliest_valid_date} for Crypto {base_ticker}")
    except Exception as e:
        print(f"Failed to fetch initial crypto history baseline for {base_ticker}: {e}")

def fetch_and_store_historical_crypto_data(db: Session, base_tickers: list[str]):
    if not base_tickers:
        return
    
    # yfinance uses {ticker}-USD for crypto
    yf_tickers = [f"{t}-USD" for t in base_tickers]
    
    default_start = datetime.now(eastern) - timedelta(days=365 * 15)
    end_date = datetime.now(eastern)
    
    global_start_date = end_date
    ticker_starts = {}

    # Build dictionary of known absolute zero dates
    ledger_items = db.query(LedgerItem).filter(LedgerItem.category == LedgerItemType.CRYPTO).all()
    ticker_metadata = {}
    for item in ledger_items:
        attrs = item.attributes or {}
        t = attrs.get('ticker')
        if t and 'earliest_valid_data_date' in attrs:
            ticker_metadata[t.upper()] = attrs['earliest_valid_data_date']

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
            
        if last_dt:
            oldest_record = db.query(CryptoHistory).filter(CryptoHistory.ticker == base_ticker).order_by(CryptoHistory.date.asc()).first()
            if oldest_record:
                oldest_dt = oldest_record.date.astimezone(eastern) if oldest_record.date.tzinfo else pytz.utc.localize(oldest_record.date).astimezone(eastern)
                
                # Verify mathematical bounds against absolute timeline physics
                earliest_valid_str = ticker_metadata.get(base_ticker.upper())
                if earliest_valid_str:
                    earliest_valid_dt = datetime.fromisoformat(earliest_valid_str)
                    earliest_valid_dt = eastern.localize(datetime.combine(earliest_valid_dt, datetime.min.time()))
                    
                    if oldest_dt <= earliest_valid_dt + timedelta(days=5):
                        continue
                        
                if oldest_dt > default_start + timedelta(days=30):
                    now_eastern = datetime.now(eastern)
                    if oldest_dt > now_eastern - timedelta(days=30):
                        print(f"INFO: Executing 15-year historical baseline backfill for Crypto {base_ticker}...")
                    else:
                        print(f"INFO: Executing historical gap fill for Crypto {base_ticker} from {default_start.date()} to {oldest_dt.date()}...")
                    fetch_initial_crypto_history_baseline(db, base_ticker, default_start, oldest_dt)

    # 1. Batched intraday fetch (5m)
    try:
        intraday_data = _download_with_retry(yf_tickers, period="5d", interval="5m")
        if not intraday_data.empty:
            intraday_records = []
            for i, yf_ticker in enumerate(yf_tickers):
                base_ticker = base_tickers[i]
                try:
                    prices = intraday_data['Close']
                    if isinstance(prices, pd.DataFrame):
                        if yf_ticker not in prices.columns:
                            print(f"yfinance silently dropped {yf_ticker}. Skipping.")
                            continue
                        ticker_close = prices[yf_ticker]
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
            data = _download_with_retry(yf_tickers, start=global_start_date.strftime('%Y-%m-%d'), end=(end_date + timedelta(days=1)).strftime('%Y-%m-%d'))
            
            if not data.empty:
                records = []
                for i, yf_ticker in enumerate(yf_tickers):
                    base_ticker = base_tickers[i]
                    start_date = ticker_starts[base_ticker]
                    try:
                        prices = data['Close']
                        if isinstance(prices, pd.DataFrame):
                            if yf_ticker not in prices.columns:
                                print(f"yfinance silently dropped {yf_ticker}. Skipping.")
                                continue
                            ticker_close = prices[yf_ticker]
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
            
            # Reconcile all crypto items with the newly fetched historical data
            from app.routes.ledger import reconcile_ledger_item
            items = db.query(LedgerItem).filter(LedgerItem.category == LedgerItemType.CRYPTO).all()
            for item in items:
                reconcile_ledger_item(item, db)
            db.commit()
            print(f"INFO: Reconciled {len(items)} crypto items after startup gap-fill.")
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
            data = _download_with_retry(yf_tickers, period="1d", interval="1m")
            if data.empty:
                return
                
            records = []
            
            for i, yf_ticker in enumerate(yf_tickers):
                base_ticker = base_tickers[i]
                try:
                    prices = data['Close']
                    if isinstance(prices, pd.DataFrame):
                        if yf_ticker not in prices.columns:
                            print(f"yfinance silently dropped crypto {yf_ticker}. Skipping.")
                            continue
                        ticker_data = prices[yf_ticker]
                    else:
                        ticker_data = prices
                        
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
                
                # ALSO SYNC TO LEDGER ITEMS for denormalized O(1) performance
                ticker_price_map = {r.ticker.upper(): r.close_price for r in records}
                items_to_update = db.query(LedgerItem).filter(
                    LedgerItem.category == LedgerItemType.CRYPTO
                ).all()
                
                for item in items_to_update:
                    ticker = item.attributes.get("ticker", "").upper() if item.attributes else None
                    if ticker and ticker in ticker_price_map:
                        new_price = ticker_price_map[ticker]
                        item.current_price = new_price
                        holdings = float(item.attributes.get("holdings", 0.0))
                        item.value = round(holdings * new_price, 2)
                
                db.commit()
                
        except Exception as e:
            print(f"Failed crypto heartbeat fetch: {e}")
    finally:
        db.close()
