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
    goal,
    ledger,
    scheduled_task,
    setting,
    transaction,
    user,
)
from .services.change_tracking import install_change_tracking


def initialize(engine):
    # create_all cannot upgrade existing tables. Never build an empty holdings
    # table beside the old ledger, even on a partially upgraded database.
    schema = inspect(engine)
    names = set(schema.get_table_names())
    upgrades = {"scheduled_tasks": {"details"}}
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
    Base.metadata.create_all(bind=engine)
    install_change_tracking(engine)
