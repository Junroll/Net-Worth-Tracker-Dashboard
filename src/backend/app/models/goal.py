import enum

from sqlalchemy import JSON, Column, DateTime, Enum, Float, ForeignKey, Integer, String
from sqlalchemy.sql import func

from app.database import Base


class GoalType(str, enum.Enum):
    TARGET_BALANCE = "TARGET_BALANCE"
    LIABILITY_PAYDOWN = "LIABILITY_PAYDOWN"


class TermLength(str, enum.Enum):
    SHORT_TERM = "SHORT_TERM"
    LONG_TERM = "LONG_TERM"


class Goal(Base):
    __tablename__ = "goals"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"))
    title = Column(String, index=True, nullable=False)
    goal_type = Column(Enum(GoalType), nullable=False)
    term_length = Column(Enum(TermLength), nullable=False)
    group_name = Column(String, nullable=True)
    target_amount = Column(Float, nullable=False)
    target_date = Column(DateTime(timezone=True), nullable=False)
    linked_item_id = Column(Integer, ForeignKey("holdings.id"), nullable=True)
    linked_metric = Column(String, nullable=True)
    initial_balance = Column(Float, nullable=True)

    created_at = Column(DateTime(timezone=True), default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now(), default=func.now())

    tracking = Column(JSON(none_as_null=True))
    revision = Column(Integer, nullable=False, default=1, server_default="1")
    __mapper_args__ = {"version_id_col": revision}
