from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.database import get_db
from app.models.goal import Goal, GoalType
from app.models.ledger import LedgerItem
from app.schemas.goal import GoalCreate, GoalUpdate, GoalResponse
from typing import List

router = APIRouter()

CURRENT_USER_ID = 1

def calculate_progress(goal: Goal, ledger_item: LedgerItem = None, all_items: List[LedgerItem] = None, precalc_assets: float = None, precalc_liabilities: float = None) -> tuple[float, float]:
    """Returns (progress_percentage, remaining_amount)"""
    current_val = 0.0
    
    if goal.linked_metric:
        if precalc_assets is None or precalc_liabilities is None:
            if all_items is not None:
                assets = sum(i.value for i in all_items if not i.is_liability)
                liabilities = sum(i.value for i in all_items if i.is_liability)
            else:
                assets, liabilities = 0.0, 0.0
        else:
            assets, liabilities = precalc_assets, precalc_liabilities
            
        if goal.linked_metric == "TOTAL_ASSETS":
            current_val = assets
        elif goal.linked_metric == "TOTAL_LIABILITIES":
            current_val = liabilities
        elif goal.linked_metric == "NET_WORTH":
            current_val = assets - liabilities
    elif ledger_item:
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

    return 0.0, goal.target_amount

@router.get("/", response_model=List[GoalResponse])
def get_goals(db: Session = Depends(get_db)):
    goals = db.query(Goal).filter(Goal.user_id == CURRENT_USER_ID).all()
    all_items = db.query(LedgerItem).filter(LedgerItem.user_id == CURRENT_USER_ID).all()
    results = []
    
    item_map = {item.id: item for item in all_items}
    # Pre-calculate to fix O(G * M) loop bottleneck
    total_assets = sum(i.value for i in all_items if not i.is_liability)
    total_liabilities = sum(i.value for i in all_items if i.is_liability)
    
    for goal in goals:
        ledger_item = item_map.get(goal.linked_item_id) if goal.linked_item_id else None
        pct, rem = calculate_progress(goal, ledger_item, None, total_assets, total_liabilities)
        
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
            orig_amount = ledger_item.value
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
        
    pct, rem = calculate_progress(new_goal, ledger_item, all_items)
    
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
        goal.initial_balance = ledger_item.value

    db.commit()
    db.refresh(goal)
        
    pct, rem = calculate_progress(goal, ledger_item, all_items)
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
