"""Database setup shared by the app and offline maintenance. Starts no jobs."""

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
from .models.market import migrate_prices
from .services.card_statements import migrate_cards
from .services.change_tracking import install_change_tracking
from .services.migrations import migrate_transactions
from .services.normalize import normalize


def initialize(engine):
    migrate_transactions(engine.url.database)
    normalize(engine.url.database)
    Base.metadata.create_all(bind=engine)
    migrate_prices(engine)
    migrate_cards(engine.url.database)
    install_change_tracking(engine)
