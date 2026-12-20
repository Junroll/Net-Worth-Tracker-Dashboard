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


def inferred_type(name, portfolio, category, liability=False):
    import re

    if portfolio:
        if re.search(r"\b(ira|401\(?k\)?|retirement|pension)\b", name or "", re.I):
            return "Retirement"
        if re.search(r"\b529\b", name or ""):
            return "Education"
        return (
            "Crypto"
            if category == "CRYPTO" or (not category and name.lower() == "crypto")
            else "Brokerage"
        )
    return {
        "CASH_CHECKING": "Checking",
        "CASH_SAVINGS": "Savings",
        "CREDIT_CARD": "Credit card",
        "REAL_ESTATE": "Property",
        "VEHICLE": "Vehicle",
        "CRYPTO": "Crypto",
        "EQUITY": "Brokerage",
    }.get(category, "Loan" if liability else "Other asset")


def backfill_types(execute):
    rows = execute("""SELECT a.id,a.name,a.portfolio,h.category,h.is_liability
        FROM accounts a LEFT JOIN holdings h ON h.id=(
            SELECT id FROM holdings WHERE account_id=a.id
            ORDER BY category IN ('CRYPTO','EQUITY') DESC,id LIMIT 1)
        WHERE coalesce(trim(a.account_type),'')=''""").fetchall()
    for key, *fields in rows:
        execute("UPDATE accounts SET account_type=? WHERE id=?", (inferred_type(*fields), key))
