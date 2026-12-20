import enum

from sqlalchemy import JSON, Boolean, Column, DateTime, Enum, Float, ForeignKey, Integer, String, Text
from sqlalchemy.sql import func

from app.database import Base


class RecurrenceType(str, enum.Enum):
    WEEKLY = "WEEKLY"
    MONTHLY = "MONTHLY"
    QUARTERLY = "QUARTERLY"
    YEARLY = "YEARLY"
    ONE_TIME = "ONE_TIME"

class ScheduledTask(Base):
    __tablename__ = "scheduled_tasks"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"))
    title = Column(String, nullable=False)
    description = Column(Text, nullable=True)
    recurrence = Column(Enum(RecurrenceType), nullable=False)
    next_due = Column(DateTime(timezone=True), nullable=False)
    amount = Column(Float, nullable=True)
    asset_id = Column(Integer, ForeignKey("holdings.id"), nullable=True)
    completed = Column(Boolean, default=False)
    details = Column(JSON(none_as_null=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=func.now())
