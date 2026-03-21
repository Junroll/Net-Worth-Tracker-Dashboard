from sqlalchemy import Column, Integer, String, Float, DateTime, Enum, ForeignKey
from sqlalchemy.sql import func
import enum
from app.database import Base

class GoalType(str, enum.Enum):
    TARGET_BALANCE = "TARGET_BALANCE"
    LIABILITY_PAYDOWN = "LIABILITY_PAYDOWN"

class TermLength(str, enum.Enum):
    SHORT_TERM = "SHORT_TERM"
    LONG_TERM = "LONG_TERM"

class Goal(Base):
    __tablename__ = "goals"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"))
    title = Column(String, index=True, nullable=False)
    goal_type = Column(Enum(GoalType), nullable=False)
    term_length = Column(Enum(TermLength), nullable=False)
    group_name = Column(String, nullable=True)
    target_amount = Column(Float, nullable=False)
    target_date = Column(DateTime(timezone=True), nullable=False)
    linked_item_id = Column(Integer, ForeignKey("ledger_items.id"), nullable=True)
    linked_metric = Column(String, nullable=True)
    initial_balance = Column(Float, nullable=True)

    created_at = Column(DateTime(timezone=True), default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now(), default=func.now())
