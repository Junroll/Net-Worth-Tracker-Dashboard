from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, case
from sqlalchemy.orm import Session
from app.database import get_db
from app.models.goal import Goal, GoalType
from app.models.ledger import LedgerItem, LedgerItemType
from app.models.transaction import Transaction, TradeType
from app.models.equity import EquityHistory
from app.models.crypto import CryptoHistory
from app.schemas.goal import GoalCreate, GoalUpdate, GoalResponse
from typing import List

router = APIRouter()

CURRENT_USER_ID = 1

def get_ledger_item_true_value(db: Session, item: LedgerItem) -> float:
    """Calculates the dynamic current value of a ledger item based on transactions and market data."""
    current_value = item.value

    # If it's a stock or crypto, calculate current value
    if item.category in (LedgerItemType.EQUITY, LedgerItemType.CRYPTO) and item.attributes and item.attributes.get("ticker"):
        ticker = item.attributes.get("ticker")
        HistoryModel = EquityHistory if item.category == LedgerItemType.EQUITY else CryptoHistory
        latest_history = db.query(HistoryModel).filter(HistoryModel.ticker == ticker).order_by(HistoryModel.date.desc()).first()
        if latest_history:
            txs = db.query(Transaction).filter(Transaction.ledger_item_id == item.id).all()
            total_holdings = sum([tx.shares if tx.trade_type in (TradeType.BUY, TradeType.DEPOSIT) else -tx.shares for tx in txs])
            if total_holdings == 0 and not txs:
                total_holdings = float(item.attributes.get("holdings", 1.0))
            current_value = round(float(latest_history.close_price) * total_holdings, 2)
    
    # If it's a bank account, calculate balance from transactions
    elif item.category in (LedgerItemType.CASH_CHECKING, LedgerItemType.CASH_SAVINGS):
         txs = db.query(Transaction).filter(Transaction.ledger_item_id == item.id).all()
         total_balance = sum([tx.shares if tx.trade_type == TradeType.DEPOSIT else -tx.shares for tx in txs])
         current_value = round(total_balance, 2)
    
    return current_value

def calculate_progress(goal: Goal, ledger_item: LedgerItem = None, precalc_assets: float = None, precalc_liabilities: float = None, db: Session = None, current_val_override: float = None) -> tuple[float, float]:
    """Returns (progress_percentage, remaining_amount)"""
    current_val = 0.0
    
    if goal.linked_metric:
        assets, liabilities = precalc_assets or 0.0, precalc_liabilities or 0.0
        if goal.linked_metric == "TOTAL_ASSETS":
            current_val = assets
        elif goal.linked_metric == "TOTAL_LIABILITIES":
            current_val = liabilities
        elif goal.linked_metric == "NET_WORTH":
            current_val = assets - liabilities
    elif current_val_override is not None:
        current_val = current_val_override
    elif ledger_item:
        if db:
            current_val = get_ledger_item_true_value(db, ledger_item)
        else:
            current_val = ledger_item.value
    else:
        return 0.0, goal.target_amount

    if goal.goal_type == GoalType.TARGET_BALANCE:
        if current_val >= goal.target_amount:
            return 100.0, 0.0
        pct = (current_val / goal.target_amount) * 100.0
        rem = goal.target_amount - current_val
        return min(max(pct, 0.0), 100.0), max(rem, 0.0)

    if goal.goal_type == GoalType.LIABILITY_PAYDOWN:
        rem = max(current_val - goal.target_amount, 0.0)
        if current_val <= goal.target_amount:
            return 100.0, 0.0
        original_amount = current_val
        if ledger_item and ledger_item.attributes and isinstance(ledger_item.attributes, dict) and "original_loan_amount" in ledger_item.attributes:
            orig = ledger_item.attributes.get("original_loan_amount")
            if orig and orig > goal.target_amount:
                original_amount = orig
        elif goal.initial_balance is not None:
            original_amount = goal.initial_balance
        
        if original_amount > goal.target_amount and current_val <= original_amount:
            total_reduction_needed = original_amount - goal.target_amount
            reduction_made = original_amount - current_val
            pct = (reduction_made / total_reduction_needed) * 100.0
            return max(0.0, min(pct, 100.0)), rem
            
        return 0.0, rem

