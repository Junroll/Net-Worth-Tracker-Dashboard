from datetime import datetime
from typing import Optional

from pydantic import BaseModel

from app.models.goal import GoalType, TermLength


class GoalBase(BaseModel):
    title: str
    goal_type: GoalType
    term_length: TermLength
    group_name: Optional[str] = None
    target_amount: float
    target_date: datetime
    linked_item_id: Optional[int] = None
    linked_metric: Optional[str] = None


class GoalCreate(GoalBase):
    pass


class GoalUpdate(BaseModel):
    title: Optional[str] = None
    goal_type: Optional[GoalType] = None
    term_length: Optional[TermLength] = None
    group_name: Optional[str] = None
    target_amount: Optional[float] = None
    target_date: Optional[datetime] = None
    linked_item_id: Optional[int] = None
    linked_metric: Optional[str] = None


class GoalResponse(GoalBase):
    id: int
    user_id: int
    created_at: datetime
    updated_at: datetime
    progress_percentage: float = 0.0
    remaining_amount: float = 0.0
    linked_item_name: Optional[str] = None
    original_loan_amount: Optional[float] = None
    initial_balance: Optional[float] = None

    model_config = {"from_attributes": True}
