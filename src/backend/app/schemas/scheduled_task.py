from pydantic import BaseModel
from typing import Optional
from datetime import datetime
from app.models.scheduled_task import RecurrenceType

class TaskBase(BaseModel):
    title: str
    description: Optional[str] = None
    recurrence: RecurrenceType
    next_due: datetime
    amount: Optional[float] = None
    asset_id: Optional[int] = None
    completed: bool = False

class TaskCreate(TaskBase):
    pass

class TaskUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    recurrence: Optional[RecurrenceType] = None
    next_due: Optional[datetime] = None
    amount: Optional[float] = None
    asset_id: Optional[int] = None
    completed: Optional[bool] = None

class TaskResponse(TaskBase):
    id: int
    user_id: int
    created_at: datetime

    class Config:
        from_attributes = True
