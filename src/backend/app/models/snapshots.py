"""Disposable projections. Currency fields store exact integer cents."""

from sqlalchemy import Column, Date, Integer, String

from app.database import Base


class Maintenance(Base):
    __tablename__ = "maintenance_state"
    id = Column(Integer, primary_key=True)
    generation = Column(Integer, nullable=False, default=0)
    publication = Column(Integer, nullable=False, default=0)
    net_worth_dirty_from = Column(Date)
    last_snapshot_date = Column(Date)
    last_successful_refresh = Column(String)
    last_full_reconciliation = Column(Date)
    next_full_reconciliation = Column(Date)
    discrepancies = Column(Integer)
    calculation_version = Column(Integer)
    last_cleanup_date = Column(Date)
    missing_from = Column(Date)


class DailyAccount(Base):
    __tablename__ = "account_balance_history"
    account_key = Column(String, primary_key=True)
    date = Column(Date, primary_key=True, index=True)
    currency = Column(String, nullable=False)
    balance = Column(Integer, nullable=False)
    cash_balance = Column(Integer, nullable=False)
    invested_balance = Column(Integer, nullable=False)


class DailyWorth(Base):
    __tablename__ = "net_worth_history"
    date = Column(Date, primary_key=True)
    total_assets = Column(Integer, nullable=False)
    total_liabilities = Column(Integer, nullable=False)
    net_worth = Column(Integer, nullable=False)
    available_cash = Column(Integer, nullable=False)
    invested = Column(Integer, nullable=False)
    equities = Column(Integer, nullable=False)
    crypto = Column(Integer, nullable=False)
