from fastapi import APIRouter, Depends, HTTPException, status
from app.services.portfolio import portfolio, totals
from sqlalchemy.orm import Session
from app.database import get_db
from app.models.goal import Goal, GoalType
from app.schemas.goal import GoalCreate, GoalUpdate, GoalResponse
from typing import List

router = APIRouter()

CURRENT_USER_ID = 1


def calculate_progress(goal: Goal, ledger_item, current_val):
    if current_val is None:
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
        if (
            ledger_item
            and ledger_item.attributes
            and isinstance(ledger_item.attributes, dict)
            and "original_loan_amount" in ledger_item.attributes
        ):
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


def goal_responses(db, goals, rows=None):
    if not goals:
        return []
    if rows is None:
        rows = portfolio(db, CURRENT_USER_ID)
    positions = {row.item.id: row for row in rows}
    assets, liabilities = totals(rows)
    metrics = {
        "TOTAL_ASSETS": assets,
        "TOTAL_LIABILITIES": liabilities,
        "NET_WORTH": round(assets - liabilities, 2),
    }
    result = []
    for goal in goals:
        row = positions.get(goal.linked_item_id)
        item = row.item if row else None
        value = (
            metrics.get(goal.linked_metric) if goal.linked_metric else (row.value if row else None)
        )
        pct, remaining = calculate_progress(goal, item, value)
        original = (item.attributes or {}).get("original_loan_amount") if item else None
        if original is None:
            original = goal.initial_balance
        if original is None and row:
            original = row.value
        result.append(
            {
                **{col.name: getattr(goal, col.name) for col in goal.__table__.columns},
                "progress_percentage": round(pct, 2),
                "remaining_amount": round(remaining, 2),
                "linked_item_name": item.name if item else None,
                "original_loan_amount": original,
            }
        )
    return result


def save_goal(db, goal):
    rows = portfolio(db, CURRENT_USER_ID)
    if goal.goal_type == GoalType.LIABILITY_PAYDOWN and goal.initial_balance is None:
        row = next((p for p in rows if p.item.id == goal.linked_item_id), None)
        if row:
            goal.initial_balance = row.value
    db.add(goal)
    db.flush()
    response = goal_responses(db, [goal], rows)[0]
    db.commit()
    return response


@router.get("/", response_model=List[GoalResponse])
def get_goals(db: Session = Depends(get_db)):
    return goal_responses(db, db.query(Goal).filter(Goal.user_id == CURRENT_USER_ID).all())


@router.post("/", response_model=GoalResponse, status_code=status.HTTP_201_CREATED)
def create_goal(goal_in: GoalCreate, db: Session = Depends(get_db)):
    return save_goal(db, Goal(**goal_in.model_dump(), user_id=CURRENT_USER_ID))


@router.put("/{goal_id}", response_model=GoalResponse)
def update_goal(goal_id: int, goal_in: GoalUpdate, db: Session = Depends(get_db)):
    goal = db.query(Goal).filter(Goal.id == goal_id, Goal.user_id == CURRENT_USER_ID).first()
    if not goal:
        raise HTTPException(status_code=404, detail="Goal not found")

    update_data = goal_in.model_dump(exclude_unset=True)
    for key, value in update_data.items():
        setattr(goal, key, value)

    return save_goal(db, goal)


@router.delete("/{goal_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_goal(goal_id: int, db: Session = Depends(get_db)):
    goal = db.query(Goal).filter(Goal.id == goal_id, Goal.user_id == CURRENT_USER_ID).first()
    if not goal:
        raise HTTPException(status_code=404, detail="Goal not found")

    db.delete(goal)
    db.commit()
    return None
