import enum
from sqlalchemy import Column, Integer, String, Text, DateTime, Enum, ForeignKey, Boolean
from sqlalchemy.sql import func
from app.database import Base

class AlertType(str, enum.Enum):
    PRICE_ALERT = "PRICE_ALERT"
    GOAL_MILESTONE = "GOAL_MILESTONE"
    BALANCE_CHANGE = "BALANCE_CHANGE"
    AI_OBSERVATION = "AI_OBSERVATION"

class AlertSeverity(str, enum.Enum):
    info = "info"
    warning = "warning"
    critical = "critical"

class Alert(Base):
    __tablename__ = "alerts"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"))
    type = Column(Enum(AlertType), nullable=False)
    severity = Column(Enum(AlertSeverity), default=AlertSeverity.info)
    title = Column(String, nullable=False)
    message = Column(Text, nullable=False)
    asset_id = Column(Integer, nullable=True) # Polymorphic: Goal.id or LedgerItem.id depending on AlertType
    created_at = Column(DateTime(timezone=True), default=func.now())
    read = Column(Boolean, default=False)
