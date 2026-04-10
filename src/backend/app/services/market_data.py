import pandas as pd
import yfinance as yf
from datetime import datetime, timedelta
import time
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified
from app.database import SessionLocal
from app.models.ledger import LedgerItem, LedgerItemType
from app.models.equity import EquityHistory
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
                print(f"yfinance returned empty data (attempt {attempt+1}). Retrying in {base_delay}s...")
                time.sleep(base_delay)
                base_delay *= 2
        except Exception as e:
            if attempt < max_retries - 1:
                print(f"yfinance download exception: {e}. Retrying in {base_delay}s...")
                time.sleep(base_delay)
                base_delay *= 2
            else:
                raise
    return pd.DataFrame()


def get_active_tickers(db: Session):
    items = db.query(LedgerItem).filter(LedgerItem.category == LedgerItemType.EQUITY).all()
    tickers = set()
    for item in items:
        if item.attributes and 'ticker' in item.attributes:
            tickers.add(item.attributes['ticker'])
    return list(tickers)

def fetch_initial_history_baseline(db: Session, ticker: str, start_date: datetime, end_date: datetime):
    try:
        data = _download_with_retry([ticker], start=start_date.strftime('%Y-%m-%d'), end=end_date.strftime('%Y-%m-%d'))
        has_valid_data = False
        
        if not data.empty:
            records = []
            prices = data['Close']
            if isinstance(prices, pd.DataFrame):
                ticker_close = prices[ticker] if ticker in prices.columns else prices.iloc[:, 0]
            else:
                ticker_close = prices
            ticker_close = ticker_close.dropna()
            
            if not ticker_close.empty:
                has_valid_data = True
                
                # 1. Capture absolute genesis date
                earliest_valid_date = ticker_close.index[0].to_pydatetime().date().isoformat()
                
                # 2. Inject permanently into JSON attributes
                ledger_items = db.query(LedgerItem).filter(LedgerItem.category == LedgerItemType.EQUITY).all()
                for item in ledger_items:
                    attrs = item.attributes or {}
                    if attrs.get('ticker') == ticker:
                        if 'earliest_valid_data_date' not in attrs:
                            attrs['earliest_valid_data_date'] = earliest_valid_date
                            item.attributes = attrs.copy()
                            flag_modified(item, "attributes")
                            db.add(item)
            
            for idx, val in ticker_close.items():
                dt = idx.to_pydatetime()
                if dt.tzinfo is None:
                    dt = eastern.localize(dt)
                    
                records.append(EquityHistory(
                    ticker=ticker,
                    date=dt.astimezone(pytz.utc),
                    close_price=float(val)
                ))
            if records:
                db.bulk_save_objects(records)
                db.commit()
                
        if not has_valid_data:
            # The gap is an absolute void. Firmly seal the genesis limit to the established bound.
            earliest_valid_date = end_date.date().isoformat()
            ledger_items = db.query(LedgerItem).filter(LedgerItem.category == LedgerItemType.EQUITY).all()
            for item in ledger_items:
                attrs = item.attributes or {}
                if attrs.get('ticker') == ticker:
                    if 'earliest_valid_data_date' not in attrs:
                        attrs['earliest_valid_data_date'] = earliest_valid_date
                        item.attributes = attrs.copy()
                        flag_modified(item, "attributes")
                        db.add(item)
            db.commit()
            print(f"INFO: Gap vacuum confirmed natively. Sealing earliest known genesis date as {earliest_valid_date} for {ticker}")
    except Exception as e:
        print(f"Failed to fetch initial history baseline for {ticker}: {e}")

