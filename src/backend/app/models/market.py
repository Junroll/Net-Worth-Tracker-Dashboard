"""Fields shared by both local price caches. NULL denotes pre-migration data."""

from sqlalchemy import BigInteger, Column, Date, String, UniqueConstraint
from sqlalchemy.orm import declared_attr

from app.database import Base


class MarketRefresh(Base):
    """Device-local receipt times, independent of provider bar starts."""

    __tablename__ = "market_refresh"
    kind = Column(String, primary_key=True)
    ticker = Column(String, primary_key=True)
    received_us = Column(BigInteger, nullable=False, index=True)


class PriceMetadata:
    provider = Column(String)
    interval = Column(String)
    adjustment = Column(String)
    currency = Column(String)
    trading_date = Column(Date)

    @declared_attr.directive
    def __table_args__(cls):
        return (
            UniqueConstraint("ticker", "date", "interval", "provider", "adjustment", "currency"),
        )
