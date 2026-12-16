import enum
from decimal import Decimal

from sqlalchemy import (
    Column,
    Date,
    DateTime,
    Enum,
    ForeignKey,
    Integer,
    String,
    Text,
    TypeDecorator,
)
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.database import Base


class ExactAmount(TypeDecorator):
    """Use SQLite text affinity to avoid coercing a decimal to binary float."""

    impl = Text
    cache_ok = True

    def process_bind_param(self, value, dialect):
        return str(Decimal(str(value)))

    def process_result_value(self, value, dialect):
        return Decimal(value)


class TradeType(str, enum.Enum):
    BUY = "BUY"
    SELL = "SELL"
    DEPOSIT = "DEPOSIT"
    WITHDRAW = "WITHDRAW"


class Transaction(Base):
    __tablename__ = "transactions"

    id = Column(Integer, primary_key=True, index=True)
    ledger_item_id = Column(
        Integer, ForeignKey("ledger_items.id", ondelete="CASCADE"), nullable=False, index=True
    )
    trade_type = Column(Enum(TradeType), nullable=False)
    shares = Column(ExactAmount, nullable=False)
    price = Column(ExactAmount, nullable=False)
    link_id = Column(String(32), index=True)
    date = Column(Date, nullable=False, index=True)

    created_at = Column(DateTime(timezone=True), default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now(), default=func.now())

    ledger_item = relationship("LedgerItem", back_populates="transactions")