def get_all_item_true_values(db: Session, items: List[LedgerItem]) -> dict:
    """Calculates true values for a list of ledger items in bulk."""
    item_ids = [i.id for i in items]
    
    # 1. Bulk Transactions
    tx_sums = db.query(
        Transaction.ledger_item_id,
        func.sum(case(
            (Transaction.trade_type.in_([TradeType.BUY, TradeType.DEPOSIT]), Transaction.shares),
            (Transaction.trade_type.in_([TradeType.SELL, TradeType.WITHDRAW]), -Transaction.shares),
            else_=0
        )).label("total_holdings")
    ).filter(Transaction.ledger_item_id.in_(item_ids)).group_by(Transaction.ledger_item_id).all()
    holdings_map = {row.ledger_item_id: float(row.total_holdings) for row in tx_sums}

    # 2. Bulk Prices
    equity_tickers = [i.attributes.get("ticker") for i in items if i.category == LedgerItemType.EQUITY and i.attributes and i.attributes.get("ticker")]
    crypto_tickers = [i.attributes.get("ticker") for i in items if i.category == LedgerItemType.CRYPTO and i.attributes and i.attributes.get("ticker")]

    def get_latest_prices(Model, tickers):
        if not tickers: return {}
        latest_dates = db.query(Model.ticker, func.max(Model.date).label("max_date")).filter(Model.ticker.in_(tickers)).group_by(Model.ticker).subquery()
        prices = db.query(Model.ticker, Model.close_price).join(latest_dates, (Model.ticker == latest_dates.c.ticker) & (Model.date == latest_dates.c.max_date)).all()
        return {p.ticker: float(p.close_price) for p in prices}

    equity_prices = get_latest_prices(EquityHistory, equity_tickers)
    crypto_prices = get_latest_prices(CryptoHistory, crypto_tickers)

    results = {}
    for item in items:
        val = item.value
        if item.category in (LedgerItemType.EQUITY, LedgerItemType.CRYPTO) and item.attributes and item.attributes.get("ticker"):
            ticker = item.attributes.get("ticker")
            price = equity_prices.get(ticker) if item.category == LedgerItemType.EQUITY else crypto_prices.get(ticker)
            if price is not None:
                holdings = holdings_map.get(item.id, 0.0)
                if holdings == 0 and item.id not in holdings_map:
                    holdings = float(item.attributes.get("holdings", 1.0))
                val = round(price * holdings, 2)
        elif item.category in (LedgerItemType.CASH_CHECKING, LedgerItemType.CASH_SAVINGS):
            val = round(holdings_map.get(item.id, 0.0), 2)
        results[item.id] = val
    return results

@router.get("/", response_model=List[GoalResponse])
def get_goals(db: Session = Depends(get_db)):
    goals = db.query(Goal).filter(Goal.user_id == CURRENT_USER_ID).all()
    all_items = db.query(LedgerItem).filter(LedgerItem.user_id == CURRENT_USER_ID).all()
    results = []
    
    item_map = {item.id: item for item in all_items}
    # Bulk pre-calculate true values
    true_values = get_all_item_true_values(db, all_items)
    
    total_assets = sum(val for id, val in true_values.items() if not item_map[id].is_liability)
    total_liabilities = sum(val for id, val in true_values.items() if item_map[id].is_liability)
    
    for goal in goals:
        ledger_item = item_map.get(goal.linked_item_id) if goal.linked_item_id else None
        item_val = true_values.get(goal.linked_item_id)
        
        pct, rem = calculate_progress(goal, ledger_item, total_assets, total_liabilities, db, current_val_override=item_val)
        
        goal_dict = {column.name: getattr(goal, column.name) for column in goal.__table__.columns}
        goal_dict["progress_percentage"] = round(pct, 2)
        goal_dict["remaining_amount"] = round(rem, 2)
        goal_dict["linked_item_name"] = ledger_item.name if ledger_item else None
        
        orig_amount = None
        if ledger_item and isinstance(ledger_item.attributes, dict) and ledger_item.attributes.get("original_loan_amount"):
            orig_amount = ledger_item.attributes.get("original_loan_amount")
        elif goal.initial_balance is not None:
            orig_amount = goal.initial_balance
        elif ledger_item:
            orig_amount = true_values.get(ledger_item.id, ledger_item.value)
        goal_dict["original_loan_amount"] = orig_amount
            
        results.append(goal_dict)
        
    return results

