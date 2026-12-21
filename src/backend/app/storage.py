"""Initialize a new ledger or open the current schema before starting local jobs."""

from sqlalchemy import inspect

from .database import Base

# Register every mapped table before create_all, including tables used only by jobs.
from .models import (  # noqa: F401
    account,
    alert,
    constellation,
    crypto,
    equity,
    fx,
    goal,
    ledger,
    scheduled_task,
    setting,
    snapshots,
    transaction,
    user,
)
from .models.account import LEGACY_INVESTMENT_TYPES, backfill_types
from .services.change_tracking import install_change_tracking


def initialize(engine):
    # create_all cannot upgrade existing tables. Never build an empty holdings
    # table beside the old ledger, even on a partially upgraded database.
    schema = inspect(engine)
    names = set(schema.get_table_names())
    upgrades = {"scheduled_tasks": {"details"}, "equity_history": {"open_price"}}
    if names & {"ledger_items", "goal_tracking"} or any(
        set(table.columns.keys())
        - upgrades.get(table.name, set())
        - {col["name"] for col in schema.get_columns(table.name)}
        for table in Base.metadata.tables.values()
        if table.name in names
    ):
        raise RuntimeError(
            "Incompatible Lumen database. Upgrade older files with alpha.5 (cdc173b) "
            "before opening them here. No schema changes were made."
        )
    if "scheduled_tasks" in names and "details" not in {
        c["name"] for c in schema.get_columns("scheduled_tasks")
    }:
        with engine.begin() as connection:
            connection.exec_driver_sql("ALTER TABLE scheduled_tasks ADD COLUMN details JSON")
    if "equity_history" in names and "open_price" not in {
        c["name"] for c in schema.get_columns("equity_history")
    }:
        with engine.begin() as connection:
            connection.exec_driver_sql("ALTER TABLE equity_history ADD COLUMN open_price FLOAT")
    Base.metadata.create_all(bind=engine)
    install_change_tracking(engine)
    # Preserve updated_at (also used for review reminders) and all account links.
    with engine.begin() as connection:
        connection.exec_driver_sql(
            "UPDATE accounts SET account_type = ? WHERE portfolio = 1 AND account_type = ?",
            [(new, old) for old, new in LEGACY_INVESTMENT_TYPES.items()],
        )
        backfill_types(connection.exec_driver_sql)
        for name in ("equity_history", "crypto_history"):
            connection.exec_driver_sql(
                f"CREATE INDEX IF NOT EXISTS ix_{name}_resolution ON {name}(ticker,interval,date)"
            )
            connection.exec_driver_sql(
                f"CREATE INDEX IF NOT EXISTS ix_{name}_day ON {name}(ticker,interval,trading_date)"
            )
        from .services.invalidation import install

        install(connection.exec_driver_sql)
        connection.exec_driver_sql("""CREATE TABLE IF NOT EXISTS maintenance_log(
            id INTEGER PRIMARY KEY CHECK(id=1), result TEXT NOT NULL)""")
