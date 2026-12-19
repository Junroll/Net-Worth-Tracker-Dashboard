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


def migrate_prices(engine):
    """Leave historical quotes intact, including duplicates with unknown provenance."""
    with engine.begin() as conn:
        for table in ("equity_history", "crypto_history"):
            columns = {row[1] for row in conn.exec_driver_sql(f"PRAGMA table_info({table})")}
            if (
                not columns
                or set(("provider", "adjustment", "currency", "interval", "trading_date"))
                <= columns
            ):
                continue
            for name in ("provider", "interval", "adjustment", "currency", "trading_date"):
                if name not in columns:
                    kind = "DATE" if name == "trading_date" else "VARCHAR"
                    conn.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN {name} {kind}")
            conn.exec_driver_sql(
                f"CREATE UNIQUE INDEX IF NOT EXISTS uq_{table}_quote ON {table} "
                "(ticker, date, interval, provider, adjustment, currency)"
            )
