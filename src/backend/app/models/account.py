from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String
from sqlalchemy.sql import func

from app.database import Base

LEGACY_INVESTMENT_TYPES = {
    "IRA": "Retirement",
    "Traditional IRA": "Retirement",
    "Roth IRA": "Retirement",
    "401(k)": "Retirement",
    "401k": "Retirement",
    "Roth 401(k)": "Retirement",
    "Roth 401k": "Retirement",
    "529 Plan": "Education",
}


def investment_type(value):
    return LEGACY_INVESTMENT_TYPES.get(value, value)


class Account(Base):
    __tablename__ = "accounts"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"))
    name = Column(String, index=True, nullable=False)
    portfolio = Column(Boolean, nullable=False, default=True, server_default="1")
    account_type = Column(String)
    bank = Column(String)
    created_at = Column(DateTime(timezone=True), default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now(), default=func.now())