@router.post("/", response_model=GoalResponse, status_code=status.HTTP_201_CREATED)
def create_goal(goal_in: GoalCreate, db: Session = Depends(get_db)):
    new_goal = Goal(**goal_in.model_dump(), user_id=CURRENT_USER_ID)
    
    all_items = db.query(LedgerItem).filter(LedgerItem.user_id == CURRENT_USER_ID).all()
    ledger_item = next((i for i in all_items if i.id == new_goal.linked_item_id), None)
    
    if new_goal.goal_type == GoalType.LIABILITY_PAYDOWN and ledger_item and new_goal.initial_balance is None:
        new_goal.initial_balance = ledger_item.value

    db.add(new_goal)
    db.commit()
    db.refresh(new_goal)
    
    # Pre-calculate totals for the response
    item_map = {item.id: item for item in all_items}
    true_values = get_all_item_true_values(db, all_items)
    total_assets = sum(val for id, val in true_values.items() if not item_map[id].is_liability)
    total_liabilities = sum(val for id, val in true_values.items() if item_map[id].is_liability)
        
    pct, rem = calculate_progress(new_goal, ledger_item, total_assets, total_liabilities, db, current_val_override=true_values.get(new_goal.linked_item_id))
    
    resp_dict = {column.name: getattr(new_goal, column.name) for column in new_goal.__table__.columns}
    resp_dict["progress_percentage"] = round(pct, 2)
    resp_dict["remaining_amount"] = round(rem, 2)
    resp_dict["linked_item_name"] = ledger_item.name if ledger_item else None
    
    orig_amount = None
    if ledger_item and isinstance(ledger_item.attributes, dict) and ledger_item.attributes.get("original_loan_amount"):
        orig_amount = ledger_item.attributes.get("original_loan_amount")
    elif new_goal.initial_balance is not None:
        orig_amount = new_goal.initial_balance
    elif ledger_item:
        orig_amount = ledger_item.value
    resp_dict["original_loan_amount"] = orig_amount
    
    return resp_dict

@router.put("/{goal_id}", response_model=GoalResponse)
def update_goal(goal_id: int, goal_in: GoalUpdate, db: Session = Depends(get_db)):
    goal = db.query(Goal).filter(Goal.id == goal_id, Goal.user_id == CURRENT_USER_ID).first()
    if not goal:
        raise HTTPException(status_code=404, detail="Goal not found")
        
    update_data = goal_in.model_dump(exclude_unset=True)
    for key, value in update_data.items():
        setattr(goal, key, value)
        
    all_items = db.query(LedgerItem).filter(LedgerItem.user_id == CURRENT_USER_ID).all()
    ledger_item = next((i for i in all_items if i.id == goal.linked_item_id), None)
    
    if goal.goal_type == GoalType.LIABILITY_PAYDOWN and ledger_item and goal.initial_balance is None:
        goal.initial_balance = get_ledger_item_true_value(db, ledger_item)

    db.commit()
    db.refresh(goal)
    
    # Pre-calculate totals
    item_map = {item.id: item for item in all_items}
    true_values = get_all_item_true_values(db, all_items)
    total_assets = sum(val for id, val in true_values.items() if not item_map[id].is_liability)
    total_liabilities = sum(val for id, val in true_values.items() if item_map[id].is_liability)
        
    pct, rem = calculate_progress(goal, ledger_item, total_assets, total_liabilities, db, current_val_override=true_values.get(goal.linked_item_id))
    resp_dict = {column.name: getattr(goal, column.name) for column in goal.__table__.columns}
    resp_dict["progress_percentage"] = round(pct, 2)
    resp_dict["remaining_amount"] = round(rem, 2)
    resp_dict["linked_item_name"] = ledger_item.name if ledger_item else None
    
    orig_amount = None
    if ledger_item and isinstance(ledger_item.attributes, dict) and ledger_item.attributes.get("original_loan_amount"):
        orig_amount = ledger_item.attributes.get("original_loan_amount")
    elif goal.initial_balance is not None:
        orig_amount = goal.initial_balance
    elif ledger_item:
        orig_amount = ledger_item.value
    resp_dict["original_loan_amount"] = orig_amount
        
    return resp_dict

@router.delete("/{goal_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_goal(goal_id: int, db: Session = Depends(get_db)):
    goal = db.query(Goal).filter(Goal.id == goal_id, Goal.user_id == CURRENT_USER_ID).first()
    if not goal:
        raise HTTPException(status_code=404, detail="Goal not found")
        
    db.delete(goal)
    db.commit()
    return None
