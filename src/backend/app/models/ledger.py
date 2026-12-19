import enum

from sqlalchemy import JSON, Column, DateTime, Enum, Float, ForeignKey, Integer, String
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.database import Base


class LedgerItemType(str, enum.Enum):
    # Assets
    CASH_CHECKING = "CASH_CHECKING"
    CASH_SAVINGS = "CASH_SAVINGS"
    REAL_ESTATE = "REAL_ESTATE"
    VEHICLE = "VEHICLE"
    EQUITY = "EQUITY"
    CRYPTO = "CRYPTO"
    CUSTOM_ASSET = "CUSTOM_ASSET"

    # Liabilities
    MORTGAGE = "MORTGAGE"
    CREDIT_CARD = "CREDIT_CARD"
    AUTO_LOAN = "AUTO_LOAN"
    STUDENT_LOAN = "STUDENT_LOAN"
    CUSTOM_LIABILITY = "CUSTOM_LIABILITY"


class LedgerItem(Base):
    __tablename__ = "holdings"

    id = Column(Integer, primary_key=True)
    account_id = Column(Integer, ForeignKey("accounts.id"), nullable=False, index=True)
    account = relationship("Account", lazy="joined")
    user_id = Column(Integer, ForeignKey("users.id"))
    name = Column(String, index=True)
    category = Column(Enum(LedgerItemType), nullable=False)
    value = Column(Float, nullable=False, default=0.0)  # Total value (holdings * price or balance)
    current_price = Column(Float, nullable=False, default=1.0)  # Price per unit (e.g. BTC price)
    is_liability = Column(
        Integer, nullable=False, default=0
    )  # 0 for Asset, 1 for Liability (boolean storage)

    # Store dynamic attributes based on category (e.g. interest_rate, ticker, etc.)
    attributes = Column(JSON, nullable=True)

    created_at = Column(DateTime(timezone=True), default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now(), default=func.now())

    transactions = relationship(
        "Transaction", back_populates="ledger_item", cascade="all, delete-orphan"
    )