def fetch_and_store_historical_data(db: Session, tickers: list[str]):
    if not tickers:
        return
    
    default_start = datetime.now(eastern) - timedelta(days=365 * 15)
    end_date = datetime.now(eastern)
    
    global_start_date = end_date
    ticker_starts = {}

    # Build dictionary of known absolute zero dates
    ledger_items = db.query(LedgerItem).filter(LedgerItem.category == LedgerItemType.EQUITY).all()
    ticker_metadata = {}
    for item in ledger_items:
        attrs = item.attributes or {}
        t = attrs.get('ticker')
        if t and 'earliest_valid_data_date' in attrs:
            ticker_metadata[t] = attrs['earliest_valid_data_date']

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
            
        if last_dt:
            oldest_record = db.query(EquityHistory).filter(EquityHistory.ticker == ticker).order_by(EquityHistory.date.asc()).first()
            if oldest_record:
                oldest_dt = oldest_record.date.astimezone(eastern) if oldest_record.date.tzinfo else pytz.utc.localize(oldest_record.date).astimezone(eastern)
                
                # Verify mathematical bounds against absolute timeline physics
                earliest_valid_str = ticker_metadata.get(ticker)
                if earliest_valid_str:
                    earliest_valid_dt = datetime.fromisoformat(earliest_valid_str)
                    earliest_valid_dt = eastern.localize(datetime.combine(earliest_valid_dt, datetime.min.time()))
                    
                    if oldest_dt <= earliest_valid_dt + timedelta(days=5):
                        continue
                        
                if oldest_dt > default_start + timedelta(days=30):
                    now_eastern = datetime.now(eastern)
                    if oldest_dt > now_eastern - timedelta(days=30):
                        print(f"INFO: Executing 15-year historical baseline backfill for {ticker}...")
                    else:
                        print(f"INFO: Executing historical gap fill for {ticker} from {default_start.date()} to {oldest_dt.date()}...")
                    fetch_initial_history_baseline(db, ticker, default_start, oldest_dt)

    # 1. Batched intraday fetch (5m)
    try:
        intraday_data = _download_with_retry(tickers, period="5d", interval="5m")
        if not intraday_data.empty:
            intraday_records = []
            for ticker in tickers:
                try:
                    prices = intraday_data['Close']
                    if isinstance(prices, pd.DataFrame):
                        if ticker not in prices.columns:
                            print(f"yfinance silently dropped {ticker}. Skipping.")
                            continue
                        ticker_close = prices[ticker]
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
            data = _download_with_retry(tickers, start=global_start_date.strftime('%Y-%m-%d'), end=(end_date + timedelta(days=1)).strftime('%Y-%m-%d'))
            
            if not data.empty:
                records = []
                for ticker in tickers:
                    start_date = ticker_starts[ticker]
                    try:
                        prices = data['Close']
                        if isinstance(prices, pd.DataFrame):
                            if ticker not in prices.columns:
                                print(f"yfinance silently dropped {ticker}. Skipping.")
                                continue
                            ticker_close = prices[ticker]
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
            
            # Reconcile all equity items with the newly fetched historical data
            from app.routes.ledger import reconcile_ledger_item
            items = db.query(LedgerItem).filter(LedgerItem.category == LedgerItemType.EQUITY).all()
            for item in items:
                reconcile_ledger_item(item, db)
            db.commit()
            print(f"INFO: Reconciled {len(items)} equity items after startup gap-fill.")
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
            data = _download_with_retry(tickers, period="1d", interval="1m")
            if data.empty:
                return
                
            records = []
            
            for ticker in tickers:
                try:
                    prices = data['Close']
                    if isinstance(prices, pd.DataFrame):
                        if ticker not in prices.columns:
                            print(f"yfinance silently dropped {ticker}. Skipping.")
                            continue
                        ticker_data = prices[ticker]
                    else:
                        ticker_data = prices
                        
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
                
                # ALSO SYNC TO LEDGER ITEMS for denormalized O(1) performance
                ticker_price_map = {r.ticker: r.close_price for r in records}
                items_to_update = db.query(LedgerItem).filter(
                    LedgerItem.category == LedgerItemType.EQUITY
                ).all()
                
                for item in items_to_update:
                    ticker = item.attributes.get("ticker") if item.attributes else None
                    if ticker and ticker in ticker_price_map:
                        new_price = ticker_price_map[ticker]
                        item.current_price = new_price
                        holdings = float(item.attributes.get("holdings", 0.0))
                        item.value = round(holdings * new_price, 2)
                
                db.commit()
                
        except Exception as e:
            print(f"Failed heartbeat fetch: {e}")
    finally:
        db.close()
