from fastapi import APIRouter, Depends, HTTPException, status, BackgroundTasks
from sqlalchemy.orm import Session
from typing import List, Any, Dict
from datetime import datetime

from app.database import get_db, SessionLocal
from app.models.ledger import LedgerItem, LedgerItemType
from app.models.equity import EquityHistory
from app.models.crypto import CryptoHistory
from app.models.goal import Goal
from sqlalchemy.orm import joinedload
from app.schemas.ledger import LedgerItemCreate, LedgerItemResponse, LedgerItemUpdate
from scripts.seed import seed_db
from app.services.market_data import fetch_and_store_historical_data

router = APIRouter()

# TODO: For a proper user tracking app, we would normally fetch the current user
# via a dependency (e.g., get_current_user). For now, hardcoding user_id=1.
CURRENT_USER_ID = 1

def background_fetch_ticker(ticker: str):
    db_session = SessionLocal()
    try:
        fetch_and_store_historical_data(db_session, [ticker])
    finally:
        db_session.close()

def background_fetch_crypto_ticker(ticker: str):
    from app.services.crypto_data import fetch_and_store_historical_crypto_data
    db_session = SessionLocal()
    try:
        fetch_and_store_historical_crypto_data(db_session, [ticker])
    finally:
        db_session.close()


@router.post("/", response_model=LedgerItemResponse, status_code=status.HTTP_201_CREATED)
def create_ledger_item(item: LedgerItemCreate, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    """
    Creates a new asset or liability line item in the ledger.
    """
    # Isolate attributes (polymorphic payload)
    attributes_dict = item.attributes.model_dump()
    
    # Extract the category from the discriminator
    category = item.attributes.type

    db_item = LedgerItem(
        user_id=CURRENT_USER_ID,
        name=item.name,
        category=category,
        value=item.value,
        is_liability=1 if item.is_liability else 0,
        attributes=attributes_dict
    )
    
    db.add(db_item)
    db.commit()
    db.refresh(db_item)
    
    # Auto-create initial transaction if it's an equity/crypto with initial buy data
    if category in ("EQUITY", "CRYPTO") and "ticker" in attributes_dict:
        if "holdings" in attributes_dict and "purchase_price" in attributes_dict and "date_purchased" in attributes_dict:
            try:
                from app.models.transaction import Transaction, TradeType
                import dateutil.parser
                parsed_date = dateutil.parser.isoparse(attributes_dict["date_purchased"])
                initial_tx = Transaction(
                    ledger_item_id=db_item.id,
                    trade_type=TradeType.BUY,
                    shares=attributes_dict["holdings"],
                    price=attributes_dict["purchase_price"],
                    date=parsed_date
                )
                db.add(initial_tx)
                db.commit()
            except Exception as e:
                print(f"Failed to create initial transaction for {db_item.name}: {e}")

        # If we have a ticker, perform immediate sync and seed background fetch
        if "ticker" in attributes_dict:
            ticker_str = attributes_dict["ticker"]
            
            # Super-fast synchronous tick fetch to provide exact immediate PnL
            try:
                import yfinance as yf
                import pytz
                from datetime import datetime
                
                yf_ticker = f"{ticker_str}-USD" if category == "CRYPTO" else ticker_str
                t = yf.Ticker(yf_ticker)
                live_price = float(t.fast_info.last_price)
                
                HistoryModel = EquityHistory if category == "EQUITY" else CryptoHistory
                history_record = HistoryModel(
                    ticker=ticker_str,
                    date=datetime.now(pytz.utc).date(),
                    close_price=live_price
                )
                db.merge(history_record)
                db.commit()
            except Exception as e:
                print(f"Failed synchronous live fetch for {ticker_str}: {e}")
                
            # Start heavy 15-year background download
            if category == "EQUITY":
                background_tasks.add_task(background_fetch_ticker, ticker_str)
            else:
                background_tasks.add_task(background_fetch_crypto_ticker, ticker_str)

    # Auto-create initial transaction for CASH types if starting balance exists
    elif category in (LedgerItemType.CASH_CHECKING, LedgerItemType.CASH_SAVINGS) and db_item.value > 0:
        try:
            from app.models.transaction import Transaction, TradeType
            import dateutil.parser
            
            # Use the provided 'date_purchased' if available, fallback to creation time
            item_date = db_item.created_at
            if "date_purchased" in attributes_dict and attributes_dict["date_purchased"]:
                try:
                    # Parse ISO string or simple YYYY-MM-DD
                    item_date = dateutil.parser.isoparse(attributes_dict["date_purchased"])
                except Exception:
                    pass

            initial_tx = Transaction(
                ledger_item_id=db_item.id,
                trade_type=TradeType.DEPOSIT,
                shares=float(db_item.value),  # 'shares' represents the cash amount
                price=1.0,                    # price is always 1.0 for cash
                date=item_date.replace(tzinfo=None) # Ensure naive for consistency with DB schema
            )
            db.add(initial_tx)
            db.commit()
        except Exception as e:
            print(f"Failed to create initial transaction for cash item: {e}")
        
    return db_item

@router.get("/", response_model=List[LedgerItemResponse])
def get_ledger_items(skip: int = 0, limit: int = 100, db: Session = Depends(get_db)):
    """
    Retrieves all ledger items for the current user with optimized eager loading.
    """
    from app.models.transaction import TradeType
    
    # Eager load transactions to avoid N+1 query
    items = db.query(LedgerItem)\
              .options(joinedload(LedgerItem.transactions))\
              .filter(LedgerItem.user_id == CURRENT_USER_ID)\
              .offset(skip).limit(limit).all()
              
    # Batch fetch latest history prices for all equities/crypto in the list
    tickers = {item.attributes.get("ticker") for item in items if item.attributes and item.attributes.get("ticker")}
    
    equity_prices = {}
    crypto_prices = {}
    
    if tickers:
        # Get latest price for each unique ticker
        # (Subquery approach for batch efficiency)
        latest_equity = db.query(EquityHistory.ticker, EquityHistory.close_price)\
                          .filter(EquityHistory.ticker.in_(tickers))\
                          .order_by(EquityHistory.date.desc()).all()
        # Note: In a large DB, we'd use a distinct-on or group-by to get exactly the LATEST, 
        # but for this scale, we'll map them in memory as they arrive in order.
        for t, p in latest_equity:
            if t not in equity_prices: equity_prices[t] = p

        latest_crypto = db.query(CryptoHistory.ticker, CryptoHistory.close_price)\
                          .filter(CryptoHistory.ticker.in_(tickers))\
                          .order_by(CryptoHistory.date.desc()).all()
        for t, p in latest_crypto:
            if t not in crypto_prices: crypto_prices[t] = p

    for item in items:
        item.is_liability = bool(item.is_liability)
        
        # Override with dynamic market value from transactions
        if item.category in (LedgerItemType.EQUITY, LedgerItemType.CRYPTO) and item.attributes and item.attributes.get("ticker"):
            ticker = item.attributes.get("ticker")
            txs = item.transactions # Use eager-loaded transactions
            
            total_holdings = 0.0
            total_cost = 0.0
            
            for tx in txs:
                if tx.trade_type == TradeType.BUY:
                    total_holdings += tx.shares
                    total_cost += tx.shares * tx.price
                elif tx.trade_type == TradeType.SELL:
                    total_holdings -= tx.shares
                    total_cost -= tx.shares * tx.price

            # Override snapshotted attributes
            item.attributes["holdings"] = total_holdings
            item.attributes["purchase_price"] = total_cost / total_holdings if total_holdings > 0 else 0
            
            cur_price = equity_prices.get(ticker) if item.category == LedgerItemType.EQUITY else crypto_prices.get(ticker)
            if cur_price is not None:
                item.value = round(float(cur_price) * total_holdings, 2)
        
        # Override with dynamic bank balance from transactions
        elif item.category in (LedgerItemType.CASH_CHECKING, LedgerItemType.CASH_SAVINGS):
            txs = item.transactions
            total_balance = 0.0
            for tx in txs:
                if tx.trade_type == TradeType.DEPOSIT:
                    total_balance += tx.shares
                elif tx.trade_type == TradeType.WITHDRAW:
                    total_balance -= tx.shares
                # Optional: Handle BUY/SELL logic if people use them on cash items? 
                # For consistency, we mainly expect DEPOSIT/WITHDRAW.
            
            item.value = round(total_balance, 2)
                
    return items

@router.put("/{item_id}", response_model=LedgerItemResponse)
def update_ledger_item(item_id: int, item_update: LedgerItemUpdate, db: Session = Depends(get_db)):
    """
    Updates an existing ledger item entirely or partially.
    """
    db_item = db.query(LedgerItem).filter(LedgerItem.id == item_id, LedgerItem.user_id == CURRENT_USER_ID).first()
    
    if not db_item:
        raise HTTPException(status_code=404, detail="Ledger item not found")
        
    update_data = item_update.model_dump(exclude_unset=True)
    
    # If attributes are being updated, ensure category matches
    if "attributes" in update_data and update_data["attributes"]:
        db_item.category = update_data["attributes"]["type"]
        
    for key, value in update_data.items():
        if key == "is_liability" and value is not None:
            setattr(db_item, key, 1 if value else 0)
        else:
            setattr(db_item, key, value)
            
    db.commit()
    db.refresh(db_item)

    # Sync the initial transaction if this item is an Equity or Crypto
    if db_item.category in ("EQUITY", "CRYPTO") and "attributes" in update_data:
        attrs = update_data["attributes"]
        if "holdings" in attrs or "purchase_price" in attrs or "date_purchased" in attrs:
            from app.models.transaction import Transaction
            tx_count = db.query(Transaction).filter(Transaction.ledger_item_id == item_id).count()
            
            # ONLY sync attributes to the transaction record if it's a simple, single-transaction holding.
            # If there are multiple transactions, we must preserve their atomic history and NOT overwrite the first one.
            if tx_count == 1:
                oldest_tx = db.query(Transaction).filter(Transaction.ledger_item_id == item_id).order_by(Transaction.date.asc(), Transaction.id.asc()).first()
                if oldest_tx:
                    if "holdings" in attrs:
                        oldest_tx.shares = attrs["holdings"]
                    if "purchase_price" in attrs:
                        oldest_tx.price = attrs["purchase_price"]
                    if "date_purchased" in attrs:
                        try:
                            # Replace 'Z' with UTC offset for native fromisoformat compatibility in Python < 3.11
                            # though we are on 3.12, it's safer.
                            date_str = attrs["date_purchased"].replace('Z', '+00:00')
                            oldest_tx.date = datetime.fromisoformat(date_str).replace(tzinfo=None)
                        except Exception as e:
                            print(f"Error parsing date in sync: {e}")
                            pass
                    db.commit()

    return db_item

@router.delete("/all", status_code=status.HTTP_204_NO_CONTENT)
def delete_all_ledger_items(db: Session = Depends(get_db)):
    """
    Deletes all line items, accounts, and transactions for the current user.
    """
    from app.models.account import Account
    from app.models.transaction import Transaction

    # 1. Delete all transactions
    # (Though LedgerItem has a cascade, manual delete is safer for a full reset)
    db.query(Transaction).filter(
        Transaction.ledger_item_id.in_(
            db.query(LedgerItem.id).filter(LedgerItem.user_id == CURRENT_USER_ID)
        )
    ).delete(synchronize_session=False)

    # 2. Delete all ledger items
    db.query(LedgerItem).filter(LedgerItem.user_id == CURRENT_USER_ID).delete(synchronize_session=False)

    # 3. Delete all accounts
    db.query(Account).filter(Account.user_id == CURRENT_USER_ID).delete(synchronize_session=False)

    db.commit()
    return None

@router.delete("/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_ledger_item(item_id: int, db: Session = Depends(get_db)):
    """
    Deletes a specific line item from the ledger.
    """
    db_item = db.query(LedgerItem).filter(LedgerItem.id == item_id, LedgerItem.user_id == CURRENT_USER_ID).first()
    
    if not db_item:
        raise HTTPException(status_code=404, detail="Ledger item not found")
        
    db.delete(db_item)
    db.commit()
    return None

def reconcile_ledger_item(item: LedgerItem, db: Session):
    """
    HEALING LOGIC: Recalculates 'value' and 'current_price' for a specific ledger item
    based on the ground-truth transaction history and latest history prices.
    Returns the updated item.
    """
    from app.models.transaction import Transaction, TradeType
    
    # 1. Fetch all transactions for this item
    txs = db.query(Transaction).filter(Transaction.ledger_item_id == item.id).all()
    
    # 2. Recalculate Holdings (for Equity/Crypto) or Balance (for Cash)
    total_shares = 0.0
    for tx in txs:
        if tx.trade_type in (TradeType.BUY, TradeType.DEPOSIT):
            total_shares += tx.shares
        elif tx.trade_type in (TradeType.SELL, TradeType.WITHDRAW):
            total_shares -= tx.shares
    
    # 3. Handle Equity/Crypto logic
    if item.category in (LedgerItemType.EQUITY, LedgerItemType.CRYPTO):
        if item.attributes is None:
            item.attributes = {}
        
        # Sync ticker-based price if possible
        ticker = item.attributes.get("ticker")
        if ticker:
            HistoryModel = EquityHistory if item.category == LedgerItemType.EQUITY else CryptoHistory
            latest = db.query(HistoryModel).filter(HistoryModel.ticker == ticker).order_by(HistoryModel.date.desc()).first()
            if latest:
                item.current_price = latest.close_price
            elif not item.current_price or item.current_price == 1.0:
                # Fallback to purchase price if no history exists yet
                item.current_price = item.attributes.get("purchase_price", 1.0)
        
        item.attributes["holdings"] = total_shares
        from sqlalchemy.orm.attributes import flag_modified
        flag_modified(item, "attributes")
        
        item.value = round(total_shares * (item.current_price or 1.0), 2)
    else:
        # 4. Handle Cash/Fixed Assets
        item.current_price = 1.0
        item.value = round(total_shares, 2)
    
    return item

@router.post("/sync")
def sync_ledger_totals(db: Session = Depends(get_db)):
    """
    HEALING FUNCTION: Recalculates 'value' and 'current_price' for all ledger items 
    based on the ground-truth transaction history and latest history prices.
    """
    items = db.query(LedgerItem).filter(LedgerItem.user_id == CURRENT_USER_ID).all()
    
    for item in items:
        reconcile_ledger_item(item, db)
            
    db.commit()
    return {"status": "success", "message": f"Synced {len(items)} ledger items with transaction history."}

@router.get("/llm-context", response_model=Dict[str, Any])
def get_ledger_context_for_llm(db: Session = Depends(get_db)):
    """
    HIGH PERFORMANCE: Returns a structured readout of all financial state.
    Triggers an auto-sync to ensure denormalized columns are accurate before generation.
    """
    items = db.query(LedgerItem).filter(LedgerItem.user_id == CURRENT_USER_ID).all()
    
    # Ensure context is accurate by syncing denormalized values
    for item in items:
        reconcile_ledger_item(item, db)
    db.commit()
    
    context = {
        "statement_date": datetime.utcnow().isoformat(),
        "financial_summary": {
            "total_assets": 0,
            "total_liabilities": 0,
            "net_worth": 0
        },
        "assets": [],
        "liabilities": []
    }
    
    for item in items:
        if item.is_liability == 1:
            context["financial_summary"]["total_liabilities"] += item.value
        else:
            context["financial_summary"]["total_assets"] += item.value

        verbose_item = {
            "name": item.name,
            "category": item.category.value,
            "current_price": item.current_price,
            "total_value": item.value,
            "details": item.attributes
        }
        
        if item.is_liability == 1:
            context["liabilities"].append(verbose_item)
        else:
            context["assets"].append(verbose_item)
            
    context["financial_summary"]["net_worth"] = round(context["financial_summary"]["total_assets"] - context["financial_summary"]["total_liabilities"], 2)

    from app.routes.goals import calculate_progress
    goals = db.query(Goal).filter(Goal.user_id == CURRENT_USER_ID).all()
    
    item_map = {i.id: i for i in items}
    context["goals"] = []
    active_summaries = []
    
    for goal in goals:
        ledger_item = item_map.get(goal.linked_item_id) if goal.linked_item_id else None
        item_val = ledger_item.value if ledger_item else None
        
        pct, rem = calculate_progress(
            goal=goal,
            ledger_item=ledger_item,
            precalc_assets=context["financial_summary"]["total_assets"],
            precalc_liabilities=context["financial_summary"]["total_liabilities"],
            db=None,
            current_val_override=item_val
        )
        
        pct = round(pct, 2)
        rem = round(rem, 2)
        
        context["goals"].append({
            "title": goal.title,
            "goal_type": goal.goal_type.value,
            "target_amount": float(goal.target_amount),
            "progress_percentage": pct,
            "remaining_amount": rem,
            "linked_item_name": ledger_item.name if ledger_item else None,
            "term_length": goal.term_length.value
        })
        
        if pct < 100.0:
            active_summaries.append(f"'{goal.title}' ({pct}% complete)")
            
    if active_summaries:
        summary_str = f"User has {len(active_summaries)} active goals: {', '.join(active_summaries)}"
    elif goals:
        summary_str = "User has achieved all their goals!"
    else:
        summary_str = "User has no active goals."
        
    context["financial_summary"]["goals_summary"] = summary_str

    return context

@router.post("/reset", status_code=status.HTTP_200_OK)
def reset_ledger_to_seed(db: Session = Depends(get_db)):
    """
    Clears all ledger items for the current user and regenerates the initial seed data.
    """
    db.query(LedgerItem).filter(LedgerItem.user_id == CURRENT_USER_ID).delete()
    db.commit()
    seed_db()
    return {"message": "Ledger reset to seed state successfully."}

from pydantic import BaseModel

class SyncDemoRequest(BaseModel):
    headless: bool = True

@router.post("/sync-demo", status_code=status.HTTP_200_OK)
async def trigger_playwright_demo(req: SyncDemoRequest, db: Session = Depends(get_db)):
    """
    Triggers Playwright to scrape the mock bank page and updates a mock checking account.
    """
    from app.services.automation import run_bank_sync
    import logging
    
    try:
        logging.info(f"Starting Playwright sync with headless={req.headless}")
        scraped_balance = await run_bank_sync(headless=req.headless)
        
        # Find or create the target account for the demo
        target_name = "Mock Savings"
        db_item = db.query(LedgerItem).filter(
            LedgerItem.user_id == CURRENT_USER_ID,
            LedgerItem.name == target_name
        ).first()
        
        if not db_item:
            # Create if it doesn't exist
            db_item = LedgerItem(
                user_id=CURRENT_USER_ID,
                name=target_name,
                category=LedgerItemType.CASH_SAVINGS,
                value=scraped_balance,
                is_liability=0,
                attributes={"type": "CASH_SAVINGS", "institution": "Openbank"}
            )
            db.add(db_item)
            
            from app.models.transaction import Transaction, TradeType
            import datetime
            tx = Transaction(
                ledger_item=db_item,
                trade_type=TradeType.DEPOSIT,
                shares=scraped_balance,
                price=1.0,
                date=datetime.datetime.now()
            )
            db.add(tx)
        else:
            # Update existing, creating a "Deposit" or "Withdraw" for the difference
            difference = scraped_balance - db_item.value
            if abs(difference) > 0.01:
                from app.models.transaction import Transaction, TradeType
                import datetime
                ttype = TradeType.DEPOSIT if difference > 0 else TradeType.WITHDRAW
                tx = Transaction(
                    ledger_item=db_item,
                    trade_type=ttype,
                    shares=abs(difference),
                    price=1.0,
                    date=datetime.datetime.now()
                )
                db.add(tx)
                db_item.value = scraped_balance

        db.commit()
        return {"status": "success", "balance": scraped_balance, "account_name": target_name}

    except Exception as e:
        logging.error(f"Playwright error: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))

