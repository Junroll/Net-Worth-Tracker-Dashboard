"""Fields shared by both local price caches. NULL denotes pre-migration data."""

from sqlalchemy import Column, Date, String, UniqueConstraint
from sqlalchemy.orm import declared_attr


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
